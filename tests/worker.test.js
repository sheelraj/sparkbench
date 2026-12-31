/* SparkBop: tests for the Cloudflare side. That is the Worker that keeps the anonymous counts
   (cloudflare/counts.mjs, the same job count.php does on a PHP host), and the two small files that tell
   Cloudflare what to publish (wrangler.jsonc and .assetsignore).

   Run:   node tests/worker.test.js
   Needs: Node 22.13 or newer, for the SQLite built into it. Cloudflare's database (D1) is SQLite, so the
          Worker's real SQL runs here against the real thing, in memory. On an older Node the tests are skipped;
          add --need-sqlite to make that a failure instead (the GitHub Actions run does).

   Nothing here touches Cloudflare or real totals. */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');

let DatabaseSync = null;
try {
  process.removeAllListeners('warning'); // Node 22 says its SQLite is new each time it loads; that is not news here
  process.on('warning', (w) => { if (!/SQLite/.test(w.message)) console.warn(w.stack || w.message); });
  ({ DatabaseSync } = require('node:sqlite'));
} catch (e) { /* an older Node */ }
if (!DatabaseSync) {
  const need = process.argv.includes('--need-sqlite');
  console.log(`SparkBop Cloudflare tests: ${need ? 'this Node has no built-in SQLite, and these tests need it (Node 22.13 or newer).' : 'skipped, because this Node has no built-in SQLite (it needs 22.13 or newer).'}`);
  process.exit(need ? 1 : 0);
}

/* A stand-in for the database Cloudflare hands the Worker: the same few calls, on an in-memory SQLite. */
function fakeDatabase(withTable) {
  const real = new DatabaseSync(':memory:');
  const db = {
    real,
    asked: [], // every statement the Worker ran, with what it filled in
    prepare(sql) {
      const made = (args) => ({
        bind: (...more) => made(more),
        run: async () => { db.asked.push([sql, args]); const r = real.prepare(sql).run(...args); return { success: true, meta: { changes: Number(r.changes) } }; },
        all: async () => { db.asked.push([sql, args]); return { success: true, results: real.prepare(sql).all(...args) }; },
        first: async () => { db.asked.push([sql, args]); return real.prepare(sql).get(...args) || null; },
      });
      return made([]);
    },
  };
  return db;
}
/* A database that cannot be reached at all. */
const brokenDatabase = () => ({ prepare() { const fail = async () => { throw new Error('D1_ERROR: Network connection lost.'); }; const s = { bind: () => s, run: fail, all: fail, first: fail }; return s; } });

let passed = 0, failed = 0;
const failures = [];
async function test(name, fn) {
  try { await fn(); passed++; } catch (e) { failed++; failures.push({ name, error: e.stack || e.message }); }
}

