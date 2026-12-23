/* SparkBop: tests for count.php, the anonymous counter that runs on the web host.

   Run:   node tests/count.test.js
   Needs: PHP on this machine (7.2 or newer). Without it the tests are skipped; add --need-php to make that a failure
          instead (the GitHub Actions run does).

   The tests copy count.php into a scratch folder and serve it with PHP's own little web server, so nothing here
   touches real totals. */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const net = require('net');
const { spawn, spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const GUARD = '<?php http_response_code(404); exit; ?>\n';

if (spawnSync('php', ['-v']).status !== 0) {
  const need = process.argv.includes('--need-php');
  console.log(`SparkBop counter tests: ${need ? 'PHP is not installed, and these tests need it.' : 'skipped, because PHP is not installed on this machine.'}`);
  process.exit(need ? 1 : 0);
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sparkbop-count-'));
const dataDir = path.join(dir, 'count-data');
fs.copyFileSync(path.join(ROOT, 'count.php'), path.join(dir, 'count.php'));
let port = 0, server = null;

/* what PHP calls today, and some days before it, in the time zone count.php uses */
const php = (code) => String(spawnSync('php', ['-r', code], { cwd: dir }).stdout);
const zone = /SB_TIMEZONE = '([^']+)'/.exec(fs.readFileSync(path.join(ROOT, 'count.php'), 'utf8'))[1];
const dayAgo = (n) => php(`date_default_timezone_set('${zone}'); echo date('Y-m-d', strtotime('-${n} days'));`);
const today = dayAgo(0);

function ask(method, url, body, headers) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: url, method, headers: Object.assign({ 'Content-Type': 'text/plain;charset=UTF-8' }, headers) }, (res) => {
      let text = '';
      res.on('data', (d) => { text += d; });
      res.on('end', () => resolve({ status: res.statusCode, text, headers: res.headers }));
    });
    req.on('error', reject);
    if (body != null) req.write(body);
    req.end();
  });
}
const post = (body, headers) => ask('POST', '/count.php', body, headers);
const get = (url) => ask('GET', url);
const key = () => { const r = spawnSync('php', ['count.php', 'key'], { cwd: dir }); return String(r.stdout).trim(); };
/* Everything counted so far, as count.php reports it: { days: { day: { phrase: n } }, sum: { phrase: n } } */
const totals = async (days) => JSON.parse((await get(`/count.php?key=${key()}&format=json&days=${encodeURIComponent(days || 'all')}`)).text);
/* Start from known totals: { 'YYYY-MM-DD': { phrase: n } }. The key is kept. */
function seed(days) {
  if (fs.existsSync(dataDir)) fs.readdirSync(dataDir).filter((f) => f !== 'key.php').forEach((f) => fs.unlinkSync(path.join(dataDir, f)));
  else fs.mkdirSync(dataDir);
  const months = {};
  Object.entries(days || {}).forEach(([day, counts]) => { (months[day.slice(0, 7)] = months[day.slice(0, 7)] || {})[day] = counts; });
  Object.entries(months).forEach(([month, data]) => fs.writeFileSync(path.join(dataDir, month + '.php'), GUARD + JSON.stringify(data)));
}
const monthFile = () => path.join(dataDir, today.slice(0, 7) + '.php');
const page = async (days) => (await get(`/count.php?key=${key()}${days ? '&days=' + days : ''}`)).text.replace(/<style>.*?<\/style>/, '');
const cells = (html) => (html.match(/<tr>.*?<\/tr>/g) || []).map((row) => (row.match(/<t[hd]>(.*?)<\/t[hd]>/g) || []).map((c) => c.replace(/<[^>]+>/g, '')));

let passed = 0, failed = 0;
const failures = [];
async function test(name, fn) {
  try { await fn(); passed++; } catch (e) { failed++; failures.push({ name, error: e.stack || e.message }); }
}

