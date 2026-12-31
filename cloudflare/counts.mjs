/* SparkBop anonymous counts on Cloudflare: the same job as count.php, done by a Worker (see worker.mjs).

   The app sends one short phrase at a time, such as "visit" or "finish:blink" (see "anonymous counts" in
   js/app.js). This adds one to that phrase's total for the day and keeps nothing else: no IP address, no
   cookie, no id, no time of day. Request logging is switched off in wrangler.jsonc for the same reason.

     POST /count.php            the phrase as the body     adds one
     GET  /count.php?key=...                                the totals page (&days=7, &days=all, &format=json)

   It keeps the address count.php, so the app is the same on every host. The totals live in a small database
   (Cloudflare D1), one row for each day and phrase. The key for the totals page is a secret named TOTALS_KEY,
   set once in the Cloudflare dashboard; until it is set the totals page answers "Not found".

   Every other address on the site is a plain file that Cloudflare serves without running this at all
   (.assetsignore lists which files those are).

   The code lives here, and worker.mjs only hands requests to it, because Cloudflare allows the file it
   starts from to share nothing but the Worker itself. */

export const TIMEZONE = 'America/Chicago'; // a day in the totals starts at midnight here
export const MAX_PHRASES_A_DAY = 500;      // far more than the app can send; it only stops a prankster filling the database
export const KEY_AT_LEAST = 16;            // a shorter key could be guessed, so it is treated as no key at all
const PHRASE = /^(visit|first|free|win:\d{1,2}|(start|finish|answer):[a-z0-9_]{1,20}|stop:[a-z0-9_]{1,20}:\d{1,2})$/;

export const TABLE = 'CREATE TABLE IF NOT EXISTS counts (day TEXT NOT NULL, what TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, what))';
/* One statement, so two visitors at the same moment cannot lose a count: a phrase already there today goes up
   by one; a new phrase is added only while the day holds fewer than the limit. */
const ADD = 'INSERT INTO counts (day, what, n) SELECT ?1, ?2, 1'
  + ' WHERE EXISTS (SELECT 1 FROM counts WHERE day = ?1 AND what = ?2)'
  + ` OR (SELECT COUNT(*) FROM counts WHERE day = ?1) < ${MAX_PHRASES_A_DAY}`
  + ' ON CONFLICT (day, what) DO UPDATE SET n = n + 1';

const ALWAYS = { 'Cache-Control': 'no-store, max-age=0', 'X-Robots-Tag': 'noindex, nofollow' };
const TEXT = 'text/plain; charset=utf-8';

function answer(status, body, type) {
  const headers = new Headers(ALWAYS);
  if (type) headers.set('Content-Type', type);
  return new Response(body === undefined ? null : body, { status, headers });
}