(async () => {
  const counts = await import(pathToFileURL(path.join(ROOT, 'cloudflare/counts.mjs')).href);
  const start = await import(pathToFileURL(path.join(ROOT, 'cloudflare/worker.mjs')).href);
  const KEY = '5f1c0a9e77b24d3c8a6e2b9d4c1f7a30';

  /* "now" for a test, and the days around it, worked out here without the Worker's own code */
  const NOW = new Date('2026-07-15T17:30:00Z'); // 12:30 in the afternoon, US Central
  const chicago = (date) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Chicago' }).format(date);
  const dayAgo = (n) => chicago(new Date(NOW.getTime() - n * 86400000));
  const today = dayAgo(0);
  assert.strictEqual(today, '2026-07-15');

  let env = null;
  /* Start from known totals: { 'YYYY-MM-DD': { phrase: n } }. */
  function seed(days, more) {
    env = Object.assign({ DB: fakeDatabase(), TOTALS_KEY: KEY }, more);
    env.DB.real.exec(counts.TABLE);
    const put = env.DB.real.prepare('INSERT INTO counts (day, what, n) VALUES (?, ?, ?)');
    Object.entries(days || {}).forEach(([day, c]) => Object.entries(c).forEach(([what, n]) => put.run(day, what, n)));
  }
  const rows = () => env.DB.real.prepare('SELECT day, what, n FROM counts ORDER BY day, rowid').all().map((r) => Object.assign({}, r));
  async function ask(method, url, body, headers, now) {
    const init = { method, headers: Object.assign(body == null ? {} : { 'Content-Type': 'text/plain;charset=UTF-8' }, headers) };
    if (body != null) { init.body = body; init.duplex = 'half'; }
    const res = await counts.handle(new Request('https://sparkbop.test' + url, init), env, now || NOW);
    return { status: res.status, text: await res.text(), headers: Object.fromEntries(res.headers) };
  }
  const post = (body, headers, now) => ask('POST', '/count.php', body, headers, now);
  const get = (url, now) => ask('GET', url, null, null, now);
  const totals = async (days, now) => JSON.parse((await get(`/count.php?key=${KEY}&format=json&days=${encodeURIComponent(days || 'all')}`, now)).text);
  const page = async (days) => (await get(`/count.php?key=${KEY}${days ? '&days=' + days : ''}`)).text.replace(/<style>.*?<\/style>/, '');
  const cells = (html) => (html.match(/<tr>.*?<\/tr>/g) || []).map((row) => (row.match(/<t[hd]>(.*?)<\/t[hd]>/g) || []).map((c) => c.replace(/<[^>]+>/g, '')));

  /* ---- the counter ---- */

  await test('Before a key is set, the totals page gives nothing away', async () => {
    for (const none of [undefined, '', '   ', 12345678901234567890]) {
      seed({ [today]: { visit: 3 } }, { TOTALS_KEY: none });
      for (const url of ['/count.php', '/count.php?key=', '/count.php?key=anything', '/count.php?key[]=x', '/count.php?key=undefined', '/count.php?key=12345678901234567890']) {
        const r = await get(url);
        assert.strictEqual(r.status, 404, url); assert.strictEqual(r.text, 'Not found');
      }
      assert.deepStrictEqual(env.DB.asked, [], 'and the database is not even opened');
    }
  });

  await test('A key short enough to guess is treated as no key', async () => {
    const short = 'a'.repeat(counts.KEY_AT_LEAST - 1);
    seed({}, { TOTALS_KEY: short });
    assert.strictEqual((await get('/count.php?key=' + short)).status, 404);
    seed({}, { TOTALS_KEY: short + 'a' });
    assert.strictEqual((await get('/count.php?key=' + short + 'a')).status, 200);
    seed({}, { TOTALS_KEY: `  ${KEY}\n` });
    assert.strictEqual((await get('/count.php?key=' + KEY)).status, 200, 'a space or a new line pasted in with the key does not lock the page');
  });

  await test('The check after a deploy: “ping” answers ok and counts nothing', async () => {
    seed();
    const r = await post('ping');
    assert.strictEqual(r.status, 200); assert.strictEqual(r.text, 'ok');
    assert.deepStrictEqual(rows(), []);
    assert.strictEqual((await post('ping', { 'Sec-Fetch-Site': 'cross-site' })).status, 200, 'the check can be made from anywhere, as on the PHP host');
  });

  await test('Every phrase the app sends adds one, on today’s date', async () => {
    seed();
    const phrases = ['visit', 'visit', 'visit', 'first', 'free', 'start:blink', 'start:e_stick', 'finish:blink', 'answer:blink', 'stop:blink:0', 'stop:blink:12', 'win:1', 'win:30'];
    for (const p of phrases) { const r = await post(p); assert.strictEqual(r.status, 204, p); assert.strictEqual(r.text, ''); }
    assert.strictEqual((await post('  visit \n')).status, 204, 'white space around the phrase is ignored');
    const t = await totals();
    assert.deepStrictEqual(Object.keys(t.days), [today]);
    assert.deepStrictEqual(t.sum, { visit: 4, first: 1, free: 1, 'start:blink': 1, 'start:e_stick': 1, 'finish:blink': 1, 'answer:blink': 1, 'stop:blink:0': 1, 'stop:blink:12': 1, 'win:1': 1, 'win:30': 1 });
    // every phrase the app can send is one the Worker accepts: read them out of the app's own code
    const used = new Set([...read('js/app.js').matchAll(/count(?:Once)?\(['`]([a-z]+)/g)].map((m) => m[1]));
    assert.deepStrictEqual([...used].sort(), ['answer', 'finish', 'first', 'free', 'start', 'stop', 'visit', 'win']);
    for (const word of used) assert.strictEqual((await post(/^(visit|first|free)$/.test(word) ? word : word === 'stop' ? 'stop:blink:1' : word === 'win' ? 'win:5' : word + ':blink')).status, 204, word);
    // and the app sends them to the address the Worker answers at
    assert(/navigator\.sendBeacon\('count\.php', what\)/.test(read('js/app.js')));
  });

  await test('Anything else is refused and nothing is stored', async () => {
    seed({ [today]: { visit: 1 } });
    const bad = ['', ' ', 'hello', 'visits', 'Visit', 'visit2', 'visit\nfirst', 'visit first', 'start', 'start:', 'start:BLINK', 'start:blink:1', 'start:bl-ink', 'start:' + 'a'.repeat(21),
      'stop:blink', 'stop:blink:', 'stop:blink:123', 'stop:blink:-1', 'win:', 'win:123', 'win:x', 'free:blink', '<script>alert(1)</script>', '../../etc/passwd', 'start:../x', '{"visit":1}', 'x'.repeat(5000), 'visit' + ' '.repeat(80) + 'x',
      'visit\u00a0', 'vis\u0131t', 'start:caf\u00e9', 'win:\u0663', "visit'; DROP TABLE counts; --", 'ping2', 'visit\0x'];
    for (const b of bad) { const r = await post(b); assert.strictEqual(r.status, 400, JSON.stringify(b.slice(0, 30))); assert.strictEqual(r.text, ''); }
    assert.strictEqual((await ask('POST', '/count.php', null)).status, 400, 'nothing sent at all');
    assert.strictEqual((await post(new Uint8Array([0x76, 0x69, 0x73, 0x69, 0x74, 0xff]))).status, 400, 'bytes that are not text');
    assert.deepStrictEqual(rows(), [{ day: today, what: 'visit', n: 1 }]);
    // other ways of asking do not count either
    for (const method of ['PUT', 'PATCH', 'DELETE']) assert.strictEqual((await ask(method, '/count.php', 'visit')).status, 404, method);
    assert.strictEqual((await get('/count.php?visit')).status, 404); assert.strictEqual((await ask('HEAD', '/count.php')).status, 404);
    assert.deepStrictEqual(rows(), [{ day: today, what: 'visit', n: 1 }]);
  });

  await test('A very long message is cut off after a few bytes, not read to the end', async () => {
    seed();
    let sent = 0;
    const endless = new ReadableStream({ pull(c) { sent++; if (sent > 500) c.error(new Error('the Worker kept reading')); else c.enqueue(new TextEncoder().encode('x'.repeat(40))); } });
    const r = await post(endless);
    assert.strictEqual(r.status, 400); assert(sent < 10, `it stopped listening after ${sent} pieces`);
    // a phrase that arrives in several small pieces is still read whole
    const letters = [...'  finish:blink\n'].map((ch) => new TextEncoder().encode(ch));
    assert.strictEqual((await post(new ReadableStream({ pull(c) { if (letters.length) c.enqueue(letters.shift()); else c.close(); } }))).status, 204);
    assert.deepStrictEqual(rows(), [{ day: today, what: 'finish:blink', n: 1 }]);
    // 64 bytes is the most that is read as a phrase: one more and it is not ours
    assert.strictEqual((await post('visit' + ' '.repeat(59))).status, 204); assert.strictEqual((await post('visit' + ' '.repeat(60))).status, 400);
  });

  await test('Only the SparkBop page itself can add: another website’s page is turned away', async () => {
    seed();
    assert.strictEqual((await post('visit', { 'Sec-Fetch-Site': 'cross-site' })).status, 403);
    assert.strictEqual((await post('visit', { 'Sec-Fetch-Site': 'same-site' })).status, 403);
    assert.strictEqual((await post('visit', { 'Sec-Fetch-Site': 'none' })).status, 403);
    assert.strictEqual((await post('visit', { 'Sec-Fetch-Site': 'same-origin' })).status, 204);
    assert.deepStrictEqual((await totals()).sum, { visit: 1 });
  });

  await test('The key opens the totals page, and only the whole key does', async () => {
    seed();
    for (const wrong of ['', 'nope', KEY.slice(0, 31), KEY + '0', KEY.toUpperCase(), KEY.slice(1) + KEY[0], encodeURIComponent(' ' + KEY)]) assert.strictEqual((await get('/count.php?key=' + wrong)).status, 404, wrong);
    const ok = await get('/count.php?key=' + KEY);
    assert.strictEqual(ok.status, 200); assert(/<h1>SparkBop counts<\/h1>/.test(ok.text));
    assert(/text\/html/.test(ok.headers['content-type']));
    assert(/application\/json/.test((await get(`/count.php?key=${KEY}&format=json`)).headers['content-type']));
    // the key is not something the code knows: it is not in the repository, only in Cloudflare's settings
    assert(!/TOTALS_KEY"?\s*[:=]\s*["'][^"']/.test(read('wrangler.jsonc') + read('cloudflare/counts.mjs')), 'no key is written into a file');
  });

  await test('The Worker answers at /count.php and nowhere else', async () => {
    seed({ [today]: { visit: 7, 'start:blink': 3 } });
    for (const url of ['/', '/count-data/2026-07.php', '/count-data/key.php', '/count.php/', '/count.php/x', '/COUNT.PHP', '/count.phpx', '/count', '/api/count.php', '/.env', '/wrangler.jsonc']) {
      for (const how of [() => get(url + '?key=' + KEY), () => ask('POST', url, 'visit')]) {
        const r = await how();
        assert.strictEqual(r.status, 404, url); assert.strictEqual(r.text, 'Not found'); assert(!/visit|blink/.test(r.text) && !r.text.includes(KEY));
      }
    }
    assert.deepStrictEqual(env.DB.asked, [], 'and the database is left alone');
    assert.deepStrictEqual(rows(), [{ day: today, what: 'visit', n: 7 }, { day: today, what: 'start:blink', n: 3 }]);
  });

  await test('Answers are never stored by a cache or listed by a search engine', async () => {
    seed();
    for (const r of [await post('visit'), await post('nonsense'), await post('ping'), await post('visit', { 'Sec-Fetch-Site': 'cross-site' }), await get('/count.php'), await get('/count.php?key=' + KEY), await get(`/count.php?key=${KEY}&format=json`)]) {
      assert(/no-store/.test(r.headers['cache-control']), 'cache-control: ' + r.headers['cache-control']); assert(/noindex/.test(r.headers['x-robots-tag']));
    }
    assert(/<meta name="robots" content="noindex,nofollow">/.test((await get('/count.php?key=' + KEY)).text));
  });

  await test('Many visitors at the same moment: every one is counted', async () => {
    seed();
    const results = await Promise.all(Array.from({ length: 80 }, (x, i) => post(i % 2 ? 'visit' : 'start:blink')));
    assert(results.every((r) => r.status === 204));
    assert.deepStrictEqual((await totals()).sum, { 'start:blink': 40, visit: 40 });
    // each count is a single statement, so the database itself keeps two visitors from treading on each other
    const adds = env.DB.asked.filter(([sql]) => /^INSERT/.test(sql));
    assert.strictEqual(adds.length, 80); assert(adds.every(([sql]) => /ON CONFLICT \(day, what\) DO UPDATE SET n = n \+ 1$/.test(sql)));
  });

  await test('A prankster cannot fill the database: a day holds a limited number of different phrases', async () => {
    assert.strictEqual(counts.MAX_PHRASES_A_DAY, 500);
    const full = {};
    for (let i = 0; i < 500; i++) full['start:m' + i] = 1;
    seed({ [today]: full, [dayAgo(1)]: { visit: 2 } });
    assert.strictEqual((await post('start:one_more')).status, 204, 'it is not an error, it is simply not kept');
    assert.strictEqual((await post('start:m7')).status, 204);
    const t = (await totals('7')).days[today];
    assert.strictEqual(Object.keys(t).length, 500); assert.strictEqual(t['start:one_more'], undefined); assert.strictEqual(t['start:m7'], 2, 'phrases already there still count');
    // the limit is for each day: tomorrow starts empty, and yesterday is not touched
    const tomorrow = new Date(NOW.getTime() + 86400000);
    assert.strictEqual((await post('start:one_more', null, tomorrow)).status, 204);
    const all = (await totals('all', tomorrow)).days;
    assert.deepStrictEqual(all[chicago(tomorrow)], { 'start:one_more': 1 }); assert.deepStrictEqual(all[dayAgo(1)], { visit: 2 });
    // one short of full: the next new phrase is the last one in
    const nearly = {};
    for (let i = 0; i < 499; i++) nearly['start:m' + i] = 1;
    seed({ [today]: nearly });
    await post('free'); await post('first');
    const day = (await totals()).days[today];
    assert.strictEqual(Object.keys(day).length, 500); assert.strictEqual(day.free, 1); assert.strictEqual(day.first, undefined);
  });

  await test('A brand-new database is given its table by the first count, or the first look', async () => {
    for (const first of [() => post('visit'), () => post('ping'), () => get('/count.php?key=' + KEY)]) {
      env = { DB: fakeDatabase(), TOTALS_KEY: KEY };
      assert.strictEqual(env.DB.real.prepare("SELECT COUNT(*) AS n FROM sqlite_schema WHERE name = 'counts'").get().n, 0);
      assert(/^20[04]$/.test(String((await first()).status)));
      assert.strictEqual((await post('visit')).status, 204);
      assert(rows().every((r) => r.what === 'visit' && r.day === today));
    }
    // the table the Worker makes for itself is the one Cloudflare's database was given by hand
    assert.strictEqual(counts.TABLE, 'CREATE TABLE IF NOT EXISTS counts (day TEXT NOT NULL, what TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, what))');
  });

  await test('If the database cannot be reached, it says so instead of pretending', async () => {
    env = { DB: brokenDatabase(), TOTALS_KEY: KEY };
    const ping = await post('ping');
    assert.strictEqual(ping.status, 500); assert.strictEqual(ping.text, 'cannot reach the database');
    assert.strictEqual((await post('visit')).status, 500);
    const look = await get('/count.php?key=' + KEY);
    assert.strictEqual(look.status, 500); assert(!/D1_ERROR|Network/.test(look.text + ping.text), 'and the reason is not shown to the world');
    assert.strictEqual((await post('hello')).status, 400, 'a phrase that is not ours is still refused first');
    assert.strictEqual((await get('/count.php?key=wrong')).status, 404);
  });

  await test('Totals page: the sums, the mission table and the median are worked out correctly', async () => {
    seed({
      [dayAgo(1)]: { visit: 10, first: 6, free: 2, 'start:blink': 5, 'finish:blink': 3, 'answer:blink': 1, 'stop:blink:2': 2, 'stop:blink:1': 1, 'start:wire': 2, 'win:3': 1, 'win:8': 1 },
      [today]: { visit: 10, first: 2, 'start:blink': 3, 'finish:blink': 3, 'stop:blink:2': 1, 'start:wire': 1, 'finish:wire': 1, 'stop:wire:0': 4, 'answer:e_stick': 2, 'win:5': 2, 'win:30': 1 },
    });
    const html = await page();
    const big = Object.fromEntries((html.match(/<div><b>.*?<\/div>/g) || []).map((d) => { const m = /<b>(.*?)<\/b>(.*?)<\/div>/.exec(d); return [m[2], m[1]]; }));
    assert.deepStrictEqual(big, { Visits: '20', 'First-time visits': '8', 'Missions started': '11', 'Missions finished': '7', 'Finished per visit': '0.35', 'Opened Free build': '2' });
    const table = cells(html);
    assert.deepStrictEqual(table[0], ['Mission', 'Started', 'Finished', 'Finish rate', 'Used the answer', 'Left most often at']);
    assert.deepStrictEqual(table[1], ['blink', '8', '6', '75%', '1', 'step 3 (3 of 4)'], 'the busiest mission comes first; steps are numbered from 1');
    assert.deepStrictEqual(table[2], ['wire', '3', '1', '33%', '0', 'step 1 (4 of 4)']);
    assert.deepStrictEqual(table[3], ['e_stick', '0', '0', '', '2', ''], 'no finish rate without a start');
    assert(/Median: <b>5<\/b> minutes, from 5 first-time learners/.test(html), 'minutes 3, 5, 5, 8, 30: the middle one is 5');
    const days = table.slice(table.findIndex((r) => r[0] === 'Day'));
    assert.deepStrictEqual(days, [['Day', 'Visits', 'First-time', 'Started', 'Finished'], [today, '10', '2', '4', '4'], [dayAgo(1), '10', '6', '7', '3']], 'newest day first');
    // the same numbers, for a spreadsheet or a chart
    const t = await totals();
    assert.strictEqual(t.sum.visit, 20); assert.strictEqual(t.sum['start:blink'], 8); assert.deepStrictEqual(Object.keys(t.days), [dayAgo(1), today]);
    // the edges of the median
    seed({ [today]: { 'win:30': 3, 'win:2': 1 } }); assert(/Median: <b>30 or more<\/b> minutes, from 4 first-time learners/.test(await page()));
    seed({ [today]: { 'win:7': 1 } }); assert(/Median: <b>7<\/b> minutes, from 1 first-time learner who/.test(await page()));
    seed({ [today]: { 'win:2': 1, 'win:9': 1 } }); assert(/Median: <b>2<\/b> minutes/.test(await page()), 'with an even number, the lower middle one');
    // two steps left equally often: the one counted first is shown, as on the PHP host
    seed({ [today]: { 'start:blink': 4, 'stop:blink:5': 2, 'stop:blink:1': 2 } }); assert.deepStrictEqual(cells(await page())[1], ['blink', '4', '0', '0%', '0', 'step 6 (2 of 4)']);
  });

  await test('Totals page: last 7 days, last 30 days, or everything', async () => {
    seed({ '2020-01-15': { visit: 32, 'start:blink': 1 }, [dayAgo(30)]: { visit: 16 }, [dayAgo(29)]: { visit: 8 }, [dayAgo(7)]: { visit: 4 }, [dayAgo(6)]: { visit: 2 }, [today]: { visit: 1 } });
    assert.strictEqual((await totals('7')).sum.visit, 3, 'today and the six days before it');
    assert.strictEqual((await totals('30')).sum.visit, 15);
    assert.strictEqual((await totals('all')).sum.visit, 63);
    assert.strictEqual(JSON.parse((await get(`/count.php?key=${KEY}&format=json`)).text).sum.visit, 15, '30 days unless asked otherwise');
    for (const odd of ['0', '-5', '9999', 'x', '7.5', ' ', '7 ', 'ALL']) assert.strictEqual((await totals(odd)).sum.visit, 15, `days=${odd} falls back to 30`);
    const html = await page('7');
    assert(/<b>Last 7 days<\/b> · <a href="\?key=[0-9a-f]{32}&amp;days=30">Last 30 days<\/a> · <a href="\?key=[0-9a-f]{32}&amp;days=all">All time<\/a>/.test(html), 'the period shown is marked, the others are links that keep the key');
    assert(/<b>All time<\/b>/.test(await page('all'))); assert(/<b>Last 30 days<\/b>/.test(await page()));
    assert(!(await page('7')).includes('2020-01-15') && (await page('all')).includes('2020-01-15'));
    // days come out oldest first, whatever order they were written in
    seed({ [today]: { visit: 1 }, [dayAgo(3)]: { visit: 1 }, [dayAgo(1)]: { visit: 1 } });
    assert.deepStrictEqual(Object.keys((await totals()).days), [dayAgo(3), dayAgo(1), today]);
  });

  await test('Totals page: an empty period says so, in plain words', async () => {
    seed();
    const html = await page();
    assert(/No mission has been started in this period\./.test(html)); assert(/No first-time learner has finished a mission in this period\./.test(html)); assert(/Nothing has been counted in this period\./.test(html));
    assert(/<b>0<\/b>Visits/.test(html) && /<b>0<\/b>Finished per visit/.test(html));
    assert(/These are totals\. Nothing here says who anyone is\./.test(html));
    assert.deepStrictEqual(await totals(), { days: {}, sum: {} });
    seed({ [today]: { visit: 3 } });
    const some = await page();
    assert(/No mission has been started/.test(some) && !/Nothing has been counted/.test(some));
  });

  await test('Totals page: a key with odd letters in it cannot break the page', async () => {
    const odd = `k"><script>alert('1')</script>&x=é y`;
    seed({ [today]: { visit: 1 } }, { TOTALS_KEY: odd });
    const r = await get('/count.php?days=7&key=' + encodeURIComponent(odd));
    assert.strictEqual(r.status, 200);
    assert(!/<script>/.test(r.text.replace(/<style>.*?<\/style>/, '')), 'nothing from the key is written as markup');
    const href = /<a href="\?key=([^"]*)&amp;days=30">/.exec(r.text)[1];
    assert.strictEqual(decodeURIComponent(href.replace(/&#039;/g, "'")), odd, 'and the links still carry the same key');
  });

  await test('What is kept is only a date, a phrase and a number', async () => {
    seed();
    const r = await post('visit', { 'User-Agent': 'SecretBrowser/9', Cookie: 'who=alice', 'X-Forwarded-For': '203.0.113.9', 'CF-Connecting-IP': '203.0.113.9', 'CF-IPCountry': 'US', Referer: 'https://example.com/private' });
    assert.strictEqual(r.status, 204); assert.strictEqual(r.headers['set-cookie'], undefined, 'no cookie is ever set');
    // everything in the database: one table, three columns, one row
    const tables = env.DB.real.prepare("SELECT name FROM sqlite_schema WHERE type = 'table'").all().map((t) => t.name);
    assert.deepStrictEqual(tables, ['counts']);
    assert.deepStrictEqual(env.DB.real.prepare('SELECT * FROM counts').all().map((row) => Object.assign({}, row)), [{ day: today, what: 'visit', n: 1 }]);
    // and everything the Worker handed to the database: the date and the phrase, nothing from the visitor
    assert.deepStrictEqual(env.DB.asked.map(([, args]) => args), [[today, 'visit']]);
    // request logs are off, so Cloudflare keeps no line for each count either (see wrangler.jsonc)
    assert.deepStrictEqual(config().observability, { enabled: false });
    // the Worker itself reads nothing about who is asking
    assert(!/CF-Connecting-IP|X-Forwarded-For|User-Agent|Cookie|request\.cf|console\./i.test(read('cloudflare/counts.mjs').replace(/\/\*[\s\S]*?\*\//g, '')));
  });

  await test('A day starts at midnight US Central time, summer and winter', async () => {
    assert.strictEqual(counts.TIMEZONE, 'America/Chicago');
    const at = (iso, back) => counts.dayOf(new Date(iso), back);
    assert.strictEqual(at('2026-07-01T04:59:59Z'), '2026-06-30'); assert.strictEqual(at('2026-07-01T05:00:00Z'), '2026-07-01'); // summer: five hours behind
    assert.strictEqual(at('2027-01-01T05:59:59Z'), '2026-12-31'); assert.strictEqual(at('2027-01-01T06:00:00Z'), '2027-01-01'); // winter: six
    assert.strictEqual(at('2027-03-01T12:00:00Z', 1), '2027-02-28'); assert.strictEqual(at('2028-03-01T12:00:00Z', 1), '2028-02-29', 'a leap year');
    assert.strictEqual(at('2027-01-03T12:00:00Z', 6), '2026-12-28'); assert.strictEqual(at('2026-07-15T17:30:00Z', 29), dayAgo(29));
    // the night the clocks change, a day is still a day
    assert.strictEqual(at('2026-11-01T05:30:00Z'), '2026-11-01'); assert.strictEqual(at('2026-11-02T05:30:00Z'), '2026-11-01'); assert.strictEqual(at('2026-11-02T06:00:00Z'), '2026-11-02');
    // a count late in the evening goes on that evening's date, not on tomorrow's
    seed();
    await post('visit', null, new Date('2026-07-01T04:59:59Z')); await post('visit', null, new Date('2026-07-01T05:00:00Z'));
    assert.deepStrictEqual(rows(), [{ day: '2026-06-30', what: 'visit', n: 1 }, { day: '2026-07-01', what: 'visit', n: 1 }]);
    assert.deepStrictEqual(Object.keys((await totals('7', new Date('2026-07-07T04:00:00Z'))).days), ['2026-06-30', '2026-07-01'], 'seven days back from the 6th reaches the 30th');
    assert.deepStrictEqual(Object.keys((await totals('7', new Date('2026-07-07T05:00:00Z'))).days), ['2026-07-01']);
    // with no time handed in, it uses the clock
    seed();
    const r = await counts.handle(new Request('https://sparkbop.test/count.php', { method: 'POST', body: 'visit' }), env);
    assert.strictEqual(r.status, 204); assert.deepStrictEqual(rows(), [{ day: chicago(new Date()), what: 'visit', n: 1 }]);
  });

  /* ---- the Worker and count.php must agree while both hosts are in use ---- */

  await test('The Worker and count.php follow the same rules', async () => {
    const php = read('count.php');
    const js = read('cloudflare/counts.mjs');
    const phpPhrase = /const SB_PHRASE = '\/(.*)\/D';/.exec(php)[1];
    const jsPhrase = /const PHRASE = \/(.*)\/;/.exec(js)[1];
    assert.strictEqual(jsPhrase, phpPhrase, 'what counts as a phrase');
    assert.strictEqual(/SB_TIMEZONE = '([^']+)'/.exec(php)[1], counts.TIMEZONE);
    assert.strictEqual(Number(/SB_MAX_PHRASES_A_DAY = (\d+)/.exec(php)[1]), counts.MAX_PHRASES_A_DAY);
    // the totals page is the same page: every piece of fixed wording in count.php's page is in the Worker's too
    const words = [...php.matchAll(/'((?:<h[12]>|<p>|<table>|<\/table><p>)[^']{8,})'/g)].map((m) => m[1]);
    assert(words.length >= 8, 'found the page wording in count.php');
    for (const w of words) assert(js.includes(w), 'missing from the Worker: ' + w);
    for (const css of [...php.matchAll(/'((?:body|h1|table|th:first-child|\.big)[^']+)'/g)].map((m) => m[1])) assert(js.includes(css), 'same look: ' + css.slice(0, 40));
  });

  /* ---- what Cloudflare is told to publish ---- */

  function config() { // wrangler.jsonc is JSON with // notes in it
    return JSON.parse(read('wrangler.jsonc').replace(/^\s*\/\/.*$/gm, ''));
  }
  const shown = () => read('.assetsignore').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));

  await test('Cloudflare is told to publish the site’s own files and nothing else', async () => {
    const c = config();
    assert.strictEqual(c.assets.directory, '.', 'the site is published as it is: no build step');
    // the list reads: leave everything out, then put these back
    const lines = shown();
    assert.strictEqual(lines[0], '/*');
    const kept = lines.slice(1);
    assert(kept.length && kept.every((l) => /^!\/[\w.-]+$/.test(l)), 'after the first line, every line puts one top-level name back');
    const names = kept.map((l) => l.slice(2));
    assert.deepStrictEqual(names.slice().sort(), ['css', 'index.html', 'js']);
    names.forEach((n) => assert(fs.existsSync(path.join(ROOT, n)), n + ' exists'));
    // everything the page loads from its own folder is in that list (so a new folder cannot be forgotten)
    const page = read('index.html');
    const local = [...page.matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1]).filter((u) => !/^(https?:|data:|#|mailto:)/.test(u)).map((u) => u.split(/[?#]/)[0]);
    assert(local.length >= 13);
    for (const file of local) { assert(names.includes(file.split('/')[0]), file + ' would not be published'); assert(fs.existsSync(path.join(ROOT, file)), file); }
    for (const sheet of fs.readdirSync(path.join(ROOT, 'css'))) {
      for (const m of read('css/' + sheet).matchAll(/url\(\s*['"]?([^'")]+)/g)) assert(/^(data:|https?:)/.test(m[1]) || names.includes(path.normalize('css/' + m[1]).split(path.sep)[0]), m[1]);
    }
    // nothing private is kept in the published folders
    const all = (dir) => fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? all(dir + '/' + e.name) : [dir + '/' + e.name]));
    for (const file of ['css', 'js'].flatMap(all)) assert(/\.(js|css|svg|png|jpg|webp|woff2?)$/.test(file), file + ' is not a kind of file a web page needs');
  });

  await test('Cloudflare runs the Worker for /count.php and for nothing else', async () => {
    const c = config();
    assert.strictEqual(c.name, 'sparkbop');
    assert.deepStrictEqual(c.assets.run_worker_first, ['/count.php'], 'every other address is a plain file');
    assert.strictEqual(c.main, 'cloudflare/worker.mjs'); assert(fs.existsSync(path.join(ROOT, c.main)));
    assert(/^\d{4}-\d\d-\d\d$/.test(c.compatibility_date));
    assert.strictEqual(c.d1_databases.length, 1);
    assert.strictEqual(c.d1_databases[0].binding, 'DB'); assert(/^[0-9a-f-]{36}$/.test(c.d1_databases[0].database_id));
    assert.deepStrictEqual(Object.keys(c).sort(), ['assets', 'compatibility_date', 'd1_databases', 'main', 'name', 'observability', 'routes', 'workers_dev'], 'no secret or variable is set here');
    // the public addresses: each is a whole domain handed to this Worker, never a pattern in front of some other server
    assert.deepStrictEqual(c.routes, [{ pattern: 'sparkbop.com', custom_domain: true }, { pattern: 'www.sparkbop.com', custom_domain: true }]);
    assert.strictEqual(c.workers_dev, true, 'naming a domain would otherwise switch the workers.dev address off');
    // Cloudflare refuses a start file that shares anything except the Worker itself
    assert.deepStrictEqual(Object.keys(start), ['default']); assert.deepStrictEqual(Object.keys(start.default), ['fetch']);
    seed();
    const r = await start.default.fetch(new Request('https://sparkbop.test/count.php', { method: 'POST', body: 'ping' }), env);
    assert.strictEqual(r.status, 200); assert.strictEqual(await r.text(), 'ok');
    assert.strictEqual((await start.default.fetch(new Request('https://sparkbop.test/README.md'), env)).status, 404, 'a file that is not published is simply not found');
    // the Worker needs nothing installed: it brings in only its own other file
    const brings = [...(read('cloudflare/worker.mjs') + read('cloudflare/counts.mjs')).matchAll(/^\s*import\s[^'"]*['"]([^'"]+)['"]/gm)].map((m) => m[1]);
    assert.deepStrictEqual(brings, ['./counts.mjs']);
  });

  if (failures.length) { console.log('\nFailures:'); failures.forEach((f) => console.log(`\n  ✗ ${f.name}\n    ${String(f.error).split('\n').join('\n    ')}`)); }
  console.log(`\nSparkBop Cloudflare tests: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
