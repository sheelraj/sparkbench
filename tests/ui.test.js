#!/usr/bin/env node
/* SparkBop browser tests — the user interface (js/app.js), driven in a real browser with Playwright.

     npm install                       once, to get Playwright (and: npx playwright install chromium)
     node tests/ui.test.js             run the tests, in Chromium (the engine of Chrome and Edge)
     node tests/ui.test.js --browser=firefox   or --browser=webkit, the engine of Safari
                                       (once: npx playwright install firefox webkit)
     node tests/ui.test.js --coverage  also report how much of js/ the tests ran  (--detail lists what never ran)
     node tests/ui.test.js --min=95    fail if coverage of js/app.js is below 95 percent
     node tests/ui.test.js --only=wire run only the tests whose name contains "wire"

   tests/test.js checks the logic with no browser. This file checks what a child actually does: clicking,
   dragging, typing, running, reloading. */
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const assert = require('assert');
const { measure, report } = require('./coverage.js');

let playwright;
try { playwright = require('playwright'); }
catch (e) { console.error('Playwright is not installed. Run: npm install && npx playwright install chromium'); process.exit(2); }

const ROOT = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const flag = (name) => (args.find((a) => a.startsWith(`--${name}=`)) || '').slice(name.length + 3);
const wantCoverage = args.includes('--coverage') || args.includes('--detail') || !!flag('min');
const only = flag('only').toLowerCase();
const engine = flag('browser') || 'chromium';
if (!['chromium', 'firefox', 'webkit'].includes(engine)) { console.error(`Unknown browser "${engine}". Use --browser=chromium, firefox or webkit.`); process.exit(2); }
// Only Chromium can report which lines of the app ran, so the coverage check stays there; the other two just run the tests.
if (wantCoverage && engine !== 'chromium') { console.error('Coverage is measured in Chromium only. Leave out --coverage, --detail and --min with --browser=' + engine + '.'); process.exit(2); }

/* ---- a tiny web server for the site, so the page loads the way it does on the real host ---- */
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };
const told = []; // every phrase the app has sent to count.php, the anonymous counter
const server = http.createServer((req, res) => {
  const rel = decodeURIComponent(req.url.split('?')[0]), file = path.join(ROOT, rel === '/' ? 'index.html' : rel);
  if (req.method === 'POST') { // the real host adds one to a total; here we just note what was sent
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => { told.push(rel === '/count.php' ? body : `${rel} <- ${body}`); res.writeHead(204); res.end(); });
    return;
  }
  if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end('not found'); return; }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
  let body = fs.readFileSync(file);
  // Give the scripts a new address on every page load. The browser then compiles them afresh, which is what lets it
  // count exactly which lines ran; a script it remembers from the last load is only counted function by function.
  if (rel === '/' || rel === '/index.html') body = String(body).replace(/(src="js\/[^"?]+)\?/g, `$1?load=${++loads}&`);
  res.end(body);
});
let loads = 0;

let passed = 0, failed = 0;
const failures = [], problems = []; // problems: errors the page itself reported
let page, base, context, cdp = null;
/* Coverage is kept by the browser only while a page is open, so it is collected before every page load. */
const coverage = {}; // file -> one list of functions for each time the file was loaded
async function snap() {
  if (!cdp) return;
  const { result } = await cdp.send('Profiler.takePreciseCoverage');
  result.forEach((s) => { if (s.url.startsWith(base + '/js/')) { const f = s.url.slice(base.length + 4).split('?')[0]; (coverage[f] = coverage[f] || []).push(s.functions); } });
}

async function test(name, fn) {
  if (only && !name.toLowerCase().includes(only)) return;
  const before = problems.length;
  try {
    await fn();
    assert.deepStrictEqual(problems.slice(before), [], 'the page reported errors');
    passed++;
  } catch (e) {
    failed++;
    failures.push({ name, error: e.stack || e.message });
  }
}

/* ---- helpers ---- */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ev = (fn, arg) => page.evaluate(fn, arg);
/* Open the app with nothing saved, or with a given saved state (the object the app keeps in the browser). */
async function open(saved, rawText) {
  if (page.url().startsWith(base)) {
    // the app saves as the page closes; stop that so the next page starts from exactly what we set here
    await ev(([s, raw]) => { localStorage.clear(); if (raw != null) localStorage.setItem('sparkbench.v1', raw); else if (s) localStorage.setItem('sparkbench.v1', JSON.stringify(s)); Storage.prototype.setItem = () => {}; }, [saved || null, rawText == null ? null : rawText]);
  } else {
    await page.goto(base + '/tests/blank.txt').catch(() => {});
    await page.goto(base);
    return open(saved, rawText);
  }
  await snap();
  await page.goto(base);
  await page.waitForFunction(() => window.SB && window.SB.app && document.querySelector('#bench').childElementCount > 0);
}
/* Reload the page the way a person would: the app gets its chance to save first. */
async function reload() {
  await snap();
  await page.reload();
  await page.waitForFunction(() => window.SB && window.SB.app && document.querySelector('#bench').childElementCount > 0);
}
const frame = () => ev(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))); // let the bench redraw
const store = () => ev(() => JSON.parse(JSON.stringify(SB.app.store())));
const ws = () => ev(() => JSON.parse(JSON.stringify(SB.app.ws())));
const wires = async () => (await ws()).bench.wires;
const parts = async () => (await ws()).bench.parts;
const text = (sel) => frame().then(() => ev((s) => { const el = document.querySelector(s); return el ? el.textContent : null; }, sel));
const hidden = (sel) => frame().then(() => ev((s) => { const el = document.querySelector(s); return !el || el.hidden || getComputedStyle(el).display === 'none'; }, sel));
const count = (sel) => frame().then(() => ev((s) => document.querySelectorAll(s).length, sel)); // the bench redraws on the next frame, so look after it
const outText = () => ev(() => [...document.querySelectorAll('#out > div')].map((d) => d.textContent));
const steps = () => ev(() => [...document.querySelectorAll('#panel .step')].map((e) => e.classList.contains('done')));
const needs = () => ev(() => [...document.querySelectorAll('#panel .step .need')].filter((e) => !e.hidden).map((e) => e.textContent));
const blocks = () => ev(() => SB.flat(SB.app.ws().program).map((b) => b.type));
/* The middle of an element on screen. The bench is redrawn often, so always measure just before using it. */
async function mid(sel, nth) {
  for (let i = 0; i < 20; i++) {
    const r = await ev(([s, n]) => { const el = document.querySelectorAll(s)[n || 0]; if (!el) return null; if (el instanceof HTMLElement) el.scrollIntoView({ block: 'nearest' }); const b = el.getBoundingClientRect(); return b.width || b.height ? { x: b.left + b.width / 2, y: b.top + b.height / 2 } : null; }, [sel, nth || 0]);
    if (r) return r;
    await sleep(50);
  }
  throw new Error('not on screen: ' + sel);
}
async function click(sel, nth) { await frame(); const p = await mid(sel, nth); await page.mouse.click(p.x, p.y); await frame(); }
async function drag(from, to, opt) {
  opt = opt || {};
  await frame();
  const a = typeof from === 'string' ? await mid(from) : from;
  await page.mouse.move(a.x, a.y); await page.mouse.down();
  const b = typeof to === 'string' ? await mid(to) : to;
  await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 3 });
  await page.mouse.move(b.x, b.y, { steps: opt.steps || 4 });
  if (opt.hold) await opt.hold();
  await page.mouse.up(); await frame();
}
/* where a point of the mat (in its own 760 x 640 units) is on screen */
const matPoint = (vx, vy) => ev(([x, y]) => { const m = document.querySelector('#bench').getScreenCTM(); return { x: x * m.a + m.e, y: y * m.d + m.f }; }, [vx, vy]);
const TERM = (part, term) => `[data-act="term"][data-part="${part}"][data-term="${term}"]`;
const PIN = (pin) => `[data-act="pin"][data-pin="${pin}"]`;
const PART = (id) => `[data-act="part"][data-part="${id}"]`;
const wire = async (a, b) => { await click(a); await click(b); };
const plugIn = async () => { if (!(await ws()).power || !(await ws()).power.usb) await click('[data-act="power"][data-k="usb"]'); };
/* a point that is really on wire number i (the middle of its box may not be) */
const onWire = (i) => ev((n) => { const p = document.querySelector(`[data-act="wire"][data-i="${n}"] .w-in`), at = p.getPointAtLength(p.getTotalLength() * 0.5), m = p.getScreenCTM(); return { x: at.x * m.a + m.e, y: at.y * m.d + m.f }; }, i);
const freeBuild = async (board) => { if (board) await page.selectOption('#boardSel', board); await page.click('#modeFree'); await frame(); };
/* put parts on the free bench and return their ids, in order */
async function add(...types) {
  const ids = [];
  for (const t of types) {
    const [type, color] = t.split(':');
    await page.click(`#panel [data-add="${type}"]${color ? `[data-color="${color}"]` : ''}`);
    ids.push((await parts()).slice(-1)[0].id);
  }
  await frame();
  return ids;
}
const setProgram = (make) => ev(make).then(() => page.click('#modeMission')).then(() => page.click('#modeFree')).then(frame); // re-enter the mode so everything redraws
const SB_parse = (code) => ev((c) => SB.parsePy(c).ok, code);
const until = (fn, arg, ms) => page.waitForFunction(fn, arg, { timeout: ms || 5000 });
/* Reading the clipboard back needs a permission that only Chromium can be given. In the other browsers the tests
   catch what the app hands to the clipboard instead: call catchCopy() before the click, copiedText() after it. */
const catchCopy = () => (engine === 'chromium' ? null : ev(() => { window.copied = null; Object.defineProperty(navigator, 'clipboard', { value: { writeText: (t) => { window.copied = t; return Promise.resolve(); } }, configurable: true }); }));
const copiedText = () => ev(() => (window.copied != null ? window.copied : navigator.clipboard.readText()));