/* The date in SparkBop's time zone, as YYYY-MM-DD, `back` days before `now`. */
export function dayOf(now, back) {
  const part = {};
  new Intl.DateTimeFormat('en-US', { timeZone: TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(now).forEach((p) => { part[p.type] = p.value; });
  const day = new Date(Date.UTC(Number(part.year), Number(part.month) - 1, Number(part.day) - (back || 0)));
  return day.toISOString().slice(0, 10);
}

/* The start of what was sent, and no more: the longest real phrase is half of `most`. */
async function firstBytes(request, most) {
  if (!request.body) return new Uint8Array(0);
  const reader = request.body.getReader();
  const got = new Uint8Array(most);
  let size = 0;
  while (size < most) {
    const { done, value } = await reader.read();
    if (done) break;
    const room = Math.min(value.length, most - size);
    got.set(value.subarray(0, room), size);
    size += room;
  }
  if (size >= most) reader.cancel().catch(() => {}); // anything longer is not ours; stop listening
  return got.subarray(0, size);
}

/* A database made a moment ago has no table yet: make it and try once more. */
async function withTable(db, work) {
  try {
    return await work();
  } catch (e) {
    if (!/no such table/i.test(String(e && e.message))) throw e;
    await db.prepare(TABLE).run();
    return work();
  }
}

async function sameText(a, b) { // takes the same time whether the first letter is wrong or the last
  const hash = async (text) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
  const [x, y] = await Promise.all([hash(a), hash(b)]);
  let differ = 0;
  for (let i = 0; i < x.length; i++) differ |= x[i] ^ y[i];
  return differ === 0;
}

async function add(request, env, now) {
  const sent = await firstBytes(request, 65);
  const what = sent.length > 64 ? '' : new TextDecoder().decode(sent).replace(/^[ \t\n\r\0\x0B]+|[ \t\n\r\0\x0B]+$/g, '');
  if (what === 'ping') { // a check that the counter works; it adds nothing
    try {
      await withTable(env.DB, () => env.DB.prepare('SELECT COUNT(*) AS n FROM counts WHERE day = ?1').bind(dayOf(now)).first());
      return answer(200, 'ok', TEXT);
    } catch (e) {
      return answer(500, 'cannot reach the database', TEXT);
    }
  }
  const site = request.headers.get('Sec-Fetch-Site') || '';
  if (site !== '' && site !== 'same-origin') return answer(403, undefined, TEXT); // a browser on some other website
  if (!PHRASE.test(what)) return answer(400, undefined, TEXT);
  try {
    await withTable(env.DB, () => env.DB.prepare(ADD).bind(dayOf(now), what).run());
    return answer(204);
  } catch (e) {
    return answer(500, undefined, TEXT);
  }
}

/* Every day's totals from `days` ago until today (0 = everything), oldest first: day => { phrase: how many }. */
async function totals(env, days, now) {
  const from = days ? dayOf(now, days - 1) : '';
  const rows = await withTable(env.DB, () => env.DB.prepare('SELECT day, what, n FROM counts WHERE day >= ?1 ORDER BY day, rowid').bind(from).all());
  const byDay = {};
  for (const row of rows.results) (byDay[row.day] = byDay[row.day] || {})[row.what] = row.n;
  return byDay;
}

const h = (text) => String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' }[c]));

function page(byDay, sum, days, key) {
  // gather what belongs to each mission, and the minutes to a first finished mission
  const missions = new Map();
  const minutes = new Map();
  for (const [what, n] of Object.entries(sum)) {
    const bits = what.split(':');
    if (bits[0] === 'win') {
      minutes.set(Number(bits[1]), n);
    } else if (bits.length > 1) {
      if (!missions.has(bits[1])) missions.set(bits[1], { start: 0, finish: 0, answer: 0, stop: new Map() });
      const m = missions.get(bits[1]);
      if (bits[0] === 'stop') m.stop.set(Number(bits[2]), n);
      else m[bits[0]] = n;
    }
  }
  const list = [...missions].sort((a, b) => b[1].start - a[1].start);
  const started = list.reduce((all, [, m]) => all + m.start, 0);
  const finished = list.reduce((all, [, m]) => all + m.finish, 0);
  const visits = sum.visit || 0;
  const byMinute = [...minutes].sort((a, b) => a[0] - b[0]);
  const learners = byMinute.reduce((all, [, n]) => all + n, 0);
  let median = null;
  let seen = 0;
  for (const [minute, n] of byMinute) {
    seen += n;
    if (median === null && seen * 2 >= learners) median = minute;
  }

  const link = (label, value) => (String(days || 'all') === String(value)
    ? `<b>${label}</b>`
    : `<a href="?key=${h(encodeURIComponent(key))}&amp;days=${value}">${label}</a>`);
  const pct = (part, whole) => (whole ? Math.round((100 * part) / whole) + '%' : '');
  const out = ['<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="robots" content="noindex,nofollow">',
    '<meta name="viewport" content="width=device-width,initial-scale=1"><title>SparkBop counts</title><style>',
    'body{font:15px/1.45 system-ui,sans-serif;margin:24px auto;max-width:860px;padding:0 16px;color:#14202b}',
    'h1{font-size:22px;margin:0 0 4px}h2{font-size:16px;margin:28px 0 8px}p{margin:4px 0;color:#51606e}',
    'table{border-collapse:collapse;width:100%}th,td{text-align:right;padding:5px 10px;border-bottom:1px solid #dde3e8}',
    'th:first-child,td:first-child{text-align:left}th{font-weight:600;color:#51606e;font-size:13px}',
    '.big{display:flex;flex-wrap:wrap;gap:10px}.big div{flex:1 1 130px;background:#f2f5f7;border-radius:10px;padding:10px 12px}',
    '.big b{display:block;font-size:24px}a{color:#0b6bcb}</style></head><body>'];
  out.push('<h1>SparkBop counts</h1><p>', link('Last 7 days', 7), ' · ', link('Last 30 days', 30), ' · ', link('All time', 'all'),
    '</p><p>These are totals. Nothing here says who anyone is. A day starts at midnight, ', h(TIMEZONE), ' time.</p>');

  out.push('<h2>At a glance</h2><div class="big">');
  for (const [label, value] of [
    ['Visits', visits],
    ['First-time visits', sum.first || 0],
    ['Missions started', started],
    ['Missions finished', finished],
    ['Finished per visit', visits ? (finished / visits).toFixed(2) : '0'],
    ['Opened Free build', sum.free || 0],
  ]) out.push('<div><b>', h(value), '</b>', h(label), '</div>');
  out.push('</div>');

  out.push('<h2>Missions</h2>');
  if (list.length) {
    out.push('<table><tr><th>Mission</th><th>Started</th><th>Finished</th><th>Finish rate</th><th>Used the answer</th><th>Left most often at</th></tr>');
    for (const [id, m] of list) {
      const stops = [...m.stop].sort((a, b) => b[1] - a[1]);
      const left = stops.length ? `step ${stops[0][0] + 1} (${stops[0][1]} of ${stops.reduce((all, s) => all + s[1], 0)})` : '';
      out.push('<tr><td>', h(id), '</td><td>', m.start, '</td><td>', m.finish, '</td><td>', pct(m.finish, m.start),
        '</td><td>', m.answer, '</td><td>', left, '</td></tr>');
    }
    out.push('</table><p>A mission counts as started once its first step is ticked. Step 1 is plugging in the power.</p>');
  } else {
    out.push('<p>No mission has been started in this period.</p>');
  }

  out.push('<h2>Minutes to a first finished mission</h2>');
  if (learners) {
    out.push('<p>Median: <b>', median >= 30 ? '30 or more' : median, '</b> minutes, from ', learners, ' first-time ', learners === 1 ? 'learner' : 'learners',
      ' who finished a mission on their first visit.</p>');
  } else {
    out.push('<p>No first-time learner has finished a mission in this period.</p>');
  }

  out.push('<h2>Day by day</h2>');
  const dayList = Object.keys(byDay).reverse();
  if (dayList.length) {
    out.push('<table><tr><th>Day</th><th>Visits</th><th>First-time</th><th>Started</th><th>Finished</th></tr>');
    for (const day of dayList) {
      let s = 0;
      let f = 0;
      for (const [what, n] of Object.entries(byDay[day])) {
        if (what.startsWith('start:')) s += n;
        else if (what.startsWith('finish:')) f += n;
      }
      out.push('<tr><td>', h(day), '</td><td>', byDay[day].visit || 0, '</td><td>', byDay[day].first || 0, '</td><td>', s, '</td><td>', f, '</td></tr>');
    }
    out.push('</table>');
  } else {
    out.push('<p>Nothing has been counted in this period.</p>');
  }
  out.push('</body></html>');
  return out.join('');
}

async function show(url, env, now) {
  const key = typeof env.TOTALS_KEY === 'string' ? env.TOTALS_KEY.trim() : '';
  const given = url.searchParams.get('key') || '';
  // no key, or the wrong one: say nothing about what is here
  if (key.length < KEY_AT_LEAST || !(await sameText(key, given))) return answer(404, 'Not found', TEXT);
  const asked = url.searchParams.get('days');
  const days = asked === 'all' ? 0 : asked === '7' ? 7 : 30;
  let byDay;
  try {
    byDay = await totals(env, days, now);
  } catch (e) {
    return answer(500, 'cannot reach the database', TEXT);
  }
  const sum = {};
  for (const counts of Object.values(byDay)) for (const [what, n] of Object.entries(counts)) sum[what] = (sum[what] || 0) + n;
  if (url.searchParams.get('format') === 'json') return answer(200, JSON.stringify({ days: byDay, sum }), 'application/json; charset=utf-8');
  return answer(200, page(byDay, sum, days, key), 'text/html; charset=utf-8');
}

export async function handle(request, env, now) {
  const url = new URL(request.url);
  if (url.pathname !== '/count.php') return new Response('Not found', { status: 404, headers: { 'Content-Type': TEXT } });
  const when = now || new Date();
  return request.method === 'POST' ? add(request, env, when) : show(url, env, when);
}
