#!/usr/bin/env node
/* SparkBop code coverage — zero dependencies (Node's built-in inspector).
   Runs tests/test.js and reports, for every file in js/ that the tests load, how much of the code actually ran.

     node tests/coverage.js            summary table
     node tests/coverage.js --detail   also list the code that never ran
     node tests/coverage.js --min=95   fail (exit 1) if total coverage is below 95 percent

   "Covered" is measured per character of code, the strictest of the usual measures: one branch of an if or ?: that
   never ran counts against the file even when the rest of its line did. Line coverage is shown beside it.

   A line of code whose comment starts "// untestable:" is left out of the count. It marks a safety net that no test
   can reach without breaking the app on purpose. The report says how many such lines each run skipped, so they stay
   visible; keep them rare, and give the reason after the colon. */
'use strict';
const inspector = require('inspector');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const detail = args.includes('--detail');
const min = Number((args.find((a) => a.startsWith('--min=')) || '').slice(6)) || 0;

/* Work out coverage for one script from V8's report.
   runs: one entry for each time the script was loaded (a page that reloads loads it again), each a list of
   functions: [{ functionName, ranges: [{ startOffset, endOffset, count }] }]. Code counts as covered if it ran in any of them.
   Returns numbers and the gaps. */
function measure(src, runs) {
  if (runs.length && !Array.isArray(runs[0])) runs = [runs]; // a single list of functions is fine too
  const count = new Int32Array(src.length).fill(-1);
  const ran = new Map(); // function start -> did it ever run
  runs.forEach((functions) => {
    const one = new Int32Array(src.length).fill(-1), ranges = [];
    functions.forEach((f) => {
      // without block counts the browser only knows whether the function ran at all, which says nothing about its insides
      if (f.isBlockCoverage !== false || f.ranges[0].count === 0) f.ranges.forEach((r) => ranges.push(r));
      const k = f.ranges[0].startOffset + ':' + f.functionName; ran.set(k, ran.get(k) || f.ranges[0].count > 0);
    });
    ranges.sort((a, b) => a.startOffset - b.startOffset || b.endOffset - a.endOffset); // outer ranges first, inner ones on top
    ranges.forEach((r) => { for (let i = r.startOffset; i < r.endOffset && i < src.length; i++) one[i] = r.count; });
    for (let i = 0; i < src.length; i++) if (one[i] > count[i]) count[i] = one[i];
  });
  // which characters are code (not comments, not white space)?
  const code = new Uint8Array(src.length);
  let i = 0, q = null;
  while (i < src.length) {
    const c = src[i], d = src[i + 1];
    if (q) { code[i] = 1; if (c === '\\') { code[i + 1] = 1; i += 2; continue; } if (c === q) q = null; i++; continue; }
    if (c === '/' && d === '/') { while (i < src.length && src[i] !== '\n') i++; continue; }
    if (c === '/' && d === '*') { i = src.indexOf('*/', i + 2); i = i < 0 ? src.length : i + 2; continue; }
    if (c === '"' || c === "'" || c === '`') q = c;
    if (!/\s/.test(c)) code[i] = 1;
    i++;
  }
  // lines marked "// untestable: reason" are not counted
  let skipped = 0, from = 0;
  const skippedSpans = [];
  src.split('\n').forEach((text) => {
    if (/\/\/ untestable:/.test(text)) { skipped++; skippedSpans.push([from, from + text.length]); for (let k = from; k < from + text.length; k++) code[k] = 0; }
    from += text.length + 1;
  });
  let chars = 0, hit = 0, lines = 0, linesHit = 0;
  const gaps = [];
  let line = 1, lineCode = 0, lineHit = 0, gapStart = -1;
  for (i = 0; i <= src.length; i++) {
    const end = i === src.length || src[i] === '\n';
    if (!end && code[i]) {
      chars++; lineCode++;
      if (count[i] !== 0) { hit++; lineHit++; if (gapStart >= 0) { gaps.push([gapStart, i]); gapStart = -1; } }
      else if (gapStart < 0) gapStart = i;
    }
    if (end) {
      if (lineCode) { lines++; if (lineHit) linesHit++; }
      line++; lineCode = 0; lineHit = 0;
    }
  }
  if (gapStart >= 0) gaps.push([gapStart, src.length]);
  const inSkipped = (k) => { const at = Number(k.split(':')[0]); return skippedSpans.some(([a, b]) => at >= a && at < b); };
  const fns = [...ran.entries()].filter(([k]) => !k.startsWith('0:') && !inSkipped(k)); // leave out the file's own top level
  const lineOf = (off) => src.slice(0, off).split('\n').length;
  return {
    chars, hit, lines, linesHit, skipped, fns: fns.length, fnsHit: fns.filter(([, did]) => did).length,
    gaps: gaps.map(([a, b]) => ({ line: lineOf(a), text: src.slice(a, b).replace(/\s+/g, ' ').trim() })).filter((g) => g.text.length > 1),
  };
}
/* Print the table for a set of measured files; returns the total percentage. rows: [{ file, ...measure() }] */
function report(title, rows, detail) {
  const pct = (a, b) => (b ? ((100 * a) / b).toFixed(1) : '100.0').padStart(6) + '%';
  console.log(`\n${title}\n`);
  console.log('file            code     lines   functions');
  let C = 0, H = 0, L = 0, LH = 0, F = 0, FH = 0;
  rows.sort((a, b) => a.file.localeCompare(b.file)).forEach((r) => {
    console.log(r.file.padEnd(13) + pct(r.hit, r.chars) + '  ' + pct(r.linesHit, r.lines) + '  ' + pct(r.fnsHit, r.fns));
    C += r.chars; H += r.hit; L += r.lines; LH += r.linesHit; F += r.fns; FH += r.fnsHit;
  });
  console.log('TOTAL'.padEnd(13) + pct(H, C) + '  ' + pct(LH, L) + '  ' + pct(FH, F));
  const skipped = rows.filter((r) => r.skipped).map((r) => `${r.file} ${r.skipped}`);
  if (skipped.length) console.log(`\nLines marked “untestable” and left out: ${skipped.join(', ')}`);
  if (detail) rows.forEach((r) => { if (r.gaps.length) { console.log(`\n${r.file}: code that never ran`); r.gaps.forEach((g) => console.log(`  line ${g.line}: ${g.text.length > 150 ? g.text.slice(0, 150) + ' …' : g.text}`)); } });
  return C ? (100 * H) / C : 100;
}
module.exports = { measure, report };

