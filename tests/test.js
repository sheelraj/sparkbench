#!/usr/bin/env node
/* SparkBop automated test suite — zero dependencies (Node built-ins only).
   Run with: node tests/test.js */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const ROOT = path.resolve(__dirname, '..');

function loadApp() {
  const ctx = {
    window: {},
    document: {
      createElement: () => ({
        width: 0, height: 0,
        getContext: () => ({
          createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
          putImageData: () => {},
        }),
        toDataURL: () => 'data:image/png;base64,FAKE',
      }),
    },
    performance: { now: () => Date.now() },
    setTimeout, clearTimeout, console, Uint8Array, Math, Number, String,
    Object, Array, Set, Map, JSON, RegExp, Error, Promise, Date,
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  const files = [
    'parts.js', 'font.js', 'art.js', 'esp32.js', 'oled.js',
    'parts2.js', 'blocks.js', 'sim.js', 'missions.js', 'py.js',
  ];
  for (const f of files) {
    const code = fs.readFileSync(path.join(ROOT, 'js', f), 'utf8');
    vm.runInContext(code, ctx, { filename: f });
  }
  return ctx.SB;
}

const SB = loadApp();
let passed = 0;
let failed = 0;
const failures = [];

async function test(name, fn) {
  try {
    await fn();
    passed++;
  } catch (e) {
    failed++;
    failures.push({ name, error: e.stack || e.message });
  }
}

(async () => {
  /* ---- 1. HTML & CSS integrity ---- */
  await test('index.html references existing local CSS/JS assets with consistent ?v= version', () => {
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    const refs = [...html.matchAll(/(?:href|src)="((?:css|js)\/[^"?]+)(?:\?v=(\d+))?"/g)];
    assert(refs.length >= 12, `Expected at least 12 local asset refs, found ${refs.length}`);
    const versions = new Set();
    for (const [, rel, ver] of refs) {
      assert(fs.existsSync(path.join(ROOT, rel)), `Missing asset referenced by index.html: ${rel}`);
      if (ver) versions.add(ver);
    }
    assert.strictEqual(versions.size, 1, `Inconsistent ?v= cache-busting versions: ${[...versions].join(', ')}`);
  });

  await test('CSS defines colors for all block categories', () => {
    const css = fs.readFileSync(path.join(ROOT, 'css/style.css'), 'utf8');
    const missing = Array.from(SB.CATS).map((c) => c.id).filter((id) => !new RegExp(`\\.cat-${id}\\b`).test(css));
    assert.deepStrictEqual(missing, [], `Missing CSS .cat-* rules for: ${missing.join(', ')}`);
  });

  /* ---- 2. Boards & pins ---- */
  for (const boardId of Object.keys(SB.BOARDS)) {
    await test(`Board ${boardId}: pins, defaults, pinCode/fromCode round-trip, and SVG rendering`, () => {
      const b = SB.useBoard(boardId);
      for (const p of b.dpins) {
        assert(b.pins[p], `${p} missing from pins`);
        assert(!b.pins[p].note, `usable dpin ${p} has reserved note`);
        assert.strictEqual(b.fromCode(b.pinCode(p)), p, `fromCode(pinCode(${p})) mismatch`);
      }
      for (const p of b.apins) {
        assert(b.pins[p], `${p} missing from pins`);
        assert(!b.pins[p].note, `usable apin ${p} has reserved note`);
        assert.strictEqual(b.fromCode(b.pinCode(p)), p, `fromCode(pinCode(${p})) mismatch`);
      }
      for (const [job, pin] of Object.entries(b.defaults)) {
        assert(b.pins[pin], `default ${job}=${pin} missing from pins`);
        if (job === 'adc') assert(b.apins.includes(pin), `default adc ${pin} not in apins`);
        else assert(b.dpins.includes(pin), `default ${job} ${pin} not in dpins`);
      }
      const hw = new SB.Hardware(() => ({ parts: [], wires: [] }));
      assert(SB.drawBoard(hw, true, true).length > 500, 'drawBoard output too short');
      assert(SB.drawPower({ usb: true, batt: true }).length > 200, 'drawPower output too short');
    });
  }

  /* ---- 3. Parts integrity ---- */
  await test('All parts have complete definitions, art(), info, and valid terms', () => {
    SB.useBoard('esp32');
    for (const [type, def] of Object.entries(SB.PARTS)) {
      assert(typeof def.name === 'function', `${type} missing name()`);
      assert(def.w > 0 && def.h > 0, `${type} missing dimensions`);
      assert(Array.isArray(def.terms) && def.terms.length >= 2, `${type} missing terms`);
      assert(typeof def.art === 'function', `${type} missing art()`);
      assert(def.info && def.info.does && def.info.pins && def.info.signal, `${type} missing info`);
      for (const t of def.terms) {
        assert(def.info.pins[t.id], `${type} missing info.pins.${t.id}`);
      }
      const p = SB.makePart(type, `${type}_1`, { x: 100, y: 100 });
      const sampleView = { level: 0.5, r: 1, g: 0.5, b: 0, on: true, freq: 440, shown: 90, speed: 0.5, spin: 45, text: '1234', url: 'data:image/png;base64,x' };
      assert(def.art(p, sampleView).length > 20, `${type} art() empty`);
      if (def.ui) {
        assert(typeof def.ui(p, sampleView, false) === 'string', `${type} ui(false) invalid`);
        assert(typeof def.ui(p, sampleView, true) === 'string', `${type} ui(true) invalid`);
      }
    }
  });

  await test('Parts with dynamic UI (motor, joystick, seg) provide complete thumb() SVGs', () => {
    for (const type of ['motor', 'joystick', 'seg']) {
      const def = SB.PARTS[type];
      assert(typeof def.thumb === 'function', `${type} should define thumb()`);
      const p = SB.makePart(type, `${type}_t`, { x: 0, y: 0 });
      assert(def.thumb(p).length > def.art(p, {}).length, `${type} thumb() should include dynamic graphic`);
    }
  });

  /* ---- 4. Block, value & condition MicroPython round-trips on both boards ---- */
  for (const boardId of ['uno', 'esp32']) {
    SB.useBoard(boardId);
    for (const type of Object.keys(SB.BLOCKS)) {
      if (!SB.blockOnBoard(type)) continue;
      await test(`Block round-trip [${boardId}]: ${type}`, () => {
        SB.useBoard(boardId);
        let blk;
        if (type === 'forever' || type === 'repeat') blk = SB.B(type, {}, [SB.B('wait', { secs: 0.5 })]);
        else if (type === 'if') blk = SB.B('if', {}, [SB.B('print_text', { text: 'yes' })], [SB.B('print_text', { text: 'no' })]);
        else if (type === 'set_var') blk = SB.B(type, { name: 'count', value: { k: 'num', v: 5 } });
        else blk = SB.B(type);

        const code = SB.generate([blk]).map((l) => l.t).join('\n');
        const parsed = SB.parsePy(code);
        assert(parsed.ok, `parsePy failed for ${type} on ${boardId}: line ${parsed.line}: ${parsed.msg}\n${code}`);
        assert.strictEqual(parsed.program.length, 1, `expected 1 block for ${type}`);
        assert.strictEqual(parsed.program[0].type, type, `block type mismatch for ${type}`);
      });
    }

    for (const vk of Object.keys(SB.VALUE_KINDS)) {
      await test(`Value kind round-trip [${boardId}]: ${vk}`, () => {
        SB.useBoard(boardId);
        const code = SB.generate([SB.B('print_val', { value: SB.KIND_DEFAULT[vk]() })]).map((l) => l.t).join('\n');
        const parsed = SB.parsePy(code);
        assert(parsed.ok, `parsePy failed for value kind ${vk}: ${parsed.msg}\n${code}`);
        assert.strictEqual(parsed.program[0].f.value.k, vk);
      });
    }

    for (const ck of Object.keys(SB.COND_KINDS)) {
      await test(`Condition kind round-trip [${boardId}]: ${ck}`, () => {
        SB.useBoard(boardId);
        const code = SB.generate([SB.B('if', { cond: SB.KIND_DEFAULT[ck]() }, [SB.B('wait', { secs: 0.1 })])]).map((l) => l.t).join('\n');
        const parsed = SB.parsePy(code);
        assert(parsed.ok, `parsePy failed for cond kind ${ck}: ${parsed.msg}\n${code}`);
        assert.strictEqual(parsed.program[0].f.cond.k, ck);
      });
    }
  }

  /* ---- 5. Parser edge cases & friendly error diagnostics ---- */
  await test('Parser: oled_dot with distance_cm in x and/or y round-trips', () => {
    SB.useBoard('esp32');
    const d = { k: 'dist', trig: 'GPIO17', echo: 'GPIO18' };
    for (const [x, y] of [[{ k: 'num', v: 64 }, d], [d, { k: 'num', v: 32 }], [d, d]]) {
      const code = SB.generate([SB.B('oled_dot', { x, y })]).map((l) => l.t).join('\n');
      const parsed = SB.parsePy(code);
      assert(parsed.ok, `parsePy failed on oled_dot: line ${parsed.line}: ${parsed.msg}\n${code}`);
      assert.strictEqual(parsed.program[0].type, 'oled_dot');
      assert.strictEqual(parsed.program[0].f.x.k, x.k);
      assert.strictEqual(parsed.program[0].f.y.k, y.k);
    }
  });

  await test('Parser: reports helpful line-numbered errors for common beginner mistakes', () => {
    SB.useBoard('uno');
    const cases = [
      ['while True\n    time.sleep(1)', /colon/i],
      ['\ttime.sleep(1)', /Tab/i],
      ['led = Pin("D8", Pin.OUT)\nled.value(2)', /1 for ON or 0 for OFF/i],
      ['if count <= 5:\n    time.sleep(1)', /no block for/i],
      ['if count = 5:\n    time.sleep(1)', /==/],
      ['btn.value()', /not been set up|understand/i],
    ];
    for (const [src, pattern] of cases) {
      const r = SB.parsePy(src);
      assert.strictEqual(r.ok, false, `Expected parse error for: ${src}`);
      assert(r.line >= 1, `Expected valid line number for: ${src}`);
      assert(pattern.test(r.msg), `Error message "${r.msg}" did not match ${pattern}`);
    }
  });

  await test('Parser: rejects reserved ESP32 pins with explanation', () => {
    SB.useBoard('esp32');
    const r = SB.parsePy('led = Pin(0, Pin.OUT)\nled.value(1)');
    assert.strictEqual(r.ok, false);
    assert(/special pin/i.test(r.msg));
  });

  /* ---- 6. All 15 guided missions: wiring, steps, Python round-trip & live simulation ---- */
  for (const m of SB.MISSIONS) {
    await test(`Mission [${m.board || 'uno'}] "${m.id}" (${m.title}): solution, round-trip & simulation`, async () => {
      SB.useBoard(m.board || 'uno');
      const bench = SB.missionBench(m);
      bench.wires = m.wiring.map(([part, term, pin]) => (
        Array.isArray(pin) ? { part, term, to: { part: pin[0], term: pin[1] } } : { part, term, pin }
      ));
      SB.tidy(bench);
      const program = m.solution();

      assert.deepStrictEqual(Array.from(SB.benchIssues(bench, program)), [], `Unexpected benchIssues for ${m.id}`);

      const ctx = { bench, program, got: {}, power: true };
      for (let i = 0; i < m.steps.length - 1; i++) {
        assert(m.steps[i].check(ctx), `Step ${i} ("${m.steps[i].text}") failed for solution`);
      }

      const code = SB.generate(program).map((l) => l.t).join('\n');
      const parsed = SB.parsePy(code);
      assert(parsed.ok, `parsePy failed on mission ${m.id}: line ${parsed.line}: ${parsed.msg}\n${code}`);
      const ctx2 = { bench, program: parsed.program, got: {}, power: true };
      for (let i = 0; i < m.steps.length - 1; i++) {
        assert(m.steps[i].check(ctx2), `Step ${i} failed after Python round-trip for ${m.id}`);
      }

      const fastProg = SB.clone(program);
      SB.flat(fastProg).forEach((b) => { if (b.type === 'wait') b.f.secs = Math.min(b.f.secs, 0.14); });

      const hw = new SB.Hardware(() => bench);
      hw.powered = true;
      const got = {};
      const mem = {};
      const part = (id) => bench.parts.find((p) => p.id === id) || { input: {}, id, type: 'none' };
      const v = (id) => SB.view(bench, hw, part(id));
      const runner = new SB.Runner(fastProg, hw);
      const runP = runner.run();

      let simTime = 0;
      for (let tick = 0; tick < 80; tick++) {
        await new Promise((r) => setTimeout(r, 25));
        simTime += 40;
        if (m.id === 'doorbell') part('btn').input.pressed = tick >= 5 && tick < 20;
        else if (m.id === 'dimmer' || m.id === 'e_meter') part('knob').input.value = tick < 15 ? 5 : 95;
        else if (m.id === 'night' || m.id === 'e_daynight') part('light').input.value = tick < 15 ? 10 : 90;
        else if (m.id === 'parking') part('dist').input.value = tick < 15 ? 10 : 60;
        else if (m.id === 'gate') part('motion').input.pressed = tick >= 5 && tick < 20;

        if (m.observe) {
          m.observe({
            bench, hw, mem, got, t: simTime, part,
            level: (id) => v(id).level || 0,
            freq: (id) => v(id).freq || 0,
            angle: (id) => v(id).angle,
            screenOn: (id) => !!v(id).on,
          });
        }
        if (m.steps[m.steps.length - 1].check({ bench, program, got, power: true })) break;
      }
      runner.stop();
      await runP;
      assert(
        m.steps[m.steps.length - 1].check({ bench, program, got, power: true }),
        `Runtime step did not complete for ${m.id}; got=${JSON.stringify(got)}`
      );
    });
  }

  /* ---- 7. Electrical simulation & bench check edge cases ---- */
  await test('Circuit: button in line as switch controls LED', () => {
    SB.useBoard('uno');
    const bench = {
      parts: [SB.makePart('led', 'l1', { x: 20, y: 20 }), SB.makePart('button', 'b1', { x: 120, y: 20 })],
      wires: [
        { part: 'l1', term: 'a', to: { part: 'b1', term: 'p1' } },
        { part: 'b1', term: 'p2', pin: '5V' },
        { part: 'l1', term: 'k', pin: 'GND1' },
      ],
    };
    const hw = new SB.Hardware(() => bench);
    hw.powered = true;
    assert.strictEqual(SB.view(bench, hw, bench.parts[0]).level, 0);
    bench.parts[1].input.pressed = true;
    assert.strictEqual(SB.view(bench, hw, bench.parts[0]).level, 1);
    assert.deepStrictEqual(Array.from(SB.benchIssues(bench, [])), []);
  });

  await test('Circuit: relay switches LED via COM/NO', () => {
    SB.useBoard('uno');
    const bench = {
      parts: [SB.makePart('relay', 'r1', { x: 20, y: 20 }), SB.makePart('led', 'l1', { x: 200, y: 20 })],
      wires: [
        { part: 'r1', term: 'vcc', pin: '5V' },
        { part: 'r1', term: 'gnd', pin: 'GND1' },
        { part: 'r1', term: 'in', pin: 'D8' },
        { part: 'r1', term: 'com', pin: '5V' },
        { part: 'r1', term: 'no', to: { part: 'l1', term: 'a' } },
        { part: 'l1', term: 'k', pin: 'GND1' },
      ],
    };
    const hw = new SB.Hardware(() => bench);
    hw.powered = true;
    assert.strictEqual(SB.view(bench, hw, bench.parts[0]).on, false);
    assert.strictEqual(SB.view(bench, hw, bench.parts[1]).level, 0);
    hw.write('D8', true);
    assert.strictEqual(SB.view(bench, hw, bench.parts[0]).on, true);
    assert.strictEqual(SB.view(bench, hw, bench.parts[1]).level, 1);
  });

  await test('Circuit: RGB LED, DHT22, motor, joystick, and 4-digit display simulation', async () => {
    SB.useBoard('uno');
    const bench = {
      parts: [
        SB.makePart('rgbled', 'rgb1', { x: 20, y: 20 }),
        SB.makePart('dht', 'dht1', { x: 120, y: 20 }),
        SB.makePart('motor', 'm1', { x: 240, y: 20 }),
        SB.makePart('joystick', 'j1', { x: 20, y: 460 }),
        SB.makePart('seg', 's1', { x: 200, y: 460 }),
      ],
      wires: [
        { part: 'rgb1', term: 'r', pin: 'D2' }, { part: 'rgb1', term: 'g', pin: 'D3' }, { part: 'rgb1', term: 'b', pin: 'D5' }, { part: 'rgb1', term: 'gnd', pin: 'GND1' },
        { part: 'dht1', term: 'vcc', pin: '5V' }, { part: 'dht1', term: 'data', pin: 'D4' }, { part: 'dht1', term: 'gnd', pin: 'GND1' },
        { part: 'm1', term: 'vcc', pin: '5V' }, { part: 'm1', term: 'gnd', pin: 'GND1' }, { part: 'm1', term: 'in1', pin: 'D10' }, { part: 'm1', term: 'in2', pin: 'D11' },
        { part: 'j1', term: 'vcc', pin: '5V' }, { part: 'j1', term: 'gnd', pin: 'GND2' }, { part: 'j1', term: 'vrx', pin: 'A0' }, { part: 'j1', term: 'vry', pin: 'A1' }, { part: 'j1', term: 'sw', pin: 'D6' },
        { part: 's1', term: 'vcc', pin: '5V' }, { part: 's1', term: 'gnd', pin: 'GND2' }, { part: 's1', term: 'clk', pin: 'D7' }, { part: 's1', term: 'dio', pin: 'D12' },
      ],
    };
    bench.parts[1].input.temp = 27;
    bench.parts[1].input.hum = 65;
    bench.parts[3].input.x = 80;
    bench.parts[3].input.y = 15;
    bench.parts[3].input.pressed = true;

    const prog = [
      SB.B('pin_on', { pin: 'D2', state: 'on' }),
      SB.B('brightness', { pin: 'D3', value: { k: 'num', v: 50 } }),
      SB.B('motor', { a: 'D10', b: 'D11', dir: 'backward', value: { k: 'num', v: 75 } }),
      SB.B('seg_number', { clk: 'D7', dio: 'D12', value: { k: 'temp', pin: 'D4' } }),
      SB.B('print_val', { value: { k: 'humid', pin: 'D4' } }),
      SB.B('print_val', { value: { k: 'joy', pin: 'A0' } }),
      SB.B('print_val', { value: { k: 'joy', pin: 'A1' } }),
    ];

    assert.deepStrictEqual(Array.from(SB.benchIssues(bench, prog)), []);
    const hw = new SB.Hardware(() => bench);
    hw.powered = true;
    const printed = [];
    hw.onPrint = (t) => printed.push(t);
    await new SB.Runner(prog, hw).run();

    assert.deepStrictEqual(Object.assign({}, SB.view(bench, hw, bench.parts[0])), { r: 1, g: 0.5, b: 0 });
    assert.strictEqual(SB.view(bench, hw, bench.parts[2]).speed, -0.75);
    assert.deepStrictEqual(Object.assign({}, SB.view(bench, hw, bench.parts[4])), { on: true, text: '  27' });
    assert.strictEqual(hw.button('D6'), true);
    assert.deepStrictEqual(printed, ['65', '80', '15']);
  });

  await test('Bench check catches short circuits, backwards LEDs, reserved pins, 5V analog on ESP32, and missing oled_show', () => {
    SB.useBoard('uno');
    const badLed = {
      parts: [SB.makePart('led', 'l1', { x: 20, y: 20 })],
      wires: [{ part: 'l1', term: 'a', pin: 'GND1' }, { part: 'l1', term: 'k', pin: 'D8' }],
    };
    assert(SB.benchIssues(badLed, []).some((m) => /backwards/i.test(m)));

    const shortCkt = {
      parts: [SB.makePart('led', 'l1', { x: 20, y: 20 })],
      wires: [{ part: 'l1', term: 'a', pin: '5V' }, { part: 'l1', term: 'a', to: { part: 'l1', term: 'k' } }, { part: 'l1', term: 'k', pin: 'GND1' }],
    };
    assert(SB.benchIssues(shortCkt, []).some((m) => /Short circuit/i.test(m)));

    SB.useBoard('esp32');
    const espBad = {
      parts: [SB.makePart('knob', 'k1', { x: 20, y: 20 })],
      wires: [{ part: 'k1', term: 'vcc', pin: '5V' }, { part: 'k1', term: 'out', pin: 'GPIO0' }, { part: 'k1', term: 'gnd', pin: 'GND1' }],
    };
    const iss = SB.benchIssues(espBad, []);
    assert(iss.some((m) => /3V3/i.test(m)));
    assert(iss.some((m) => /special pin/i.test(m)));

    const noShow = SB.benchIssues(
      { parts: [SB.makePart('oled', 'o1', { x: 20, y: 20 })], wires: [{ part: 'o1', term: 'vcc', pin: '3V3a' }, { part: 'o1', term: 'gnd', pin: 'GND1' }, { part: 'o1', term: 'scl', pin: 'GPIO9' }, { part: 'o1', term: 'sda', pin: 'GPIO8' }] },
      [SB.B('oled_text', { text: 'Hi', x: 0, y: 0 })]
    );
    assert(noShow.some((m) => /update the screen/i.test(m)));
  });

  await test('SB.tidy keeps all parts within viewport bounds', () => {
    SB.useBoard('esp32');
    const m = SB.MISSIONS.find((x) => x.id === 'e_twin');
    const bench = SB.missionBench(m);
    bench.wires = m.wiring.map(([part, term, pin]) => (
      Array.isArray(pin) ? { part, term, to: { part: pin[0], term: pin[1] } } : { part, term, pin }
    ));
    SB.tidy(bench);
    for (const p of bench.parts) {
      const def = SB.PARTS[p.type];
      assert(p.x >= 0 && p.x + def.w <= SB.VIEW.w, `Part ${p.id} out of horizontal bounds: x=${p.x}`);
      assert(p.y >= 0 && p.y + def.h <= SB.VIEW.h, `Part ${p.id} out of vertical bounds: y=${p.y}`);
    }
  });

  console.log(`SparkBop tests: ${passed} passed, ${failed} failed`);
  if (failures.length) {
    console.error('\nFailures:');
    for (const f of failures) console.error(`- ${f.name}\n  ${f.error}\n`);
    process.exit(1);
  }
})();