(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
  const browser = await playwright[engine].launch();
  context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  if (engine === 'chromium') await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base });
  page = await context.newPage();
  // the tests never leave this machine: web fonts and anything else off-site are skipped
  await page.route('**/*', (route) => (route.request().url().startsWith(base) ? route.continue() : route.abort()));
  page.on('pageerror', (e) => problems.push('page error: ' + e.message));
  page.on('console', async (m) => {
    if (m.type() !== 'error' || /Failed to load resource/.test(m.text())) return;
    let said = m.text();
    // Firefox describes a logged error as just "Error", so ask the page what the error actually says
    if (said === 'Error') said = (await Promise.all(m.args().map((a) => a.evaluate((v) => (v && v.message ? 'Error: ' + v.message : String(v))).catch(() => 'Error')))).join(' ');
    problems.push('console error: ' + said);
  });
  if (wantCoverage) {
    cdp = await context.newCDPSession(page);
    await cdp.send('Profiler.enable');
    await cdp.send('Profiler.startPreciseCoverage', { callCount: true, detailed: true });
  }

  /* ---- 1. Starting up ---- */
  await test('The page loads with the first mission, no errors, and everything in its place', async () => {
    await open();
    assert.strictEqual(await page.title(), 'SparkBop');
    const s = await store();
    assert.strictEqual(s.mode, 'mission'); assert.strictEqual(s.mi, 0); assert.strictEqual(s.board, 'uno'); assert.strictEqual(s.editor, 'blocks');
    assert.strictEqual(await text('#panel h2'), 'Hello, blink');
    assert.deepStrictEqual(await steps(), [false, false, false, false]);
    assert(/The board has no power/.test(await text('#benchHint')));
    assert.strictEqual(await page.inputValue('#boardSel'), 'uno');
    assert.strictEqual(await page.getAttribute('#bench', 'aria-label'), 'Workbench with UNO-style board and parts');
    assert(await count('#palette .pal-item') > 10); assert.strictEqual(await count('#palette .pal-item[data-type="rgb"]'), 0, 'the UNO has no built-in RGB light block');
    assert(await count('[data-act="pin"]') >= 20);
    assert(await hidden('#tidyBtn'), 'Tidy is hidden until there is a wire'); assert(await hidden('#tourCard')); assert(await hidden('#guide')); assert(await hidden('#out'));
    assert(/Drag blocks into your program/.test(await text('#py')));
    assert.strictEqual(await text('#runBtn'), 'Run');
    // every button and form control can be named by a screen reader
    const unnamed = await ev(() => [...document.querySelectorAll('button, select, input, textarea')].filter((el) => !(el.textContent.trim() || el.getAttribute('aria-label') || el.title || (el.labels && el.labels.length))).map((el) => el.outerHTML.slice(0, 80)));
    assert.deepStrictEqual(unnamed, []);
  });

  /* ---- 2. Power ---- */
  await test('Power: plugging in ticks the first step, and pulling the plug stops a running program', async () => {
    await open();
    await click('[data-act="power"][data-k="usb"]');
    assert.deepStrictEqual((await ws()).power, { usb: true, batt: false }); assert.deepStrictEqual(await steps(), [true, false, false, false]);
    assert(!/no power/.test(await text('#benchHint')));
    await click('[data-act="power"][data-k="batt"]'); await click('[data-act="power"][data-k="usb"]');
    assert.deepStrictEqual((await ws()).power, { usb: false, batt: true }); assert.deepStrictEqual(await steps(), [true, false, false, false], 'a battery powers the board too');
    await page.click('#panel [data-do="answer"]'); await page.click('#runBtn');
    assert.strictEqual(await text('#runBtn'), 'Stop');
    await click('[data-act="power"][data-k="usb"]');
    assert.strictEqual(await text('#runBtn'), 'Run', 'the program stopped');
    assert((await outText()).some((t) => /lost power/.test(t))); assert(!(await hidden('#out')), 'the Output tab opens to say why');
  });

  /* ---- 3. Wiring ---- */
  await test('Wiring by clicking: leg then pin, pin then leg, leg then leg, and changing your mind', async () => {
    await open(); await freeBuild();
    const [a, b] = await add('led:red', 'led:green');
    await click(TERM(a, 'a'));
    assert(/Now click a pin on the board, or a leg on another part/.test(await text('#benchHint')) || /no power/.test(await text('#benchHint')));
    assert.strictEqual(await count('.term.pend'), 1); assert(await ev(() => document.querySelector('#bench').classList.contains('arm-pins')));
    await click(PIN('D8'));
    assert.deepStrictEqual(await wires(), [{ part: a, term: 'a', pin: 'D8' }]); assert.strictEqual(await count('.term.pend'), 0);
    assert(!(await hidden('#tidyBtn')), 'Tidy appears once there is a wire');
    await plugIn(); await frame();
    await click(PIN('GND1'));
    assert(/Now click a leg on a part/.test(await text('#benchHint'))); assert.strictEqual(await count('.pinhit.pend'), 1);
    await click(PIN('D9')); assert.strictEqual(await count('.pinhit.pend'), 1, 'clicking another pin just moves the start');
    await click(TERM(a, 'k'));
    assert.deepStrictEqual((await wires())[1], { part: a, term: 'k', pin: 'D9' });
    await wire(TERM(a, 'k'), PIN('GND1'));
    assert.deepStrictEqual(await wires(), [{ part: a, term: 'a', pin: 'D8' }, { part: a, term: 'k', pin: 'GND1' }], 'a leg has one wire to the board: the new one replaces the old');
    await wire(TERM(b, 'k'), TERM(a, 'k'));
    assert.deepStrictEqual((await wires())[2], { part: b, term: 'k', to: { part: a, term: 'k' } });
    await wire(TERM(a, 'k'), TERM(b, 'k'));
    assert.strictEqual((await wires()).length, 3, 'the same two legs are not joined twice');
    await click(TERM(b, 'a')); await click(TERM(b, 'a'));
    assert.strictEqual((await wires()).length, 3, 'a leg cannot be wired to itself'); assert.strictEqual(await count('.term.pend'), 1);
    const mat = await mid('#bench'); await page.mouse.click(mat.x + 300, mat.y + 250); await frame();
    assert.strictEqual(await count('.term.pend'), 0, 'clicking the empty mat lets go of the wire');
    // both ends of a wire share its colour
    const colours = await ev(([x, y]) => [x, y].map((id) => document.querySelector(`[data-act="term"][data-part="${id}"][data-term="k"] .dot, [data-act="term"][data-part="${id}"][data-term="k"] circle:last-child`).getAttribute('style')), [a, b]);
    assert.strictEqual(colours[0], colours[1]); assert(/fill:/.test(colours[0]));
    await frame(); const w = await onWire(2); await page.mouse.click(w.x, w.y); await frame();
    assert.strictEqual((await wires()).length, 2, 'clicking a wire removes it');
  });

  await test('Wiring by dragging: from a leg to a pin, and letting go over nothing', async () => {
    await open(); await freeBuild(); await plugIn();
    const [a] = await add('led:red');
    await drag(TERM(a, 'a'), PIN('D8'), { hold: async () => { await frame(); assert.strictEqual(await count('#bench .rubber'), 1, 'a line follows the pointer'); } });
    assert.deepStrictEqual(await wires(), [{ part: a, term: 'a', pin: 'D8' }]);
    await drag(PIN('GND1'), TERM(a, 'k'));
    assert.strictEqual((await wires()).length, 2, 'dragging works from the pin end too');
    const from = await mid(TERM(a, 'k'));
    await drag(TERM(a, 'k'), { x: from.x + 150, y: from.y + 120 });
    assert.strictEqual((await wires()).length, 2); assert.strictEqual(await count('.term.pend'), 0, 'letting go over the mat drops the wire');
    await drag(TERM(a, 'k'), { x: from.x + 3, y: from.y + 2 });
    assert.strictEqual(await count('.term.pend'), 1, 'a tiny wobble still counts as a click');
  });

  /* ---- 4. Parts on the free bench ---- */
  await test('Parts: add, move, press, slide, read about and remove', async () => {
    await open(); await freeBuild(); await plugIn();
    assert(/Add parts from the drawer below/.test(await text('#benchHint')), await text('#benchHint'));
    const [led, btn, knob, dht, joy] = await add('led:blue', 'button', 'knob', 'dht', 'joystick');
    const ps = await parts();
    assert.strictEqual(ps[0].color, 'blue'); const hit = await ev(() => { const ps = SB.app.ws().bench.parts, box = (p) => ({ l: p.x, r: p.x + SB.PARTS[p.type].w, t: p.y, b: p.y + SB.PARTS[p.type].h }); return ps.some((p, i) => ps.some((q, j) => { const a = box(p), b = box(q); return i < j && a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b; })); });
    assert.strictEqual(hit, false, 'new parts do not land on top of each other');
    // move, and stay on the mat
    await drag(await mid(PART(led) + ' > rect'), { x: 2, y: 60 });
    assert.deepStrictEqual([(await parts())[0].x, (await parts())[0].y], [4, 16], 'a part cannot leave the mat');
    const start = await mid(PART(led) + ' > rect');
    await drag(start, { x: start.x + 20, y: start.y + 190 });
    const moved = (await parts())[0]; assert(moved.x > 10 && moved.y > 100, `the part followed the pointer, now at ${moved.x},${moved.y}`);
    // hold the button
    const b = await mid(`.pressable[data-part="${btn}"]`);
    await page.mouse.move(b.x, b.y); await page.mouse.down(); await frame();
    assert.strictEqual((await parts())[1].input.pressed, true);
    await page.mouse.up(); await frame();
    assert.strictEqual((await parts())[1].input.pressed, false);
    // sliders: the knob, and the sensor's two readings
    const k = await ev((id) => { const r = document.querySelector(`[data-act="slider"][data-part="${id}"]`).getBoundingClientRect(); return { l: r.left, r: r.right, y: r.top + r.height / 2 }; }, knob);
    await page.mouse.click(k.r - 1, k.y); await frame(); assert.strictEqual((await parts())[2].input.value, 100);
    await drag({ x: k.r - 2, y: k.y }, { x: k.l - 30, y: k.y }); assert.strictEqual((await parts())[2].input.value, 0);
    await click(`[data-act="slider"][data-part="${dht}"][data-key="hum"]`);
    const d = (await parts())[3].input; assert(d.hum > 30 && d.hum < 70 && d.temp === 22, 'each slider changes its own reading');
    // the joystick follows the pointer and springs back
    const pad = await mid(`[data-act="pad"][data-part="${joy}"]`);
    await page.mouse.move(pad.x, pad.y); await page.mouse.down(); await page.mouse.move(pad.x + 80, pad.y - 80, { steps: 4 }); await frame();
    const j = (await parts())[4].input; assert(j.x > 80 && j.y > 80 && j.x <= 100, `stick pushed up and right, got ${j.x},${j.y}`);
    await page.mouse.move(pad.x - 3, pad.y + 2, { steps: 2 }); await frame();
    const near = (await parts())[4].input; assert(near.x < 50 && near.x > 30, 'small movements are followed exactly');
    await page.mouse.up(); await frame();
    assert.deepStrictEqual([(await parts())[4].input.x, (await parts())[4].input.y], [50, 50]);
    await page.mouse.move(pad.x, pad.y); await page.mouse.down(); await frame(); await page.mouse.up();
    // the i card
    await click(`[data-act="partinfo"][data-part="${knob}"]`);
    assert(!(await hidden('#tourCard'))); assert(/Knob/.test(await text('#tourCard b'))); assert.strictEqual(await count('#tourCard dl.pins > div'), 3);
    assert(/Analog output/.test(await text('#tourCard .tag'))); assert.strictEqual(await count('#bench .pinfo-ring'), 1);
    await click(`[data-act="partinfo"][data-part="${knob}"]`); assert(await hidden('#tourCard'), 'clicking i again closes the card');
    await click(`[data-act="partinfo"][data-part="${led}"]`); assert(/Digital input/.test(await text('#tourCard .tag')));
    await page.click('#tourCard [data-close]'); assert(await hidden('#tourCard'));
    await click(`[data-act="partinfo"][data-part="${btn}"]`); assert(/Leg 1/.test(await text('#tourCard dl')), 'legs without a label are numbered');
    const mat = await mid('#bench'); await page.mouse.click(mat.x + 320, mat.y + 260); await frame(); assert(await hidden('#tourCard'), 'any other click on the bench puts the card away');
    // remove a part: its wires go too, including wires from other parts to it
    await wire(TERM(led, 'a'), PIN('D8')); await wire(TERM(btn, 'p1'), TERM(led, 'k')); await wire(TERM(knob, 'out'), PIN('A0'));
    await click(`[data-act="partinfo"][data-part="${led}"]`);
    await click(`[data-act="delpart"][data-part="${led}"]`);
    assert.strictEqual((await parts()).length, 4); assert.deepStrictEqual(await wires(), [{ part: knob, term: 'out', pin: 'A0' }]); assert(await hidden('#tourCard'));
  });

  await test('Parts: two screens at most, and a full bench still finds room', async () => {
    await open(); await freeBuild('esp32');
    const ids = await add('oled', 'oled');
    assert.deepStrictEqual((await parts()).map((p) => p.n), [1, 2]);
    await page.click('#panel [data-add="oled"]');
    assert.strictEqual((await parts()).length, 2); assert(/Two screens is the most/.test(await text('#benchHint')));
    await page.click('#palette .pal-item[data-type="oled_show"]');
    assert.strictEqual(await count('#program select[data-p="scr"]'), 1, 'with two screens, a block asks which one');
    await click(`[data-act="delpart"][data-part="${ids[0]}"]`);
    assert.strictEqual(await count('#program select[data-p="scr"]'), 0, 'with one screen it does not');
    await page.click('#panel [data-add="oled"]');
    assert.deepStrictEqual((await parts()).map((p) => p.n).sort(), [1, 2], 'the free address is reused');
    for (let i = 0; i < 16; i++) await page.click('#panel [data-add="button"]');
    const ps = await parts();
    assert.strictEqual(ps.length, 18, 'when both rows are full a part still appears'); ps.forEach((p) => assert(p.x >= 0 && p.x < 700 && p.y >= 0, 'every part is on the mat'));
    await page.click('#panel [data-do="clearBench"]'); assert.strictEqual((await parts()).length, 0);
  });

  /* ---- 5. The expanded bench and its parts bar ---- */
  const box = (sel, nth) => ev(([s, n]) => { const r = document.querySelectorAll(s)[n || 0].getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height, cx: r.left + r.width / 2, cy: r.top + r.height / 2 }; }, [sel, nth || 0]);
  const bodyHas = (cls) => ev((c) => document.body.classList.contains(c), cls);
  await test('Expand: each panel can fill the window, and Esc brings the normal view back', async () => {
    await open(); await freeBuild();
    for (const which of ['bench', 'blocks', 'code']) {
      const btn = `.expand-btn[data-expand="${which}"]`;
      await page.click(btn);
      assert(await bodyHas('max-' + which)); assert.strictEqual(await page.getAttribute(btn, 'aria-pressed'), 'true'); assert.strictEqual(await text(btn + ' span'), 'Shrink');
      await page.click(btn);
      assert(!(await bodyHas('max-' + which))); assert.strictEqual(await text(btn + ' span'), 'Expand');
    }
    await page.click('.expand-btn[data-expand="bench"]'); await page.keyboard.press('Escape');
    assert(!(await bodyHas('max-bench')), 'Esc shrinks');
    await page.click('#palette .pal-item[data-type="wait"]'); await page.click('.expand-btn[data-expand="blocks"]');
    await page.focus('#program input[type="number"]'); await page.keyboard.press('Escape');
    assert(await bodyHas('max-blocks'), 'Esc while typing in a box does not shrink the view');
    await page.keyboard.press('a'); // any other key does nothing
    assert(await bodyHas('max-blocks'));
  });

  await test('Parts bar: click, drag onto the mat, keyboard, and drops that do not count', async () => {
    await open(); await freeBuild(); await page.click('.expand-btn[data-expand="bench"]'); await frame();
    assert(!(await hidden('#partsBar')));
    const item = '#partsBar .pb-item[data-type="led"][data-color="green"]';
    await page.click(item);
    assert.deepStrictEqual((await parts()).map((p) => p.type + ':' + p.color), ['led:green'], 'a click adds the part in a free spot');
    const mat = await box('#bench');
    await drag(item, { x: mat.cx + 150, y: mat.cy + 200 }, { hold: async () => { assert.strictEqual(await count('.pb-ghost'), 1, 'a picture of the part follows the pointer'); } });
    assert.strictEqual(await count('.pb-ghost'), 0);
    const dropped = (await parts())[1]; assert(dropped && dropped.x > 380 && dropped.y > 300, `dropped where the pointer was, got ${dropped && dropped.x},${dropped && dropped.y}`);
    await drag('#partsBar .pb-item[data-type="led"][data-color="blue"]', { x: mat.l + 5, y: mat.t + 5 });
    const edge = (await parts())[2]; assert(edge.x >= 4 && edge.y >= 16, 'a part dropped at the edge is kept on the mat');
    await drag(item, '#partsBar .pb-title');
    assert.strictEqual((await parts()).length, 3, 'dropping back on the bar adds nothing');
    const it = await mid(item);
    await page.mouse.move(it.x, it.y); await page.mouse.down(); await page.mouse.move(it.x + 200, it.y + 50, { steps: 3 });
    await ev(() => window.dispatchEvent(new PointerEvent('pointercancel'))); await page.mouse.up();
    assert.strictEqual((await parts()).length, 3, 'a cancelled drag adds nothing'); assert.strictEqual(await count('.pb-ghost'), 0);
    await page.mouse.move(it.x, it.y); await page.mouse.down(); await ev(() => window.dispatchEvent(new PointerEvent('pointercancel'))); await page.mouse.up();
    assert.strictEqual((await parts()).length, 3, 'a cancelled press adds nothing');
    await page.mouse.click(it.x, it.y, { button: 'right' }); assert.strictEqual((await parts()).length, 3, 'the right mouse button does nothing');
    const title = await mid('#partsBar .pb-title'); await page.mouse.click(title.x, title.y); assert.strictEqual((await parts()).length, 3);
    await page.focus('#partsBar .pb-item[data-type="button"]'); await page.keyboard.press('Enter'); await page.keyboard.press(' '); await page.keyboard.press('a');
    assert.deepStrictEqual((await parts()).slice(3).map((p) => p.type), ['button', 'button'], 'Enter and Space add the part');
    assert.strictEqual(await count('#partsBar .pb-item'), await count('#panel .drawer [data-add]'), 'the bar offers the same parts as the drawer');
  });

  /* ---- 6. Tidy up, the board guide and the page tour ---- */
  await test('Tidy: moves parts next to their pins and lets go of a half-made wire', async () => {
    await open(); await freeBuild(); await plugIn();
    const [knob] = await add('knob');
    await wire(TERM(knob, 'out'), PIN('A0')); await wire(TERM(knob, 'vcc'), PIN('5V')); await wire(TERM(knob, 'gnd'), PIN('GND1'));
    const before = (await parts())[0];
    await click(TERM(knob, 'out'));
    await page.click('#tidyBtn'); await frame();
    const after = (await parts())[0];
    assert(after.y > before.y + 200, 'the knob moved below the board, where its pins are'); assert.strictEqual(await count('.term.pend'), 0);
    assert((await wires()).some((w) => w.pin === 'GND2' || w.pin === 'GND3'), 'its ground wire moved to the nearest GND');
    await page.click('#panel [data-do="clearBench"]');
    await ev(() => document.querySelector('#tidyBtn').click()); // nothing to tidy: nothing happens
    assert.strictEqual((await parts()).length, 0);
  });

  await test('Board guide: the Board button explains each area of the board', async () => {
    await open(); await freeBuild();
    const [led] = await add('led:red');
    await page.click('#boardInfoBtn');
    assert.strictEqual(await page.getAttribute('#boardInfoBtn', 'aria-pressed'), 'true'); assert(/Meet the board/.test(await text('#tourCard')));
    await frame(); assert(/Click a number to learn/.test(await text('#benchHint')));
    const spots = await count('#bench .tour-spot'); assert(spots >= 4);
    await click('#bench .tour-spot', 1);
    assert.strictEqual(await count('#bench .tour-spot.on'), 1); assert(!/Meet the board/.test(await text('#tourCard')), 'the card now describes that area');
    await click(`[data-act="partinfo"][data-part="${led}"]`);
    assert.strictEqual(await page.getAttribute('#boardInfoBtn', 'aria-pressed'), 'false', 'opening a part card closes the board guide'); assert(/Red LED/.test(await text('#tourCard b')));
    await page.click('#boardInfoBtn'); assert(/Meet the board/.test(await text('#tourCard')));
    await page.click('#boardInfoBtn'); await frame(); assert(await hidden('#tourCard')); assert.strictEqual(await count('#bench .tour-spot'), 0);
    await page.selectOption('#boardSel', 'esp32'); await page.click('#boardInfoBtn'); await frame(); assert(await count('#bench .tour-spot') >= 4, 'the ESP32 has its own guide');
  });

  await test('Page tour: the ? button walks through every area, forwards, backwards and out', async () => {
    await open();
    await page.click('.expand-btn[data-expand="bench"]'); await page.click('#boardInfoBtn');
    await page.click('#guideBtn');
    assert(!(await hidden('#guide'))); assert(!(await bodyHas('max-bench')), 'the tour starts from the normal view'); assert(await hidden('#tourCard'));
    assert.strictEqual(await text('#guideCard .eyebrow'), '1 of 11'); assert.strictEqual(await text('#guideCard h2'), 'The workbench');
    assert.strictEqual(await count('#guideCard [data-g="back"]'), 0, 'no Back on the first stop');
    const inside = (card, vp) => card.l >= 0 && card.t >= 0 && card.r <= vp.w && card.b <= vp.h;
    const seen = [];
    for (let i = 0; i < 10; i++) {
      seen.push(await text('#guideCard h2'));
      assert(inside(await box('#guideCard'), { w: 1440, h: 900 }), `the card for “${seen[i]}” is on screen`);
      const spot = await box('#guideSpot'); assert(spot.w > 20 && spot.h > 20, 'the spotlight is on something');
      await page.click('#guideCard [data-g="next"]');
    }
    assert(seen.includes('Your mission') && seen.includes('Blocks') && seen.includes('Choose a board') && seen.includes('Undo, save and share'));
    assert.strictEqual(await text('#guideCard .eyebrow'), '11 of 11'); assert.strictEqual(await text('#guideCard [data-g="next"]'), 'Done');
    await page.click('#guideCard [data-g="back"]'); assert.strictEqual(await text('#guideCard .eyebrow'), '10 of 11');
    await page.setViewportSize({ width: 1000, height: 620 }); await sleep(100);
    assert(inside(await box('#guideCard'), { w: 1000, h: 620 }), 'the card follows when the window changes size');
    await ev(() => window.dispatchEvent(new Event('scroll')));
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.click('#guideCard [data-g="next"]'); await page.click('#guideCard [data-g="next"]');
    assert(await hidden('#guide'), 'Done closes the tour');
    await ev(() => window.dispatchEvent(new Event('resize'))); // nothing to place when the tour is closed
    await page.click('#guideBtn'); await page.click('#guideCard .eyebrow'); assert(!(await hidden('#guide')), 'clicking the card itself does nothing');
    await page.click('#guideCard [data-g="close"]'); assert(await hidden('#guide'));
    await page.click('#guideBtn'); await page.keyboard.press('Escape'); assert(await hidden('#guide'), 'Esc closes the tour');
    // in a small window the card for a big area sits inside it
    await page.setViewportSize({ width: 700, height: 500 }); await page.click('#guideBtn');
    assert(inside(await box('#guideCard'), { w: 700, h: 500 }), 'the card is on screen in a small window');
    await page.keyboard.press('Escape'); await page.setViewportSize({ width: 1440, height: 900 });
    await freeBuild(); await page.click('#edPython'); await page.click('#guideBtn');
    for (let i = 0; i < 2; i++) await page.click('#guideCard [data-g="next"]');
    assert.strictEqual(await text('#guideCard h2'), 'Parts drawer', 'the tour describes Free build when that is the mode');
    for (let i = 0; i < 3; i++) await page.click('#guideCard [data-g="next"]');
    assert(/Type your MicroPython here/.test(await text('#guideCard')), 'and the Python editor when that is in use');
    await page.keyboard.press('Escape');
  });

  /* ---- 7. Building a program from blocks ---- */
  const prog = () => ev(() => JSON.parse(JSON.stringify(SB.app.ws().program)));
  await test('Blocks: click or press a key to add, then edit every kind of field', async () => {
    await open(); await freeBuild();
    await page.click('#palette .pal-item[data-type="pin_on"]');
    await page.focus('#palette .pal-item[data-type="wait"]'); await page.keyboard.press('Enter'); await page.keyboard.press(' '); await page.keyboard.press('x');
    assert.deepStrictEqual(await blocks(), ['pin_on', 'wait', 'wait']);
    await page.selectOption('#program .blk >> nth=0 >> select[data-p="pin"]', 'D7');
    await page.selectOption('#program .blk >> nth=0 >> select[data-p="state"]', 'off');
    await page.fill('#program .blk >> nth=1 >> input[type="number"]', '2.5');
    await page.fill('#program .blk >> nth=2 >> input[type="number"]', 'abc').catch(() => {}); // a number box will not take letters
    await ev(() => { const el = document.querySelectorAll('#program input[type="number"]')[1]; el.value = ''; el.dispatchEvent(new Event('input', { bubbles: true })); });
    let p = await prog();
    assert.deepStrictEqual([p[0].f, p[1].f, p[2].f], [{ pin: 'D7', state: 'off' }, { secs: 2.5 }, { secs: 0 }], 'an empty number box counts as 0');
    assert(/pin_d7\.value\(0\)/.test(await text('#py')) && /time\.sleep\(2\.5\)/.test(await text('#py')), 'the Python follows every change');
    await page.click('#palette .pal-item[data-type="print_text"]'); await page.fill('#program input[type="text"]', 'a "b" <c>');
    assert.strictEqual((await prog())[3].f.text, 'a "b" <c>'); assert(/print\("a \\"b\\" <c>"\)/.test(await text('#py')));
    // a value can be a number, a sensor or a variable; an "if" can ask about a button, movement, or compare two values
    await page.click('#palette .pal-item[data-type="print_val"]');
    const kind = '#program .blk >> nth=4 >> select[data-kp="value"]';
    for (const [k, check] of [['num', (v) => v.v === 50], ['light', (v) => v.pin === 'A0'], ['joy', (v) => v.pin === 'A0'], ['temp', (v) => v.pin === 'D4'], ['humid', (v) => v.pin === 'D4'], ['dist', (v) => v.trig === 'D9' && v.echo === 'D10'], ['var', (v) => v.name === 'count'], ['knob', (v) => v.pin === 'A0']]) {
      await page.selectOption(kind, k);
      const v = (await prog())[4].f.value; assert(v.k === k && check(v), `choosing “${k}” gives its usual pins: ${JSON.stringify(v)}`);
    }
    await page.selectOption('#program .blk >> nth=4 >> select[data-p="value.pin"]', 'A3'); assert.strictEqual((await prog())[4].f.value.pin, 'A3');
    await page.selectOption(kind, 'dist'); await page.selectOption('#program select[data-p="value.echo"]', 'D12'); assert.strictEqual((await prog())[4].f.value.echo, 'D12');
    await page.selectOption(kind, 'var'); await page.selectOption('#program select[data-p="value.name"]', 'speed'); assert.strictEqual((await prog())[4].f.value.name, 'speed');
    await page.click('#palette .pal-item[data-type="if"]');
    const q = '#program .blk >> nth=5 >> select[data-kp="cond"]';
    await page.selectOption(q, 'motion'); assert.deepStrictEqual((await prog())[5].f.cond, { k: 'motion', pin: 'D3' });
    await page.selectOption(q, 'cmp'); assert.strictEqual((await prog())[5].f.cond.k, 'cmp');
    await page.selectOption('#program select[data-kp="cond.b"]', 'var'); await page.selectOption('#program select[data-p="cond.op"]', '>'); await page.fill('#program input[data-p="cond.a.v"]', '7').catch(() => {});
    await page.selectOption('#program select[data-kp="cond.a"]', 'num'); await page.fill('#program input[data-p="cond.a.v"]', '7');
    assert.deepStrictEqual((await prog())[5].f.cond, { k: 'cmp', a: { k: 'num', v: 7 }, op: '>', b: { k: 'var', name: 'count' } });
    assert(/if 7 > count:/.test(await text('#py')));
    for (const t of ['tone', 'servo', 'motor', 'set_var', 'change_var', 'seg_number']) await page.click(`#palette .pal-item[data-type="${t}"]`);
    await page.selectOption('#program select[data-p="note"]', 'G4'); await page.selectOption('#program select[data-p="dir"]', 'backward');
    p = await prog(); assert.strictEqual(p[6].f.note, 'G4'); assert.strictEqual(p[8].f.dir, 'backward');
    // delete with the × on a block
    const n = (await blocks()).length;
    await page.click('#program .blk >> nth=0 >> .blk-x');
    assert.strictEqual((await blocks()).length, n - 1); assert.strictEqual((await blocks())[0], 'wait');
    await page.click('#panel [data-do="clearProg"]'); assert.deepStrictEqual(await blocks(), []);
    // on the ESP32 there are more blocks: the built-in light and the screen
    await page.selectOption('#boardSel', 'esp32');
    for (const t of ['rgb', 'oled_box', 'oled_text']) await page.click(`#palette .pal-item[data-type="${t}"]`);
    await page.selectOption('#program select[data-p="color"]', 'blue'); await page.selectOption('#program select[data-p="fill"]', 'filled');
    p = await prog(); assert.strictEqual(p[0].f.color, 'blue'); assert.strictEqual(p[1].f.fill, 'filled'); assert.strictEqual(p[0].f.pin, undefined);
    assert.strictEqual(await count('#program select[data-p="scr"]'), 0, 'no “which screen” question with fewer than two screens');
  });

  await test('Blocks: drag to add, to nest, to reorder and to throw away', async () => {
    await open(); await freeBuild();
    const P = (t) => `#palette .pal-item[data-type="${t}"]`;
    const rowOf = (n) => ev((i) => { const r = document.querySelectorAll('#program .blk')[i].querySelector('.blk-row').getBoundingClientRect(); return { l: r.left, cy: r.top + r.height / 2 }; }, n);
    const idAt = (n) => ev((i) => document.querySelectorAll('#program .blk')[i].dataset.id, n);
    await drag(P('forever'), '#program', { hold: async () => { assert.strictEqual(await count('body > .ghost'), 1, 'a copy of the block follows the pointer'); assert.strictEqual(await count('#program .drop-line'), 1, 'a line shows where it will land'); } });
    assert.deepStrictEqual(await blocks(), ['forever']); assert.strictEqual(await count('body > .ghost'), 0); assert.strictEqual(await count('.drop-line'), 0);
    const body = () => box('#program .stack[data-list$=".body"]');
    let b = await body();
    await drag(P('pin_on'), { x: b.cx, y: b.cy });
    await drag(P('wait'), { x: (await body()).cx, y: (await body()).b - 3 });
    assert.deepStrictEqual((await prog())[0].body.map((x) => x.type), ['pin_on', 'wait'], 'blocks dropped in the gap go inside the loop');
    const first = await box('#program .stack[data-list$=".body"] > .blk');
    await drag(P('tone'), { x: first.cx, y: first.t + 4 });
    assert.deepStrictEqual((await prog())[0].body.map((x) => x.type), ['tone', 'pin_on', 'wait'], 'dropping on the top half of a block goes in before it');
    // reorder: drag the first block in the loop below the last
    const row0 = await box('#program .stack[data-list$=".body"] > .blk:nth-child(1) > .blk-row');
    b = await body();
    await drag({ x: row0.l + 12, y: row0.cy }, { x: b.cx, y: b.b - 2 }, { hold: async () => { assert.strictEqual(await count('#program .blk.dragging'), 1); } });
    assert.deepStrictEqual((await prog())[0].body.map((x) => x.type), ['pin_on', 'wait', 'tone']);
    // out of the loop, to the end of the program
    const row = await box('#program .stack[data-list$=".body"] > .blk:nth-child(3) > .blk-row');
    const root = await box('#program');
    await drag({ x: row.l + 12, y: row.cy }, { x: root.cx, y: root.b - 10 });
    assert.deepStrictEqual((await prog()).map((x) => x.type), ['forever', 'tone']); assert.strictEqual((await prog())[0].body.length, 2);
    // into the gaps of an "if"
    await drag(P('if'), { x: root.cx, y: root.b - 10 });
    const elseGap = await box('#program .stack[data-list$=".else"]');
    await drag(P('tone_off'), { x: elseGap.cx, y: elseGap.cy });
    assert.deepStrictEqual((await prog())[2].else.map((x) => x.type), ['tone_off'], JSON.stringify([await prog(), elseGap, await box('#program')]));
    // dragged off the program: a block is deleted, and its ghost shows a bin on the way
    const mat = await box('#bench');
    const gone = await rowOf(1);
    await drag({ x: gone.l + 12, y: gone.cy }, { x: mat.cx, y: mat.cy }, { hold: async () => { assert.strictEqual(await count('body > .ghost.bin'), 1); } });
    assert.deepStrictEqual((await prog())[0].body.map((x) => x.type), ['wait'], 'the block is gone');
    await drag(P('wait'), { x: mat.cx, y: mat.cy });
    assert.strictEqual((await blocks()).length, 5, 'a new block dropped off the program is not added');
    // things that are not a drag
    const sel = await box('#program select'); await page.mouse.move(sel.cx, sel.cy); await page.mouse.down(); await page.mouse.move(sel.cx + 60, sel.cy + 60, { steps: 2 }); await page.mouse.up();
    assert.strictEqual(await count('body > .ghost'), 0, 'pressing on a menu inside a block does not drag the block'); await page.keyboard.press('Escape');
    const r = await rowOf(0);
    await page.mouse.click(r.l + 12, r.cy, { button: 'right' }); await page.mouse.click(r.l + 12, r.cy);
    assert.strictEqual((await blocks()).length, 5, 'a plain click on a block changes nothing');
    const gap = await box('#program'); await page.mouse.click(gap.cx, gap.b - 4); assert.strictEqual((await blocks()).length, 5, 'nor does a click on empty space');
    const before = await idAt(0);
    await page.mouse.move(r.l + 12, r.cy); await page.mouse.down(); await page.mouse.move(r.l + 80, r.cy + 90, { steps: 3 });
    await ev(() => window.dispatchEvent(new PointerEvent('pointercancel'))); await page.mouse.up();
    assert.strictEqual(await idAt(0), before, 'a cancelled drag leaves the program alone'); assert.strictEqual(await count('body > .ghost'), 0);
    // a block that vanishes while it is being dragged (the program was cleared) is simply dropped
    await page.mouse.move(r.l + 12, r.cy); await page.mouse.down(); await page.mouse.move(r.l + 80, r.cy + 40, { steps: 3 });
    await ev(() => { SB.app.ws().program = []; }); await page.mouse.up();
    assert.deepStrictEqual(await prog(), []);
  });

  /* ---- 8. Running a program ---- */
  /* a red LED on D8 and a ready-made program, on the free bench */
  async function ledBench(program) {
    await open(); await freeBuild(); await plugIn();
    const [led] = await add('led:red');
    await wire(TERM(led, 'a'), PIN('D8')); await wire(TERM(led, 'k'), PIN('GND1'));
    if (program) await ev((src) => { SB.app.ws().program = new Function('B', 'return ' + src)(SB.B); }, program).then(() => page.click('#modeMission')).then(() => page.click('#modeFree')).then(frame);
    return led;
  }
  const level = (id) => ev((i) => { const w = SB.app.ws(); return SB.view(w.bench, SB.app.hw, w.bench.parts.find((p) => p.id === i)).level; }, id);
  const BLINK = `[B('forever', {}, [B('pin_on', { pin: 'D8', state: 'on' }), B('wait', { secs: 0.15 }), B('pin_on', { pin: 'D8', state: 'off' }), B('wait', { secs: 0.15 })])]`;

  await test('Run: what the Output tab says when a program cannot start', async () => {
    await open(); await freeBuild();
    await page.click('#runBtn');
    assert.deepStrictEqual((await outText()).map((t) => /no power, so nothing can run.*9v battery/i.test(t)), [true]); assert(!(await hidden('#out')), 'the Output tab opens');
    assert.strictEqual(await text('#runBtn'), 'Run');
    await page.click('#tabPy'); assert(await hidden('#out')); assert(!(await hidden('#py')));
    await plugIn(); await page.click('#runBtn');
    assert(/Your program is empty\. Drag some blocks in first/.test((await outText())[0]));
    await page.click('#palette .pal-item[data-type="pin_on"]'); await page.selectOption('#program select[data-p="pin"]', 'D8'); await page.click('#runBtn');
    const out = await outText();
    assert(/Bench check found something to fix/.test(out[0]) && out.some((t) => /• Your code uses pin D8, but nothing is wired to D8/.test(t)), out.join(' | '));
    assert(out.some((t) => /Program finished/.test(t)), 'it still runs, so the learner can see what happens');
    await page.selectOption('#boardSel', 'esp32'); await page.click('#runBtn');
    assert(/click the computer \(USB cable\) or the power bank/.test((await outText())[0]), 'the message names this board\'s second power source');
  });

  await test('Run: a blinking LED, the running block lit up, and Stop', async () => {
    const led = await ledBench(BLINK);
    await page.click('#runBtn');
    assert.strictEqual(await text('#runBtn'), 'Stop'); assert(await ev(() => document.querySelector('#runBtn').classList.contains('going')));
    assert(/Bench check passed\. Running your program/.test((await outText())[0]));
    const seen = new Set(); let lit = 0, activeRows = 0, activeLines = 0;
    for (let i = 0; i < 24; i++) { seen.add(await level(led)); lit += await count('#bench circle[fill="#ff4b3e"], #bench [opacity]') > 0 ? 1 : 0; activeRows += await count('#program .blk-row.active'); activeLines += await count('#py .ln.active'); await sleep(35); }
    assert(seen.has(1) && seen.has(0), 'the LED goes on and off'); assert(activeRows > 0, 'the block that is running is lit up'); assert(activeLines > 0, 'and so is its line of Python');
    await page.click('#runBtn');
    assert.strictEqual(await text('#runBtn'), 'Run'); assert.strictEqual(await level(led), 0, 'stopping switches everything off'); assert.strictEqual(await count('#program .blk-row.active'), 0);
    // changing the program while it runs stops it
    await page.click('#runBtn'); await page.fill('#program input[type="number"]', '0.3');
    assert.strictEqual(await text('#runBtn'), 'Run');
    await page.click('#runBtn'); await page.click('#program .blk .blk .blk-x');
    assert.strictEqual(await text('#runBtn'), 'Run'); assert.strictEqual((await blocks()).length, 4);
    // Stop then Run straight away: the old run does not report over the new one
    await page.click('#runBtn'); await page.click('#runBtn'); await page.click('#runBtn'); await sleep(200);
    assert.strictEqual(await text('#runBtn'), 'Stop'); assert.strictEqual((await outText()).filter((t) => /Bench check/.test(t)).length, 1);
    await page.click('#runBtn');
  });

  await test('Run: printing, a program that ends, long output, and the dot on the Output tab', async () => {
    await ledBench(`[B('print_text', { text: 'hello' }), B('print_val', { value: { k: 'num', v: 2.5 } }), B('pin_on', { pin: 'D8', state: 'on' })]`);
    await page.click('#runBtn'); await until(() => document.querySelector('#runBtn').textContent === 'Run');
    const out = await outText();
    assert.deepStrictEqual(out.slice(1), ['hello', '2.5', 'Program finished. Put your blocks inside “repeat forever” to keep it going.']);
    assert(await hidden('#out'), 'with no problems the Python stays in view'); assert(!(await hidden('#outDot')), 'a dot on the Output tab says there is something to read');
    await page.click('#tabOut'); assert(await hidden('#outDot')); assert(!(await hidden('#out'))); assert(await hidden('#copyBtn'), 'nothing to copy on the Output tab');
    await ev(() => { SB.app.ws().program = [SB.B('repeat', { times: 260 }, [SB.B('print_text', { text: 'x' })])]; }); await page.click('#modeMission'); await page.click('#modeFree'); await plugIn();
    await page.click('#tabOut'); await page.click('#runBtn'); await until(() => document.querySelector('#runBtn').textContent === 'Run');
    assert.strictEqual(await count('#out > div'), 200, 'only the last 200 lines are kept');
    assert(await ev(() => { const o = document.querySelector('#out'); return o.scrollTop + o.clientHeight >= o.scrollHeight - 2; }), 'the newest line is in view');
  });

  await test('Run: on battery power, and when something inside goes wrong', async () => {
    await ledBench(BLINK);
    await click('[data-act="power"][data-k="batt"]'); await click('[data-act="power"][data-k="usb"]');
    await page.click('#runBtn');
    assert((await outText()).some((t) => /Running on battery power/.test(t))); await page.click('#runBtn');
    await page.selectOption('#boardSel', 'esp32'); await click('[data-act="power"][data-k="batt"]');
    await page.click('#palette .pal-item[data-type="rgb"]'); await page.click('#runBtn');
    assert((await outText()).some((t) => /Running on a power bank/.test(t)));
    await until(() => document.querySelector('#runBtn').textContent === 'Run');
    await ev(() => { SB.Runner.prototype.exec = async () => { throw new Error('boom'); }; });
    await page.click('#runBtn'); await until(() => [...document.querySelectorAll('#out > div')].some((d) => /Something went wrong: boom/.test(d.textContent)));
    assert.strictEqual(await text('#runBtn'), 'Run', 'the app recovers');
  });

  await test('Run: sensors, a servo, a motor, a relay, a display and a screen all show what the program does', async () => {
    await open(); await freeBuild('esp32'); await plugIn();
    const [knob, servo, motor, seg, oled, btn] = await add('knob', 'servo', 'motor', 'seg', 'oled', 'button');
    await ev(([knob, servo, motor, seg, oled, btn]) => {
      const w = SB.app.ws(), W = (part, term, pin) => w.bench.wires.push({ part, term, pin });
      W(knob, 'vcc', '3V3a'); W(knob, 'gnd', 'GND1'); W(knob, 'out', 'GPIO1');
      W(servo, 'vcc', '5V'); W(servo, 'gnd', 'GND1'); W(servo, 'sig', 'GPIO7');
      W(motor, 'vcc', '5V'); W(motor, 'gnd', 'GND1'); W(motor, 'in1', 'GPIO11'); W(motor, 'in2', 'GPIO12');
      W(seg, 'vcc', '3V3a'); W(seg, 'gnd', 'GND1'); W(seg, 'clk', 'GPIO13'); W(seg, 'dio', 'GPIO14');
      W(oled, 'vcc', '3V3a'); W(oled, 'gnd', 'GND1'); W(oled, 'scl', 'GPIO9'); W(oled, 'sda', 'GPIO8');
      W(btn, 'p1', 'GPIO15'); W(btn, 'p2', 'GND1');
      w.bench.parts.find((p) => p.id === knob).input.value = 80;
      const B = SB.B, k = { k: 'knob', pin: 'GPIO1' };
      w.program = [B('forever', {}, [B('servo', { pin: 'GPIO7', value: { k: 'num', v: 120 } }), B('motor', { a: 'GPIO11', b: 'GPIO12', dir: 'forward', value: k }), B('seg_number', { clk: 'GPIO13', dio: 'GPIO14', value: k }),
        B('oled_clear'), B('oled_value', { value: k, x: 0, y: 0 }), B('oled_show'), B('if', { cond: { k: 'button', pin: 'GPIO15' } }, [B('rgb', { color: 'red' })], [B('rgb', { color: 'off' })]), B('wait', { secs: 0.05 })])];
    }, [knob, servo, motor, seg, oled, btn]);
    await page.click('#modeMission'); await page.click('#modeFree'); await page.click('#runBtn');
    assert(/Bench check passed/.test((await outText())[0]), (await outText()).join(' | '));
    await until((id) => /120°/.test(document.querySelector(`[data-part="${id}"] .p-read`).textContent), servo);
    assert(/forward 80%/.test(await text(`[data-part="${motor}"] .p-read`)));
    assert.strictEqual(await count(`[data-part="${seg}"] rect[fill="#ff3b30"]`), 13, 'the display shows 80: seven bars for 8 and six for 0');
    assert.strictEqual(await count(`[data-part="${oled}"] image`), 1, 'the screen shows a picture');
    const spin1 = await ev((id) => document.querySelector(`[data-part="${id}"] [transform^="rotate"]`).getAttribute('transform'), motor); await sleep(150);
    const spin2 = await ev((id) => document.querySelector(`[data-part="${id}"] [transform^="rotate"]`).getAttribute('transform'), motor);
    assert.notStrictEqual(spin1, spin2, 'the wheel turns');
    assert.deepStrictEqual(await ev(() => SB.app.hw.rgb), [0, 0, 0]);
    const b = await mid(`.pressable[data-part="${btn}"]`); await page.mouse.move(b.x, b.y); await page.mouse.down(); await sleep(250);
    assert.deepStrictEqual(await ev(() => SB.app.hw.rgb), [50, 0, 0], 'holding the button changes the built-in light');
    await page.mouse.up(); await page.click('#runBtn'); await frame();
    assert(/stopped/.test(await text(`[data-part="${motor}"] .p-read`))); assert.strictEqual(await ev(() => SB.app.hw.oled.litCount()), 0, 'everything switches off with the program');
  });

  /* ---- 9. Sound ---- */
  await test('Sound: a buzzer plays its note, goes quiet when told, and the app copes without sound', async () => {
    // a stand-in for the browser's sound system that writes down what it was asked to do
    const fakeAudio = () => {
      window.heard = [];
      window.AudioContext = class { constructor() { this.state = 'suspended'; this.currentTime = 0; this.destination = {}; window.heard.push('context'); } resume() { this.state = 'running'; window.heard.push('resume'); }
        createOscillator() { if (window.breakAudio) throw new Error('no sound card'); return { type: '', frequency: { setValueAtTime: (f) => window.heard.push('note ' + f) }, connect() {}, start() { window.heard.push('start'); }, stop() { window.heard.push('stop'); } }; }
        createGain() { return { gain: { value: 0, setTargetAtTime: (v) => window.heard.push('volume ' + v) }, connect() {} }; } };
    };
    const buzzerBench = async () => {
      await open(); await ev(fakeAudio); await freeBuild(); await plugIn();
      const [buz] = await add('buzzer');
      await wire(TERM(buz, 'pos'), PIN('D6')); await wire(TERM(buz, 'neg'), PIN('GND1'));
      await ev(() => { SB.app.ws().program = [SB.B('forever', {}, [SB.B('tone', { pin: 'D6', note: 'A4' }), SB.B('wait', { secs: 0.2 }), SB.B('tone_off', { pin: 'D6' }), SB.B('wait', { secs: 0.2 })])]; });
      await page.click('#modeMission'); await page.click('#modeFree');
    };
    await buzzerBench();
    await page.click('#runBtn'); await until(() => window.heard.includes('stop'));
    const heard = await ev(() => window.heard);
    assert.deepStrictEqual(heard.slice(0, 2), ['context', 'resume'], 'sound starts on the Run click, which is when browsers allow it');
    assert(heard.includes('start') && heard.includes('note 440') && heard.includes('volume 0.04') && heard.includes('volume 0'), heard.join(', '));
    // switching sound off silences it at once; switching it on again mid-run brings it back
    await page.click('#soundBtn');
    assert.strictEqual(await page.getAttribute('#soundBtn', 'aria-pressed'), 'false'); assert.strictEqual(await page.getAttribute('#soundBtn', 'title'), 'Sound is off');
    await ev(() => { window.heard.length = 0; }); await sleep(600);
    assert(!(await ev(() => window.heard)).includes('start'), 'no new notes while sound is off');
    await page.click('#soundBtn'); assert.strictEqual(await page.getAttribute('#soundBtn', 'title'), 'Sound is on');
    await until(() => window.heard.includes('start'));
    await page.click('#runBtn');
    await page.click('#soundBtn'); await page.click('#soundBtn'); // toggling while nothing runs is fine too
    // sound switched off before the first run: the sound system is never started
    await buzzerBench(); await page.click('#soundBtn'); await page.click('#runBtn'); await sleep(300);
    assert.deepStrictEqual(await ev(() => window.heard), []); await page.click('#runBtn');
    // a browser with no sound at all, or one that fails part way: the program still runs
    await buzzerBench(); await ev(() => { window.AudioContext = function () { throw new Error('sound is blocked'); }; });
    await page.click('#runBtn'); await sleep(300); assert.strictEqual(await text('#runBtn'), 'Stop'); await page.click('#runBtn');
    await buzzerBench(); await ev(() => { window.breakAudio = true; });
    await page.click('#runBtn'); await sleep(300); assert.strictEqual(await text('#runBtn'), 'Stop'); await page.click('#runBtn');
    // older Safari calls it webkitAudioContext
    await buzzerBench(); await ev(() => { window.webkitAudioContext = window.AudioContext; window.AudioContext = undefined; });
    await page.click('#runBtn'); await until(() => window.heard.includes('start')); await page.click('#runBtn');
    // a browser that says no when asked to start sound (Firefox also does this to a page that is closing): no error, and the program runs on
    await buzzerBench(); await ev(() => { const Quiet = window.AudioContext; window.AudioContext = class extends Quiet { resume() { window.heard.push('refused'); return Promise.reject(new Error('sound was refused')); } }; });
    await page.click('#runBtn'); await until(() => window.heard.includes('refused')); await sleep(200); assert.strictEqual(await text('#runBtn'), 'Stop'); await page.click('#runBtn');
  });

  /* ---- 10. The MicroPython view and the Copy button ---- */
  await test('Code view: coloured Python, and Copy with and without clipboard access', async () => {
    await ledBench(BLINK);
    assert(await count('#py .ln') > 8); assert(await count('#py .ln[data-b]') >= 5, 'lines made by a block are tied to it');
    assert(await count('#py .k') > 2 && await count('#py .n') > 2 && await count('#py .s') > 0 && await count('#py .c') > 0, 'keywords, numbers, words in quotes and comments are coloured');
    assert.strictEqual(await text('#py .ln .no'), '1');
    await catchCopy(); await page.click('#copyBtn'); await until(() => document.querySelector('#copyBtn').textContent === 'Copied');
    const copied = await copiedText();
    assert(/^from machine import Pin\nimport time\n/.test(copied) && /while True:\n    pin_d8\.value\(1\)/.test(copied) && copied.endsWith('\n'));
    assert(SB_parse(copied), 'what is copied is a complete program');
    await until(() => document.querySelector('#copyBtn').textContent === 'Copy', null, 3000);
    await ev(() => { navigator.clipboard.writeText = () => Promise.reject(new Error('denied')); });
    await page.click('#copyBtn'); await until(() => document.querySelector('#copyBtn').textContent === 'Select and copy by hand');
    await ev(() => { Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true }); });
    await page.click('#copyBtn'); assert.strictEqual(await text('#copyBtn'), 'Select and copy by hand', 'a browser with no clipboard gets the same advice');
  });

  /* ---- 11. Missions ---- */
  await test('Missions: “Show me the answer” then Run completes every mission on both boards', async () => {
    await open();
    const total = await ev(() => SB.MISSIONS.length);
    assert.strictEqual(total, 19);
    const set = (id, key, value) => ev(([i, k, v]) => { const p = SB.app.ws().bench.parts.find((x) => x.id === i); if (p) p.input[k] = v; }, [id, key, value]);
    // what a learner does with their hands while each program runs
    const hands = {
      doorbell: [['btn', 'pressed', true, 700], ['btn', 'pressed', false, 700]], dimmer: [['knob', 'value', 5, 600], ['knob', 'value', 95, 600]], night: [['light', 'value', 10, 700], ['light', 'value', 90, 700]],
      parking: [['dist', 'value', 10, 700], ['dist', 'value', 60, 700]], gate: [['motion', 'pressed', true, 900], ['motion', 'pressed', false, 900]],
      e_meter: [['knob', 'value', 2, 600], ['knob', 'value', 98, 600]], e_daynight: [['light', 'value', 10, 700], ['light', 'value', 90, 700]],
      thermo: [['dht', 'temp', 2, 2400], ['dht', 'temp', 40, 2400]], fan: [['dht', 'temp', 40, 700], ['dht', 'temp', 15, 700]],
      e_stick: [['joy', 'pressed', false, 100], ['joy', 'x', 92, 500], ['joy', 'x', 50, 500], ['joy', 'pressed', true, 500]],
    };
    for (let i = 0; i < total; i++) {
      const m = await ev((n) => ({ id: SB.MISSIONS[n].id, board: SB.MISSIONS[n].board || 'uno', title: SB.MISSIONS[n].title }), i);
      if (await page.inputValue('#boardSel') !== m.board) await page.selectOption('#boardSel', m.board);
      await ev((n) => { const chip = document.querySelector(`#panel .chip[data-go="${n}"]`); if (chip) chip.click(); }, i);
      assert.strictEqual((await store()).mi, i); assert.strictEqual(await text('#panel h2'), m.title);
      assert((await steps()).every((s) => !s), `${m.id} starts with nothing ticked`);
      await page.click('#panel [data-do="answer"]');
      const st = await steps();
      assert(st.slice(0, -1).every(Boolean) && !st[st.length - 1], `${m.id}: the answer ticks every step but the last, which needs Run: ${st}`);
      await page.click('#runBtn');
      assert(/Bench check passed/.test((await outText())[0]), `${m.id}: ${(await outText()).join(' | ')}`);
      const done = () => ev((id) => !!SB.app.store().done[id], m.id);
      for (let round = 0; round < 8 && !(await done()); round++) {
        for (const [part, key, value, ms] of hands[m.id] || [[null, null, null, 600]]) { if (part) await set(part, key, value); await sleep(ms); if (await done()) break; }
      }
      assert(await done(), `${m.id} completes; steps ${await steps()}`);
      assert.strictEqual(await count('#panel .done-box'), 1); assert(await ev((n) => document.querySelector(`#panel .chip[data-go="${n}"]`).classList.contains('done'), i), 'its circle turns green');
      await page.click('#runBtn');
    }
    assert.strictEqual(Object.keys((await store()).done).length, 19);
    assert.strictEqual(await text('#panel .done-box .btn'), 'Try Free build', 'after the last mission there is nowhere further to go');
    await page.click('#panel .done-box .btn'); assert.strictEqual((await store()).mode, 'free');
  });

  await test('Missions: “Next mission” goes down each board’s own list, whatever order the missions were added in', async () => {
    await open();
    // finish a mission the quick way: take the answer, then say what a run would have seen
    const finish = async (i, got) => {
      await ev((n) => document.querySelector(`#panel .chip[data-go="${n}"]`).click(), i);
      await page.click('#panel [data-do="answer"]');
      await ev((g) => { Object.assign(SB.app.ws().got, g); }, got); await page.click('#modeMission'); await frame();
      assert.strictEqual(await count('#panel .done-box'), 1, `mission ${i} is complete`);
    };
    await finish(7, { open: true, closed: true }); // Robot gate was the last UNO mission when there were 15
    assert.strictEqual(await text('#panel .done-box .btn'), 'Next mission'); await page.click('#panel .done-box .btn');
    assert.strictEqual((await store()).mi, 15, 'the UNO missions added later come straight after it');
    assert.strictEqual(await text('#panel h2'), 'Colour mixer'); assert.strictEqual(await text('#panel .eyebrow'), 'UNO-style mission 9 of 11');
    assert.deepStrictEqual(await ev(() => [...document.querySelectorAll('#panel .chip')].map((c) => Number(c.dataset.go))), [0, 1, 2, 3, 4, 5, 6, 7, 15, 16, 17]);
    await finish(17, { hot: true, cool: true }); // Cooling fan, now the last UNO mission
    await page.click('#panel .done-box .btn');
    let s = await store();
    assert.deepStrictEqual([s.mi, s.board], [8, 'esp32'], 'after the last UNO mission comes the first ESP32 one'); assert.strictEqual(await page.inputValue('#boardSel'), 'esp32');
    await finish(14, { twin: true });
    await page.click('#panel .done-box .btn');
    assert.strictEqual((await store()).mi, 18); assert.strictEqual(await text('#panel h2'), 'Stick signals'); assert.strictEqual(await text('#panel .eyebrow'), 'ESP32-S3 mission 8 of 8');
    await finish(18, { three: true });
    assert.strictEqual(await text('#panel .done-box .btn'), 'Try Free build', 'the last ESP32 mission is the end of the road');
    // a save from before the new missions opens where it was left: the first 15 have not moved
    await open({ m: {}, mi: 12, mode: 'mission', board: 'esp32', lastMi: { uno: 5, esp32: 12 }, done: {} });
    assert.strictEqual(await text('#panel h2'), 'Knob meter'); await page.selectOption('#boardSel', 'uno'); assert.strictEqual(await text('#panel h2'), 'Night light');
  });

  /* ---- anonymous counts: what the app tells its host ---- */
  // what has been sent since last asked. A page that is closing may add where its learner stopped; "now" leaves those out.
  const sent = async () => { await sleep(150); return told.splice(0); };
  const sentNow = async () => (await sent()).filter((p) => !p.startsWith('stop:'));
  /* Phrases sent in the same moment can reach the server in either order (WebKit sometimes swaps them), and a counter
     that only adds one to a total does not care. So what arrived is compared without its order. */
  const sentIs = (got, want, msg) => assert.deepStrictEqual([...got].sort(), [...want].sort(), msg);
  const leave = async () => { await sent(); await snap(); await page.goto(base + '/tests/blank.txt').catch(() => {}); return sent(); };
  const visit = async (query) => { await snap(); await page.goto(base + '/' + query); await page.waitForFunction(() => window.SB && window.SB.app && document.querySelector('#bench').childElementCount > 0); };

  await test('Counts: a first visit, then a mission started, helped, finished, and how long that took', async () => {
    await open(); await sent(); await open();
    sentIs(await sentNow(), ['visit', 'first'], 'a browser with nothing saved is a first-time visit');
    await plugIn();
    sentIs(await sent(), ['start:blink'], 'ticking the first step is what starts a mission');
    await click('[data-act="power"][data-k="batt"]'); await page.click('#palette .pal-item[data-type="forever"]');
    sentIs(await sent(), [], 'carrying on with it says nothing more');
    await page.click('#panel [data-do="answer"]'); sentIs(await sent(), ['answer:blink']);
    await page.click('#panel [data-do="restart"]'); await page.click('#panel [data-do="answer"]');
    sentIs(await sent(), [], 'asking for the answer again is not counted twice, and nor is starting again');
    await page.click('#runBtn'); await until(() => !!SB.app.store().done.blink, null, 15000);
    sentIs(await sent(), ['finish:blink', 'win:1'], 'the first mission a new learner finishes also says how many minutes it took');
    await page.click('#panel .done-box .btn'); await plugIn();
    sentIs(await sent(), ['start:wire']);
    await page.click('#panel [data-do="answer"]'); await page.click('#runBtn'); await until(() => !!SB.app.store().done.wire, null, 15000);
    sentIs(await sent(), ['answer:wire', 'finish:wire'], 'only the first finish is timed');
    const tally = (await store()).tally;
    assert.deepStrictEqual(tally, { 'start:blink': 1, 'answer:blink': 1, 'start:wire': 1, 'answer:wire': 1 }, 'the notes that stop double counting stay in this browser');
    // nothing that was sent says anything about the learner or their work
    assert(told.every((p) => /^[a-z0-9_:]+$/.test(p)));
  });

  await test('Counts: a returning learner, Free build, and the step someone was on when they left', async () => {
    // a save from before counting existed: a visit, but not a first one, and finished missions are not counted again
    await open({ m: {}, mi: 2, mode: 'mission', board: 'uno', done: { blink: true, wire: true }, lastMi: {} });
    sentIs(await sentNow(), ['visit']);
    assert.deepStrictEqual((await store()).tally, {});
    assert.deepStrictEqual(await leave(), [], 'leaving a mission that was never started says nothing');
    await open({ m: {}, mi: 2, mode: 'mission', board: 'uno', done: { blink: true }, lastMi: {} }); await sent();
    await plugIn(); sentIs(await sent(), ['start:traffic']);
    assert.deepStrictEqual(await leave(), ['stop:traffic:1'], 'power is step 0, so the first unticked step is 1');
    // further in, the number moves on; a finished mission, or Free build, reports no stopping place
    await open({ m: {}, mi: 2, mode: 'mission', board: 'uno', done: {}, lastMi: {}, tally: { 'start:traffic': 1 } }); await sent();
    await page.click('#panel [data-do="answer"]'); sentIs(await sent(), ['answer:traffic'], 'already started, so only the answer is new');
    assert.deepStrictEqual(await leave(), ['stop:traffic:4'], 'everything but the last step, which needs a run');
    await open({ m: {}, mi: 0, mode: 'mission', board: 'uno', done: {}, lastMi: {} }); await sent();
    await page.click('#panel [data-do="answer"]'); await page.click('#runBtn'); await until(() => !!SB.app.store().done.blink, null, 15000);
    sentIs(await sent(), ['answer:blink', 'start:blink', 'finish:blink'], 'someone who has been here before is not timed');
    assert.deepStrictEqual(await leave(), [], 'a finished mission has no stopping place');
    await open({ m: {}, mi: 2, mode: 'mission', board: 'uno', done: {}, lastMi: {}, tally: { 'start:traffic': 1 } }); await sent();
    await page.click('#modeFree'); sentIs(await sent(), ['free']);
    await page.click('#modeMission'); await page.click('#modeFree'); await page.click('#panel [data-add="led"]');
    sentIs(await sent(), [], 'Free build is counted once each time the page is opened');
    assert.deepStrictEqual(await leave(), [], 'and leaving from Free build is not stopping a mission');
    await open({ m: {}, mi: 0, mode: 'free', board: 'esp32', done: {}, lastMi: {} });
    sentIs(await sentNow(), ['visit', 'free'], 'a page that opens in Free build counts it straight away');
    // notes damaged by hand are simply started afresh
    await open({ m: {}, mi: 0, mode: 'mission', board: 'uno', done: {}, lastMi: {}, tally: 'nonsense' });
    assert.deepStrictEqual((await store()).tally, {}); sentIs(await sentNow(), ['visit']);
  });

  await test('Counts: ?counts shows what is sent, ?counts=off stops this browser being counted', async () => {
    await open(); await sent();
    assert.strictEqual(await count('#countBox'), 0, 'no preview unless it is asked for');
    await visit('?counts');
    sentIs(await sentNow(), ['visit']);
    assert(/^Counts previewSent as totals\. Nothing here says who you are\.visit$/.test(await text('#countBox')), await text('#countBox'));
    await plugIn();
    assert.deepStrictEqual(await ev(() => [...document.querySelectorAll('#countBox li')].map((li) => li.textContent)), ['visit', 'start:blink']);
    assert.strictEqual(await count('#countBox'), 1, 'one box, kept up to date'); sentIs(await sent(), ['start:blink']);
    // off: the preview still shows what would have gone, and nothing does
    await visit('?counts=off'); await sent();
    await page.click('#panel [data-do="answer"]'); await page.click('#modeFree');
    assert(/This browser is not being counted\. These would have been sent:visitanswer:blinkfree$/.test(await text('#countBox')), await text('#countBox'));
    sentIs(await sent(), []);
    assert.strictEqual((await store()).tally.off, 1);
    await visit(''); await page.click('#modeMission'); await page.click('#modeFree');
    sentIs(await sent(), [], 'it stays off on later visits, with nothing in the address'); assert.strictEqual(await count('#countBox'), 0);
    assert.deepStrictEqual(await leave(), []);
    // and back on
    await visit('?board=x&counts=on');
    sentIs(await sentNow(), ['visit', 'free']); assert.strictEqual((await store()).tally.off, undefined);
    assert(/Sent as totals/.test(await text('#countBox')));
    await visit('?counts=maybe'); sentIs(await sentNow(), ['visit', 'free'], 'any other word just shows the preview'); assert.strictEqual(await count('#countBox'), 1);
    await visit('?discounts=off'); sentIs(await sentNow(), ['visit', 'free'], 'a different word in the address is not ours'); assert.strictEqual(await count('#countBox'), 0);
    // a browser that will not send (an old one, or a blocker) changes nothing for the learner
    await open(); await sent();
    await ev(() => { navigator.sendBeacon = () => { throw new Error('blocked'); }; });
    await plugIn(); await page.click('#modeFree'); await page.click('#panel [data-add="led"]');
    assert.strictEqual((await parts()).length, 1); sentIs(await sent(), []);
    assert.strictEqual((await store()).tally['start:blink'], 1);
  });

  await test('Missions: moving between them, starting over, and the “Still needed” notes', async () => {
    await open();
    await page.click('#panel .chip[data-go="2"]');
    assert.strictEqual(await text('#panel h2'), 'Traffic light'); assert.strictEqual(await text('#panel .eyebrow'), 'UNO-style mission 3 of 11'); assert.strictEqual(await count('#panel .chip.cur'), 1);
    assert.strictEqual((await parts()).length, 3, 'each mission brings its own parts'); assert.strictEqual(await count('[data-act="delpart"]'), 0, 'which cannot be removed');
    assert.strictEqual(await count('#panel .step details'), 5); assert.deepStrictEqual(await needs(), [], 'no notes before there is a program');
    await page.click('#panel .step details summary'); assert(await ev(() => document.querySelector('#panel .step details').open), 'a hint opens');
    await page.click('#palette .pal-item[data-type="wait"]');
    assert(/^Still needed: The green light \(pin D8\) is never turned ON/.test((await needs())[0]), (await needs()).join('|'));
    // answer, run, and "Next mission"
    await page.click('#panel [data-do="answer"]'); await page.click('#runBtn');
    await until(() => !!SB.app.store().done.traffic, null, 15000);
    assert.strictEqual(await text('#panel .done-box .btn'), 'Next mission');
    await page.click('#panel .done-box .btn');
    assert.strictEqual((await store()).mi, 3); assert.strictEqual(await text('#runBtn'), 'Run', 'changing mission stops the program');
    // a finished mission stays finished, and "Start over" gives a clean bench
    await page.click('#panel .chip[data-go="2"]');
    assert(await ev(() => document.querySelector('#panel .chip[data-go="2"]').classList.contains('done'))); assert.strictEqual((await wires()).length, 6, 'the bench is as it was left');
    await page.click('#panel [data-do="restart"]');
    assert.deepStrictEqual([(await wires()).length, (await blocks()).length, (await ws()).power], [0, 0, { usb: false, batt: false }], 'unplugged again too'); assert((await steps()).every((s) => !s));
    assert((await store()).done.traffic, 'starting over does not take the tick away');
    // a run with two lights on together is called out under the last step
    await page.click('#panel [data-do="answer"]');
    await ev(() => { SB.app.ws().program = [SB.B('forever', {}, [SB.B('pin_on', { pin: 'D8', state: 'on' }), SB.B('pin_on', { pin: 'D9', state: 'on' }), SB.B('pin_on', { pin: 'D10', state: 'on' }), SB.B('wait', { secs: 0.2 }), SB.B('pin_on', { pin: 'D8', state: 'off' }), SB.B('pin_on', { pin: 'D9', state: 'off' }), SB.B('pin_on', { pin: 'D10', state: 'off' }), SB.B('wait', { secs: 0.2 })])]; SB.app.ws().got = {}; });
    await page.click('#runBtn'); await until(() => [...document.querySelectorAll('#panel .need')].some((e) => !e.hidden && /more than one light was on/.test(e.textContent)));
    await page.click('#runBtn');
    // the first mission has no parts at all
    await page.click('#panel .chip[data-go="0"]'); await plugIn(); await frame();
    assert(/No parts needed for this one/.test(await text('#benchHint')));
    // a mission survives its own checks breaking: the step is just not ticked
    await ev(() => { SB.MISSIONS[0].steps[1].check = () => { throw new Error('broken check'); }; SB.MISSIONS[0].steps[1].need = () => { throw new Error('broken note'); }; SB.MISSIONS[0].observe = () => { throw new Error('broken watcher'); }; });
    await page.click('#palette .pal-item[data-type="wait"]'); await page.click('#runBtn'); await sleep(200);
    assert.strictEqual((await steps())[1], false);
  });

  /* ---- 12. Boards and modes ---- */
  await test('Boards: the dropdown swaps the bench, the blocks and the missions, and each board keeps its own place', async () => {
    await open();
    await page.click('#panel .chip[data-go="3"]'); await page.click('#palette .pal-item[data-type="wait"]');
    await page.selectOption('#boardSel', 'esp32');
    let s = await store();
    assert.deepStrictEqual([s.board, s.mi, s.mode], ['esp32', 8, 'mission'], 'the first ESP32 mission');
    assert.strictEqual(await text('#panel .eyebrow'), 'ESP32-S3 mission 1 of 8'); assert.strictEqual(await count('#panel .chip'), 8);
    assert.strictEqual(await count('#palette .pal-item[data-type="rgb"]'), 1); assert(await count('#palette .pal-item[data-type^="oled_"]') >= 6);
    assert(/ESP32/.test(await page.getAttribute('#bench', 'aria-label'))); assert(await count(PIN('GPIO4')) === 1 && await count(PIN('D8')) === 0);
    await page.click('#panel .chip[data-go="10"]');
    await page.selectOption('#boardSel', 'uno');
    assert.strictEqual((await store()).mi, 3, 'back to where the UNO was left'); assert.deepStrictEqual(await blocks(), ['wait']);
    await page.selectOption('#boardSel', 'esp32'); assert.strictEqual((await store()).mi, 10, 'and the ESP32 too');
    await ev(() => { const sel = document.querySelector('#boardSel'); sel.value = 'esp32'; sel.dispatchEvent(new Event('change')); }); // choosing the same board again changes nothing
    assert.strictEqual((await store()).mi, 10);
    // Free build has one bench for each board
    await page.click('#modeFree');
    assert(await bodyHas('mode-free')); assert.strictEqual(await text('#panel .eyebrow'), 'Free build · ESP32-S3 board');
    assert.strictEqual(await count('#panel [data-add="oled"]'), 1);
    await add('led:red');
    await page.selectOption('#boardSel', 'uno');
    assert.strictEqual((await parts()).length, 0); assert.strictEqual(await count('#panel [data-add="oled"]'), 0, 'the UNO drawer has no screen');
    await add('button', 'buzzer');
    await page.selectOption('#boardSel', 'esp32'); assert.deepStrictEqual((await parts()).map((p) => p.type), ['led']);
    await page.click('#modeMission'); assert.strictEqual((await store()).mi, 10); assert(!(await bodyHas('mode-free')));
    await page.click('#modeFree'); await page.selectOption('#boardSel', 'uno'); assert.deepStrictEqual((await parts()).map((p) => p.type), ['button', 'buzzer']);
  });

  /* ---- 13. Typing MicroPython ---- */
  const typePy = async (code) => { await page.fill('#edText', code); await sleep(450); }; // the app reads the code a moment after typing stops
  const edMsg = () => text('#edMsg');
  await test('Python editor: typed code becomes blocks, mistakes are explained, and nothing is lost', async () => {
    await open(); await freeBuild(); await plugIn();
    await page.click('#edPython');
    assert(await bodyHas('ed-python')); assert((await store()).editor === 'python'); assert(!(await hidden('#edit'))); assert(await hidden('#py'));
    assert(/# Type your MicroPython here/.test(await page.inputValue('#edText')), 'an empty program gets a starting point');
    assert.deepStrictEqual(await blocks(), []);
    await typePy('led = Pin("D8", Pin.OUT)\nwhile True:\n    led.value(1)\n    time.sleep(0.5)\n    led.value(0)\n    time.sleep(0.5)\n');
    assert.deepStrictEqual(await blocks(), ['forever', 'pin_on', 'wait', 'pin_on', 'wait'], 'the blocks follow the code');
    assert.strictEqual(await count('#program .blk'), 5); assert.strictEqual(await text('#edGutter'), '1\n2\n3\n4\n5\n6\n7'); assert.strictEqual(await count('#edHl .l'), 7);
    assert(await hidden('#edMsg'), 'nothing to say about correct code');
    // in Python mode the blocks are a picture of the code: they cannot be edited, dragged, deleted or added to
    await ev(() => { const s = document.querySelector('#program select[data-p="pin"]'); s.value = 'D9'; s.dispatchEvent(new Event('change', { bubbles: true })); });
    await ev(() => document.querySelector('#program .blk-x').click());
    await ev(() => document.querySelector('#palette .pal-item').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })));
    await page.focus('#palette .pal-item'); await page.keyboard.press('Enter');
    const p0 = await ev(() => SB.app.ws().program[0].body[0].f.pin);
    assert.strictEqual(p0, 'D8'); assert.strictEqual((await blocks()).length, 5);
    // a mistake: the message names the line, the line is marked, and the blocks keep the last version that worked
    await typePy('led = Pin("D8", Pin.OUT)\nwhile True\n    led.value(1)\n');
    assert(/Line 2:.*colon.*The blocks show the last version that worked/.test(await edMsg()), await edMsg());
    assert.strictEqual(await count('#edHl .l.err'), 1); assert.strictEqual((await blocks()).length, 5); assert(await page.isDisabled('#tidyCodeBtn'));
    await page.click('#edMsg b'); // clicking the message itself does nothing
    await page.click('#runBtn');
    assert(/Your Python has a problem on line 2, so it cannot run yet/.test((await outText())[0])); assert.strictEqual(await text('#runBtn'), 'Run');
    assert(await hidden('#edit') && await hidden('#edMsg') && await hidden('#tidyCodeBtn'), 'the Output tab replaces the editor');
    await page.click('#tabPy'); assert(!(await hidden('#edit')) && !(await hidden('#edMsg')));
    // leaving for Blocks with a mistake in the code asks first
    await page.click('#edBlocks');
    assert(/Line 2 still has a problem/.test(await edMsg())); assert((await store()).editor === 'python', 'still in Python');
    await page.click('#edMsg [data-ed="stay"]');
    assert(/Line 2:/.test(await edMsg())); assert(await ev(() => document.activeElement.id === 'edText'), 'the cursor is back in the code');
    await page.click('#edBlocks'); await page.click('#edMsg [data-ed="leave"]');
    assert((await store()).editor === 'blocks'); assert.strictEqual((await blocks()).length, 5, 'the last working version is kept'); assert.strictEqual((await ws()).pyText, undefined, 'the broken text is let go');
    assert(!(await hidden('#py'))); assert(await hidden('#edit'));
    await page.click('#edBlocks'); // already in Blocks: nothing happens
    // back to Python: the code is written out again from the blocks
    await page.click('#edPython');
    assert(/pin_d8 = Pin\("D8", Pin\.OUT\)/.test(await page.inputValue('#edText')));
  });

  await test('Python editor: helper notes, Tidy code, Run with the running line lit, and Copy', async () => {
    await open(); await freeBuild(); await plugIn();
    const [knob] = await add('knob');
    await wire(TERM(knob, 'out'), PIN('A0')); await wire(TERM(knob, 'vcc'), PIN('5V')); await wire(TERM(knob, 'gnd'), PIN('GND1'));
    await page.click('#edPython');
    await typePy('');
    await page.click('#runBtn'); assert(/Your program does not do anything yet\. Type some code first/.test((await outText())[0])); await page.click('#tabPy');
    await typePy('k = ADC(Pin("A0"))\nwhile True:\n    print(read_percent(k))\n    time.sleep(0.1)\n');
    assert(/read_percent is a helper that SparkBop knows/.test(await edMsg())); assert(await ev(() => document.querySelector('#edMsg').classList.contains('note')));
    await page.click('#runBtn');
    assert.strictEqual(await text('#runBtn'), 'Stop');
    await until(() => document.querySelectorAll('#edHl .l.active').length > 0);
    await until(() => [...document.querySelectorAll('#out > div')].some((d) => d.textContent === '50'));
    await page.type('#edText', ' '); assert.strictEqual(await text('#runBtn'), 'Run', 'typing stops the program'); await sleep(450);
    // Run reads the code as it is right now, without waiting
    await page.fill('#edText', 'print("now")\n'); await page.click('#runBtn');
    await until(() => [...document.querySelectorAll('#out > div')].some((d) => d.textContent === 'now'));
    await until(() => document.querySelector('#runBtn').textContent === 'Run'); await page.click('#tabPy');
    // Tidy code rewrites it the standard way, with the helpers a real board needs
    await typePy('k = ADC(Pin("A0"))\nprint(read_percent(k))\n');
    await page.click('#tidyCodeBtn');
    const tidy = await page.inputValue('#edText');
    assert(/def read_percent\(adc\):/.test(tidy) && /knob_a0 = ADC\(Pin\("A0"\)\)/.test(tidy), tidy); assert(await hidden('#edMsg'), 'no note once the helper is written out');
    await typePy('print(\n'); await ev(() => { const b = document.querySelector('#tidyCodeBtn'); b.disabled = false; b.click(); });
    assert.strictEqual(await page.inputValue('#edText'), 'print(\n', 'Tidy leaves broken code alone');
    await typePy('print("copy me")\n'); await catchCopy(); await page.click('#copyBtn'); await until(() => document.querySelector('#copyBtn').textContent === 'Copied');
    assert.strictEqual(await copiedText(), 'print("copy me")\n', 'Copy takes what is in the editor');
  });

  await test('Python editor: Tab, Enter, Backspace and Esc behave like a code editor', async () => {
    await open(); await freeBuild(); await page.click('#edPython');
    const val = () => page.inputValue('#edText');
    await page.fill('#edText', ''); await page.focus('#edText');
    await page.keyboard.type('while True:'); await page.keyboard.press('Enter');
    assert.strictEqual(await val(), 'while True:\n    ', 'Enter after a colon moves in one level');
    await page.keyboard.type('time.sleep(1)'); await page.keyboard.press('Enter');
    assert.strictEqual(await val(), 'while True:\n    time.sleep(1)\n    ', 'Enter keeps the level');
    await page.keyboard.press('Backspace');
    assert.strictEqual(await val(), 'while True:\n    time.sleep(1)\n', 'Backspace steps back a whole level');
    await page.keyboard.press('Tab'); await page.keyboard.type('  '); await page.keyboard.press('Backspace');
    assert.strictEqual(await val(), 'while True:\n    time.sleep(1)\n    ', 'and tidies a level that is not a multiple of four');
    await page.keyboard.type('x'); await page.keyboard.press('Backspace'); await page.keyboard.press('Backspace');
    assert.strictEqual(await val(), 'while True:\n    time.sleep(1)\n', 'Backspace after a letter removes just the letter');
    await page.keyboard.type('if count > 1:  # why'); await page.keyboard.press('Enter');
    assert((await val()).endsWith('# why\n    '), 'a comment after the colon is fine');
    await page.keyboard.press('Shift+Tab'); await page.keyboard.press('a');
    await page.focus('#edText'); await page.keyboard.press('Escape');
    assert(await ev(() => document.activeElement.id !== 'edText'), 'Esc leaves the editor, so the keyboard can reach the rest of the page');
    await sleep(450);
  });

  await test('Python editor: each mission keeps its own code, and typed code can complete a mission', async () => {
    await open(); await page.click('#edPython'); await plugIn();
    await typePy('led = Pin("D13", Pin.OUT)\nwhile True:\n    led.value(1)\n    time.sleep(0.2)\n    led.value(0)\n    time.sleep(0.2)\n');
    assert.deepStrictEqual((await steps()).slice(0, 3), [true, true, true], 'the mission ticks steps from typed code');
    await page.click('#runBtn'); await until(() => !!SB.app.store().done.blink, null, 10000); await page.click('#runBtn');
    await page.click('#panel .chip[data-go="1"]');
    assert(/# Type your MicroPython here/.test(await page.inputValue('#edText')), 'a new mission starts with its own empty editor');
    await typePy('# my notes\nprint("two")\n');
    await page.click('#panel .chip[data-go="0"]');
    assert(/led = Pin\("D13", Pin\.OUT\)/.test(await page.inputValue('#edText')));
    await page.click('#panel .chip[data-go="1"]');
    assert.strictEqual(await page.inputValue('#edText'), '# my notes\nprint("two")\n', 'comments and layout are kept exactly as typed');
    await page.click('#panel [data-do="answer"]');
    assert(/pin_d8 = Pin\("D8", Pin\.OUT\)/.test(await page.inputValue('#edText')), 'the answer replaces the code');
    await reload();
    assert((await store()).editor === 'python'); assert(/pin_d8 = Pin\("D8", Pin\.OUT\)/.test(await page.inputValue('#edText')), 'Python mode and the code survive a reload');
  });

  /* ---- 14. Saving, reloading and old or damaged saves ---- */
  await test('Saving: everything comes back after a reload, even one straight after a change', async () => {
    await open(); await freeBuild('esp32'); await plugIn();
    const [led] = await add('led:yellow');
    await wire(TERM(led, 'a'), PIN('GPIO4'));
    await page.click('#palette .pal-item[data-type="rgb"]');
    await reload(); // no pause: the app saves as the page closes
    let s = await store();
    assert.deepStrictEqual([s.mode, s.board, s.editor], ['free', 'esp32', 'blocks']);
    assert.deepStrictEqual((await parts()).map((p) => p.type + ':' + p.color), ['led:yellow']); assert.deepStrictEqual(await wires(), [{ part: led, term: 'a', pin: 'GPIO4' }]);
    assert.deepStrictEqual(await blocks(), ['rgb']); assert.deepStrictEqual((await ws()).power, { usb: true, batt: false });
    assert.strictEqual(await page.inputValue('#boardSel'), 'esp32'); assert.strictEqual(await count(PART(led)), 1);
    // and without a reload, a moment after any change
    await page.click('#palette .pal-item[data-type="wait"]'); await sleep(500);
    const saved = await ev(() => JSON.parse(localStorage.getItem('sparkbench.v1')));
    assert.deepStrictEqual(saved.frees.esp32.program.map((b) => b.type), ['rgb', 'wait']);
    assert.strictEqual(await ev(() => Object.keys(localStorage).length), 1, 'the app keeps one thing in the browser, and nothing else');
  });

  await test('Saving: old and damaged saves still open', async () => {
    const boots = async (label) => { assert(await count('#bench [data-act="pin"]') > 10, label + ': the bench is drawn'); assert(await count('#palette .pal-item') > 5, label + ': the blocks are there'); };
    await open(null, '{not json'); await boots('unreadable text');
    assert.deepStrictEqual([(await store()).mode, (await store()).mi], ['mission', 0]);
    await open(null, '"just a string"'); await boots('the wrong kind of thing'); assert.strictEqual((await store()).board, 'uno');
    await open({ mi: 3 }); await boots('missing its missions'); assert.strictEqual((await store()).mi, 0, 'a save without its main part is ignored');
    await open({ m: {}, mi: 99, mode: 'mission', editor: 'word', frees: 'no', lastMi: 'no', done: {} }); await boots('nonsense values');
    let s = await store(); assert.deepStrictEqual([s.mi, s.editor, s.frees, s.board], [18, 'blocks', {}, 'esp32'], 'the mission number is brought back in range, and the board follows the mission');
    await open({ m: {}, mi: -5, mode: 'mission', done: {} }); assert.strictEqual((await store()).mi, 0);
    // from before there were two boards: one free bench, and no board named
    await open({ m: {}, mi: 2, mode: 'free', done: { blink: true }, free: { bench: { parts: [{ id: 'a', type: 'led', x: 20, y: 18, color: 'red', input: {} }], wires: [{ part: 'a', term: 'a', pin: 'D8' }] }, program: [], got: {} }, power: { usb: true } });
    s = await store(); await boots('a save from the first version');
    assert.deepStrictEqual([s.board, s.mode, s.free, s.power], ['uno', 'free', undefined, undefined]); assert.strictEqual((await parts()).length, 1); assert.strictEqual((await wires()).length, 1);
    // from when Free build had its own board picker
    await open({ m: {}, mi: 0, mode: 'free', freeBoard: 'esp32', frees: {}, done: {} }); s = await store();
    assert.deepStrictEqual([s.board, s.freeBoard], ['esp32', undefined]);
    await open({ m: {}, mi: 9, mode: 'free', freeBoard: 'nope', frees: {}, done: {} }); assert.strictEqual((await store()).board, 'esp32', 'an unknown board falls back to the mission\'s board');
    // the saved mission belongs to another board than the saved board: the board wins
    await open({ m: {}, mi: 2, mode: 'mission', board: 'esp32', lastMi: { esp32: 11 }, done: {} }); assert.strictEqual((await store()).mi, 11, 'and goes to where that board was left');
    await open({ m: {}, mi: 2, mode: 'mission', board: 'esp32', lastMi: { esp32: 4 }, done: {} }); assert.strictEqual((await store()).mi, 8, 'a remembered place on the wrong board is ignored');
    await open({ m: {}, mi: 10, mode: 'mission', board: 'uno', lastMi: {}, done: {} }); assert.strictEqual((await store()).mi, 0);
  });

  await test('Saving: a bench or program with things this version does not know is cleaned up, not thrown away', async () => {
    const junk = {
      bench: {
        parts: [{ id: 'ok', type: 'led', x: 20, y: 18, color: 'red', input: {} }, { id: 'btn', type: 'button', x: 200, y: 18, input: { pressed: true } }, { id: 'old', type: 'laser', x: 300, y: 18, input: {} },
          null, { id: 'nowhere', type: 'led', x: 'left', y: 18 }, { id: 'bare', type: 'knob', x: 400, y: 18 }, { id: 'odd', type: 'knob', x: 500, y: 18, input: 'high' }],
        wires: [{ part: 'ok', term: 'a', pin: 'D8' }, { part: 'ok', term: 'k', pin: 'GPIO4' }, { part: 'old', term: 'a', pin: 'D9' }, { part: 'ok', term: 'zz', pin: 'D9' }, null,
          { part: 'btn', term: 'p1', to: { part: 'ok', term: 'k' } }, { part: 'btn', term: 'p2', to: { part: 'old', term: 'a' } }, { part: 'btn', term: 'p2', to: { part: 'ok', term: 'zz' } }, { part: 'btn', term: 'p2' }],
      },
      program: [{ id: 'a', type: 'wait', f: { secs: 1 } }, { id: 'b', type: 'teleport', f: {} }, null, { id: 'c', type: 'wait' }, { id: 'd', type: 'wait', f: 'soon' },
        { id: 'e', type: 'forever', f: {}, body: 'everything' }, { id: 'f', type: 'if', f: { cond: { k: 'button', pin: 'D2' } }, body: [{ id: 'g', type: 'wait', f: { secs: 2 } }, { id: 'h', type: 'nope', f: {} }] }],
      got: 'yes',
    };
    await open({ m: {}, mi: 0, mode: 'free', board: 'uno', frees: { uno: junk }, done: {} });
    assert.deepStrictEqual((await parts()).map((p) => p.id), ['ok', 'btn', 'bare', 'odd']);
    const knobStart = await ev(() => SB.PARTS.knob.input);
    assert.deepStrictEqual((await parts()).map((p) => p.input), [{}, { pressed: false }, knobStart, knobStart], 'a held button comes back released, and a knob with no saved position gets its usual one');
    assert.deepStrictEqual(await wires(), [{ part: 'ok', term: 'a', pin: 'D8' }, { part: 'btn', term: 'p1', to: { part: 'ok', term: 'k' } }]);
    assert.deepStrictEqual(await blocks(), ['wait', 'forever', 'if', 'wait']); assert.deepStrictEqual((await ws()).got, {});
    const p = (await ws()).program; assert.deepStrictEqual([p[1].body, p[2].else], [[], []], 'missing gaps are put back');
    assert.strictEqual(await count('#program .blk'), 4); assert.strictEqual(await count('#bench .part'), 4);
    for (const broken of [{ bench: 'none' }, { bench: { parts: 'none' } }, { bench: { parts: [], wires: 'none' }, program: 'none' }, {}]) {
      await open({ m: {}, mi: 0, mode: 'free', board: 'uno', frees: { uno: broken }, done: {} });
      assert.deepStrictEqual([(await parts()).length, (await wires()).length, (await blocks()).length], [0, 0, 0]);
    }
    // a saved mission bench is repaired the same way, and a screen saved on the ESP32 opens without trouble
    await open({ m: { blink: { bench: null, program: [{ id: 'a', type: 'wait', f: { secs: 1 } }] } }, mi: 0, mode: 'mission', board: 'uno', done: {} });
    assert.deepStrictEqual(await blocks(), ['wait']);
    await open({ m: {}, mi: 8, mode: 'free', board: 'esp32', done: {}, frees: { esp32: { bench: { parts: [{ id: 'o', type: 'oled', n: 2, x: 20, y: 18, input: {} }], wires: [{ part: 'o', term: 'scl', pin: 'GPIO9' }] }, program: [{ id: 'a', type: 'oled_show', f: { scr: '2' } }], got: {}, power: { usb: true, batt: false } } } });
    assert.strictEqual(await count('#bench .part'), 1); assert.strictEqual(await count('#program select[data-p="scr"]'), 1);
  });

  await test('Saving: the app still works when the browser will not let it save', async () => {
    const page1 = page, cdp1 = cdp;
    page = await context.newPage();
    await page.route('**/*', (route) => (route.request().url().startsWith(base) ? route.continue() : route.abort()));
    const seen = []; page.on('pageerror', (e) => seen.push(e.message));
    if (cdp1) { cdp = await context.newCDPSession(page); await cdp.send('Profiler.enable'); await cdp.send('Profiler.startPreciseCoverage', { callCount: true, detailed: true }); }
    await page.addInitScript(() => { Storage.prototype.getItem = () => { throw new Error('storage is blocked'); }; Storage.prototype.setItem = () => { throw new Error('storage is blocked'); }; });
    try {
      await page.goto(base);
      await page.waitForFunction(() => window.SB && window.SB.app && document.querySelector('#bench').childElementCount > 0);
      await page.click('#modeFree'); await page.click('#panel [data-add="led"]'); await page.click('#palette .pal-item[data-type="wait"]'); await sleep(450);
      assert.strictEqual((await parts()).length, 1); assert.deepStrictEqual(await blocks(), ['wait']);
      await snap(); await page.reload(); await page.waitForFunction(() => window.SB && window.SB.app);
      assert.strictEqual((await store()).mode, 'mission', 'nothing was kept, and nothing broke');
      assert.deepStrictEqual(seen, []);
      await snap();
    } finally { await page.close(); page = page1; cdp = cdp1; }
  });

  /* ---- 15. Awkward moments: things that should not break the page ---- */
  await test('Awkward: wobbles, wrong buttons and half-finished gestures', async () => {
    await open(); await freeBuild(); await plugIn();
    const [led, knob] = await add('led:red', 'knob');
    // a wire dragged away and back to the leg it started from joins nothing
    const leg = await mid(TERM(led, 'a'));
    await page.mouse.move(leg.x, leg.y); await page.mouse.down(); await page.mouse.move(leg.x + 60, leg.y + 40, { steps: 3 }); await page.mouse.move(leg.x, leg.y, { steps: 3 }); await page.mouse.up(); await frame();
    assert.deepStrictEqual(await wires(), []); assert.strictEqual(await count('.term.pend'), 0);
    // the right mouse button does nothing on the bench
    const body = await mid(PART(led) + ' > rect'); await page.mouse.click(body.x, body.y, { button: 'right' }); await page.mouse.click(leg.x, leg.y, { button: 'right' }); await frame();
    assert.strictEqual(await count('.term.pend'), 0);
    // a press on a block, or on a part in the parts bar, that wobbles a little still counts as a click
    await page.click('#palette .pal-item[data-type="wait"]');
    const pal = await mid('#palette .pal-item[data-type="tone"]');
    await page.mouse.move(pal.x, pal.y); await page.mouse.down(); await page.mouse.move(pal.x + 3, pal.y + 2); await page.mouse.up();
    assert.deepStrictEqual(await blocks(), ['wait', 'tone'], 'the block was added');
    await page.click('.expand-btn[data-expand="bench"]'); await frame();
    const item = await mid('#partsBar .pb-item[data-type="button"]');
    await page.mouse.move(item.x, item.y); await page.mouse.down(); await page.mouse.move(item.x + 3, item.y + 2); await page.mouse.up();
    assert.strictEqual((await parts()).length, 3, 'the part was added'); assert.strictEqual(await count('.pb-ghost'), 0);
    await page.keyboard.press('Escape');
  });

  await test('Awkward: the bench and program change underneath a gesture', async () => {
    await open(); await freeBuild(); await plugIn();
    const [led, knob, joy] = await add('led:red', 'knob', 'joystick');
    const saved = await parts();
    const redraw = async () => { const c = await matPoint(745, 625); await page.mouse.click(c.x, c.y); await frame(); }; // a click on the empty mat
    const putBack = async () => { await ev((ps) => { SB.app.ws().bench.parts = ps; }, saved); await redraw(); };
    // a part that disappears while it is being moved, slid or steered
    for (const sel of [PART(led) + ' > rect', `[data-act="slider"][data-part="${knob}"]`, `[data-act="pad"][data-part="${joy}"]`]) {
      await putBack();
      const at = await mid(sel);
      await page.mouse.move(at.x, at.y); await page.mouse.down(); await page.mouse.move(at.x + 10, at.y + 5);
      await ev(() => { SB.app.ws().bench.parts = []; }); await page.mouse.move(at.x + 30, at.y + 20); await page.mouse.up(); await frame();
      assert.strictEqual(await count('#bench .part'), 0);
    }
    // the bench is hidden while a part is being dragged (another panel was expanded): the part stays on the mat
    await putBack();
    const at = await mid(PART(led) + ' > rect');
    await page.mouse.move(at.x, at.y); await page.mouse.down(); await page.mouse.move(at.x + 10, at.y + 5);
    await ev(() => document.body.classList.add('max-blocks')); await page.mouse.move(at.x + 40, at.y + 30); await page.mouse.up();
    await ev(() => document.body.classList.remove('max-blocks')); await frame();
    const p = (await parts())[0]; assert(p.x >= 4 && p.y >= 16 && p.x < 760, 'still on the mat');
    // wires left pointing at nothing are simply not drawn
    await ev((id) => { const w = SB.app.ws().bench.wires; w.push({ part: 'ghost', term: 'a', pin: 'D8' }, { part: id, term: 'a', to: { part: 'ghost', term: 'a' } }, { part: id, term: 'k', pin: 'D99' }, { part: id, term: 'k', pin: 'GND1' }); }, led);
    await redraw();
    assert.strictEqual(await count('#bench .wire'), 1, 'only the real wire is drawn');
    // a block that is no longer in the program: its controls do nothing, and a block dropped into its gap lands at the end
    await page.click('#palette .pal-item[data-type="forever"]'); await page.click('#palette .pal-item[data-type="wait"]');
    const gap = await mid('#program .stack[data-list$=".body"]'), pal = await mid('#palette .pal-item[data-type="tone"]');
    await page.mouse.move(pal.x, pal.y); await page.mouse.down(); await page.mouse.move(gap.x, gap.y, { steps: 4 });
    await ev(() => { SB.app.ws().program = [SB.B('print_text')]; }); await page.mouse.up();
    assert.deepStrictEqual((await blocks()).sort(), ['print_text', 'tone'], 'the new block still lands in the program');
    await ev(() => { SB.app.ws().program = []; }); // the page still shows the two blocks
    await page.fill('#program input[type="text"]', 'late'); await ev(() => document.querySelector('#program .blk-x').click());
    assert.deepStrictEqual(await blocks(), []);
  });

  await test('Awkward: a field of a kind the page does not know, a watcher asking for a missing part, and one bad frame', async () => {
    await open();
    // a block whose description names a new kind of field: the field is left out, not shown as "undefined"
    await ev(() => { SB.BLOCKS.wait.parts.push({ f: 'extra', t: 'mystery', d: 1 }); });
    await page.click('#palette .pal-item[data-type="wait"]');
    assert(!/undefined/.test(await text('#program'))); assert.strictEqual(await count('#program .blk'), 1);
    // a mission whose saved bench has lost its parts still runs, and simply does not complete
    await open({ m: { dimmer: { bench: { parts: [], wires: [] }, program: [{ id: 'a', type: 'forever', f: {}, body: [{ id: 'b', type: 'wait', f: { secs: 0.05 } }] }], got: {}, power: { usb: true, batt: false } } }, mi: 4, mode: 'mission', board: 'uno', done: {} });
    assert.strictEqual(await text('#panel h2'), await ev(() => SB.MISSIONS[4].title));
    await page.click('#runBtn'); await sleep(300);
    assert.strictEqual(await text('#runBtn'), 'Stop'); assert(!(await store()).done.dimmer); await page.click('#runBtn');
    // if drawing or the clock fails once, the page reports it and carries on
    const before = problems.length;
    await ev(() => { window.realDraw = SB.drawBoard; window.realView = SB.view; SB.drawBoard = () => { throw new Error('bad frame'); }; });
    await page.click('#modeFree'); await sleep(150);
    await ev(() => { SB.drawBoard = window.realDraw; }); await page.click('#panel [data-add="servo"]'); await frame();
    assert(await count('#bench [data-act="pin"]') > 10, 'the next frame draws normally');
    await ev(() => { SB.view = () => { throw new Error('bad tick'); }; }); await sleep(150);
    await ev(() => { SB.view = window.realView; }); await page.click('#panel [data-add="led"]'); await frame();
    assert.strictEqual(await count('#bench .part'), 2);
    await sleep(200); // give the browser a moment to pass on what the page logged
    const reported = problems.splice(before);
    assert(reported.some((t) => /bad frame/.test(t)) && reported.some((t) => /bad tick/.test(t)), 'both failures were reported in the console: ' + reported.join(' | '));
  });

  /* ---- 16. Undo and redo ---- */
  const canUndo = async () => !(await page.isDisabled('#undoBtn')), canRedo = async () => !(await page.isDisabled('#redoBtn'));
  const undo = async () => { await page.click('#undoBtn'); await frame(); }, redo = async () => { await page.click('#redoBtn'); await frame(); };
  const partIds = async () => (await parts()).map((p) => p.id);

  await test('Undo and Redo: parts, wires, moves, power and Tidy each go back one step and come forward again', async () => {
    await open(); await freeBuild();
    assert(!(await canUndo()) && !(await canRedo()), 'nothing to take back on a bench nobody has touched');
    assert.strictEqual(await text('#undoBtn'), 'Undo'); assert.strictEqual(await text('#redoBtn'), 'Redo');
    const [led, knob] = await add('led', 'knob');
    assert(await canUndo()); assert(!(await canRedo()));
    await wire(TERM(led, 'a'), PIN('D8'));
    // turning the knob is not a step, and Undo leaves it where it was put
    const k = await ev((id) => { const r = document.querySelector(`[data-act="slider"][data-part="${id}"]`).getBoundingClientRect(); return { r: r.right, y: r.top + r.height / 2 }; }, knob);
    await page.mouse.click(k.r - 1, k.y); await frame(); assert.strictEqual((await parts())[1].input.value, 100);
    const was = (await parts())[0], start = await mid(PART(led) + ' > rect');
    await drag(start, { x: start.x + 20, y: start.y + 190 });
    assert.notStrictEqual((await parts())[0].y, was.y);
    await undo(); assert.deepStrictEqual([(await parts())[0].x, (await parts())[0].y], [was.x, was.y], 'the part is back where it was');
    assert.strictEqual((await wires()).length, 1); assert.strictEqual((await parts())[1].input.value, 100, 'the knob is still turned up');
    await undo(); assert.strictEqual((await wires()).length, 0); assert.strictEqual(await count('#bench .wire'), 0);
    await undo(); assert.deepStrictEqual(await partIds(), [led]);
    await undo(); assert.deepStrictEqual(await partIds(), []); assert.strictEqual(await count('#bench .part'), 0);
    assert(!(await canUndo())); assert(await canRedo());
    await redo(); await redo(); assert.deepStrictEqual(await partIds(), [led, knob]);
    assert.strictEqual((await parts())[1].input.value, 50, 'a part that comes back starts with its knob in the middle');
    await redo(); await redo(); assert.strictEqual((await wires()).length, 1); assert.notStrictEqual((await parts())[0].y, was.y);
    assert(!(await canRedo())); assert(await canUndo());
    // a new change after stepping back drops the steps that were ahead
    await undo(); await undo(); assert(await canRedo());
    await add('buzzer'); assert(!(await canRedo()));
    // power, Tidy, a wire taken off, a part removed and a cleared bench are all steps
    await plugIn(); await undo(); assert(!(await ws()).power.usb, 'the plug is out again'); await redo(); assert((await ws()).power.usb);
    await wire(TERM(led, 'a'), PIN('A0')); const messy = await parts();
    await page.click('#tidyBtn'); assert.notDeepStrictEqual((await parts()).map((p) => [p.x, p.y]), messy.map((p) => [p.x, p.y]));
    await undo(); assert.deepStrictEqual((await parts()).map((p) => [p.x, p.y]), messy.map((p) => [p.x, p.y]), 'Tidy is undone in one step');
    const w = await onWire(0); await page.mouse.click(w.x, w.y); await frame(); assert.strictEqual((await wires()).length, 0);
    await undo(); assert.strictEqual((await wires()).length, 1);
    await click(`[data-act="delpart"][data-part="${led}"]`); assert.strictEqual((await parts()).length, 2); assert.strictEqual((await wires()).length, 0);
    await undo(); assert.strictEqual((await parts()).length, 3); assert.strictEqual((await wires()).length, 1, 'a removed part comes back with its wires');
    await page.click('#panel [data-do="clearBench"]'); assert.strictEqual((await parts()).length, 0);
    await undo(); assert.strictEqual((await parts()).length, 3); assert.strictEqual(await count('#bench .part'), 3);
    // every bench has its own steps: the other board's Free build has none yet, and this one keeps its own
    await page.selectOption('#boardSel', 'esp32'); assert(!(await canUndo()) && !(await canRedo()));
    await page.selectOption('#boardSel', 'uno'); assert(await canUndo()); assert(await canRedo());
  });

  await test('Undo and Redo: blocks, a number typed in a box, the answer, and Start over', async () => {
    await open(); await plugIn();
    await page.click('#palette .pal-item[data-type="forever"]'); await page.click('#palette .pal-item[data-type="wait"]');
    assert.deepStrictEqual(await blocks(), ['forever', 'wait']);
    // each key pressed in a box changes the program, but the run of keys is one step
    await page.click('#program input[type="number"]', { clickCount: 3 }); await page.keyboard.type('2.75', { delay: 20 });
    assert.strictEqual((await prog())[1].f.secs, 2.75); assert(/time\.sleep\(2\.75\)/.test(await text('#py')));
    await undo(); assert.strictEqual((await prog())[1].f.secs, 1, 'one Undo takes back the whole number'); assert.strictEqual(await page.inputValue('#program input[type="number"]'), '1');
    await redo(); assert.strictEqual((await prog())[1].f.secs, 2.75);
    await undo(); await undo(); assert.deepStrictEqual(await blocks(), ['forever']); assert.strictEqual(await count('#program .blk'), 1); assert(!/time\.sleep/.test(await text('#py')));
    await redo(); assert.deepStrictEqual(await blocks(), ['forever', 'wait']);
    // a block thrown away
    await page.click('#program .blk >> nth=1 >> .blk-x'); assert.deepStrictEqual(await blocks(), ['forever']);
    await undo(); assert.deepStrictEqual(await blocks(), ['forever', 'wait']);
    // "Show me the answer" by mistake
    const mine = await ws();
    await page.click('#panel [data-do="answer"]'); assert.deepStrictEqual(await blocks(), ['forever', 'pin_on', 'wait', 'pin_on', 'wait']);
    await undo(); assert.deepStrictEqual(await blocks(), ['forever', 'wait']); assert.deepStrictEqual((await ws()).power, mine.power);
    await redo(); assert.strictEqual((await blocks()).length, 5);
    // finish the mission, press Start over by mistake, and get it all back: the work and the ticks
    await page.click('#runBtn'); await until(() => document.querySelectorAll('#panel .step.done').length === 4, null, 8000);
    await page.click('#panel [data-do="restart"]');
    assert.deepStrictEqual(await blocks(), []); assert.deepStrictEqual(await steps(), [false, false, false, false]); assert(await canUndo());
    await undo();
    assert.strictEqual((await blocks()).length, 5); assert.deepStrictEqual(await steps(), [true, true, true, true], 'what the mission saw happen is back too');
    assert.strictEqual(await text('#runBtn'), 'Run', 'stepping back never leaves a program running');
    // a step back while a program runs stops it first
    await page.click('#runBtn'); assert.strictEqual(await text('#runBtn'), 'Stop'); await undo(); assert.strictEqual(await text('#runBtn'), 'Run');
    // another mission has its own steps; coming back, these are still here
    await page.click('#panel .chip[data-go="1"]'); assert(!(await canUndo()) && !(await canRedo()));
    await page.click('#panel .chip[data-go="0"]'); assert(await canUndo()); assert(await canRedo());
  });

  await test('Undo and Redo: from the keyboard, except while typing in a box or while the save card is open', async () => {
    await open(); await freeBuild();
    await add('led', 'buzzer'); await page.click('#palette .pal-item[data-type="print_text"]');
    const none = () => ev(() => { if (document.activeElement) document.activeElement.blur(); });
    await none(); await page.keyboard.press('Control+z'); await frame(); assert.deepStrictEqual(await blocks(), []);
    await page.keyboard.press('Control+z'); await frame(); assert.strictEqual((await parts()).length, 1);
    await page.keyboard.press('Control+y'); await frame(); assert.strictEqual((await parts()).length, 2);
    await page.keyboard.press('Control+Shift+Z'); await frame(); assert.deepStrictEqual(await blocks(), ['print_text']);
    await page.keyboard.press('Meta+z'); await frame(); assert.deepStrictEqual(await blocks(), [], 'the Mac key works the same');
    await page.keyboard.press('Meta+Shift+z'); await frame(); assert.deepStrictEqual(await blocks(), ['print_text']);
    await page.keyboard.press('Control+y'); await frame(); assert.deepStrictEqual(await blocks(), ['print_text'], 'nothing ahead: nothing happens');
    for (const key of ['z', 'y', 'Control+Alt+z', 'Control+b', 'Shift+Z']) { await page.keyboard.press(key); await frame(); }
    assert.deepStrictEqual(await blocks(), ['print_text'], 'other keys are left alone');
    // in a text box Ctrl+Z belongs to the typing
    await page.focus('#program input[type="text"]'); await page.keyboard.press('Control+z'); await frame();
    assert.deepStrictEqual(await blocks(), ['print_text']); assert.strictEqual((await parts()).length, 2);
    await none(); await page.click('#shareBtn'); await none(); await page.keyboard.press('Control+z'); await frame();
    assert.deepStrictEqual(await blocks(), ['print_text'], 'and nothing changes behind the save card');
    await page.keyboard.press('Escape'); await none(); await page.keyboard.press('Control+z'); await frame(); assert.deepStrictEqual(await blocks(), []);
  });

  await test('Undo and Redo: in the Python editor, typed code steps back and forward with its blocks', async () => {
    await open(); await freeBuild();
    await page.click('#palette .pal-item[data-type="forever"]'); await page.click('#palette .pal-item[data-type="wait"]');
    await page.click('#edPython');
    const made = await page.inputValue('#edText');
    // a step taken in Blocks: the Python is written afresh from the blocks that come back
    await undo(); assert.deepStrictEqual(await blocks(), ['forever']); assert(!/time\.sleep/.test(await page.inputValue('#edText')) && /while True/.test(await page.inputValue('#edText')));
    await redo(); assert.strictEqual(await page.inputValue('#edText'), made);
    // typing: a run of typing is one step, and the typed words come back exactly, comments and all
    const mine = 'led = Pin("D8", Pin.OUT)\n# my own note\nwhile True:\n    led.value(1)\n    time.sleep(2)\n';
    await typePy(mine.replace('sleep(2)', 'sleep(1)')); await typePy(mine);
    assert.deepStrictEqual(await blocks(), ['forever', 'pin_on', 'wait']);
    await undo(); assert.strictEqual(await page.inputValue('#edText'), made, 'one Undo takes back the typing'); assert.deepStrictEqual(await blocks(), ['forever', 'wait']);
    await redo(); assert.strictEqual(await page.inputValue('#edText'), mine); assert.deepStrictEqual(await blocks(), ['forever', 'pin_on', 'wait']);
    assert.strictEqual((await prog())[0].body[1].f.secs, 2);
    // Undo pressed straight after typing, before the page has read it: the typing still counts as a step
    await page.fill('#edText', mine + 'print("hi")\n'); await undo();
    assert.strictEqual(await page.inputValue('#edText'), mine); await redo();
    assert.strictEqual(await page.inputValue('#edText'), mine + 'print("hi")\n'); assert.deepStrictEqual(await blocks(), ['forever', 'pin_on', 'wait', 'print_text']);
    // a mistake in the Python is a step like any other
    await typePy('while True\n'); assert(!(await hidden('#edMsg')));
    await undo(); assert.strictEqual(await page.inputValue('#edText'), mine + 'print("hi")\n'); assert(await hidden('#edMsg'), 'the complaint goes when the mistake does');
    await sleep(500); assert.strictEqual(await page.inputValue('#edText'), mine + 'print("hi")\n', 'and nothing typed earlier comes back by itself');
  });

  /* ---- 17. Save and share ---- */
  const sheetText = () => text('#sheetCard');
  const LED_PROJECT = { sparkbop: 1, board: 'uno', parts: [['lamp', 'led', 40, 18, { color: 'green' }]], wires: [['lamp', 'a', 'D8'], ['lamp', 'k', 'GND1']], blocks: [['forever', {}, [['pin_on', { pin: 'D8', state: 'on' }], ['wait', { secs: 1 }]]]], power: 1 };
  const fileOf = (what, name) => ({ name: name || 'project.json', mimeType: 'application/json', buffer: Buffer.from(typeof what === 'string' ? what : JSON.stringify(what)) });
  /* Choose a file in the "Open a file" picker, the way a person would. The tests listen for the picker from here to
     the end of the run: asking the browser to watch for it afresh before every click can lose a race in Firefox,
     and then the real picker opens where nothing can answer it. */
  let pickerOpened = null;
  page.on('filechooser', (picker) => { const tell = pickerOpened; pickerOpened = null; if (tell) tell(picker); });
  const openFile = async (file) => {
    if (await hidden('#sheet')) await page.click('#shareBtn');
    const opened = new Promise((tell, giveUp) => {
      const wait = setTimeout(() => giveUp(new Error('“Open a file” did not open the file picker')), 10000);
      pickerOpened = (picker) => { clearTimeout(wait); tell(picker); };
    });
    await page.click('#sheet [data-s="open"]');
    await (await opened).setFiles(file); await sleep(150); await frame();
  };
  const linkTo = (project) => ev((p) => '#p=' + SB.toLinkText(JSON.stringify(p)), project);
  /* load the page afresh at an address that carries a project, with a given saved state */
  const openAt = async (tail, saved) => {
    await open(saved);
    await ev(() => { Storage.prototype.setItem = () => {}; }); await snap();
    await page.goto(base + '/tests/blank.txt').catch(() => {});
    await page.goto(base + '/' + tail);
    await page.waitForFunction(() => window.SB && window.SB.app && document.querySelector('#bench').childElementCount > 0);
    await frame();
  };

  await test('Save and share: the card opens and closes, and says what it will save', async () => {
    await open();
    assert.strictEqual(await text('#shareBtn'), 'Save & share'); assert(await hidden('#sheet')); assert(await hidden('#toast'));
    await page.click('#shareBtn');
    assert(!(await hidden('#sheet'))); assert.strictEqual(await text('#sheetTitle'), 'Save and share');
    assert.strictEqual(await text('.sheet-what'), 'Your work on “Hello, blink”, UNO-style board');
    assert.deepStrictEqual(await ev(() => [...document.querySelectorAll('#sheet .act b')].map((b) => b.textContent)), ['Save to a file', 'Open a file', 'Copy a link']);
    assert(/holds your bench and your program, with any words you typed into it\. It holds nothing else about you\./.test(await sheetText()));
    assert.strictEqual(await ev(() => document.activeElement.dataset.s), 'save', 'the first choice is ready for the keyboard');
    await page.keyboard.press('Escape'); assert(await hidden('#sheet'), 'Esc closes it'); assert.strictEqual(await ev(() => document.activeElement.id), 'shareBtn', 'and the keyboard is back on the button');
    await page.click('#shareBtn'); await page.click('#sheet .card-x'); assert(await hidden('#sheet'), 'so does the ×');
    await page.click('#shareBtn'); await page.click('.sheet-small'); assert(!(await hidden('#sheet')), 'a click on the card itself does not');
    await page.mouse.click(6, 6); assert(await hidden('#sheet'), 'a click on the dimmed page does');
    // Esc with the card closed still does its other jobs
    await page.click('.expand-btn[data-expand="bench"]'); await page.keyboard.press('Escape'); assert(!(await bodyHas('max-bench')));
    await freeBuild('esp32'); await page.click('#shareBtn');
    assert.strictEqual(await text('.sheet-what'), 'Your Free build bench, ESP32-S3 board');
    const inside = await box('#sheetCard'); assert(inside.l >= 0 && inside.t >= 0 && inside.r <= 1440 && inside.b <= 900);
    await page.setViewportSize({ width: 360, height: 520 }); const small = await box('#sheetCard');
    assert(small.l >= 0 && small.r <= 360 && small.t >= 0 && small.b <= 520, 'the card fits a small screen');
    await page.setViewportSize({ width: 1440, height: 900 });
  });

  await test('Save and share: “Save to a file” downloads the bench and program, named after what was saved', async () => {
    await open(); await plugIn();
    await page.click('#palette .pal-item[data-type="forever"]');
    await page.click('#shareBtn');
    let [got] = await Promise.all([page.waitForEvent('download'), page.click('#sheet [data-s="save"]')]);
    assert.strictEqual(got.suggestedFilename(), 'sparkbop-hello-blink.json');
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(await got.path(), 'utf8')), { sparkbop: 1, board: 'uno', parts: [], wires: [], blocks: [['forever', {}, []]], power: 1 });
    assert.strictEqual(await text('#sheetNote'), 'Saved as sparkbop-hello-blink.json. Look where this computer or tablet keeps its downloads.');
    assert(!(await hidden('#sheet')), 'the card stays, so the message can be read');
    await sleep(2200); // the page lets go of its copy of the file a moment later
    await page.keyboard.press('Escape');
    // Free build, with typed Python: the file holds the words as typed
    await freeBuild('esp32'); const [scr] = await add('oled');
    await page.click('#edPython'); const typed = 'import time\n# counting up\ncount = 0\nwhile True:\n    count += 1\n    time.sleep(1)\n';
    await page.fill('#edText', typed); await page.click('#shareBtn'); // straight after typing: what is saved is what is on screen
    [got] = await Promise.all([page.waitForEvent('download'), page.click('#sheet [data-s="save"]')]);
    assert.strictEqual(got.suggestedFilename(), 'sparkbop-free-build.json');
    const file = JSON.parse(fs.readFileSync(await got.path(), 'utf8')), at = (await parts())[0];
    assert.deepStrictEqual(file, { sparkbop: 1, board: 'esp32', parts: [[scr, 'oled', at.x, at.y]], wires: [], blocks: [['forever', {}, [['change_var', { name: 'count', by: 1 }], ['wait', { secs: 1 }]]]], python: typed });
    // and what was saved opens again
    await page.keyboard.press('Escape'); await page.click('#panel [data-do="clearBench"]'); await page.click('#edBlocks'); await page.click('#panel [data-do="clearProg"]');
    await openFile(fileOf(file));
    assert.deepStrictEqual(await partIds(), [scr]); assert.deepStrictEqual(await blocks(), ['forever', 'change_var', 'wait']); assert.strictEqual((await ws()).pyText, typed);
  });

  await test('Save and share: “Copy a link” copies an address that holds the project, or shows it to copy by hand', async () => {
    await open(); await freeBuild(); await plugIn();
    const [led] = await add('led:yellow'); await wire(TERM(led, 'a'), PIN('D8')); await page.click('#palette .pal-item[data-type="pin_on"]');
    await page.click('#shareBtn'); await catchCopy(); await page.click('#sheet [data-s="link"]');
    await until(() => /Link copied/.test(document.querySelector('#sheetNote').textContent));
    const link = await copiedText();
    assert(link.startsWith(base + '/#p=') && /^[\w-]+$/.test(link.slice(base.length + 4)), link); assert(link.length < 600, 'a small project makes a short link: ' + link.length);
    assert(await hidden('#sheetLink'));
    const inLink = await ev((tail) => SB.linkProject(tail), link.slice(base.length + 1));
    assert(inLink.ok); assert.deepStrictEqual(inLink.w.bench.parts.map((p) => [p.id, p.color]), [[led, 'yellow']]); assert.deepStrictEqual(inLink.w.power, { usb: true, batt: false });
    // extra bits of the address (such as ?counts=off) stay out of the link
    await page.keyboard.press('Escape'); await visit('?counts=off'); await freeBuild();
    await page.click('#shareBtn'); await catchCopy(); await page.click('#sheet [data-s="link"]'); await until(() => /Link copied/.test(document.querySelector('#sheetNote').textContent));
    assert((await copiedText()).startsWith(base + '/#p='));
    // the browser will not copy: the link is shown, selected, to copy by hand
    await ev(() => { Object.defineProperty(navigator, 'clipboard', { value: { writeText: () => Promise.reject(new Error('denied')) }, configurable: true }); });
    await page.click('#sheet [data-s="link"]'); await until(() => !document.querySelector('#sheetLink').hidden);
    assert.strictEqual(await text('#sheetNote'), 'Copy this link and send it:'); assert((await page.inputValue('#sheetLink')).startsWith(base + '/#p='));
    assert.strictEqual(await ev(() => { const b = document.querySelector('#sheetLink'); return document.activeElement === b && b.selectionEnd - b.selectionStart === b.value.length; }), true, 'all of it is selected');
    await page.keyboard.press('Escape'); assert(await hidden('#sheet'), 'Esc closes the card from inside the link box too');
    await ev(() => { Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true }); });
    await page.click('#shareBtn'); await page.click('#sheet [data-s="link"]'); assert(!(await hidden('#sheetLink')), 'a browser with no clipboard gets the same');
    // a project too big for a link is sent as a file instead
    await ev(() => { SB.app.ws().program = Array.from({ length: 300 }, () => SB.B('print_text', { text: 'a long line of words to print' })); });
    await page.click('#sheet [data-s="link"]');
    assert.strictEqual(await text('#sheetNote'), 'This project is too big for a link. Save it to a file and send the file.'); assert(await hidden('#sheetLink'));
  });

  await test('Save and share: “Open a file” puts the project in Free build, asking first if there is work to lose', async () => {
    await open(); await plugIn(); await page.click('#palette .pal-item[data-type="forever"]');
    const mission = await ws();
    await openFile(fileOf(LED_PROJECT));
    assert(await hidden('#sheet'), 'an empty Free build bench is filled without a question'); assert.strictEqual((await store()).mode, 'free');
    assert.strictEqual(await text('#toast'), 'Opened in Free build.'); assert(!(await hidden('#toast')));
    assert.deepStrictEqual((await parts()).map((p) => [p.id, p.type, p.x, p.y, p.color]), [['lamp', 'led', 40, 18, 'green']]);
    assert.deepStrictEqual(await wires(), [{ part: 'lamp', term: 'a', pin: 'D8' }, { part: 'lamp', term: 'k', pin: 'GND1' }]);
    assert.deepStrictEqual(await blocks(), ['forever', 'pin_on', 'wait']); assert.deepStrictEqual((await ws()).power, { usb: true, batt: false });
    assert.strictEqual(await count('#bench .part'), 1); assert.strictEqual(await count('#program .blk'), 3); assert(/pin_d8\.value\(1\)/.test(await text('#py')));
    assert(!(await canUndo()), 'there was nothing here before, so nothing to go back to');
    assert.deepStrictEqual((await store()).m.blink.program.map((b) => b.type), mission.program.map((b) => b.type), 'the mission in progress is untouched');
    await page.click('#runBtn'); assert(/Bench check passed/.test((await outText()).join(' ')), 'and it runs: ' + (await outText()).join(' | ')); await page.click('#runBtn');
    // the same project again: nothing would be lost, so no question
    await openFile(fileOf(LED_PROJECT)); assert(await hidden('#sheet')); assert.strictEqual((await parts()).length, 1);
    // a different one: now there is work to lose
    const other = { sparkbop: 1, board: 'uno', parts: [['b1', 'buzzer', 100, 18], ['k1', 'knob', 300, 18]], wires: [], blocks: [['wait', { secs: 3 }]] };
    await openFile(fileOf(other));
    assert.strictEqual(await text('#sheetTitle'), 'Open this project?'); assert(/It has 2 parts and 1 block, for the UNO-style board\./.test(await sheetText())); assert(/take the place of your own Free build bench/.test(await sheetText()));
    assert.deepStrictEqual(await partIds(), ['lamp'], 'nothing changes until there is an answer');
    await page.click('#sheet [data-s="close"]:not(.card-x)'); assert(await hidden('#sheet')); assert.deepStrictEqual(await partIds(), ['lamp'], '“Keep mine” keeps it');
    await openFile(fileOf(other)); await page.click('#sheet [data-s="replace"]');
    assert(await hidden('#sheet')); assert.deepStrictEqual(await partIds(), ['b1', 'k1']); assert.deepStrictEqual(await blocks(), ['wait']); assert(!(await ws()).power.usb);
    assert.strictEqual(await text('#toast'), 'Opened in Free build. Undo brings back the bench that was here.');
    await undo(); assert.deepStrictEqual(await partIds(), ['lamp'], 'Undo brings back the bench that was replaced'); assert.deepStrictEqual(await blocks(), ['forever', 'pin_on', 'wait']);
    await redo(); assert.deepStrictEqual(await partIds(), ['b1', 'k1']);
    await sleep(7200); assert(await hidden('#toast'), 'the message goes away by itself');
    // a project for the other board, opened from a mission: the board changes, and that board's own bench can come back
    await page.selectOption('#boardSel', 'esp32'); await add('oled'); await page.click('#modeMission'); await page.selectOption('#boardSel', 'uno');
    await openFile(fileOf({ sparkbop: 1, board: 'esp32', parts: [['one', 'led', 60, 18]], wires: [], blocks: [] }));
    assert(/It has 1 part and 0 blocks, for the ESP32-S3 board\./.test(await sheetText()));
    await page.click('#sheet [data-s="replace"]');
    assert.deepStrictEqual([(await store()).mode, (await store()).board], ['free', 'esp32']); assert.strictEqual(await page.inputValue('#boardSel'), 'esp32'); assert.deepStrictEqual(await partIds(), ['one']);
    await undo(); assert.strictEqual((await parts())[0].type, 'oled');
  });

  await test('Save and share: files that are not projects, are damaged, or hold things this version does not know', async () => {
    await open(); await freeBuild(); await add('led');
    const refused = async (file, words) => {
      await openFile(file);
      assert.strictEqual(await text('#sheetTitle'), 'That did not open'); assert(words.test(await sheetText()), await sheetText());
      assert.strictEqual((await parts()).length, 1, 'the bench is left alone');
      await page.click('#sheet .btn'); assert(await hidden('#sheet'));
    };
    await refused(fileOf('my homework', 'essay.txt'), /That is not a SparkBop project\./);
    await refused(fileOf('{"sparkbop":1,"board":"uno","parts":['), /That is not a SparkBop project\./);
    await refused(fileOf({ sparkbop: 3, board: 'uno' }), /made with a newer SparkBop\. Reload this page/);
    await refused(fileOf({ sparkbop: 1, board: 'mega' }), /a board this SparkBop does not have/);
    await refused(fileOf('x'.repeat(2000001), 'huge.json'), /too big to be a SparkBop project/);
    await ev(() => { window.realRead = FileReader.prototype.readAsText; FileReader.prototype.readAsText = function () { Object.defineProperty(this, 'error', { value: new Error('gone') }); setTimeout(() => this.onloadend(), 0); }; });
    await refused(fileOf(LED_PROJECT), /could not be read\. Try saving it again/);
    await ev(() => { FileReader.prototype.readAsText = window.realRead; });
    // the picker closed with nothing chosen
    await page.click('#shareBtn'); await ev(() => document.querySelector('#fileIn').dispatchEvent(new Event('change'))); assert.strictEqual(await text('#sheetTitle'), 'Save and share');
    await page.keyboard.press('Escape');
    // pieces from a newer version, or put there by hand, are left out and the rest opens
    const evil = '"><img src=x onerror="window.pwned=1">';
    await page.click('#panel [data-do="clearBench"]');
    await openFile(fileOf({ sparkbop: 1, board: 'uno', parts: [['ok', 'led', 50, 18, { color: evil }], [evil, 'led', 1, 1], ['hover', 'hoverboard', 1, 1]], wires: [['ok', 'a', evil]],
      blocks: [['set_var', { name: evil, value: { k: 'var', name: evil } }], ['print_text', { text: evil }], ['teleport', {}], ['pin_on', { pin: evil, state: evil }]] }));
    assert.strictEqual(await text('#toast'), 'Opened in Free build. A few pieces this SparkBop does not know were left out.');
    assert.deepStrictEqual(await partIds(), ['ok']); assert.deepStrictEqual(await blocks(), ['set_var', 'print_text', 'pin_on']);
    assert.strictEqual(await ev(() => window.pwned), undefined, 'nothing in a file is ever run'); assert.strictEqual(await count('#program img, #bench img, #py img'), 0);
    assert.strictEqual(await page.inputValue('#program input[type="text"]'), evil, 'words to print are shown as words');
    assert.strictEqual((await prog())[0].f.name, 'count'); assert.deepStrictEqual((await prog())[2].f, { pin: 'D13', state: 'on' });
  });

  await test('A shared link: opens on arrival, asks before replacing work, and is used only once', async () => {
    await open();
    const tail = await linkTo(LED_PROJECT);
    await openAt(tail);
    assert.strictEqual((await store()).mode, 'free'); assert.deepStrictEqual(await partIds(), ['lamp']); assert.deepStrictEqual(await blocks(), ['forever', 'pin_on', 'wait']);
    assert.strictEqual(await text('#toast'), 'Opened in Free build.'); assert(await hidden('#sheet'));
    assert.strictEqual(await ev(() => location.hash), '', 'the project is taken out of the address');
    await page.click('#panel [data-do="clearProg"]'); await reload();
    assert.deepStrictEqual(await blocks(), [], 'so a reload does not open it again over later work'); assert.deepStrictEqual(await partIds(), ['lamp']);
    // the rest of the address is kept
    await openAt('?counts=off' + tail);
    assert.strictEqual(await ev(() => location.search + '|' + location.hash), '?counts=off|'); assert.deepStrictEqual(await partIds(), ['lamp']);
    // someone with their own Free build work is asked first
    const own = { mode: 'mission', mi: 0, done: {}, m: {}, board: 'uno', frees: { uno: { bench: { parts: [{ id: 'mine', type: 'buzzer', x: 20, y: 18, input: {} }], wires: [] }, program: [], got: {} } } };
    await openAt(tail, own);
    assert.strictEqual(await text('#sheetTitle'), 'Open this project?'); assert.strictEqual((await store()).mode, 'mission', 'they stay where they were until they answer');
    assert.strictEqual(await ev(() => location.hash), '');
    await page.click('#sheet [data-s="close"]:not(.card-x)'); await page.click('#modeFree'); assert.deepStrictEqual(await partIds(), ['mine']);
    await openAt(tail, own); await page.click('#sheet [data-s="replace"]');
    assert.deepStrictEqual(await partIds(), ['lamp']); await undo(); assert.deepStrictEqual(await partIds(), ['mine'], 'and Undo gives their own bench back');
    // a link pasted into a page that is already open
    await open(); await ev((t) => { location.hash = t; }, tail); await until(() => SB.app.store().mode === 'free');
    assert.deepStrictEqual(await partIds(), ['lamp']); assert.strictEqual(await ev(() => location.hash), '');
    // a link with a piece missing, and an address with no project in it
    await openAt(tail.slice(0, 60));
    assert.strictEqual(await text('#sheetTitle'), 'That did not open'); assert(/That link did not open\. A piece of it may be missing\./.test(await sheetText())); assert.strictEqual((await store()).mode, 'mission');
    await page.click('#sheet .btn'); assert(await hidden('#sheet'));
    await openAt('#steps'); assert(await hidden('#sheet')); assert.strictEqual((await store()).mode, 'mission'); assert.strictEqual(await ev(() => location.hash), '#steps', 'an address that carries no project is left as it is');
  });

  /* ---- results ---- */
  let total = 100;
  if (wantCoverage) {
    await snap();
    if (process.env.SB_COVERAGE_DUMP) fs.writeFileSync(process.env.SB_COVERAGE_DUMP, JSON.stringify(coverage));
    const rows = Object.entries(coverage).map(([file, runs]) => Object.assign({ file }, measure(fs.readFileSync(path.join(ROOT, 'js', file), 'utf8'), runs)));
    report('Coverage of js/ by tests/ui.test.js (in the browser)', rows, args.includes('--detail'));
    console.log('\nThis suite is judged on js/app.js, the interface. The other files are covered in full by tests/test.js (node tests/coverage.js).');
    const app = rows.find((r) => r.file === 'app.js');
    total = app ? (100 * app.hit) / app.chars : 0;
  }
  await browser.close();
  server.close();
  console.log(`\nSparkBop browser tests in ${engine}: ${passed} passed, ${failed} failed`);
  if (failures.length) {
    console.error('\nFailures:');
    for (const f of failures) console.error(`- ${f.name}\n  ${f.error}\n`);
    process.exitCode = 1;
  }
  const min = Number(flag('min')) || 0;
  if (min && total < min) { console.error(`\nCoverage of js/app.js is ${total.toFixed(1)}%, below the required ${min}%.`); process.exitCode = 1; }
})().catch((e) => { console.error(e); process.exit(1); });