(async () => {
  // a free port, then PHP's built-in server on it, with a few workers so requests really do overlap
  port = await new Promise((resolve) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); });
  server = spawn('php', ['-S', `127.0.0.1:${port}`, '-t', dir], { stdio: 'ignore', env: Object.assign({}, process.env, { PHP_CLI_SERVER_WORKERS: '4' }) });
  for (let i = 0; i < 100; i++) { try { await get('/count.php'); break; } catch (e) { await new Promise((r) => setTimeout(r, 50)); } }

  await test('Before a key exists, the totals page gives nothing away', async () => {
    for (const url of ['/count.php', '/count.php?key=', '/count.php?key=anything', '/count.php?key[]=x']) {
      const r = await get(url);
      assert.strictEqual(r.status, 404, url); assert.strictEqual(r.text, 'Not found');
    }
    assert(!fs.existsSync(path.join(dataDir, 'key.php')), 'looking does not make a key');
  });

  await test('The deploy script’s check: “ping” answers ok and counts nothing', async () => {
    seed();
    const r = await post('ping');
    assert.strictEqual(r.status, 200); assert.strictEqual(r.text, 'ok');
    assert(!fs.existsSync(monthFile()), 'no totals file was made');
  });

  await test('Every phrase the app sends adds one, on today’s date', async () => {
    seed();
    const phrases = ['visit', 'visit', 'visit', 'first', 'free', 'start:blink', 'start:e_stick', 'finish:blink', 'answer:blink', 'stop:blink:0', 'stop:blink:12', 'win:1', 'win:30'];
    for (const p of phrases) { const r = await post(p); assert.strictEqual(r.status, 204, p); assert.strictEqual(r.text, ''); }
    assert.strictEqual((await post('  visit \n')).status, 204, 'white space around the phrase is ignored');
    const t = await totals();
    assert.deepStrictEqual(Object.keys(t.days), [today]);
    assert.deepStrictEqual(t.sum, { visit: 4, first: 1, free: 1, 'start:blink': 1, 'start:e_stick': 1, 'finish:blink': 1, 'answer:blink': 1, 'stop:blink:0': 1, 'stop:blink:12': 1, 'win:1': 1, 'win:30': 1 });
    // every phrase the app can send is one this file accepts: read them out of the app's own code
    const app = fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8');
    const used = new Set([...app.matchAll(/count(?:Once)?\(['`]([a-z]+)/g)].map((m) => m[1]));
    assert.deepStrictEqual([...used].sort(), ['answer', 'finish', 'first', 'free', 'start', 'stop', 'visit', 'win']);
    for (const word of used) assert.strictEqual((await post(/^(visit|first|free)$/.test(word) ? word : word === 'stop' ? 'stop:blink:1' : word === 'win' ? 'win:5' : word + ':blink')).status, 204, word);
  });

  await test('Anything else is refused and nothing is stored', async () => {
    seed({ [today]: { visit: 1 } });
    const bad = ['', ' ', 'hello', 'visits', 'Visit', 'visit2', 'visit\nfirst', 'visit first', 'start', 'start:', 'start:BLINK', 'start:blink:1', 'start:bl-ink', 'start:' + 'a'.repeat(21),
      'stop:blink', 'stop:blink:', 'stop:blink:123', 'stop:blink:-1', 'win:', 'win:123', 'win:x', 'free:blink', '<script>alert(1)</script>', '../../etc/passwd', 'start:../x', '{"visit":1}', 'x'.repeat(5000), 'visit' + ' '.repeat(80) + 'x'];
    for (const b of bad) assert.strictEqual((await post(b)).status, 400, JSON.stringify(b.slice(0, 30)));
    assert.deepStrictEqual((await totals()).sum, { visit: 1 });
    assert.deepStrictEqual(fs.readdirSync(dataDir).filter((f) => f !== 'key.php'), [today.slice(0, 7) + '.php'], 'and no stray files appear');
    // other ways of asking do not count either
    assert.strictEqual((await ask('PUT', '/count.php', 'visit')).status, 404); assert.strictEqual((await get('/count.php?visit')).status, 404);
    assert.deepStrictEqual((await totals()).sum, { visit: 1 });
  });

  await test('Only the SparkBop page itself can add: another website’s page is turned away', async () => {
    seed();
    assert.strictEqual((await post('visit', { 'Sec-Fetch-Site': 'cross-site' })).status, 403);
    assert.strictEqual((await post('visit', { 'Sec-Fetch-Site': 'same-site' })).status, 403);
    assert.strictEqual((await post('visit', { 'Sec-Fetch-Site': 'none' })).status, 403);
    assert.strictEqual((await post('visit', { 'Sec-Fetch-Site': 'same-origin' })).status, 204);
    assert.deepStrictEqual((await totals()).sum, { visit: 1 });
  });

  await test('The key is made once, on the host’s command line, and opens the totals page', async () => {
    const first = key();
    assert(/^[0-9a-f]{32}$/.test(first), first); assert.strictEqual(key(), first, 'asking again gives the same key');
    assert.strictEqual(fs.readFileSync(path.join(dataDir, 'key.php'), 'utf8'), GUARD + first);
    const usage = spawnSync('php', ['count.php'], { cwd: dir });
    assert.strictEqual(usage.status, 1); assert(/Usage: php count.php key/.test(String(usage.stderr))); assert.strictEqual(String(usage.stdout), '');
    assert.strictEqual(spawnSync('php', ['count.php', 'visit'], { cwd: dir }).status, 1, 'the command line cannot add to the totals');
    for (const wrong of ['', 'nope', first.slice(0, 31), first + '0', first.toUpperCase()]) assert.strictEqual((await get('/count.php?key=' + wrong)).status, 404, wrong);
    const ok = await get('/count.php?key=' + first);
    assert.strictEqual(ok.status, 200); assert(/<h1>SparkBop counts<\/h1>/.test(ok.text));
    assert(/text\/html/.test(ok.headers['content-type']));
  });

  await test('The files that hold the totals and the key cannot be read from the web', async () => {
    seed({ [today]: { visit: 7, 'start:blink': 3 } });
    const k = key();
    for (const f of [today.slice(0, 7) + '.php', 'key.php']) {
      const r = await get('/count-data/' + f);
      assert.strictEqual(r.status, 404, f); assert(!/visit|blink/.test(r.text) && !r.text.includes(k), 'nothing leaks: ' + r.text);
    }
  });

  await test('Answers are never stored by a cache or listed by a search engine', async () => {
    seed();
    for (const r of [await post('visit'), await post('nonsense'), await post('ping'), await get('/count.php'), await get('/count.php?key=' + key()), await get(`/count.php?key=${key()}&format=json`)]) {
      assert(/no-store/.test(r.headers['cache-control']), 'cache-control: ' + r.headers['cache-control']); assert(/noindex/.test(r.headers['x-robots-tag']));
    }
    assert(/<meta name="robots" content="noindex,nofollow">/.test((await get('/count.php?key=' + key())).text));
  });

  await test('Many visitors at the same moment: every one is counted', async () => {
    seed();
    const results = await Promise.all(Array.from({ length: 80 }, (x, i) => post(i % 2 ? 'visit' : 'start:blink')));
    assert(results.every((r) => r.status === 204));
    assert.deepStrictEqual((await totals()).sum, { 'start:blink': 40, visit: 40 });
  });

  await test('A prankster cannot fill the disk: a day holds a limited number of different phrases', async () => {
    const full = {};
    for (let i = 0; i < 500; i++) full['start:m' + i] = 1;
    seed({ [today]: full });
    assert.strictEqual((await post('start:one_more')).status, 204, 'it is not an error, it is simply not kept');
    assert.strictEqual((await post('start:m7')).status, 204);
    const t = (await totals()).sum;
    assert.strictEqual(Object.keys(t).length, 500); assert.strictEqual(t['start:one_more'], undefined); assert.strictEqual(t['start:m7'], 2, 'phrases already there still count');
    assert(fs.statSync(monthFile()).size < 20000);
  });

  await test('A damaged totals file is put to one side, not written over', async () => {
    seed();
    fs.writeFileSync(monthFile(), GUARD + '{"' + today + '":{"visit":41'); // cut off half way
    assert.strictEqual((await post('visit')).status, 204);
    assert.deepStrictEqual((await totals()).sum, { visit: 1 }, 'counting carries on in a fresh file');
    const kept = fs.readdirSync(dataDir).filter((f) => /\.bad\.php$/.test(f));
    assert.strictEqual(kept.length, 1); assert(fs.readFileSync(path.join(dataDir, kept[0]), 'utf8').includes('"visit":41'), 'the old numbers can still be rescued by hand');
    const r = await get('/count-data/' + kept[0]);
    assert.strictEqual(r.status, 404); assert(!/visit/.test(r.text), 'and the copy cannot be read from the web either');
    // a file that lost its first line, or holds something that is not totals, is treated the same way
    seed(); fs.writeFileSync(monthFile(), JSON.stringify({ [today]: { visit: 9 } }));
    assert.strictEqual((await post('first')).status, 204); assert.deepStrictEqual((await totals()).sum, { first: 1 });
    seed(); fs.writeFileSync(monthFile(), GUARD + JSON.stringify({ [today]: 'oops', '2020-01-01': 5 }));
    assert.strictEqual((await post('visit')).status, 204); assert.deepStrictEqual((await totals()).sum, { visit: 1 }, 'days that are not totals are skipped when adding up');
  });

  await test('Totals page: the sums, the mission table and the median are worked out correctly', async () => {
    seed({
      [dayAgo(1)]: { visit: 10, first: 6, free: 2, 'start:blink': 5, 'finish:blink': 3, 'answer:blink': 1, 'stop:blink:2': 2, 'stop:blink:1': 1, 'start:wire': 2, 'win:3': 1, 'win:8': 1 },
      [today]: { visit: 10, first: 2, 'start:blink': 3, 'finish:blink': 3, 'stop:blink:2': 1, 'start:wire': 1, 'finish:wire': 1, 'stop:wire:0': 4, 'answer:e_stick': 2, 'win:5': 2, 'win:30': 1 },
    });
    const html = await page();
    const big = Object.fromEntries((html.match(/<div><b>.*?<\/div>/g) || []).map((d) => { const m = /<b>(.*?)<\/b>(.*?)<\/div>/.exec(d); return [m[2], m[1]]; }));
    assert.deepStrictEqual(big, { Visits: '20', 'First-time visits': '8', 'Missions started': '11', 'Missions finished': '7', 'Finished per visit': '0.35', 'Opened Free build': '2' });
    const rows = cells(html);
    assert.deepStrictEqual(rows[0], ['Mission', 'Started', 'Finished', 'Finish rate', 'Used the answer', 'Left most often at']);
    assert.deepStrictEqual(rows[1], ['blink', '8', '6', '75%', '1', 'step 3 (3 of 4)'], 'the busiest mission comes first; steps are numbered from 1');
    assert.deepStrictEqual(rows[2], ['wire', '3', '1', '33%', '0', 'step 1 (4 of 4)']);
    assert.deepStrictEqual(rows[3], ['e_stick', '0', '0', '', '2', ''], 'no finish rate without a start');
    assert(/Median: <b>5<\/b> minutes, from 5 first-time learners/.test(html), 'minutes 3, 5, 5, 8, 30: the middle one is 5');
    const days = rows.slice(rows.findIndex((r) => r[0] === 'Day'));
    assert.deepStrictEqual(days, [['Day', 'Visits', 'First-time', 'Started', 'Finished'], [today, '10', '2', '4', '4'], [dayAgo(1), '10', '6', '7', '3']], 'newest day first');
    // the same numbers, for a spreadsheet or a chart
    const t = await totals();
    assert.strictEqual(t.sum.visit, 20); assert.strictEqual(t.sum['start:blink'], 8); assert.deepStrictEqual(Object.keys(t.days), [dayAgo(1), today]);
    // the edges of the median
    seed({ [today]: { 'win:30': 3, 'win:2': 1 } }); assert(/Median: <b>30 or more<\/b> minutes, from 4 first-time learners/.test(await page()));
    seed({ [today]: { 'win:7': 1 } }); assert(/Median: <b>7<\/b> minutes, from 1 first-time learner who/.test(await page()));
    seed({ [today]: { 'win:2': 1, 'win:9': 1 } }); assert(/Median: <b>2<\/b> minutes/.test(await page()), 'with an even number, the lower middle one');
  });

  await test('Totals page: last 7 days, last 30 days, or everything', async () => {
    seed({ [today]: { visit: 1 }, [dayAgo(6)]: { visit: 2 }, [dayAgo(7)]: { visit: 4 }, [dayAgo(29)]: { visit: 8 }, [dayAgo(30)]: { visit: 16 }, '2020-01-15': { visit: 32, 'start:blink': 1 } });
    assert.strictEqual((await totals('7')).sum.visit, 3, 'today and the six days before it');
    assert.strictEqual((await totals('30')).sum.visit, 15);
    assert.strictEqual((await totals('all')).sum.visit, 63);
    assert.strictEqual(JSON.parse((await get(`/count.php?key=${key()}&format=json`)).text).sum.visit, 15, '30 days unless asked otherwise');
    for (const odd of ['0', '-5', '9999', 'x', '7.5', ' ', '7 ', 'ALL']) assert.strictEqual((await totals(odd)).sum.visit, 15, `days=${odd} falls back to 30`);
    const html = await page('7');
    assert(/<b>Last 7 days<\/b> · <a href="\?key=[0-9a-f]{32}&amp;days=30">Last 30 days<\/a> · <a href="\?key=[0-9a-f]{32}&amp;days=all">All time<\/a>/.test(html), 'the period shown is marked, the others are links that keep the key');
    assert(/<b>All time<\/b>/.test(await page('all'))); assert(/<b>Last 30 days<\/b>/.test(await page()));
    assert(!(await page('7')).includes('2020-01-15') && (await page('all')).includes('2020-01-15'));
  });

  await test('Totals page: an empty period says so, in plain words', async () => {
    seed();
    const html = await page();
    assert(/No mission has been started in this period\./.test(html)); assert(/No first-time learner has finished a mission in this period\./.test(html)); assert(/Nothing has been counted in this period\./.test(html));
    assert(/<b>0<\/b>Visits/.test(html) && /<b>0<\/b>Finished per visit/.test(html));
    assert(/These are totals\. Nothing here says who anyone is\./.test(html));
    seed({ [today]: { visit: 3 } });
    const some = await page();
    assert(/No mission has been started/.test(some) && !/Nothing has been counted/.test(some));
  });

  await test('What is kept is only a date, a phrase and a number', async () => {
    seed();
    await post('visit', { 'User-Agent': 'SecretBrowser/9', Cookie: 'who=alice', 'X-Forwarded-For': '203.0.113.9', Referer: 'https://example.com/private' });
    const kept = fs.readFileSync(monthFile(), 'utf8');
    assert.strictEqual(kept, GUARD + JSON.stringify({ [today]: { visit: 1 } }));
    const r = await post('visit');
    assert.strictEqual(r.headers['set-cookie'], undefined, 'no cookie is ever set');
  });

  await test('If the host will not let it write, it says so instead of pretending', async () => {
    if (process.getuid && process.getuid() === 0) return; // an administrator can write anywhere, so this cannot be shown when run as one
    seed({ [today]: { visit: 1 } });
    fs.chmodSync(monthFile(), 0o444); fs.chmodSync(dataDir, 0o555);
    try {
      const ping = await post('ping');
      assert.strictEqual(ping.status, 500); assert.strictEqual(ping.text, 'cannot write to count-data');
      assert.strictEqual((await post('visit')).status, 500);
    } finally { fs.chmodSync(dataDir, 0o755); fs.chmodSync(monthFile(), 0o644); }
    assert.deepStrictEqual((await totals()).sum, { visit: 1 });
  });

  server.kill();
  fs.rmSync(dir, { recursive: true, force: true });
  if (failures.length) { console.log('\nFailures:'); failures.forEach((f) => console.log(`\n  ✗ ${f.name}\n    ${String(f.error).split('\n').join('\n    ')}`)); }
  console.log(`\nSparkBop counter tests: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