if (require.main === module) {
  const session = new inspector.Session();
  session.connect();
  const post = (m, p) => new Promise((res, rej) => session.post(m, p, (e, r) => (e ? rej(e) : res(r))));
  (async () => {
    await post('Profiler.enable');
    await post('Profiler.startPreciseCoverage', { callCount: true, detailed: true });
    await require('./test.js');
    const { result } = await post('Profiler.takePreciseCoverage');
    const jsDir = path.join(ROOT, 'js') + path.sep;
    const local = (u) => (u.startsWith('file://') ? require('url').fileURLToPath(u) : u);
    const rows = result.map((s) => Object.assign(s, { url: local(s.url) })).filter((s) => s.url.startsWith(jsDir))
      .map((s) => Object.assign({ file: s.url.slice(jsDir.length) }, measure(fs.readFileSync(s.url, 'utf8'), s.functions)));
    const total = report('Coverage of js/ by tests/test.js', rows, false);
    const loaded = new Set(rows.map((r) => r.file));
    const notLoaded = fs.readdirSync(jsDir).filter((f) => f.endsWith('.js') && !loaded.has(f));
    if (notLoaded.length) console.log(`\nNot loaded by tests/test.js: ${notLoaded.join(', ')} (the interface; tests/ui.test.js covers it in a real browser)`);
    if (detail) rows.forEach((r) => { if (r.gaps.length) { console.log(`\n${r.file}: code that never ran`); r.gaps.forEach((g) => console.log(`  line ${g.line}: ${g.text.length > 150 ? g.text.slice(0, 150) + ' …' : g.text}`)); } });
    if (min && total < min) { console.error(`\nCoverage ${total.toFixed(1)}% is below the required ${min}%.`); process.exitCode = 1; }
  })();
}
