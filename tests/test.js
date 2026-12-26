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
    Object, Array, Set, Map, JSON, RegExp, Error, Promise, Date, TextEncoder, TextDecoder,
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  const files = [
    'parts.js', 'font.js', 'art.js', 'esp32.js', 'oled.js',
    'parts2.js', 'blocks.js', 'sim.js', 'missions.js', 'py.js', 'project.js',
  ];
  for (const f of files) {
    const file = path.join(ROOT, 'js', f); // the full path, so tests/coverage.js can tell which file ran
    vm.runInContext(fs.readFileSync(file, 'utf8'), ctx, { filename: file });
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

const finished = (async () => {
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

  /* ---- 6. Every guided mission: wiring, steps, Python round-trip & live simulation ---- */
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
        else if (m.id === 'thermo') part('dht').input.temp = tick < 15 ? 2 : 40;
        else if (m.id === 'fan') part('dht').input.temp = tick < 15 ? 40 : 15;
        else if (m.id === 'e_stick') { part('joy').input.x = tick >= 8 && tick < 16 ? 92 : 50; part('joy').input.pressed = tick >= 24; }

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

  /* Values made inside the app live in their own JavaScript world, so compare them by what they hold. */
  const plain = (v) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
  const same = (got, want, msg) => assert.deepStrictEqual(plain(got), plain(want), msg);

  /* ---- 8. Python reader: every friendly error message, and the less common things it accepts ---- */
  const UNO_SETUP = 'led = Pin("D8", Pin.OUT)\nbtn = Pin("D2", Pin.IN, Pin.PULL_UP)\nmot = Pin("D3", Pin.IN)\nknob = ADC(Pin("A0"))\nbuz = PWM(Pin("D6"))\n';
  const ESP_SETUP = 'i2c = I2C(0, scl=Pin(9), sda=Pin(8))\noled = SSD1306_I2C(128, 64, i2c)\nlight = NeoPixel(Pin(38), 1)\n';
  const N1 = UNO_SETUP.split('\n').length; // line number of the first line after UNO_SETUP
  const N2 = ESP_SETUP.split('\n').length;
  const PARSE_ERRORS = [
    // [board, source, line the error should point at, what the message should say]
    ['uno', 'x = Pin(D8)', 1, /A pin looks like this/],
    ['esp32', 'x = Pin("D8", Pin.OUT)', 1, /On this board a pin is written like this/],
    ['uno', 'x = Pin("Z9", Pin.OUT)', 1, /not a pin you can use here/],
    ['uno', 'k = ADC(Pin("D8"))', 1, /not an analog pin/],
    ['uno', UNO_SETUP + 'print(read_percent(led))', N1, /set up as an output/],
    ['uno', UNO_SETUP + 'print(led)', N1, /is a pin, not a number/],
    ['uno', 'print(True)', 1, /cannot be used as a value/],
    ['uno', 'count = "hi"', 1, /Words in quotes only work inside print/],
    ['uno', 'count = 1 + 2', 1, /cannot do sums/],
    ['uno', 'print(@)', 1, /does not understand “@” here/],
    ['uno', 'if count > 1 and count < 5:\n    pass', 1, /“and” or “or”/],
    ['uno', 'if count:\n    pass', 1, /needs a question/],
    ['uno', UNO_SETUP + 'if btn.value() == 1:\n    pass', N1, /reads 0 while it is pressed/],
    ['uno', UNO_SETUP + 'if mot.value() == 0:\n    pass', N1, /reads 1 when it sees movement/],
    ['uno', 'while True:\ntime.sleep(1)', 1, /go underneath it/],
    ['uno', 'time.sleep(1)\n    time.sleep(1)', 2, /do not line up/],
    ['uno', 'def blink():\n    pass', 1, /making your own functions/],
    ['uno', 'while count < 3:\n    pass', 1, /one kind of while loop/],
    ['uno', 'for i in [1, 2]:\n    pass', 1, /this kind of for loop/],
    ['uno', 'if count > 1:\n    pass\nelif count > 2:\n    pass', 3, /no block for elif/],
    ['uno', 'else:\n    pass', 1, /no “if” above it/],
    ['uno', 'if count > 1:\n    pass\nelse count:\n    pass', 3, /should be just: else:/],
    ['uno', 'print = dht.DHT22(Pin("D4"))', 1, /already uses/],
    ['uno', 'while True:\n    d = dht.DHT22(Pin("D4"))', 2, /at the top of the program/],
    ['uno', 'd = dht.DHT22(4, 5)', 1, /temperature sensor is set up like this/],
    ['uno', 'x = tm1637.TM1637(Pin("D7"), Pin("D12"))', 1, /number display is set up like this/],
    ['uno', 'print = Pin("D8", Pin.OUT)', 1, /already uses/],
    ['uno', 'while True:\n    led = Pin("D8", Pin.OUT)', 2, /at the top of the program/],
    ['uno', 'led = Pin("D8")', 1, /an output or an input/],
    ['uno', 'p = PWM(5)', 1, /A PWM pin looks like this/],
    ['uno', 'l = NeoPixel(Pin(38), 1)', 1, /no built-in RGB light/],
    ['esp32', 'l = NeoPixel(Pin(5), 1)', 1, /built-in light is set up like this/],
    ['uno', 'i = I2C(0, scl=Pin(9), sda=Pin(8))', 1, /no screen pins/],
    ['esp32', 'i = I2C(1, scl=Pin(9), sda=Pin(8))', 1, /two wires are set up like this/],
    ['esp32', 'i2c = I2C(0, scl=Pin(9), sda=Pin(8))\no = SSD1306_I2C(64, 32, i2c)', 2, /A screen is set up like this/],
    ['uno', 'k = ADC(5)', 1, /An analog input looks like this/],
    ['uno', 'l[0] = (50, 0, 0)', 1, /has not been set up yet.*NeoPixel\(Pin\(38\), 1\)/],
    ['esp32', ESP_SETUP + 'light[0] = (1, 2, 3)', N2, /Blocks know these colours/],
    ['esp32', ESP_SETUP + 'light.write()', N2, /Choose the colour on the line before/],
    ['esp32', ESP_SETUP + 'oled.rect(1, 2, 3)', N2, /with plain numbers/],
    ['esp32', ESP_SETUP + 'oled.show(1)', N2, /Nothing goes in the brackets/],
    ['esp32', ESP_SETUP + 'oled.fill(1)', N2, /To clear the screen/],
    ['esp32', ESP_SETUP + 'oled.rect(0, 0, 5, 5, 0)', N2, /last number is the colour/],
    ['esp32', ESP_SETUP + 'oled.line(0, 0, 5, 5, 0)', N2, /last number is the colour/],
    ['esp32', ESP_SETUP + 'oled.pixel(1, 2)', N2, /\.pixel\(x, y, 1\)/],
    ['esp32', ESP_SETUP + 'oled.text(count, 0, 0)', N2, /Write words like/],
    ['uno', 'x = tm1637.TM1637(clk=Pin("D7"), dio=Pin("D12"))\nx.show("hi")', 2, /To clear the display/],
    ['uno', 'x = tm1637.TM1637(clk=Pin("D7"), dio=Pin("D12"))\nx.number()', 2, /Put a number in the brackets/],
    ['uno', UNO_SETUP + 'led.value()', N1, /To switch a pin/],
    ['uno', UNO_SETUP + 'buz.freq(999)', N1, /Blocks know these notes/],
    ['uno', UNO_SETUP + 'buz.duty_u16(x)', N1, /32768 for sound on/],
    ['uno', UNO_SETUP + 'buz.duty_u16(32768)', N1, /Choose the note on the line before/],
    ['uno', 'time.sleep(x)', 1, /number of seconds/],
    ['uno', 'sleep(1)', 1, /with “time.” in front/],
    ['uno', 'print()', 1, /Put something to print/],
    ['uno', 'print(1, 2)', 1, /one thing at a time/],
    ['uno', UNO_SETUP + 'led += 1', N1, /cannot be changed like a number/],
    ['uno', 'count += x', 1, /by a plain number/],
    ['uno', UNO_SETUP + 'led = 5', N1, /already the name of a pin/],
    ['uno', 'range = 5', 1, /already uses/],
    ['uno', UNO_SETUP + 'led.toggle()', N1, /cannot do “\.toggle\(\.\.\.\)”/],
    ['uno', 'time.ticks(1)', 1, /“time\.ticks” is not known/],
    ['uno', 'x[1]', 1, /no blocks for lists/],
    ['uno', 'return 5', 1, /making your own functions/],
    ['uno', 'blink(3)', 1, /does not know “blink\(\.\.\.\)”/],
    ['uno', 'hello world', 1, /does not understand this line/],
    ['uno', '    time.sleep(1)', 1, /starts at the left edge/],
    ['uno', 'if count > 1:\n        time.sleep(1)\n    time.sleep(1)', 3, /do not line up/],
  ];
  for (const [board, src, line, pattern] of PARSE_ERRORS) {
    await test(`Parser error [${board}]: ${src.split('\n').pop().trim()}`, () => {
      SB.useBoard(board);
      const r = SB.parsePy(src);
      assert.strictEqual(r.ok, false, 'expected an error');
      assert.strictEqual(r.line, line, `error should point at line ${line}, got ${r.line}: ${r.msg}`);
      assert(pattern.test(r.msg), `message “${r.msg}” should match ${pattern}`);
    });
  }

  await test('Parser: accepts the other ways of writing the same blocks', () => {
    SB.useBoard('uno');
    const types = (src) => { const r = SB.parsePy(src); assert(r.ok, `line ${r.line}: ${r.msg}\n${src}`); return SB.flat(r.program).map((b) => b.type).join(','); };
    const first = (src) => { const r = SB.parsePy(src); assert(r.ok, `line ${r.line}: ${r.msg}\n${src}`); return r.program[0]; };
    assert.strictEqual(types(UNO_SETUP + 'led.on()\nled.off()\nled.value(1)'), 'pin_on,pin_on,pin_on');
    same(SB.parsePy(UNO_SETUP + 'led.on()\nled.off()').program.map((b) => b.f.state), ['on', 'off']);
    assert.strictEqual(first(UNO_SETUP + 'if not btn.value():\n    pass').f.cond.k, 'button');
    assert.strictEqual(first(UNO_SETUP + 'if mot.value():\n    pass').f.cond.k, 'motion');
    assert.strictEqual(first('if count == 5:\n    pass').f.cond.op, '=');
    assert.strictEqual(first('time.sleep_ms(500)').f.secs, 0.5);
    assert.strictEqual(first('count += 2').f.by, 2);
    assert.strictEqual(first('count -= 2').f.by, -2);
    assert.strictEqual(first('count = count - 3').f.by, -3);
    assert.strictEqual(first('count = count + 3').f.by, 3);
    assert.strictEqual(first("print('hi')").f.text, 'hi');
    assert.strictEqual(first('print("say \\"hi\\" # not a comment")  # a comment').f.text, 'say "hi" # not a comment');
    assert.strictEqual(types('pass'), '', 'pass on its own makes no block');
    assert.strictEqual(types('import time\nfrom machine import Pin\ncount = 0\ntime.sleep(1)\ncount = 0'), 'wait,set_var', 'count = 0 before any block is only a starting value');
    assert.strictEqual(types(UNO_SETUP + 'buz.freq(262)\nbuz.duty_u16(32768)\nbuz.duty_u16(0)'), 'tone,tone_off');
    assert.strictEqual(types('m1 = PWM(Pin("D10"), freq=1000)\nm2 = PWM(Pin("D11"), freq=1000)\nspin_motor(m1, m2, -40)\nspin_motor(m1, m2, 0)\nspin_motor(m1, m2, count)\nspin_motor(m1, m2, -count)'), 'motor,motor_stop,motor,motor');
    same(SB.parsePy('m1 = PWM(Pin("D10"))\nm2 = PWM(Pin("D11"))\nspin_motor(m1, m2, -40)\nspin_motor(m1, m2, -count)').program.map((b) => b.f.dir + ':' + b.f.value.k), ['backward:num', 'backward:var']);
    assert.strictEqual(types('x = tm1637.TM1637(clk=Pin("D7"), dio=Pin("D12"))\nx.number(42)\nx.number(int(count))\nx.show("    ")'), 'seg_number,seg_number,seg_clear');
    assert.strictEqual(first('d = dht.DHT11(Pin("D4"))\nprint(read_humidity(d))').f.value.k, 'humid');
    assert.strictEqual(first('stick = ADC(Pin("A0"))\nprint(read_percent(stick))').f.value.k, 'joy');
    assert.strictEqual(first('ldr = ADC(Pin("A0"))\nprint(read_percent(ldr))').f.value.k, 'light');
    assert.strictEqual(first('pot = machine.ADC(machine.Pin("A0"))\nprint(read_percent(pot))').f.value.k, 'knob', 'machine. in front is fine');
    assert.strictEqual(first('led = Pin(8, Pin.OUT)\nled.on()').f.pin, 'D8', 'a bare number means a D pin on the UNO');
    assert.strictEqual(first("led = Pin('d9', Pin.OUT)\nled.on()").f.pin, 'D9');
    SB.useBoard('esp32');
    assert.strictEqual(types(ESP_SETUP + 'oled.fill_rect(0, 0, 5, 5, 1)\noled.rect(0, 0, 5, 5, 1)\noled.line(0, 0, 9, 9, 1)\noled.text("a\\"b", 0, 0)\noled.text(\'hi\', 1, 2)\noled.show()'), 'oled_box,oled_box,oled_line,oled_text,oled_text,oled_show');
    same(SB.parsePy(ESP_SETUP + 'oled.fill_rect(0, 0, 5, 5, 1)\noled.rect(0, 0, 5, 5, 1)').program.map((b) => b.f.fill), ['filled', 'outline']);
    assert.strictEqual(types(ESP_SETUP + 'light[0] = (50, 0, 0)\nlight.write()'), 'rgb');
    assert.strictEqual(types('k = ADC(Pin(1))\nk.atten(ADC.ATTN_11DB)\nprint(read_percent(k))'), 'print_val', 'atten() makes no block');
    assert.strictEqual(first('i2c = I2C(0, scl=Pin(9), sda=Pin(8))\ntwo = SSD1306_I2C(128, 64, i2c, 61)\ntwo.show()').f.scr, '2', 'the address can be written as a plain number');
  });

  await test('Parser: notes missing helpers, tolerates empty input, and passes on its own bugs', () => {
    SB.useBoard('uno');
    const one = SB.parsePy('k = ADC(Pin("A0"))\nprint(read_percent(k))');
    assert(one.ok && /read_percent is a helper/.test(one.notes[0]), String(one.notes));
    const two = SB.parsePy('k = ADC(Pin("A0"))\nd = dht.DHT22(Pin("D4"))\nprint(read_percent(k))\nprint(read_temperature(d))');
    assert(/are helpers/.test(two.notes[0]) && /adds them/.test(two.notes[0]), String(two.notes));
    same(SB.parsePy('def read_percent(adc):\n    return adc.read_u16() * 100 // 65535\nk = ADC(Pin("A0"))\nprint(read_percent(k))').notes, [], 'no note when the helper is written out');
    for (const empty of [undefined, null, '', '\n\n# only a comment\n']) {
      const r = SB.parsePy(empty);
      assert(r.ok && r.program.length === 0, 'empty input gives an empty program');
    }
    const r = SB.parsePy('while True:\n    time.sleep(1)');
    assert.strictEqual(r.lines[r.program[0].id], 1, 'lines maps each block to the line it came from');
    assert.strictEqual(r.lines[r.program[0].body[0].id], 2);
    assert.throws(() => SB.parsePy({ toString() { throw new Error('boom'); } }), /boom/, 'an error that is not about the Python is not swallowed');
  });

  /* ---- 9. Bench check: every message a learner can be shown ---- */
  /* Build a bench from short lists. parts: [type, id, extra]; wires: [part, leg, 'PIN'] or [part, leg, [otherPart, otherLeg]] */
  const makeBench = (parts, wires) => ({
    parts: parts.map(([type, id, extra], i) => SB.makePart(type, id || type, { x: 20 + i * 150, y: 20 }, extra)),
    wires: (wires || []).map(([part, term, pin]) => (Array.isArray(pin) ? { part, term, to: { part: pin[0], term: pin[1] } } : { part, term, pin })),
  });
  const POWER5 = (id) => [[id, 'vcc', '5V'], [id, 'gnd', 'GND1']];
  const ISSUES = [
    // [board, parts, wires, program, messages that should appear]
    ['uno', [['led']], [], [], [/Red LED has no wires yet/]],
    ['uno', [['led', 'led', { color: 'green' }]], [['led', 'k', 'GND1']], [], [/Green LED: the \+ leg needs a wire to a digital pin \(D2 to D13\)/]],
    ['uno', [['led']], [['led', 'a', 'A0'], ['led', 'k', 'GND1']], [], [/the \+ leg is on an analog pin/]],
    ['uno', [['led']], [['led', 'a', 'D8']], [], [/the – leg needs a wire to a GND pin/]],
    ['uno', [['button']], [['button', 'p1', 'D2']], [], [/Button: both legs need a wire/]],
    ['uno', [['buzzer']], [['buzzer', 'neg', 'GND1']], [], [/Buzzer: the \+ leg needs a wire/]],
    ['uno', [['buzzer']], [['buzzer', 'pos', 'D6']], [], [/Buzzer: the – leg needs a wire/]],
    ['uno', [['knob']], [['knob', 'out', 'D5']], [], [/VCC leg needs a wire to the 5V pin/, /GND leg needs a wire/, /OUT leg needs a wire to an analog pin \(A0 to A5\)/]],
    ['esp32', [['light']], [['light', 'vcc', '5V'], ['light', 'gnd', 'GND1'], ['light', 'out', 'GPIO1']], [], [/power analog sensors from 3V3/]],
    ['uno', [['servo']], POWER5('servo'), [], [/SIG leg needs a wire/]],
    ['uno', [['dist']], POWER5('dist'), [], [/TRIG leg needs a wire/, /ECHO leg needs a wire/]],
    ['esp32', [['dist']], [['dist', 'vcc', '5V'], ['dist', 'gnd', 'GND1'], ['dist', 'trig', 'GPIO17'], ['dist', 'echo', 'GPIO18']], [], [/sends 5 volts back on ECHO/]],
    ['uno', [['motion']], POWER5('motion'), [], [/OUT leg needs a wire to a digital pin/]],
    ['uno', [['rgbled']], [['rgbled', 'r', 'D9']], [], [/the – leg \(the longest one\) needs a wire/]],
    ['uno', [['rgbled']], [['rgbled', 'gnd', 'GND1']], [], [/wire at least one of the R, G and B legs/]],
    ['uno', [['dht']], POWER5('dht'), [], [/DATA leg needs a wire/]],
    ['uno', [['motor']], POWER5('motor'), [], [/the A leg needs a wire/, /the B leg needs a wire/]],
    ['uno', [['joystick']], POWER5('joystick'), [], [/wire the X or Y leg to an analog pin/]],
    ['esp32', [['joystick']], [['joystick', 'vcc', '5V'], ['joystick', 'gnd', 'GND1'], ['joystick', 'vry', 'GPIO2']], [], [/power the joystick from 3V3/]],
    ['uno', [['relay']], POWER5('relay'), [], [/the IN leg needs a wire/]],
    ['uno', [['seg']], POWER5('seg'), [], [/CLK leg needs a wire/, /DIO leg needs a wire/]],
    ['uno', [['oled']], [['oled', 'vcc', '5V'], ['oled', 'gnd', 'GND1']], [], [/no screen pins set up in SparkBop yet/]],
    ['esp32', [['oled']], [['oled', 'vcc', '3V3a'], ['oled', 'gnd', 'GND1']], [], [/SCL leg needs a wire to GPIO9/, /SDA leg needs a wire to GPIO8/]],
    ['esp32', [['oled']], [['oled', 'scl', 'GPIO9']], [], [/VCC leg needs a wire to the 3V3 pin/]],
    ['uno', [['led', 'a'], ['led', 'b']], [['a', 'a', 'D8'], ['a', 'a', ['b', 'a']], ['b', 'a', 'D9'], ['a', 'k', 'GND1'], ['b', 'k', 'GND1']], [], [/Pins D8 and D9 are joined together/]],
    ['uno', [['led', 'a'], ['led', 'b']], [['a', 'k', ['b', 'k']]], [], [/Red LED \(–\) and Red LED \(–\) are wired to each other, but neither leads to the board/]],
    ['uno', [['button', 'a'], ['button', 'b']], [['a', 'p1', ['b', 'p1']]], [], [/Button \(leg\) and Button \(leg\) are wired to each other/]],
    ['uno', [], [], [SB.B('pin_on', { pin: 'D8' })], [/Your code uses pin D8, but nothing is wired to D8/]],
    ['uno', [], [], [SB.B('print_val', { value: { k: 'dist', trig: 'D9', echo: 'D10' } }), SB.B('motor'), SB.B('seg_number'), SB.B('print_val', { value: { k: 'temp', pin: 'D4' } })],
      [/uses pin D9/, /uses pin D10/, /uses pin D11/, /uses pin D7/, /uses pin D12/, /uses pin D4/]],
    ['esp32', [], [], [SB.B('oled_show')], [/there is no screen on the bench/]],
    ['esp32', [['oled']], [['oled', 'vcc', '3V3a'], ['oled', 'gnd', 'GND1'], ['oled', 'scl', 'GPIO9'], ['oled', 'sda', 'GPIO8']], [SB.B('oled_show', { scr: '2' })], [/draws on screen 2, but there is no screen 2/]],
    ['esp32', [['led']], [['led', 'a', 'GPIO46'], ['led', 'k', 'GND1']], [], [/GPIO46 is a special pin/]],
    ['esp32', [['led']], [['led', 'a', 'TX'], ['led', 'k', 'GND1']], [], [/TX is a special pin/]],
  ];
  for (const [board, parts, wires, program, wanted] of ISSUES) {
    await test(`Bench check [${board}]: ${wanted[0].source.replace(/\\/g, '').slice(0, 60)}`, () => {
      SB.useBoard(board);
      const got = Array.from(SB.benchIssues(makeBench(parts, wires), program));
      for (const w of wanted) assert(got.some((m) => w.test(m)), `expected a message like ${w}\ngot:\n  ${got.join('\n  ')}`);
    });
  }

  await test('Bench check: correct wiring gives no messages, including the built-in LED and a button wired either way round', () => {
    SB.useBoard('uno');
    const quiet = (parts, wires, program) => same(SB.benchIssues(makeBench(parts, wires), program || []), []);
    quiet([], [], [SB.B('pin_on', { pin: 'D13' }), SB.B('brightness', { pin: 'D13' })]); // D13 is the board's own LED
    quiet([['button']], [['button', 'p1', 'GND1'], ['button', 'p2', 'D2']]);
    quiet([['button']], [['button', 'p1', 'D2'], ['button', 'p2', 'GND1']]);
    quiet([['rgbled']], [['rgbled', 'gnd', 'GND1'], ['rgbled', 'r', '5V']]);
    quiet([['joystick']], [['joystick', 'vcc', '5V'], ['joystick', 'gnd', 'GND1'], ['joystick', 'vry', 'A1']]);
    quiet([['relay']], [...POWER5('relay'), ['relay', 'in', 'D8']]);
    quiet([['led']], [['led', 'a', 'D8'], ['led', 'k', 'GND9'], ['led', 'k', 'GND1']], []); // a wire to a pin that does not exist is ignored
    SB.useBoard('esp32');
    quiet([['oled', 'one'], ['oled', 'two', { n: 2 }]], [['one', 'vcc', '3V3a'], ['one', 'gnd', 'GND1'], ['one', 'scl', 'GPIO9'], ['one', 'sda', 'GPIO8'], ['two', 'vcc', ['one', 'vcc']], ['two', 'gnd', ['one', 'gnd']], ['two', 'scl', ['one', 'scl']], ['two', 'sda', ['one', 'sda']]],
      [SB.B('oled_text', { scr: '2' }), SB.B('oled_show', { scr: '2' }), SB.B('oled_text'), SB.B('oled_show')]);
  });

  /* ---- 10. The simulated hardware and what each part shows ---- */
  await test('Hardware: pins, PWM, tones, servo, RGB light and print', () => {
    SB.useBoard('uno');
    const hw = new SB.Hardware(() => ({ parts: [], wires: [] }));
    assert.strictEqual(hw.level('D8'), 0, 'a pin nobody has used is off');
    hw.write('D8', true); assert.strictEqual(hw.level('D8'), 1);
    hw.write('D8', false); assert.strictEqual(hw.level('D8'), 0);
    hw.pwm('D9', 250); assert.strictEqual(hw.level('D9'), 1, 'brightness is capped at 100');
    hw.pwm('D9', -5); assert.strictEqual(hw.level('D9'), 0);
    hw.pwm('D9', 'x'); assert.strictEqual(hw.level('D9'), 0, 'not a number counts as 0');
    hw.tone('D6', 440); assert.strictEqual(hw.level('D6'), 0.5, 'a sounding pin looks half on to an LED');
    hw.silence(); assert.strictEqual(hw.pins.D6.freq, 0); assert.strictEqual(hw.level('D6'), 0);
    hw.servo('D5', 400); assert.strictEqual(hw.pins.D5.angle, 180);
    hw.servo('D5', 'x'); assert.strictEqual(hw.pins.D5.angle, 0);
    assert.strictEqual(hw.level('D5'), 0, 'a servo signal does not light an LED');
    hw.setRgb(300, -4, 'x'); same(hw.rgb, [255, 0, 0]);
    hw.print('quiet'); assert.strictEqual(hw.printed, 1, 'printing with nobody listening still counts');
    const heard = []; hw.onPrint = (t) => heard.push(t); hw.print(42); same(heard, ['42']);
    hw.segShow('D7', 'D12', 12345); assert.strictEqual(hw.seg['D7|D12'], '2345', 'only four digits fit');
    hw.reset(); same(hw.pins, {}); assert.strictEqual(hw.rgb, null); assert.strictEqual(hw.oled, hw.oleds[1]);
    const Oled = SB.Oled; SB.Oled = null; // the simulator still works if the screen file is not loaded
    try { const bare = new SB.Hardware(() => ({ parts: [], wires: [] })); assert.strictEqual(bare.oled, null); assert.strictEqual(bare.oleds, null); assert.strictEqual(SB.view(makeBench([['oled']]), bare, SB.makePart('oled', 'oled', { x: 0, y: 0 })).on, false); }
    finally { SB.Oled = Oled; }
  });

  await test('Hardware: sensors read 0 (or 999 cm) when missing, unpowered or on another pin', () => {
    SB.useBoard('uno');
    const bench = makeBench([['knob'], ['motion'], ['dist'], ['dht'], ['joystick'], ['button']], [
      ['knob', 'out', 'A0'], ['motion', 'out', 'D3'], ['dist', 'trig', 'D9'], ['dist', 'echo', 'D10'], ['dht', 'data', 'D4'], ['joystick', 'vrx', 'A1'], ['joystick', 'vry', 'A2'], ['button', 'p1', 'D2'],
    ]);
    bench.parts.forEach((p) => { p.input.pressed = true; });
    const hw = new SB.Hardware(() => bench); hw.powered = true;
    same([hw.analog('A0'), hw.analog('A1'), hw.analog('A2'), hw.motion('D3'), hw.distance('D9', 'D10'), hw.dht('D4', 'temp'), hw.button('D2'), hw.button('D7')], [0, 0, 0, false, 999, 0, false, false], 'nothing has power or ground yet');
    ['knob', 'motion', 'dist', 'dht', 'joystick'].forEach((id) => bench.wires.push({ part: id, term: 'vcc', pin: '5V' }, { part: id, term: 'gnd', pin: 'GND1' }));
    bench.wires.push({ part: 'button', term: 'p2', pin: 'GND2' });
    bench.parts[0].input.value = 33.4; bench.parts[2].input.value = 17.6; bench.parts[4].input.x = 80; bench.parts[4].input.y = 20;
    same([hw.analog('A0'), hw.analog('A1'), hw.analog('A2'), hw.analog('A5'), hw.motion('D3'), hw.motion('D8'), hw.distance('D9', 'D10'), hw.distance('D10', 'D9'), hw.dht('D4', 'temp'), hw.dht('D4', 'hum'), hw.dht('D5', 'temp'), hw.button('D2')],
      [33, 80, 20, 0, true, false, 18, 999, 22, 45, 0, true]);
    bench.parts.forEach((p) => { p.input.pressed = false; });
    same([hw.motion('D3'), hw.button('D2')], [false, false], 'let go');
  });

  await test('Parts: what an LED, buzzer, servo, RGB LED, motor, relay, display and screen show in each state', () => {
    SB.useBoard('uno');
    const look = (parts, wires, set, id) => { const b = makeBench(parts, wires); const hw = new SB.Hardware(() => b); hw.powered = true; if (set) set(hw, b); return JSON.parse(JSON.stringify(SB.view(b, hw, b.parts.find((p) => p.id === (id || parts[0][0]))))); };
    same(look([['led']], [['led', 'a', 'D8']], (hw) => hw.write('D8', true)), { level: 0 }, 'no ground, no light');
    same(look([['led']], [['led', 'a', 'A0'], ['led', 'k', 'GND1']]), { level: 0 }, 'an analog pin does not drive an LED');
    same(look([['led']], [['led', 'a', '5V'], ['led', 'k', 'GND1']]), { level: 1 });
    same(look([['led']], [['led', 'a', '5V'], ['led', 'k', 'GND1']], (hw) => { hw.powered = false; }), { level: 0 }, 'no board power, no light');
    same(look([['buzzer']], [['buzzer', 'pos', 'D6'], ['buzzer', 'neg', 'GND1']]), { freq: 0 });
    same(look([['buzzer']], [['buzzer', 'pos', 'D6'], ['buzzer', 'neg', 'GND1']], (hw) => hw.tone('D6', 330)), { freq: 330 });
    same(look([['buzzer']], [['buzzer', 'pos', 'D6']], (hw) => hw.tone('D6', 330)), { freq: 0 });
    same(look([['buzzer']], [['buzzer', 'pos', 'D6'], ['buzzer', 'neg', 'GND1']], (hw) => hw.write('D6', true)), { freq: 0 }, 'a steady ON makes no note');
    same(look([['servo']], [...POWER5('servo'), ['servo', 'sig', 'D5']], (hw) => hw.servo('D5', 90)), { angle: 90 });
    same(look([['servo']], [...POWER5('servo'), ['servo', 'sig', 'D5']]), { angle: null }, 'no signal yet');
    same(look([['servo']], [['servo', 'sig', 'D5']], (hw) => hw.servo('D5', 90)), { angle: null }, 'no power');
    same(look([['rgbled']], [['rgbled', 'r', 'D9']], (hw) => hw.write('D9', true)), { r: 0, g: 0, b: 0 }, 'no ground');
    same(look([['rgbled']], [['rgbled', 'r', '5V'], ['rgbled', 'g', 'A0'], ['rgbled', 'gnd', 'GND1']]), { r: 1, g: 0, b: 0 });
    same(look([['rgbled']], [['rgbled', 'r', '5V'], ['rgbled', 'gnd', 'GND1']], (hw) => { hw.powered = false; }), { r: 0, g: 0, b: 0 });
    same(look([['motor']], [['motor', 'in1', 'D10']], (hw) => hw.write('D10', true)), { speed: 0 }, 'no power');
    same(look([['motor']], [...POWER5('motor'), ['motor', 'in1', 'D10'], ['motor', 'in2', 'D11']], (hw) => { hw.write('D10', true); hw.write('D11', true); }), { speed: 0 }, 'both on is a stop');
    same(look([['relay']], [['relay', 'vcc', '5V'], ['relay', 'gnd', 'GND1'], ['relay', 'in', 'D8']], (hw) => { hw.write('D8', true); hw.powered = false; }), { on: false });
    same(look([['seg']], [...POWER5('seg'), ['seg', 'clk', 'D7'], ['seg', 'dio', 'D12']]), { on: false, text: '' }, 'nothing sent yet');
    same(look([['seg']], [['seg', 'clk', 'D7'], ['seg', 'dio', 'D12']], (hw) => hw.segShow('D7', 'D12', 5)), { on: false, text: '   5' }, 'no power');
    same(look([['knob']], []), {}, 'a sensor has nothing to show');
    SB.useBoard('esp32');
    const screen = [['oled', 'vcc', '3V3a'], ['oled', 'gnd', 'GND1'], ['oled', 'scl', 'GPIO9'], ['oled', 'sda', 'GPIO8']];
    same(look([['oled']], screen), { on: true });
    same(look([['oled']], screen.slice(0, 3)), { on: false });
    same(look([['oled']], screen, (hw) => { hw.powered = false; }), { on: false });
    // a relay powered from 3V3 switches too, and passes that power on to an LED
    same(look([['relay'], ['led']], [['relay', 'vcc', '3V3a'], ['relay', 'gnd', 'GND1'], ['relay', 'in', 'GPIO4'], ['relay', 'com', '3V3b'], ['relay', 'no', ['led', 'a']], ['led', 'k', 'GND2']], (hw) => hw.write('GPIO4', true), 'led'), { level: 1 });
    SB.useBoard('uno');
    same(look([['oled']], [['oled', 'vcc', '5V'], ['oled', 'gnd', 'GND1']]), { on: false }, 'the UNO has no screen pins');
  });

  await test('Nets: SB.pinOf follows wires through other legs and prefers ground, then power, then a numbered pin', () => {
    SB.useBoard('uno');
    const b = makeBench([['led', 'a'], ['led', 'b'], ['led', 'c']], [['a', 'k', ['b', 'k']], ['b', 'k', 'GND2'], ['a', 'a', 'D8'], ['c', 'a', ['a', 'a']], ['c', 'k', 'D8'], ['b', 'a', '5V']]);
    assert.strictEqual(SB.pinOf(b, 'a', 'k'), 'GND2');
    assert.strictEqual(SB.pinOf(b, 'c', 'a'), 'D8');
    assert.strictEqual(SB.pinOf(b, 'b', 'a'), '5V');
    assert.strictEqual(SB.pinOf(b, 'nobody', 'a'), null);
    assert.strictEqual(SB.pinOf(makeBench([['led', 'a'], ['led', 'b']], [['a', 'a', ['b', 'a']]]), 'a', 'a'), null, 'legs joined only to each other lead nowhere');
    const n = SB.nets(b);
    assert.strictEqual(n.pin('D8'), n.of('a', 'a'));
    assert.strictEqual(n.pin('D99'), null); assert.strictEqual(n.pin('D7'), null);
    assert(n.all.length >= 3);
  });

  /* ---- 11. Running blocks ---- */
  await test('Runner: every kind of block does its job', async () => {
    SB.useBoard('esp32');
    const bench = makeBench([['knob']], [['knob', 'vcc', '3V3a'], ['knob', 'gnd', 'GND1'], ['knob', 'out', 'GPIO1']]);
    bench.parts[0].input.value = 62.5;
    const hw = new SB.Hardware(() => bench); hw.powered = true;
    const printed = []; hw.onPrint = (t) => printed.push(t);
    const seen = [];
    const B = SB.B, num = (v) => ({ k: 'num', v });
    const prog = [
      B('pin_on', { pin: 'GPIO4', state: 'on' }), B('pin_on', { pin: 'GPIO5', state: 'off' }),
      B('brightness', { pin: 'GPIO6', value: num(40) }),
      B('tone', { pin: 'GPIO7', note: 'A4' }), B('tone', { pin: 'GPIO15', note: 'nope' }), B('tone', { pin: 'GPIO16', note: 'C4' }), B('tone_off', { pin: 'GPIO16' }),
      B('servo', { pin: 'GPIO17', value: num(135) }),
      B('motor', { a: 'GPIO11', b: 'GPIO12', dir: 'forward', value: num(250) }), B('motor', { a: 'GPIO13', b: 'GPIO14', dir: 'backward', value: num(30) }),
      B('motor', { a: 'GPIO39', b: 'GPIO40', value: num(80) }), B('motor_stop', { a: 'GPIO39', b: 'GPIO40' }),
      B('seg_number', { clk: 'GPIO41', dio: 'GPIO42', value: num(123456) }), B('seg_number', { clk: 'GPIO47', dio: 'GPIO48', value: num(-7.6) }),
      B('seg_number', { clk: 'GPIO21', dio: 'GPIO18', value: num(9) }), B('seg_clear', { clk: 'GPIO21', dio: 'GPIO18' }),
      B('print_text', { text: 'hi' }), B('print_val', { value: num(2.456) }), B('print_val', { value: { k: 'knob', pin: 'GPIO1' } }),
      B('set_var', { name: 'count', value: num(5) }), B('change_var', { name: 'count', by: 2 }), B('change_var', { name: 'level', by: 'x' }), B('change_var', { name: 'speed', by: -1.5 }),
      B('print_val', { value: { k: 'var', name: 'count' } }), B('print_val', { value: { k: 'var', name: 'angle' } }), B('print_val', { value: { k: 'var', name: 'speed' } }),
      B('print_val', { value: { k: 'mystery' } }),
      B('repeat', { times: 60 }, [B('change_var', { name: 'count', by: 1 })]), B('repeat', { times: 'x' }, [B('print_text', { text: 'never' })]), B('repeat', { times: -3 }, [B('print_text', { text: 'never' })]),
      B('print_val', { value: { k: 'var', name: 'count' } }),
      B('if', { cond: { k: 'cmp', a: num(1), op: '<', b: num(2) } }, [B('print_text', { text: 'less' })], [B('print_text', { text: 'wrong' })]),
      B('if', { cond: { k: 'cmp', a: num(1), op: '>', b: num(2) } }, [B('print_text', { text: 'wrong' })], [B('print_text', { text: 'not more' })]),
      B('if', { cond: { k: 'cmp', a: num(2), op: '=', b: num(2) } }, [B('print_text', { text: 'equal' })], []),
      B('if', { cond: { k: 'button', pin: 'GPIO15' } }, [B('print_text', { text: 'wrong' })], [B('print_text', { text: 'no button' })]),
      B('if', { cond: { k: 'motion', pin: 'GPIO16' } }, [B('print_text', { text: 'wrong' })], []),
      B('rgb', { color: 'blue' }),
      B('oled_clear'), B('oled_text', { text: 'Hi', x: 0, y: 0 }), B('oled_value', { value: num(3.14159), x: 0, y: 10 }), B('oled_value', { value: num(7), x: 0, y: 20 }),
      B('oled_bar', { y: 30, value: num(50) }), B('oled_bar', { y: 'x', value: num(500) }),
      B('oled_box', { fill: 'outline', x: 100, y: 40, w: 10, h: 10 }), B('oled_box', { fill: 'filled', x: 'a', y: 'b', w: 'c', h: 'd' }),
      B('oled_line', { x1: 0, y1: 63, x2: 20, y2: 50 }), B('oled_line', { x1: 'a', y1: 'b', x2: 'c', y2: 'd' }),
      B('oled_dot', { x: num(127), y: num(63) }), B('oled_show'),
      B('oled_text', { text: 'Two', x: 0, y: 0, scr: '2' }), B('oled_show', { scr: '2' }),
      B('wait', { secs: 0.01 }), B('wait', { secs: 'x' }),
    ];
    const result = await new SB.Runner(prog, hw, { onBlock: (id) => seen.push(id) }).run();
    assert.strictEqual(result, 'done');
    assert.strictEqual(seen[0], prog[0].id, 'onBlock reports each block as it runs');
    same([hw.level('GPIO4'), hw.level('GPIO5'), hw.level('GPIO6')], [1, 0, 0.4]);
    same([hw.pins.GPIO7.freq, hw.pins.GPIO15.freq, hw.pins.GPIO16.freq, hw.pins.GPIO17.angle], [440, 262, 0, 135], 'an unknown note falls back to middle C');
    same([hw.level('GPIO11'), hw.level('GPIO12'), hw.level('GPIO13'), hw.level('GPIO14'), hw.level('GPIO39'), hw.level('GPIO40')], [1, 0, 0, 0.3, 0, 0]);
    same([hw.seg['GPIO41|GPIO42'], hw.seg['GPIO47|GPIO48'], hw.seg['GPIO21|GPIO18']], ['9999', '  -8', '    ']);
    same(printed, ['hi', '2.46', '63', '7', '0', '-1.5', '0', '67', 'less', 'not more', 'equal', 'no button']);
    same(hw.rgb, SB.RGB.blue);
    const one = hw.oleds[1], two = hw.oleds[2];
    same(one.shownWords, ['Hi', '3.14', '7']); same(two.shownWords, ['Two']);
    assert.strictEqual(one.shows, 1); assert(one.litCount() > 300, `screen 1 should have plenty lit, has ${one.litCount()}`); assert(two.litCount() > 20);
    assert.strictEqual(one.shown[63 * 128 + 127], 1, 'the dot in the far corner');
    assert.strictEqual(one.shown[30 * 128 + 63], 1, 'the half-width bar'); assert.strictEqual(one.shown[30 * 128 + 64], 0);
    assert.strictEqual(one.shown[45 * 128 + 105], 0, 'an outline box is empty inside'); assert.strictEqual(one.shown[40 * 128 + 105], 1);
    await new SB.Runner([B('rgb', { color: 'nope' })], hw).run(); same(hw.rgb, SB.RGB.off, 'an unknown colour switches the light off');
  });

  await test('Runner: stop() ends a forever loop and a long wait; other errors are passed on', async () => {
    SB.useBoard('uno');
    const hw = new SB.Hardware(() => ({ parts: [], wires: [] }));
    let ticks = 0; hw.onPrint = () => { ticks++; };
    const loop = new SB.Runner([SB.B('forever', {}, [SB.B('print_text', { text: 't' })])], hw);
    const p = loop.run();
    await new Promise((r) => setTimeout(r, 60));
    loop.stop();
    assert.strictEqual(await p, 'stopped'); assert(ticks > 2, 'the loop went round several times');
    const sleeper = new SB.Runner([SB.B('wait', { secs: 30 })], hw), q = sleeper.run();
    await new Promise((r) => setTimeout(r, 30)); sleeper.stop();
    assert.strictEqual(await q, 'stopped');
    const stoppedEarly = new SB.Runner([SB.B('print_text', { text: 't' })], hw); stoppedEarly.stop();
    assert.strictEqual(await stoppedEarly.run(), 'stopped');
    const busy = new SB.Runner([SB.B('repeat', { times: 10000 }, [])], hw), r = busy.run(); busy.stop();
    assert.strictEqual(await r, 'stopped', 'a long repeat can be stopped part way');
    hw.onPrint = () => { throw new Error('printer jam'); };
    await assert.rejects(new SB.Runner([SB.B('print_text', { text: 't' })], hw).run(), /printer jam/);
  });

  /* ---- 12. The OLED screen itself ---- */
  await test('Oled: text, lines, boxes, clipping and the picture cache', () => {
    const o = new SB.Oled();
    o.text('A', 0, 0); o.show();
    const a = o.litCount(); assert(a > 8 && a < 35, `one letter lights a handful of dots, got ${a}`);
    o.fill(0); o.text('é', 0, 0); o.show(); const q = o.litCount();
    o.fill(0); o.text('?', 0, 0); o.show(); assert.strictEqual(o.litCount(), q, 'a letter the font lacks is drawn as ?');
    o.fill(0); o.text(12, 'x', null); o.show(); same(o.shownWords, ['12']); assert(o.litCount() > 0, 'numbers and missing positions are fine');
    o.fill(1); o.show(); assert.strictEqual(o.litCount(), 128 * 64); same(o.words, []);
    o.fill(0); o.px(-1, 0, 1); o.px(128, 0, 1); o.px(0, -1, 1); o.px(0, 64, 1); o.px(5.4, 5.6, 1); o.show();
    assert.strictEqual(o.litCount(), 1, 'dots off the glass are ignored'); assert.strictEqual(o.shown[6 * 128 + 5], 1);
    o.px(5, 6, 0); o.show(); assert.strictEqual(o.litCount(), 0, 'a dot can be switched off');
    for (const [x0, y0, x1, y1, n] of [[0, 0, 9, 0, 10], [9, 0, 0, 0, 10], [3, 0, 3, 7, 8], [3, 7, 3, 0, 8], [0, 0, 5, 5, 6], [5, 5, 0, 0, 6], [2, 2, 2, 2, 1]]) {
      o.fill(0); o.line(x0, y0, x1, y1); o.show(); assert.strictEqual(o.litCount(), n, `line ${x0},${y0} to ${x1},${y1}`);
    }
    o.fill(0); o.line(-500, 0, 500, 0); o.show(); assert(o.litCount() <= 128, 'a very long line stops instead of hanging');
    o.fill(0); o.rect(0, 0, 4, 4, false); o.show(); assert.strictEqual(o.litCount(), 12, 'outline');
    o.fill(0); o.rect(0, 0, 4, 4, true); o.show(); assert.strictEqual(o.litCount(), 16, 'filled');
    o.fill(0); o.rect(0, 0, 0, 5, true); o.rect(0, 0, 5, -1, true); o.show(); assert.strictEqual(o.litCount(), 0, 'no width or height draws nothing');
    o.fill(0); o.rect(-10, -10, 5000, 5000, true); o.show(); assert(o.litCount() > 100 * 50, 'a huge box is clipped to the glass');
    const before = o.rev, url = SB.oledImage(o);
    assert.strictEqual(url, 'data:image/png;base64,FAKE'); assert.strictEqual(SB.oledImage(o), url, 'the picture is reused until the screen changes');
    o.show(); assert.strictEqual(o.rev, before + 1); assert.strictEqual(SB.oledImage(o), url); assert.strictEqual(o.img.rev, o.rev);
    assert.strictEqual(SB.screenNo(2), 2); assert.strictEqual(SB.screenNo('2'), 2); assert.strictEqual(SB.screenNo(undefined), 1); assert.strictEqual(SB.screenNo('1'), 1);
  });

  /* ---- 13. Missions: the "Still needed" messages under an unticked step ---- */
  const wiredBench = (m) => {
    const bench = SB.missionBench(m);
    bench.wires = m.wiring.map(([part, term, pin]) => (Array.isArray(pin) ? { part, term, to: { part: pin[0], term: pin[1] } } : { part, term, pin }));
    return bench;
  };
  /* Many almost-right programs made from a mission's answer: a block missing, a block outside the loop, the wrong pin… */
  function nearMisses(solution) {
    const out = [[]];
    const fresh = () => SB.clone(solution);
    const lists = (prog, visit) => { const walk = (list) => { visit(list); list.forEach((b) => { if (b.body) walk(b.body); if (b.else) walk(b.else); }); }; walk(prog); return prog; };
    const total = SB.flat(solution).length;
    for (let i = 0; i < total; i++) {
      // 1. take one block away
      let n = 0;
      out.push(lists(fresh(), (list) => { for (let k = 0; k < list.length; k++) { if (n++ === i) { list.splice(k, 1); n = Infinity; return; } } }));
      // 2. change one block in some small way
      const edits = [
        (b) => { ['pin', 'a', 'b', 'clk', 'dio'].forEach((key) => { if (typeof b.f[key] === 'string') b.f[key] = SB.DPINS.find((p) => p !== b.f[key] && p !== SB.board.led); }); },
        (b) => { if (b.f.state) b.f.state = b.f.state === 'on' ? 'off' : 'on'; },
        (b) => { ['value', 'x', 'y'].forEach((key) => { if (b.f[key] && typeof b.f[key] === 'object') b.f[key] = { k: 'num', v: 1 }; }); },
        (b) => { ['value', 'cond'].forEach((key) => { const v = b.f[key]; if (v && v.pin) v.pin = (SB.APINS.includes(v.pin) ? SB.APINS : SB.DPINS).find((p) => p !== v.pin); if (v && v.a && v.a.pin) v.a.pin = SB.APINS.find((p) => p !== v.a.pin); }); },
        (b) => { if (b.f.cond) b.f.cond = b.f.cond.k === 'cmp' ? { k: 'button', pin: SB.board.defaults.button } : { k: 'cmp', a: { k: 'num', v: 1 }, op: '<', b: { k: 'num', v: 2 } }; },
        (b) => { if (b.f.cond && b.f.cond.k === 'cmp') b.f.cond.a = { k: 'knob', pin: b.f.cond.a.pin || SB.board.defaults.adc }; },
        (b) => { if (b.f.cond && b.f.cond.k === 'cmp') b.f.cond.a = { k: 'var', name: 'count' }; },
        (b) => { if ('scr' in b.f) b.f.scr = b.f.scr === '2' ? '1' : '2'; },
        (b) => { if (b.f.color) b.f.color = 'red'; },
        (b) => { if (b.type === 'change_var') b.f.name = 'level'; },
      ];
      edits.forEach((edit) => { const p = fresh(); edit(SB.flat(p)[i]); out.push(p); });
    }
    // 3. the same blocks with no loop around them, and with one block pulled out in front of the loop
    out.push(fresh().flatMap((b) => (b.type === 'forever' ? b.body : [b])));
    fresh().forEach((b, at) => {
      if (b.type !== 'forever') return;
      b.body.forEach((_, k) => { const p = fresh(), moved = p[at].body.splice(k, 1)[0]; p.unshift(moved); out.push(p); });
      // 4. only the first few blocks of the loop, as when someone is part way through
      b.body.forEach((_, k) => { const p = fresh(); p[at].body.length = k; out.push(p); });
      // 5. the contents of an "if" moved out next to it
      b.body.forEach((x, k) => { if (x.type !== 'if') return; const p = fresh(), it = p[at].body[k]; p[at].body.splice(k, 1, it, ...it.body, ...it.else); it.body = []; it.else = []; out.push(p); });
    });
    return out;
  }
  for (const m of SB.MISSIONS) {
    await test(`Mission "${m.id}": every unticked coding step says what is still needed`, () => {
      SB.useBoard(m.board || 'uno');
      const bench = wiredBench(m), solution = m.solution();
      const withNeed = m.steps.slice(0, -1).filter((s) => s.need); // the last step is “press Run”: it is ticked by watching the circuit
      assert(withNeed.length >= 1, 'at least one step explains itself');
      const done = { bench, program: solution, got: {}, power: true };
      withNeed.forEach((s) => { if (s.check(done)) assert.strictEqual(s.need(done), null, `“${s.text}” is ticked, so nothing is needed`); });
      const seen = new Set();
      for (const program of nearMisses(solution)) {
        const c = { bench, program, got: {}, power: true };
        for (const s of withNeed) {
          if (s.check(c)) continue;
          const msg = s.need(c);
          assert(typeof msg === 'string' && msg.length > 10, `no message for an unticked step.\nstep: ${s.text}\nprogram:\n${SB.generate(program).map((l) => l.t).join('\n')}`);
          assert(!/undefined|null|NaN|\[object/.test(msg), `message has a hole in it: ${msg}`);
          seen.add(msg);
        }
      }
      assert(seen.size >= 2, `expected several different messages, saw: ${[...seen].join(' | ')}`);
    });
  }

  /* ---- 14. Missions: details the full run-through above does not reach ---- */
  await test('Missions: structure every mission must have', () => {
    const ids = new Set();
    for (const m of SB.MISSIONS) {
      SB.useBoard(m.board || 'uno');
      assert(!ids.has(m.id), `duplicate mission id ${m.id}`); ids.add(m.id);
      assert(m.title && m.story && typeof m.solution === 'function' && Array.isArray(m.wiring), `${m.id} is missing a field`);
      assert(/power/i.test(m.steps[0].text), `${m.id}: the first step is about power`);
      assert.strictEqual(m.steps[0].check({ power: false }), false); assert.strictEqual(m.steps[0].check({ power: true }), true);
      m.steps.forEach((s) => assert(s.text && s.hint && typeof s.check === 'function', `${m.id}: a step is missing text, hint or check`));
      const fresh = { bench: SB.missionBench(m), program: [], got: {}, power: false };
      m.steps.forEach((s) => assert(!s.check(fresh), `${m.id}: “${s.text}” is already ticked on a fresh bench`));
      const bench = SB.missionBench(m);
      same(bench.wires, []); assert.strictEqual(bench.parts.length, m.parts.length);
      bench.parts.forEach((p) => { const d = SB.PARTS[p.type]; assert(p.x >= 0 && p.x + d.w <= SB.VIEW.w && p.y >= 0, `${m.id}: ${p.id} starts off the mat`); });
      for (const [part, term, pin] of m.wiring) {
        const p = bench.parts.find((x) => x.id === part);
        assert(p && SB.PARTS[p.type].terms.some((t) => t.id === term), `${m.id}: wiring names an unknown leg ${part}.${term}`);
        if (Array.isArray(pin)) assert(bench.parts.some((x) => x.id === pin[0]), `${m.id}: wiring names an unknown part ${pin[0]}`);
        else assert(SB.PINS[pin] && !SB.PINS[pin].note, `${m.id}: wiring uses ${pin}, which is not a free pin on this board`);
      }
      SB.flat(m.solution()).forEach((b) => assert(SB.blockOnBoard(b.type), `${m.id}: the answer uses ${b.type}, which this board does not have`));
    }
    assert.strictEqual(SB.MISSIONS.filter((m) => (m.board || 'uno') === 'uno').length, 11);
    assert.strictEqual(SB.MISSIONS.filter((m) => m.board === 'esp32').length, 8);
    // a save remembers a mission by its place in the list, so the first 15 must never move: new ones go at the end
    same(SB.MISSIONS.slice(0, 15).map((m) => m.id), ['blink', 'wire', 'traffic', 'doorbell', 'dimmer', 'night', 'parking', 'gate', 'e_light', 'e_blink', 'e_hello', 'e_count', 'e_meter', 'e_daynight', 'e_twin']);
    same(SB.MISSIONS.slice(15).map((m) => m.id), ['mood', 'thermo', 'fan', 'e_stick']);
  });

  await test('Missions: what each one notices while the circuit runs', () => {
    const M = (id) => SB.MISSIONS.find((m) => m.id === id);
    // traffic lights: two lights on together is remembered, and the order green, yellow, red is what counts
    let o = { mem: {}, got: {}, lit: [], level(id) { return this.lit.includes(id) ? 1 : 0; } };
    M('traffic').observe(o); assert.strictEqual(o.got.overlap, false); assert(!o.got.seq);
    o.lit = ['green', 'yellow']; M('traffic').observe(o); assert.strictEqual(o.got.overlap, true);
    for (const one of ['green', 'yellow', 'red']) { o.lit = [one]; M('traffic').observe(o); }
    assert.strictEqual(o.got.seq, true);
    SB.useBoard('uno');
    const traffic = M('traffic'), last = traffic.steps[traffic.steps.length - 1];
    assert(/more than one light was on/.test(last.need({ got: { overlap: true } }))); assert.strictEqual(last.need({ got: {} }), null);
    // doorbell: the button may be wired either way round
    const bell = M('doorbell'), b = SB.missionBench(bell);
    b.wires = [{ part: 'btn', term: 'p2', pin: 'D2' }, { part: 'btn', term: 'p1', pin: 'GND1' }];
    assert.strictEqual(bell.steps[1].check({ bench: b, program: [], got: {}, power: true }), true);
    // blink: blocks on the wrong pin get their own message
    const blink = M('blink'), wrongPin = [SB.B('forever', {}, [SB.B('pin_on', { pin: 'D7', state: 'on' }), SB.B('wait'), SB.B('pin_on', { pin: 'D7', state: 'off' }), SB.B('wait')])];
    assert(/use a different pin\. Change them to D13/.test(blink.steps.find((s) => s.need).need({ bench: SB.missionBench(blink), program: wrongPin, got: {}, power: true })));
    // the ESP32's built-in light: off does not count as a colour
    SB.useBoard('esp32');
    o = { mem: {}, got: {}, hw: { rgb: null } };
    M('e_light').observe(o); assert(!o.got.two);
    o.hw.rgb = [0, 0, 0]; M('e_light').observe(o); assert(!o.got.two);
    o.hw.rgb = [50, 0, 0]; M('e_light').observe(o); o.hw.rgb = [50, 0, 0]; M('e_light').observe(o); assert(!o.got.two, 'the same colour twice is one colour');
    o.hw.rgb = [0, 0, 50]; M('e_light').observe(o); assert.strictEqual(o.got.two, true);
    // screen missions do nothing while the screen is dark, or blank
    const dark = { mem: {}, got: {}, screenOn: () => false, part: () => ({ input: { value: 0 } }), hw: new SB.Hardware(() => ({ parts: [], wires: [] })) };
    for (const id of ['e_hello', 'e_count', 'e_meter', 'e_daynight', 'e_twin']) { M(id).observe(dark); same(dark.got, {}, `${id} saw something on a dark screen`); }
    const blank = Object.assign({}, dark, { screenOn: () => true });
    for (const id of ['e_count', 'e_daynight', 'e_twin']) { M(id).observe(blank); same(blank.got, {}, `${id} saw something on a blank screen`); }
    // two screens: updating a screen before writing on it is called out
    const twin = M('e_twin'), early = [SB.B('oled_show'), SB.B('oled_text', { text: 'a' }), SB.B('oled_text', { text: 'b', scr: '2' }), SB.B('oled_show', { scr: '2' })];
    assert(/Move the “update the screen” block for screen 1/.test(twin.steps.find((s) => s.need).need({ bench: wiredBench(twin), program: early, got: {}, power: true })));
  });

  await test('Missions for the newer parts: every “Still needed” note, in the order a learner would meet them', () => {
    const M = (id) => SB.MISSIONS.find((m) => m.id === id), B = SB.B;
    const need = (id, program) => { const m = M(id); return m.steps.find((s) => s.need).need({ bench: wiredBench(m), program, got: {}, power: true }); };
    const on = (pin) => B('pin_on', { pin, state: 'on' }), off = (pin) => B('pin_on', { pin, state: 'off' }), loop = (...body) => B('forever', {}, body);
    SB.useBoard('uno');
    // colour mixer
    assert(/Add a “repeat forever” block/.test(need('mood', [on('D9')])));
    assert(/“turn pin D9 ON” block is outside the loop/.test(need('mood', [on('D9'), loop()])));
    assert(/The green light \(pin D10\) is never turned ON/.test(need('mood', [loop(on('D9'))])));
    assert(/The blue light \(pin D11\) is never turned ON/.test(need('mood', [loop(on('D9'), on('D10'))])));
    assert(/Nothing is ever turned OFF/.test(need('mood', [loop(on('D9'), on('D10'), on('D11'), B('wait'), B('wait'))])));
    assert(/Nothing is ever turned OFF/.test(need('mood', [loop(on('D9'), on('D10'), on('D11'), off('D13'))])), 'switching off some other pin does not count');
    assert(/two in total\. You have 1\./.test(need('mood', [loop(on('D9'), on('D10'), on('D11'), off('D9'), B('wait'))])));
    assert.strictEqual(need('mood', M('mood').solution()), null);
    // thermometer
    const reads = (pin, extra) => B('seg_number', Object.assign({ value: { k: 'temp', pin } }, extra));
    assert(/Add a “repeat forever” block/.test(need('thermo', [])));
    assert(/Add a “show a number” block/.test(need('thermo', [loop()])));
    assert(/change the value to “temperature/.test(need('thermo', [loop(B('seg_number'))])), 'a fresh block shows the variable count');
    assert(/temperature’s pin to D4/.test(need('thermo', [loop(reads('D5'))])));
    assert(/CLK D7 and DIO D12/.test(need('thermo', [loop(reads('D4', { clk: 'D8' }))])));
    assert(/CLK D7 and DIO D12/.test(need('thermo', [loop(reads('D4', { dio: 'D8' }))])));
    assert(/Put “show a number” inside “repeat forever”/.test(need('thermo', [loop(), reads('D4')])));
    assert(/“wait” of 2 seconds/.test(need('thermo', [loop(reads('D4'))])));
    assert.strictEqual(need('thermo', M('thermo').solution()), null);
    // cooling fan
    const hot = { k: 'cmp', a: { k: 'temp', pin: 'D4' }, op: '>', b: { k: 'num', v: 28 } };
    assert(/Add an “if … else” block/.test(need('fan', [])));
    assert(/Set the question in the “if” block to “compare”, with “temperature \(°C\) on” D4/.test(need('fan', [loop(B('if'))])));
    assert(/Set the question/.test(need('fan', [loop(B('if', { cond: Object.assign({}, hot, { a: { k: 'temp', pin: 'D5' } }) }))])), 'the sensor is on D4');
    assert(/inside “repeat forever”/.test(need('fan', [B('if', { cond: hot })])));
    assert(/Add “spin motor” in the top gap/.test(need('fan', [loop(B('if', { cond: hot }))])));
    assert(/Add “spin motor” in the top gap/.test(need('fan', [loop(B('if', { cond: hot }, [B('motor', { a: 'D5', b: 'D6' })]))])), 'a motor block on other pins is not this motor');
    assert(/Add “stop motor” in the else gap/.test(need('fan', [loop(B('if', { cond: hot }, [B('motor')]))])));
    assert(/Add “stop motor” in the else gap/.test(need('fan', [loop(B('if', { cond: hot }, [B('motor')], [B('motor_stop', { a: 'D5' })]))])));
    assert.strictEqual(need('fan', M('fan').solution()), null);
    // stick signals
    SB.useBoard('esp32');
    const press = { k: 'button', pin: 'GPIO15' }, tilt = { k: 'cmp', a: { k: 'joy', pin: 'GPIO1' }, op: '>', b: { k: 'num', v: 60 } }, light = (color) => B('rgb', { color });
    assert(/Add a “repeat forever” block/.test(need('e_stick', [])));
    assert(/question to “button pressed on” GPIO15/.test(need('e_stick', [loop()])));
    assert(/question to “button pressed on” GPIO15/.test(need('e_stick', [loop(B('if', { cond: { k: 'button', pin: 'GPIO16' } }))])));
    assert(/second “if … else” block inside the else gap/.test(need('e_stick', [loop(B('if', { cond: press }))])));
    assert(/second “if … else” block/.test(need('e_stick', [loop(B('if', { cond: press }, [], [B('if', { cond: Object.assign({}, tilt, { a: { k: 'joy', pin: 'GPIO2' } }) })]))])), 'the X leg is on GPIO1');
    assert(/Put both “if … else” blocks inside/.test(need('e_stick', [loop(), B('if', { cond: press }, [], [B('if', { cond: tilt })])])));
    assert(/Put both “if … else” blocks inside/.test(need('e_stick', [loop(B('if', { cond: press })), B('if', { cond: tilt })])), 'one inside the loop and one outside');
    assert(/Colours so far: 0\./.test(need('e_stick', [loop(B('if', { cond: press }, [], [B('if', { cond: tilt })]))])));
    assert(/Colours so far: 2\./.test(need('e_stick', [loop(B('if', { cond: press }, [light('white')], [B('if', { cond: tilt }, [light('red')], [light('off')])]))])), 'off is not a colour');
    assert(/Colours so far: 2\./.test(need('e_stick', [loop(B('if', { cond: press }, [light('white')], [B('if', { cond: tilt }, [light('red')], [light('red')])]))])), 'the same colour twice is one colour');
    assert.strictEqual(need('e_stick', M('e_stick').solution()), null);
  });

  await test('Missions for the newer parts: what each one notices while the circuit runs', () => {
    const M = (id) => SB.MISSIONS.find((m) => m.id === id);
    const start = (id) => {
      const m = M(id); SB.useBoard(m.board || 'uno');
      const bench = wiredBench(m), hw = new SB.Hardware(() => bench); hw.powered = true;
      const part = (pid) => bench.parts.find((p) => p.id === pid) || { input: {}, id: pid, type: 'none' };
      const o = { bench, hw, mem: {}, got: {}, t: 0, part };
      return { m, hw, o, part, look: (t) => { if (t != null) o.t = t; m.observe(o); return o.got; } };
    };
    // colour mixer: a mix is two or more colours together, for long enough to see, and it takes two different mixes
    let s = start('mood');
    const lit = (pins, t) => { ['D9', 'D10', 'D11'].forEach((p) => s.hw.write(p, pins.includes(p))); return s.look(t); };
    lit(['D9'], 0); same(lit(['D9'], 500), {}, 'one colour on its own is not a mix');
    lit(['D9', 'D10'], 600); same(lit(['D9', 'D10'], 650), {}, 'a flash too short to see does not count');
    lit(['D9', 'D11'], 700); same(lit(['D9', 'D11'], 900), {}, 'one mix is not two');
    lit(['D9', 'D11'], 1500); same(lit([], 1600), {}, 'the same mix again is still one');
    lit(['D9', 'D10', 'D11'], 1700); assert.strictEqual(lit(['D9', 'D10', 'D11'], 1900).mixes, true, 'white counts as a mix too');
    s = start('mood'); s.o.bench.wires = s.o.bench.wires.filter((w) => w.term !== 'gnd');
    lit(['D9', 'D10'], 0); lit(['D9', 'D10'], 500); lit(['D9', 'D11'], 600); same(lit(['D9', 'D11'], 1100), {}, 'with no way back to GND nothing lights');
    // thermometer: the display has to show what the sensor reads, at a cold reading and at a hot one
    s = start('thermo');
    const dht = s.part('dht'), show = (n) => { s.hw.segShow('D7', 'D12', n); return s.look(); };
    dht.input.temp = 2; same(s.look(), {}, 'nothing on the display yet');
    same(show(''), {}, 'a cleared display is not a reading of 0');
    dht.input.temp = 0; same(show(''), {}, 'even when it really is 0 degrees');
    dht.input.temp = 2; same(show(22), {}, 'an old number is not the reading');
    same(show(2), { cold: true });
    dht.input.temp = 22; same(show(22), { cold: true }, 'room temperature is neither');
    dht.input.temp = 40.4; same(s.look(), { cold: true }, 'the display has not caught up');
    same(show(40), { cold: true, hot: true });
    s = start('thermo'); s.hw.powered = false; s.part('dht').input.temp = 2; s.hw.segShow('D7', 'D12', 2); same(s.look(), {}, 'a board with no power shows nothing');
    s = start('thermo'); s.o.bench.parts = []; same(s.look(), {}, 'parts taken away mid-run');
    // cooling fan: spinning while hot, then stopped once cool, in that order
    s = start('fan');
    const air = s.part('dht'), spin = (pct) => { s.hw.pwm('D10', pct); s.hw.pwm('D11', 0); return s.look(); };
    air.input.temp = 15; same(spin(0), {}, 'cool and still, before it was ever hot, is not the goal');
    air.input.temp = 40; same(spin(0), {}, 'hot, but the fan has not started');
    air.input.temp = 30; same(spin(80), {}, 'warm is not hot enough to count');
    air.input.temp = 40; same(spin(80), { hot: true });
    air.input.temp = 15; same(spin(80), { hot: true }, 'cool, but still spinning');
    same(spin(0), { hot: true, cool: true });
    s = start('fan'); s.part('dht').input.temp = 40; s.hw.pwm('D11', 80); assert.strictEqual(s.look().hot, true, 'backward is still a fan');
    s = start('fan'); s.o.bench.parts = []; same(s.look(), {});
    // stick signals: three different colours for pressed, pushed right and left alone
    s = start('e_stick');
    const joy = s.part('joy'), glow = (r, g, b) => { s.hw.setRgb(r, g, b); return s.look(); };
    same(s.look(), {}, 'the light has never been set'); same(glow(0, 0, 0), {}, 'off is not a colour');
    same(glow(0, 0, 50), {});
    joy.input.x = 70; same(glow(50, 0, 0), {}, 'half way is neither right nor rest');
    joy.input.x = 95; same(glow(50, 0, 0), {});
    joy.input.pressed = true; same(glow(50, 0, 0), {}, 'pressed has to look different from right');
    assert.strictEqual(glow(40, 40, 40).three, true);
  });

  /* ---- 15. Blocks and the MicroPython they make ---- */
  await test('Blocks: making, copying and walking a program', () => {
    SB.useBoard('uno');
    const loop = SB.B('forever'), iff = SB.B('if');
    same(loop.body, []); same(iff.body, []); same(iff.else, []);
    assert.strictEqual(SB.B('wait').body, undefined, 'only loops and ifs hold other blocks');
    assert.strictEqual(SB.B('pin_on').f.pin, 'D13', 'a default like @out becomes this board\'s pin');
    SB.useBoard('esp32'); assert.strictEqual(SB.B('pin_on').f.pin, 'GPIO4'); assert.strictEqual(SB.B('if').f.cond.pin, 'GPIO15'); SB.useBoard('uno');
    const a = SB.B('wait'), b = SB.B('wait'); assert.notStrictEqual(a.id, b.id, 'every block gets its own id');
    const prog = [SB.B('forever', {}, [SB.B('if', {}, [SB.B('wait')], [SB.B('print_text')]), SB.B('tone')])];
    const before = SB.flat(prog).map((x) => x.id), copy = SB.reId(SB.clone(prog));
    assert.strictEqual(SB.flat(copy).length, 5); SB.flat(copy).forEach((x) => assert(!before.includes(x.id), 'a copy gets new ids'));
    same(SB.flat(prog).map((x) => x.type), ['forever', 'if', 'wait', 'print_text', 'tone']);
    same(SB.flatIn(prog, 'forever').map((x) => x.type), ['if', 'wait', 'print_text', 'tone']);
    same(SB.flatIn(prog, 'if').map((x) => x.type), ['wait', 'print_text']);
    same(SB.flatIn(prog, 'wait'), [], 'a block that holds nothing has nothing inside');
    same(SB.valuesOf(SB.B('if', { cond: { k: 'cmp', a: { k: 'knob', pin: 'A0' }, op: '<', b: { k: 'num', v: 5 } } })).map((v) => v.k), ['cmp', 'knob', 'num']);
    same(SB.valuesOf({ type: 'print_val', f: {} }), [], 'a block with its value missing does not break the walk');
    same(SB.valuesOf(SB.B('wait')), []);
    const u = SB.scan([SB.B('motor'), SB.B('motor'), SB.B('motor_stop'), SB.B('seg_number'), SB.B('seg_clear'), SB.B('motor', { a: 'D5', b: 'D6' })]);
    assert.strictEqual(u.motor.length, 2, 'the same motor used twice is one motor'); assert.strictEqual(u.seg.length, 1);
    assert.strictEqual(SB.blockOnBoard('rgb'), false); assert.strictEqual(SB.blockOnBoard('nope'), false); assert.strictEqual(SB.blockOnBoard('wait'), true);
    SB.useBoard('esp32'); assert.strictEqual(SB.blockOnBoard('rgb'), true);
    for (const [type, def] of Object.entries(SB.BLOCKS)) {
      assert(SB.CATS.some((c) => c.id === def.cat), `${type} is in an unknown category`);
      assert(def.label && def.parts.length, `${type} needs a label and parts`);
    }
  });

  await test('Generator: empty programs, empty loops and unusual values', () => {
    SB.useBoard('uno');
    const text = (p, edit) => SB.generate(p, edit).map((l) => l.t).join('\n');
    assert(/Drag blocks into your program/.test(text([])));
    const start = text([], true);
    assert(/from machine import Pin/.test(start) && /# led = Pin\("D13", Pin\.OUT\)/.test(start), 'typing from scratch gets a starting point');
    assert(SB.parsePy(start).ok, 'the starting point is itself valid');
    assert(/while True:\n    pass$/.test(text([SB.B('forever')])), 'an empty loop holds “pass”');
    assert(/if .*:\n    pass$/.test(text([SB.B('if')])), 'no else line when the else gap is empty');
    assert(/for i in range\(0\):/.test(text([SB.B('repeat', { times: 'x' }, [])]))); assert(/range\(3\)/.test(text([SB.B('repeat', { times: 3.9 }, [])]))); assert(/range\(0\)/.test(text([SB.B('repeat', { times: -2 }, [])])));
    assert(/if count == 5:/.test(text([SB.B('if', { cond: { k: 'cmp', a: { k: 'var', name: 'count' }, op: '=', b: { k: 'num', v: 5 } } }, [])])));
    assert(/print\(0\)/.test(text([SB.B('print_val', { value: { k: 'mystery' } })])), 'an unknown value is written as 0');
    assert(/time\.sleep\(0\)/.test(text([SB.B('wait', { secs: 'x' })])));
    assert(/print\("say \\"hi\\""\)/.test(text([SB.B('print_text', { text: 'say "hi"' })])));
    const motors = text([SB.B('motor', { dir: 'backward', value: { k: 'num', v: 40 } }), SB.B('motor', { dir: 'backward', value: { k: 'num', v: 'x' } }), SB.B('motor', { dir: 'backward', value: { k: 'var', name: 'speed' } }), SB.B('motor', { dir: 'forward', value: { k: 'var', name: 'speed' } })]);
    assert(/, -40\)/.test(motors) && /, 0\)/.test(motors) && /, -speed\)/.test(motors) && /, speed\)/.test(motors), motors);
    // lines for the same job are grouped and sorted by pin, even for a pin name the menus would not offer
    const lines = SB.generate([SB.B('pin_on', { pin: 'D10' }), SB.B('pin_on', { pin: 'A1' }), SB.B('pin_on', { pin: 'D8' }), SB.B('pin_on', { pin: 'A0' })]).map((l) => l.t).filter((t) => /Pin\.OUT/.test(t));
    same(lines.map((t) => t.split(' ')[0]), ['pin_a0', 'pin_a1', 'pin_d8', 'pin_d10']);
    const gen = SB.generate([SB.B('forever', {}, [SB.B('wait')])]);
    assert(gen.some((l) => l.id) && gen.some((l) => l.id === null), 'lines made by a block carry its id; setup lines do not');
    SB.useBoard('esp32');
    assert(/light\[0\] = \(0, 0, 0\)  # nope/.test(text([SB.B('rgb', { color: 'nope' })])), 'an unknown colour is written as off');
    assert(/oled\.fill_rect\(/.test(text([SB.B('oled_box', { fill: 'filled' })]))); assert(/oled\.rect\(/.test(text([SB.B('oled_box', { fill: 'outline' })])));
    assert(/atten\(ADC\.ATTN_11DB\)/.test(text([SB.B('print_val', { value: { k: 'knob', pin: 'GPIO1' } })])), 'ESP32 analog pins are set to the full range');
    const two = text([SB.B('oled_show', { scr: '2' })]);
    assert(/oled2 = SSD1306_I2C\(128, 64, i2c, addr=0x3D\)/.test(two) && !/^oled = /m.test(two), 'only the screens that are used are set up');
  });

  /* ---- 16. Boards, pins and placing parts ---- */
  await test('Boards: choosing a board, reading pins from code, and telling pin kinds apart', () => {
    assert.strictEqual(SB.useBoard('nope').id, 'uno', 'an unknown board falls back to the UNO');
    const uno = SB.useBoard('uno');
    same(['"D8"', "'d9'", '8', '"7"', ' "A0" ', 'D8', '', '8.5'].map((t) => uno.fromCode(t)), ['D8', 'D9', 'D8', 'D7', 'A0', null, null, null]);
    assert.strictEqual(uno.pinVar('D8'), 'd8'); assert.strictEqual(uno.pinCode('A0'), '"A0"');
    same([SB.isGnd('GND1'), SB.isGnd('D8'), SB.isGnd(null), SB.isGnd('nope'), SB.is5V('5V'), SB.is5V('GND1'), SB.is5V(''), SB.isPower('5V'), SB.isPower('D8'), SB.isPower(undefined)], [true, false, false, false, true, false, false, true, false, false]);
    same([SB.isDigital('D8'), SB.isDigital('A0'), SB.isAnalog('A0'), SB.isAnalog('D8'), SB.pinNum('D13'), SB.pinNum('GPIO4'), SB.pinNum('GND'), SB.pinNum(null)], [true, false, true, false, 13, 4, 0, 0]);
    const esp = SB.useBoard('esp32');
    same(['4', ' 17 ', '"4"', 'GPIO4', ''].map((t) => esp.fromCode(t)), ['GPIO4', 'GPIO17', null, null, null]);
    assert.strictEqual(esp.pinCode('GPIO4'), '4'); assert.strictEqual(esp.pinVar('GPIO4'), '4');
    same([SB.isPower('3V3a'), SB.is5V('3V3a'), SB.isPower('5V'), SB.isGnd('GND4')], [true, false, true, true]);
    for (const b of Object.values(SB.BOARDS)) {
      SB.useBoard(b.id);
      const pos = Object.values(b.pins).map((p) => p.side + ':' + p.x); assert.strictEqual(new Set(pos).size, pos.length, `${b.id}: two pins sit on the same spot`);
      Object.entries(b.pins).forEach(([id, p]) => { assert.strictEqual(p.id, id); assert(['top', 'bot'].includes(p.side) && p.label != null, `${b.id}.${id} is incomplete`); });
      [...b.gnd.top, ...b.gnd.bot].forEach((g) => assert(SB.isGnd(g), `${b.id}: ${g} is listed as ground but is not`));
      const at = SB.pinPos(b.dpins[0]); assert.strictEqual(at.dir, b.pins[b.dpins[0]].side === 'top' ? -1 : 1); assert.strictEqual(at.x, b.pins[b.dpins[0]].x);
      const sides = new Set(Object.keys(b.pins).map((p) => SB.pinPos(p).dir)); assert.strictEqual(sides.size, 2, 'pins on both edges');
      assert(Object.keys(b.tour).length >= 4, `${b.id}: the board tour has stops`);
      const tour = SB.drawTour(Object.keys(b.tour)[0]);
      assert.strictEqual((tour.match(/class="tour-spot on"/g) || []).length, 1, 'the chosen stop is marked'); assert.strictEqual((SB.drawTour(null).match(/tour-spot on/g) || []).length, 0);
      Object.values(b.tour).forEach((t) => assert(t.t && t.d && t.r.length === 4));
      const k = SB.BOARD.k; SB.BOARD.k = undefined; // a board drawn at its natural size
      try { assert(SB.drawTour(null).length > 100); } finally { SB.BOARD.k = k; }
    }
  });

  await test('Parts: making parts and finding where their legs are', () => {
    SB.useBoard('uno');
    const led = SB.makePart('led', 'x', { x: 50, y: 20 });
    assert.strictEqual(led.color, 'red'); same(led.input, {});
    assert.strictEqual(SB.makePart('led', 'x', { x: 0, y: 0 }, { color: 'blue' }).color, 'blue');
    const knob = SB.makePart('knob', 'k', { x: 0, y: 0 }), knob2 = SB.makePart('knob', 'k2', { x: 0, y: 0 });
    knob.input.value = 99; assert.notStrictEqual(knob2.input.value, 99, 'each part has its own controls');
    same(SB.slot(0, 2), { x: 316, y: 18 }); same(SB.slot(1, 0), { x: 20, y: 464 });
    const top = SB.termPos(led, 'a'), mirrored = SB.termPos(Object.assign({}, led, { mirror: true }), 'a');
    assert.strictEqual(top.dir, 1, 'a part above the board points its legs down'); assert.strictEqual(top.y, 20 + SB.PARTS.led.h + 12);
    assert.strictEqual(top.x + mirrored.x, 2 * 50 + SB.PARTS.led.w, 'turning a part round mirrors its legs');
    const low = Object.assign({}, led, { y: 500 }), under = SB.termPos(low, 'k');
    assert.strictEqual(SB.isFlipped(low), true); assert.strictEqual(under.dir, -1); assert(under.y < 500, 'a part below the board points its legs up');
    assert(SB.termPos(led, 'k').y < top.y, 'the shorter leg of an LED really is shorter');
    for (const [type, def] of Object.entries(SB.PARTS)) {
      const xs = def.terms.map((t) => t.x); assert.strictEqual(new Set(xs).size, xs.length, `${type}: two legs in the same place`);
      xs.forEach((x) => assert(x > 0 && x < def.w, `${type}: a leg is off the part`));
      assert(def.name(SB.makePart(type, 'n', { x: 0, y: 0 })).length > 2);
      assert(['digital', 'analog'].includes(def.info.kind) && ['in', 'out'].includes(def.info.dir), `${type}: the i card needs kind and dir`);
    }
    assert.strictEqual(SB.PARTS.oled.name(SB.makePart('oled', 'o', { x: 0, y: 0 }, { n: 2 })), 'OLED screen 2'); assert.strictEqual(SB.PARTS.oled.name(), 'OLED screen');
  });

  await test('Tidy up: parts go to the edge their wires use, grounds move to the nearest GND, and nothing overlaps', () => {
    SB.useBoard('uno');
    const overlap = (bench) => { const rows = {}; bench.parts.forEach((p) => (rows[p.y] = rows[p.y] || []).push(p)); Object.values(rows).forEach((r) => { r.sort((a, b) => a.x - b.x); for (let i = 1; i < r.length; i++) assert(r[i].x >= r[i - 1].x + SB.PARTS[r[i - 1].type].w, `${r[i - 1].id} and ${r[i].id} overlap`); r.forEach((p) => assert(p.x >= 0 && p.x + SB.PARTS[p.type].w <= SB.VIEW.w, `${p.id} is off the mat`)); }); };
    // a knob wired to the bottom edge moves below the board and takes a bottom GND
    let b = makeBench([['knob']], [['knob', 'out', 'A0'], ['knob', 'vcc', '5V'], ['knob', 'gnd', 'GND1']]);
    SB.tidy(b); assert.strictEqual(b.parts[0].y, SB.slot(1, 0).y); assert(['GND2', 'GND3'].includes(b.wires[2].pin), 'ground moved to the bottom edge');
    // an LED wired to the top stays on top
    b = makeBench([['led']], [['led', 'a', 'D8'], ['led', 'k', 'GND2']]);
    SB.tidy(b); assert.strictEqual(b.parts[0].y, SB.slot(0, 0).y); assert.strictEqual(b.wires[1].pin, 'GND1');
    // a part with only a ground wire goes to that wire's edge; a part with no wires stays on its side
    b = makeBench([['led', 'a'], ['led', 'b'], ['led', 'c']], [['a', 'k', 'GND2']]); b.parts[2].y = 500;
    SB.tidy(b); same(b.parts.map((p) => p.y), [SB.slot(1, 0).y, SB.slot(0, 0).y, SB.slot(1, 0).y]); overlap(b);
    // wires that would cross turn the part round
    b = makeBench([['led']], [['led', 'a', 'D8'], ['led', 'k', 'D9']]); SB.tidy(b); const m1 = !!b.parts[0].mirror;
    b = makeBench([['led']], [['led', 'a', 'D9'], ['led', 'k', 'D8']]); SB.tidy(b); assert.notStrictEqual(!!b.parts[0].mirror, m1, 'swapping the two wires flips the part');
    // equal wires on both edges: the part stays where it is
    b = makeBench([['led']], [['led', 'a', 'D8'], ['led', 'k', 'A0']]); SB.tidy(b); assert.strictEqual(b.parts[0].y, SB.slot(0, 0).y);
    b.parts[0].y = 500; SB.tidy(b); assert.strictEqual(b.parts[0].y, SB.slot(1, 0).y);
    // a crowded row is spread out, in the same order as the pins
    b = makeBench(['D2', 'D3', 'D4', 'D5', 'D6', 'D7'].map((pin) => ['led', pin]), ['D2', 'D3', 'D4', 'D5', 'D6', 'D7'].flatMap((pin) => [[pin, 'a', pin], [pin, 'k', 'GND1']]));
    SB.tidy(b); overlap(b);
    const order = b.parts.slice().sort((p, q) => p.x - q.x).map((p) => p.id), want = ['D2', 'D3', 'D4', 'D5', 'D6', 'D7'].sort((p, q) => SB.PINS[p].x - SB.PINS[q].x);
    same(order, want);
    // a board with ground on one edge only: grounds go there
    const gnd = SB.board.gnd, saved = gnd.bot; gnd.bot = [];
    try { b = makeBench([['knob']], [['knob', 'out', 'A0'], ['knob', 'vcc', '5V'], ['knob', 'gnd', 'GND2']]); SB.tidy(b); assert.strictEqual(b.wires[2].pin, 'GND1'); }
    finally { gnd.bot = saved; }
    const savedTop = gnd.top; gnd.top = [];
    try { b = makeBench([['led']], [['led', 'a', 'D8'], ['led', 'k', 'GND1']]); SB.tidy(b); assert(['GND2', 'GND3'].includes(b.wires[1].pin)); }
    finally { gnd.top = savedTop; }
    // wires between parts are left alone
    b = makeBench([['led', 'a'], ['led', 'b']], [['a', 'a', 'D8'], ['a', 'k', ['b', 'k']], ['b', 'k', 'GND1']]); SB.tidy(b);
    same(b.wires[1], { part: 'a', term: 'k', to: { part: 'b', term: 'k' } }); overlap(b);
    same(SB.tidy({ parts: [], wires: [] }), undefined, 'an empty bench is fine');
  });

  /* ---- 17. Drawing: every part and board in every state gives well-formed SVG ---- */
  /* A small check that tags are closed in the right order and nothing printed as undefined or NaN. */
  function wellFormed(svg, what) {
    assert(typeof svg === 'string', `${what}: not a string`);
    assert(!/undefined|NaN|\[object|null/.test(svg), `${what}: has a hole in it: ${(svg.match(/.{0,40}(undefined|NaN|\[object|null).{0,40}/) || [''])[0]}`);
    const stack = [];
    for (const m of svg.matchAll(/<(\/?)([a-zA-Z][\w-]*)((?:"[^"]*"|[^>"])*?)(\/?)>/g)) {
      if (m[1]) assert.strictEqual(stack.pop(), m[2], `${what}: </${m[2]}> closes the wrong tag`);
      else if (!m[4]) stack.push(m[2]);
    }
    same(stack, [], `${what}: tags left open`);
    for (const m of svg.matchAll(/\s([\w:-]+)="([^"]*)"/g)) if (/^(x|y|x1|y1|x2|y2|cx|cy|r|rx|ry|width|height)$/.test(m[1])) assert(/^-?\d*\.?\d+$/.test(m[2]), `${what}: ${m[1]}="${m[2]}" is not a number`);
  }
  await test('Drawing: every part in every state, on both boards, above and below the board', () => {
    const views = [{}, { level: 0 }, { level: 0.3 }, { level: 1 }, { r: 0, g: 0, b: 0 }, { r: 1, g: 0.2, b: 0 }, { r: 0.01, g: 0, b: 0 }, { on: true }, { on: false }, { speed: 0 }, { speed: 0.01 }, { speed: -0.5, spin: 200 }, { speed: 0.7, spin: 10 },
      { on: true, text: '12-x' }, { on: true, text: null }, { on: false, text: '8' }, { on: true, text: '-123456' }, { freq: 440 }, { freq: 0 }, { shown: 45 }, { angle: 90 }, { on: true, url: 'data:image/png;base64,x' }, { on: true, url: '' }];
    for (const board of Object.keys(SB.BOARDS)) {
      SB.useBoard(board);
      for (const [type, def] of Object.entries(SB.PARTS)) {
        const extras = type === 'led' ? [{ color: 'red' }, { color: 'yellow' }, { color: 'green' }, { color: 'blue' }, { color: 'pink' }, { color: undefined }] : type === 'oled' ? [{}, { n: 2 }] : [{}];
        for (const extra of extras) for (const pressed of [false, true]) for (const y of [20, 500]) for (const mirror of [false, true]) {
          const p = SB.makePart(type, 'p1', { x: 100, y }, Object.assign({ mirror }, extra));
          p.input.pressed = pressed;
          if ('value' in p.input) p.input.value = pressed ? 100 : 0;
          if (type === 'joystick') { p.input.x = pressed ? 100 : 0; p.input.y = pressed ? 0 : 100; }
          if (type === 'dht') { p.input.temp = pressed ? 50 : -10; p.input.hum = pressed ? 100 : 0; }
          const fl = SB.isFlipped(p);
          for (const v of views) {
            const what = `${type} ${JSON.stringify(extra)} ${JSON.stringify(v)}`;
            wellFormed(def.art(p, v), what + ' art');
            if (def.ui) wellFormed(def.ui(p, v, fl), what + ' ui');
          }
          if (def.thumb) wellFormed(def.thumb(p), type + ' thumb');
        }
      }
    }
    // spot checks that the picture really changes with the state
    SB.useBoard('uno');
    const led = SB.makePart('led', 'l', { x: 0, y: 0 });
    assert.notStrictEqual(SB.PARTS.led.art(led, { level: 1 }), SB.PARTS.led.art(led, { level: 0 }), 'a lit LED looks different');
    const seg = SB.makePart('seg', 's', { x: 0, y: 0 }), lit = (svg) => (svg.match(/#ff3b30/g) || []).length;
    same([lit(SB.PARTS.seg.ui(seg, { on: true, text: '8' }, false)), lit(SB.PARTS.seg.ui(seg, { on: true, text: '1' }, false)), lit(SB.PARTS.seg.ui(seg, { on: true, text: '-' }, false)), lit(SB.PARTS.seg.ui(seg, { on: false, text: '8' }, false)), lit(SB.PARTS.seg.ui(seg, { on: true, text: 'x' }, false))], [7, 2, 1, 0, 0], 'the right number of bars light for each digit');
    const motor = SB.makePart('motor', 'm', { x: 0, y: 0 });
    assert(/stopped/.test(SB.PARTS.motor.ui(motor, {}, false)) && /forward 70%/.test(SB.PARTS.motor.ui(motor, { speed: 0.7 }, false)) && /backward 50%/.test(SB.PARTS.motor.ui(motor, { speed: -0.5 }, false)));
    const relay = SB.makePart('relay', 'r', { x: 0, y: 0 });
    assert(/>ON</.test(SB.PARTS.relay.ui(relay, { on: true }, false)) && />OFF</.test(SB.PARTS.relay.ui(relay, { on: false }, false)));
    const oled = SB.makePart('oled', 'o', { x: 0, y: 0 }, { n: 2 });
    assert(/0x3D/.test(SB.PARTS.oled.ui(oled, {}, false)) && /0x3C/.test(SB.PARTS.oled.ui(SB.makePart('oled', 'o', { x: 0, y: 0 }), {}, false)));
    assert(/<image/.test(SB.PARTS.oled.ui(oled, { on: true, url: 'data:image/png;base64,x' }, false)) && !/<image/.test(SB.PARTS.oled.ui(oled, { on: false, url: 'data:image/png;base64,x' }, false)));
    const dht = SB.makePart('dht', 'd', { x: 0, y: 0 }); dht.input.temp = 31; dht.input.hum = 77;
    assert(/31°C/.test(SB.PARTS.dht.ui(dht, {}, false)) && /77%/.test(SB.PARTS.dht.ui(dht, {}, false)) && /data-key="temp"/.test(SB.PARTS.dht.ui(dht, {}, false)) && /data-key="hum"/.test(SB.PARTS.dht.ui(dht, {}, false)));
  });

  await test('Drawing: both boards and their power sources in every state', () => {
    for (const board of Object.keys(SB.BOARDS)) {
      const b = SB.useBoard(board), hw = new SB.Hardware(() => ({ parts: [], wires: [] }));
      const states = [];
      for (const running of [false, true]) for (const powered of [false, true]) states.push(SB.drawBoard(hw, running, powered));
      states.forEach((s, i) => wellFormed(s, `${board} board state ${i}`));
      wellFormed(SB.drawBoard(null, false, false), `${board} board with no hardware yet`); wellFormed(SB.drawBoard(null, true, true), `${board} board with no hardware yet`);
      assert.notStrictEqual(states[0], states[1], 'the power light shows on the board'); if (board === 'uno') assert.notStrictEqual(states[1], states[3], 'the LED matrix shows a heart while a program runs');
      if (b.led) { const off = SB.drawBoard(hw, true, true); hw.write(b.led, true); const on = SB.drawBoard(hw, true, true); wellFormed(on, 'built-in LED'); assert.notStrictEqual(on, off, 'the built-in LED lights'); assert.strictEqual(SB.drawBoard(hw, true, false), SB.drawBoard(new SB.Hardware(() => ({ parts: [], wires: [] })), true, false), 'but not without power'); }
      if (b.rgb) { const off = SB.drawBoard(hw, true, true); hw.setRgb(50, 0, 0); const on = SB.drawBoard(hw, true, true); wellFormed(on, 'RGB light'); assert.notStrictEqual(on, off, 'the RGB light glows'); hw.setRgb(0, 0, 0); assert.strictEqual(SB.drawBoard(hw, true, true), off, 'and goes dark when set to off'); }
      const pw = [];
      for (const usb of [false, true]) for (const batt of [false, true]) pw.push(SB.drawPower({ usb, batt }));
      pw.forEach((s, i) => wellFormed(s, `${board} power state ${i}`));
      assert.strictEqual(new Set(pw).size, 4, 'each mix of plugs looks different');
      assert.strictEqual((pw[0].match(/ ask"/g) || []).length, 2, 'with nothing plugged in, both sources ask to be clicked'); assert.strictEqual((pw[3].match(/class="power-dev on"/g) || []).length, 2);
      assert(pw[0].includes(b.plugs.alt.label));
      wellFormed(SB.DEFS, 'shared gradients');
    }
  });

  await test('Each file sets up the shared SB object by itself, whichever loads first', () => {
    for (const f of fs.readdirSync(path.join(ROOT, 'js')).filter((n) => n.endsWith('.js') && n !== 'app.js')) {
      const lone = { console };
      lone.window = lone;
      vm.createContext(lone);
      try { vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', f), 'utf8'), lone, { filename: path.join(ROOT, 'js', f) }); } catch (e) { /* most files need the ones before them; what matters is the line that makes SB */ }
      assert(lone.SB && typeof lone.SB === 'object', `${f} did not create window.SB`);
    }
  });

  await test('Bench check: wires left behind by a removed part, and the built-in LED dimmed', () => {
    SB.useBoard('uno');
    const b = makeBench([['led', 'a']], [['ghost', 'x', ['a', 'zz']], ['a', 'zz', ['ghost', 'y']]]);
    assert(Array.from(SB.benchIssues(b, [])).some((m) => /Red LED \(leg\) and Red LED \(leg\) are wired to each other|has no wires yet/.test(m)));
    same(SB.benchIssues({ parts: [], wires: [] }, [SB.B('brightness', { pin: 'D13' })]), []);
  });

  /* ---- 18. Round trip, strictly: blocks -> MicroPython -> blocks gives back exactly the same blocks ---- */
  const noIds = (program) => JSON.parse(JSON.stringify(program, (k, v) => (k === 'id' ? undefined : v)));
  for (const boardId of ['uno', 'esp32']) {
    await test(`Round trip [${boardId}]: every block, with every kind of value and question, comes back identical`, () => {
      SB.useBoard(boardId);
      const values = Object.keys(SB.VALUE_KINDS).map((k) => SB.KIND_DEFAULT[k]());
      const questions = [...Object.keys(SB.COND_KINDS).map((k) => SB.KIND_DEFAULT[k]()), ...SB.OPS.map((op) => ({ k: 'cmp', a: values[1], op, b: { k: 'var', name: 'level' } }))];
      const programs = [];
      for (const type of Object.keys(SB.BLOCKS).filter(SB.blockOnBoard)) {
        const def = SB.BLOCKS[type], fields = def.parts.filter((p) => typeof p === 'object');
        const wrap = (f) => SB.B(type, f, def.body ? [SB.B('wait', { secs: 0.25 })] : undefined, def.else ? [SB.B('print_text', { text: 'no' })] : undefined);
        programs.push([wrap({})]);
        fields.forEach((p) => {
          if (p.t === 'value') values.forEach((v) => programs.push([wrap({ [p.f]: v })]));
          if (p.t === 'cond') questions.forEach((q) => programs.push([wrap({ [p.f]: q })]));
          if (p.t === 'onoff') programs.push([wrap({ [p.f]: 'off' })]);
          if (p.t === 'dir') programs.push([wrap({ [p.f]: 'backward' })]);
          if (p.t === 'fill') programs.push([wrap({ [p.f]: 'filled' })]);
          if (p.t === 'scr') programs.push([wrap({ [p.f]: '2' })]);
          if (p.t === 'note') Object.keys(SB.NOTES).forEach((n) => programs.push([wrap({ [p.f]: n })]));
          if (p.t === 'rgb') Object.keys(SB.RGB).forEach((c) => programs.push([wrap({ [p.f]: c })]));
          if (p.t === 'dpin') SB.DPINS.forEach((pin) => programs.push([wrap({ [p.f]: pin })]));
          if (p.t === 'text') ['', 'It\'s "quoted" # not a comment', 'back\\slash'].forEach((t) => programs.push([wrap({ [p.f]: t })]));
          if (p.t === 'num') (type === 'repeat' ? [0, 3, 100] : type === 'wait' ? [0, 2.5, 100] : type.startsWith('oled_') ? [0, 3, 100, -4] : [0, 2.5, 100, -4]).forEach((n) => programs.push([wrap({ [p.f]: n })])); // repeat counts and places on the screen are whole numbers
          if (p.t === 'var') programs.push([wrap({ [p.f]: 'angle' })]);
        });
      }
      // and one program with everything nested together
      programs.push([SB.B('set_var', { name: 'count', value: { k: 'num', v: 3 } }), SB.B('forever', {}, [SB.B('if', { cond: questions[0] }, [SB.B('repeat', { times: 2 }, [SB.B('change_var', { name: 'count', by: -1 })])], [SB.B('if', { cond: questions[2] }, [], [SB.B('wait', { secs: 1 })])])])]);
      assert(/time\.sleep\(0\)/.test(SB.generate([SB.B('wait', { secs: -4 })]).map((l) => l.t).join('\n')), 'a negative wait is written as no wait');
      if (SB.blockOnBoard('oled_text')) assert(/oled\.text\("Hello", 3, -4\)/.test(SB.generate([SB.B('oled_text', { text: 'Hello', x: 2.5, y: -4.2 })]).map((l) => l.t).join('\n')), 'a place on the screen is rounded to whole dots');
      assert(programs.length > 150, `expected plenty of cases, made ${programs.length}`);
      for (const program of programs) {
        const code = SB.generate(program).map((l) => l.t).join('\n'), r = SB.parsePy(code);
        assert(r.ok, `line ${r.line}: ${r.msg}\n${code}`);
        assert.deepStrictEqual(noIds(r.program), noIds(program), `the blocks changed on the way through Python:\n${code}`);
        assert.strictEqual(SB.generate(r.program).map((l) => l.t).join('\n'), code, 'and the Python they make is the same too');
        same(r.notes, [], 'generated code includes every helper it uses');
      }
    });
  }

  /* ---- 19. Projects: saved to a file or carried in a link, read back with nothing taken on trust; and Undo ---- */
  const solved = (m) => { // a mission as it stands after "Show me the answer"
    SB.useBoard(m.board || 'uno');
    const bench = SB.missionBench(m);
    bench.wires = m.wiring.map(([part, term, pin]) => (Array.isArray(pin) ? { part, term, to: { part: pin[0], term: pin[1] } } : { part, term, pin }));
    SB.tidy(bench);
    return { bench, program: m.solution(), got: {}, power: { usb: true, batt: false } };
  };
  const noInputs = (bench) => JSON.parse(JSON.stringify(bench, (k, v) => (k === 'input' || (k === 'mirror' && !v) ? undefined : v))); // "not turned around" can be written as false or left out
  const proj = (over) => Object.assign({ sparkbop: 1, board: 'uno', parts: [], wires: [], blocks: [] }, over);

  await test('Projects: every mission, finished, comes back the same from a file and from a link', () => {
    for (const m of SB.MISSIONS) {
      const board = m.board || 'uno', w = solved(m);
      SB.useBoard(board === 'uno' ? 'esp32' : 'uno'); // whichever board is on the bench, a project is read for its own
      const text = JSON.stringify(SB.packProject(w, board));
      for (const r of [SB.readProject(text), SB.readProject(JSON.parse(text)), SB.linkProject(SB.projectLink('https://sparkbop.com/', w, board).slice(21))]) {
        assert(r.ok, `${m.id}: ${r.msg}`); assert.strictEqual(r.lost, 0, `${m.id}: nothing is left out`); assert.strictEqual(r.board, board);
        same(noInputs(r.w.bench), noInputs(w.bench), `${m.id}: the bench`);
        assert.deepStrictEqual(noIds(r.w.program), noIds(w.program), `${m.id}: the program`);
        same(r.w.power, { usb: true, batt: false }); same(r.w.got, {}); assert(!('pyText' in r.w));
        r.w.bench.parts.forEach((p) => same(p.input, SB.PARTS[p.type].input || {}, 'each part gets its starting knob and sensor positions'));
        const ids = SB.flat(r.w.program).map((b) => b.id); assert.strictEqual(new Set(ids).size, ids.length, 'every block has an id of its own');
      }
      assert.strictEqual(SB.board.id, board === 'uno' ? 'esp32' : 'uno', 'and the board on the bench is left as it was');
    }
  });

  await test('Projects: what is written out, and what is left out', () => {
    SB.useBoard('esp32');
    const w = { bench: { parts: [SB.makePart('led', 'a', { x: 20, y: 18 }, { color: 'blue', mirror: true }), SB.makePart('knob', 'k', { x: 200, y: 18 }), SB.makePart('oled', 's1', { x: 300, y: 18 }, { n: 1 }), SB.makePart('oled', 's2', { x: 20, y: 464 }, { n: 2 })],
      wires: [{ part: 'a', term: 'a', pin: 'GPIO4' }, { part: 'a', term: 'k', to: { part: 'k', term: 'gnd' } }] }, program: [SB.B('if', {}, [SB.B('wait')], [SB.B('print_text', { text: 'नमस्ते 👋' })])], got: { seen: 1 } };
    w.bench.parts[1].input.value = 77;
    const p = SB.packProject(w, 'esp32');
    same(p, { sparkbop: 1, board: 'esp32', parts: [['a', 'led', 20, 18, { color: 'blue', mirror: 1 }], ['k', 'knob', 200, 18], ['s1', 'oled', 300, 18], ['s2', 'oled', 20, 464, { n: 2 }]],
      wires: [['a', 'a', 'GPIO4'], ['a', 'k', 'k', 'gnd']], blocks: [['if', { cond: { k: 'button', pin: SB.board.defaults.button } }, [['wait', { secs: 1 }]], [['print_text', { text: 'नमस्ते 👋' }]]]] });
    p.blocks[0][1].cond.pin = 'changed'; assert.notStrictEqual(w.program[0].f.cond.pin, 'changed', 'the project is a copy, not the bench itself');
    // power: 1 is the computer, 2 the battery, 3 both
    [[{ usb: true }, 1], [{ batt: true }, 2], [{ usb: true, batt: true }, 3], [{ usb: false, batt: false }, undefined]].forEach(([power, n]) => {
      const out = SB.packProject(Object.assign({}, w, { power }), 'esp32'); assert.strictEqual(out.power, n);
      same(SB.readProject(out).w.power, { usb: !!power.usb, batt: !!power.batt });
    });
    // Python goes in only when someone typed their own
    const ready = SB.generate(w.program, true).map((l) => l.t).join('\n') + '\n';
    assert(!('python' in SB.packProject(Object.assign({}, w, { pyText: ready }), 'esp32')), 'Python that the blocks would make anyway is not written out');
    const typed = ready + '# my own note\n', back = SB.readProject(SB.packProject(Object.assign({}, w, { pyText: typed }), 'esp32'));
    assert.strictEqual(back.w.pyText, typed); assert.strictEqual(back.w.bench.parts[1].input.value, SB.PARTS.knob.input.value, 'where the knob was turned to is not kept');
    same(back.w.bench.parts.map((q) => [q.id, q.color, q.n, q.mirror]), [['a', 'blue', undefined, true], ['k', undefined, undefined, undefined], ['s1', undefined, undefined, undefined], ['s2', undefined, 2, undefined]]);
    assert.strictEqual(SB.readProject(proj({ python: 'x'.repeat(100001) })).w.pyText, undefined, 'a wall of text is not Python anyone typed');
    assert.strictEqual(SB.readProject(proj({ python: ['no'] })).w.pyText, undefined);
  });

  await test('Projects: things that are not projects are refused with words a child can act on', () => {
    SB.useBoard('uno');
    for (const bad of ['', 'hello', '{"half":', 'null', '[]', '7', '{}', '{"sparkbop":"1"}', null, undefined, 7, [], {}, { sparkbop: NaN }]) {
      const r = SB.readProject(bad); assert.strictEqual(r.ok, false, JSON.stringify(bad)); assert.strictEqual(r.why, 'not'); assert.strictEqual(r.msg, 'That is not a SparkBop project.');
    }
    const newer = SB.readProject(proj({ sparkbop: 2 })); assert.strictEqual(newer.why, 'newer'); assert(/newer SparkBop/.test(newer.msg) && /Reload/.test(newer.msg));
    for (const board of ['pico', 'constructor', '__proto__', 'toString', undefined, 1, ['uno']]) {
      const r = SB.readProject(proj({ board })); assert.strictEqual(r.why, 'board', String(board)); assert(/board this SparkBop does not have/.test(r.msg));
    }
    assert.strictEqual(SB.board.id, 'uno');
    assert(SB.readProject({ sparkbop: 1, board: 'uno' }).ok, 'a project with nothing in it is an empty bench');
    same(SB.readProject({ sparkbop: 0.5, board: 'uno', parts: 'x', wires: 3, blocks: {} }).w, { bench: { parts: [], wires: [] }, program: [], got: {}, power: { usb: false, batt: false } });
  });

  await test('Projects: a bench that has been tampered with is rebuilt from the pieces that make sense', () => {
    SB.useBoard('uno');
    const evil = '"><img src=x onerror=alert(1)>';
    let r = SB.readProject(proj({ board: 'esp32', parts: [
      ['a', 'led', 20, 18, { color: 'green' }], ['b', 'led', 9999, -50, { color: evil }], ['c', 'led', 30.4, 40.6, 'not more'], ['d', 'led', 1, 2, null],
      ['a', 'led', 1, 1], [evil, 'led', 1, 1], ['', 'led', 1, 1], [5, 'led', 1, 1], ['x'.repeat(33), 'led', 1, 1], ['e', 'laser', 1, 1], ['f', 'constructor', 1, 1], ['g', 'led', '1', 1], ['h', 'led', 1, Infinity], ['i', 'led', 1], 'part', null, [],
      ['s1', 'oled', 0, 0], ['s2', 'oled', 0, 0], ['s3', 'oled', 0, 0, { n: 2 }],
    ] }));
    same(r.w.bench.parts.map((p) => [p.id, p.type, p.x, p.y, p.color, p.n]), [['a', 'led', 20, 18, 'green', undefined], ['b', 'led', SB.VIEW.w - SB.PARTS.led.w, 0, 'red', undefined], ['c', 'led', 30, 41, 'red', undefined], ['d', 'led', 1, 2, 'red', undefined], ['s1', 'oled', 0, 0, undefined, undefined], ['s2', 'oled', 0, 0, undefined, 2]]);
    assert.strictEqual(r.lost, 14, 'every piece left out is counted');
    same(SB.readProject(proj({ board: 'esp32', parts: [['s1', 'oled', 0, 0, { n: 2 }], ['s2', 'oled', 0, 0, { n: 2 }]] })).w.bench.parts.map((p) => SB.screenNo(p.n)), [2, 1], 'two screens never share an address');
    r = SB.readProject(proj({ parts: [['s', 'oled', 0, 0], ['a', 'led', 0, 0]] }));
    same(r.w.bench.parts.map((p) => p.id), ['a'], 'a part this board cannot use is left out'); assert.strictEqual(r.lost, 1);
    // wires
    r = SB.readProject(proj({ parts: [['a', 'led', 20, 18], ['b', 'button', 200, 18]], wires: [
      ['a', 'a', 'D8'], ['a', 'k', 'b', 'p1'], ['b', 'p2', 'GND1'],
      ['a', 'a', 'D9'], ['b', 'p1', 'a', 'k'], ['a', 'k', 'b', 'p1'], ['a', 'a', 'a', 'a'], ['a', 'zz', 'D8'], ['zz', 'a', 'D8'], ['a', 'k', 'D99'], ['a', 'k', 'constructor'], ['a', 'k', 'b', 'zz'], ['a', 'k'], ['a', 'k', 'b', 'p1', 'more'], 'wire', null,
    ] }));
    same(r.w.bench.wires, [{ part: 'a', term: 'a', pin: 'D8' }, { part: 'a', term: 'k', to: { part: 'b', term: 'p1' } }, { part: 'b', term: 'p2', pin: 'GND1' }]);
    assert.strictEqual(r.lost, 13);
    assert.strictEqual(SB.readProject(proj({ parts: [['a', 'led', 1, 1]], wires: [['a', 'a', 'GPIO4']] })).w.bench.wires.length, 0, 'a pin of another board is no pin here');
    // nobody builds this much by hand
    const many = Array.from({ length: 205 }, (_, i) => ['p' + i, 'led', 1, 1]);
    r = SB.readProject(proj({ parts: many, wires: Array.from({ length: 1005 }, (_, i) => ['p' + (i % 200), 'a', 'p' + ((i + 1 + Math.floor(i / 200)) % 200), 'k']) })); // 1005 different wires between the first 200
    assert.strictEqual(r.w.bench.parts.length, 200); assert.strictEqual(r.w.bench.wires.length, 1000); assert.strictEqual(r.lost, 10);
  });

  await test('Projects: a program that has been tampered with keeps its shape and loses only what is wrong', () => {
    SB.useBoard('uno');
    const evil = '"><img src=x onerror=alert(1)>', one = (blocks, board) => SB.readProject(proj({ blocks, board: board || 'uno' }));
    const f = (type, fields, board) => one([[type, fields]], board).w.program[0].f;
    // every kind of box in a block: a good value stays, anything else becomes what a fresh block has
    same(f('pin_on', { pin: 'D7', state: 'off' }), { pin: 'D7', state: 'off' });
    same(f('pin_on', { pin: 'A0', state: 'maybe', extra: evil }), SB.B('pin_on').f, 'an analog pin is not a digital pin, and extra boxes are dropped');
    same(f('pin_on', { pin: 'GPIO4' }), SB.B('pin_on').f); same(f('pin_on', null), SB.B('pin_on').f); same(f('pin_on', 'f'), SB.B('pin_on').f);
    same(f('tone', { note: 'G4', pin: 'D3' }), { note: 'G4', pin: 'D3' }); same(f('tone', { note: 'constructor' }), SB.B('tone').f);
    same(f('wait', { secs: 2.5 }), { secs: 2.5 }); for (const secs of ['2', NaN, Infinity, null, [3]]) same(f('wait', { secs }), { secs: 1 });
    same(f('print_text', { text: evil }), { text: evil }, 'words are kept as words: the page shows them as text, never as markup');
    assert.strictEqual(f('print_text', { text: 'x'.repeat(500) }).text.length, 200); same(f('print_text', { text: 5 }), { text: 'hello' });
    same(f('change_var', { name: 'my_total2', by: -3 }), { name: 'my_total2', by: -3 });
    for (const name of [evil, '', '2fast', 'a b', 'x'.repeat(25), 7, null]) same(f('change_var', { name }), { name: 'count', by: 1 }, 'a name must be a plain Python name: ' + name);
    same(f('motor', { a: 'D5', b: 'D6', dir: 'backward', value: { k: 'num', v: 30 } }), { a: 'D5', b: 'D6', dir: 'backward', value: { k: 'num', v: 30 } }); assert.strictEqual(f('motor', { dir: 'up' }).dir, 'forward');
    // values: each kind keeps only what that kind holds
    const v = (value) => f('print_val', { value }).value;
    same(v({ k: 'num', v: 4, pin: 'D2' }), { k: 'num', v: 4 }); same(v({ k: 'num', v: 'four' }), { k: 'num', v: 50 });
    for (const k of ['knob', 'light', 'joy']) { same(v({ k, pin: 'A3' }), { k, pin: 'A3' }); same(v({ k, pin: 'D3' }), { k, pin: SB.board.defaults.adc }); }
    for (const k of ['temp', 'humid']) { same(v({ k, pin: 'D6' }), { k, pin: 'D6' }); same(v({ k, pin: 'A1' }), { k, pin: SB.board.defaults.dht }); }
    same(v({ k: 'dist', trig: 'D4', echo: 'D5' }), { k: 'dist', trig: 'D4', echo: 'D5' }); same(v({ k: 'dist', trig: evil }), SB.KIND_DEFAULT.dist());
    same(v({ k: 'var', name: 'level' }), { k: 'var', name: 'level' }); same(v({ k: 'var', name: evil }), { k: 'var', name: 'count' });
    for (const bad of [{ k: 'button', pin: 'D2' }, { k: 'constructor' }, { k: 5 }, {}, null, 'num', 4, [1]]) same(v(bad), SB.B('print_val').f.value, 'not a value: ' + JSON.stringify(bad));
    // questions
    const q = (cond) => f('if', { cond }).cond;
    same(q({ k: 'motion', pin: 'D4' }), { k: 'motion', pin: 'D4' }); same(q({ k: 'button', pin: 'A0' }), { k: 'button', pin: SB.board.defaults.button });
    same(q({ k: 'cmp', a: { k: 'var', name: 'speed' }, op: '>', b: { k: 'num', v: 9 } }), { k: 'cmp', a: { k: 'var', name: 'speed' }, op: '>', b: { k: 'num', v: 9 } });
    same(q({ k: 'cmp', a: { k: 'cmp' }, op: '<>', b: evil }), SB.KIND_DEFAULT.cmp(), 'a compare holds two values and one of the three signs');
    for (const bad of [{ k: 'num', v: 1 }, { k: 'toString' }, null, 'cmp']) same(q(bad), SB.B('if').f.cond);
    // the ESP32's own blocks
    same(f('rgb', { color: 'purple' }, 'esp32'), { color: 'purple' }); same(f('rgb', { color: evil }, 'esp32'), { color: 'green' });
    same(f('oled_box', { fill: 'filled', x: 1, y: 2, w: 3, h: 4, scr: 2 }, 'esp32'), { fill: 'filled', x: 1, y: 2, w: 3, h: 4, scr: '2' }); same(f('oled_box', { fill: 'red', scr: evil }, 'esp32'), SB.B('oled_box').f);
    assert.strictEqual(f('pin_on', { pin: 'GPIO5' }, 'esp32').pin, 'GPIO5');
    // the shape of the program
    let r = one([['forever', {}, [['if', {}, [['wait', { secs: 2 }]], [['print_text', { text: 'no' }]]], ['laser', {}], ['rgb', {}]]], ['wait', {}, [['wait', {}]]], ['repeat', { times: 4 }], ['if'], 'block', null, [], ['constructor', {}]]);
    same(noIds(r.w.program), noIds([SB.B('forever', {}, [SB.B('if', {}, [SB.B('wait', { secs: 2 })], [SB.B('print_text', { text: 'no' })])]), SB.B('wait'), SB.B('repeat', { times: 4 }), SB.B('if')]));
    assert.strictEqual(r.lost, 6, 'unknown blocks, and blocks this board does not have, are left out and counted');
    assert(one([['rgb', {}]], 'esp32').w.program.length === 1);
    let nest = [['wait', {}]]; for (let i = 0; i < 40; i++) nest = [['forever', {}, nest]];
    r = one(nest); let deep = 0; for (let b = r.w.program[0]; b; b = b.body && b.body[0]) deep++;
    assert.strictEqual(deep, 30, 'blocks nested deeper than anyone nests them are cut off'); assert.strictEqual(r.lost, 1);
    r = one(Array.from({ length: 2003 }, () => ['wait', {}])); assert.strictEqual(r.w.program.length, 2000); assert.strictEqual(r.lost, 3);
    // whatever comes in, the Python made from it is plain Python
    const code = SB.generate(one([['set_var', { name: evil, value: { k: 'var', name: evil } }], ['print_text', { text: evil }]]).w.program).map((l) => l.t).join('\n');
    assert(SB.parsePy(code).ok, code);
  });

  await test('Links: any text survives the trip through a link, and letters that are not a project are refused', () => {
    SB.useBoard('uno');
    for (const t of ['', 'a', 'ab', 'abc', 'abcd', 'abcde', '{"k":[1,2,3]}', 'नमस्ते दुनिया', '👋🏽 ¿qué tal? ß', '\u0000\u007f\uffff', Array.from({ length: 300 }, (_, i) => String.fromCharCode(32 + (i * 37) % 2000)).join('')]) {
      const link = SB.toLinkText(t);
      assert(/^[\w-]*$/.test(link), 'only letters that are safe in an address: ' + link);
      assert.strictEqual(SB.fromLinkText(link), t);
    }
    assert.strictEqual(SB.toLinkText('any carnal pleas'), 'YW55IGNhcm5hbCBwbGVhcw'); assert.strictEqual(SB.toLinkText('\u00fb\u00ff'), 'w7vDvw', 'the standard alphabet, with - and _ for + and /');
    assert.strictEqual(SB.toLinkText('>>>???'), 'Pj4-Pz8_');
    for (const bad of ['abc=', 'ab cd', 'a+b/', 'abcde', 'a', '_w', '____', null, undefined, 5, ['ab']]) assert.strictEqual(SB.fromLinkText(bad), null, String(bad));
    // the end of an address
    assert.strictEqual(SB.linkProject(''), null); assert.strictEqual(SB.linkProject('#top'), null); assert.strictEqual(SB.linkProject('#up=1'), null); assert.strictEqual(SB.linkProject(undefined), null);
    const w = solved(SB.MISSIONS[2]), link = SB.projectLink('https://sparkbop.com/', w, 'uno'), tail = link.slice(link.indexOf('#'));
    assert(link.startsWith('https://sparkbop.com/#p=') && link.length < 1200, 'a mission-sized project makes a link of ' + link.length + ' letters');
    assert(SB.linkProject(tail).ok); assert(SB.linkProject('#tab=2&p=' + tail.slice(3) + '&more=1').ok, 'other things in the address do not get in the way');
    for (const broken of ['#p=', '#p=abc', '#p=' + tail.slice(3, 40), '#p=' + tail.slice(3, -1) + '!', '#p=' + SB.toLinkText('{"not":"a project"}'), '#p=' + tail.slice(3).replace(/./g, 'A')]) {
      const r = SB.linkProject(broken); assert.strictEqual(r.ok, false, broken); assert(/That link did not open/.test(r.msg) && /Ask for the link again/.test(r.msg), r.msg);
    }
    const newer = SB.linkProject('#p=' + SB.toLinkText(JSON.stringify(proj({ sparkbop: 9 })))); assert(/newer SparkBop/.test(newer.msg), 'a link from a newer version says so');
    assert(SB.LINK_MOST >= 2000);
  });

  await test('SB.onBoard puts the bench\'s own board back, even when the work inside goes wrong', () => {
    SB.useBoard('uno');
    assert.strictEqual(SB.onBoard('esp32', () => SB.board.id + ':' + SB.DPINS[0]), 'esp32:' + SB.BOARDS.esp32.dpins[0]); assert.strictEqual(SB.board.id, 'uno');
    assert.throws(() => SB.onBoard('esp32', () => { throw new Error('oops'); }), /oops/); assert.strictEqual(SB.board.id, 'uno');
  });

  await test('Undo: two moments are the same when only knobs, block ids or ready-made Python differ', () => {
    SB.useBoard('uno');
    const w = solved(SB.MISSIONS.find((m) => m.id === 'dimmer')), a = SB.snapshot(w, 'uno');
    const again = (change) => { const c = SB.clone(w); change(c); return SB.snapshot(c, 'uno').same === a.same; };
    assert(again(() => {}));
    assert(again((c) => { c.bench.parts.forEach((p) => { p.input = { value: 3, pressed: true }; }); }), 'turning a knob is not a change');
    assert(again((c) => { SB.reId(c.program); }), 'nor are new ids on the same blocks');
    assert(again((c) => { c.pyText = SB.generate(c.program, true).map((l) => l.t).join('\n') + '\n'; }), 'nor is Python that matches the blocks');
    assert(again((c) => { c.got = { seen: true }; }), 'nor is what a mission has seen');
    assert(again((c) => { delete c.power; c.power = { usb: true }; }));
    assert(!again((c) => { c.bench.parts[0].x += 1; }), 'moving a part is');
    assert(!again((c) => { c.bench.parts[0].mirror = !c.bench.parts[0].mirror; })); assert(!again((c) => { c.bench.wires.pop(); })); assert(!again((c) => { c.program[0].body.pop(); }));
    assert(!again((c) => { c.program.push(SB.B('wait')); })); assert(!again((c) => { c.power = { usb: false, batt: true }; })); assert(!again((c) => { c.pyText = '# typed\n'; }));
    // what Undo puts back: the bench without its knob positions, the program, the Python and the power, all as copies
    w.pyText = '# typed\n'; w.got = { lit: 2 }; delete w.power;
    const s = SB.snapshot(w, 'uno');
    same(s.keep, { bench: JSON.parse(JSON.stringify(w.bench, (k, v) => (k === 'input' ? undefined : v))), program: w.program, pyText: '# typed\n', power: {} }); same(s.got, { lit: 2 });
    s.keep.program[0].type = 'changed'; s.got.lit = 9; assert.strictEqual(w.program[0].type, 'forever'); assert.strictEqual(w.got.lit, 2);
    delete w.got; same(SB.snapshot(w, 'uno').got, {});
  });

  await test('Undo: steps back and forward, joins a run of keystrokes into one step, and forgets the far past', () => {
    const h = new SB.History(3), at = (n) => ({ same: 's' + n, n });
    same(h.can('a'), { undo: false, redo: false }); assert.strictEqual(h.undo('a'), null); assert.strictEqual(h.redo('a'), null);
    assert.strictEqual(h.note('a', at(0), false, 0), false, 'the first look at a bench is where it starts, not a change');
    assert.strictEqual(h.note('a', Object.assign(at(0), { fresh: true }), false, 5), false, 'no change, no step');
    assert.strictEqual(h.lists.a.cur.fresh, true, 'but the newest look is the one kept');
    assert.strictEqual(h.note('a', at(1), false, 10), true); assert.strictEqual(h.note('a', at(2), false, 20), true);
    same(h.can('a'), { undo: true, redo: false });
    assert.strictEqual(h.undo('a').n, 1); assert.strictEqual(h.undo('a').n, 0); assert.strictEqual(h.undo('a'), null, 'nothing before the start');
    same(h.can('a'), { undo: false, redo: true });
    assert.strictEqual(h.redo('a').n, 1); assert.strictEqual(h.redo('a').n, 2); assert.strictEqual(h.redo('a'), null);
    assert.strictEqual(h.undo('a').n, 1); h.note('a', at(5), false, 30);
    same(h.can('a'), { undo: true, redo: false }, 'a new change after stepping back drops the steps that were ahead');
    assert.strictEqual(h.undo('a').n, 1);
    // each bench has its own list
    h.note('b', at(0), false, 0); h.note('b', at(1), false, 1); assert.strictEqual(h.undo('b').n, 0); same(h.can('a'), { undo: true, redo: true });
    // keystrokes
    const k = new SB.History();
    assert.strictEqual(k.most, 100);
    k.note('p', at(0), false, 0);
    k.note('p', at(1), true, 1000); k.note('p', at(2), true, 1400); k.note('p', at(3), true, 3800);
    assert.strictEqual(k.lists.p.undo.length, 1, 'keys pressed one soon after another are a single step');
    k.note('p', at(4), true, 6400); assert.strictEqual(k.lists.p.undo.length, 2, 'a pause starts a new step');
    k.note('p', at(5), false, 6500); k.note('p', at(6), true, 6600); assert.strictEqual(k.lists.p.undo.length, 4, 'a different kind of change is never joined on, nor joined to');
    assert.strictEqual(k.undo('p').n, 5); k.note('p', at(7), true, 6700); assert.strictEqual(k.lists.p.undo.length, 4, 'and stepping back ends the run');
    assert.strictEqual(k.undo('p').n, 5); assert.strictEqual(k.undo('p').n, 4); assert.strictEqual(k.undo('p').n, 3); assert.strictEqual(k.undo('p').n, 0);
    // settle: what the page ended up showing after a step replaces what it was given, and is not a step itself
    k.settle('p', at(99)); assert.strictEqual(k.lists.p.cur.n, 99); assert.strictEqual(k.redo('p').n, 3); assert.strictEqual(k.undo('p').n, 99);
    // only the newest few steps are kept
    const few = new SB.History(3); for (let i = 0; i < 10; i++) few.note('x', at(i), false, i);
    same([few.undo('x').n, few.undo('x').n, few.undo('x').n, few.undo('x')], [8, 7, 6, null]);
  });

  console.log(`SparkBop tests: ${passed} passed, ${failed} failed`);
  if (failures.length) {
    console.error('\nFailures:');
    for (const f of failures) console.error(`- ${f.name}\n  ${f.error}\n`);
    process.exitCode = 1;
  }
  return { passed, failed };
})();
module.exports = finished; // tests/coverage.js waits for this
