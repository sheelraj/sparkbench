/* Sparkbench — the pretend electricity: pin states, what each part does with them, and the block runner. */
(function () {
  const SB = (window.SB = window.SB || {});
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  /* ---- reading the bench ---- */
  /* A wire joins a part's leg either to a board pin ({part, term, pin}) or to another leg ({part, term, to: {part, term}}).
     Everything joined together by wires is one "net". nets() works them out:
       of(part, term) / pin(boardPin)  ->  the net that leg or pin is on, or null if nothing is wired to it
       a net is { gnd, power, pins, terms }: a GND pin id if it reaches ground, a power pin id if it reaches 5V or 3V3,
       the numbered board pins on it, and the legs on it.
     With live = true a button that is being pressed joins its two legs, so it can switch other parts on and off.
     With live = 'closed' every button counts as pressed: that shows where electricity could go, for checking the wiring. */
  let liveHw = null; // the running hardware, so a relay knows whether its IN pin is on
  function nets(bench, live) {
    const parent = {}, first = {};
    const node = (k) => (k in parent ? k : (parent[k] = k));
    const find = (k) => { while (parent[k] !== k) { parent[k] = parent[parent[k]]; k = parent[k]; } return k; };
    const join = (a, b) => { a = find(node(a)); b = find(node(b)); if (a !== b) parent[a] = b; };
    const T = (part, term) => 'T|' + part + '|' + term;
    const P = (pin) => { const n = SB.PINS[pin].net; return n === 'GND' || n === '5V' || n === '3V3' ? 'N|' + n : 'P|' + pin; };
    bench.wires.forEach((w) => {
      if (w.pin) {
        if (!SB.PINS[w.pin]) return;
        const k = P(w.pin);
        if (!first[k]) first[k] = w.pin;
        join(T(w.part, w.term), k);
      } else if (w.to) join(T(w.part, w.term), T(w.to.part, w.to.term));
    });
    if (live) {
      const all = live === 'closed', same = (a, b) => a in parent && b in parent && find(a) === find(b);
      bench.parts.forEach((p) => {
        if (p.type === 'button' && (all || p.input.pressed)) join(T(p.id, 'p1'), T(p.id, 'p2'));
        if (p.type === 'joystick' && !all && p.input.pressed) join(T(p.id, 'sw'), T(p.id, 'gnd')); // pushing the stick joins SW to ground
      });
      // a relay that is switched on joins COM to NO. It is on when it has power and its IN pin is high.
      bench.parts.forEach((p) => {
        if (p.type !== 'relay') return;
        let on = all;
        if (!on && liveHw && liveHw.powered && same(T(p.id, 'gnd'), 'N|GND') && (same(T(p.id, 'vcc'), 'N|5V') || same(T(p.id, 'vcc'), 'N|3V3'))) {
          const pin = Object.keys(parent).find((k) => k[0] === 'P' && same(k, T(p.id, 'in')));
          on = !!pin && liveHw.level(pin.slice(2)) >= 0.5;
        }
        if (on) join(T(p.id, 'com'), T(p.id, 'no'));
      });
    }
    const groups = {};
    Object.keys(parent).forEach((k) => {
      const r = find(k), g = groups[r] || (groups[r] = { gnd: null, power: null, pins: [], terms: [] });
      if (k === 'N|GND') g.gnd = first[k];
      else if (k[0] === 'N') g.power = g.power || first[k];
      else if (k[0] === 'P') g.pins.push(k.slice(2));
      else g.terms.push(k.slice(2).split('|'));
    });
    return {
      of: (part, term) => (T(part, term) in parent ? groups[find(T(part, term))] : null),
      pin: (pin) => (SB.PINS[pin] && P(pin) in parent ? groups[find(P(pin))] : null),
      all: Object.values(groups),
    };
  }
  SB.nets = nets;
  /* The board pin a leg leads to, directly or through other legs: ground first, then power, then a numbered pin. */
  const pinOf = (SB.pinOf = (bench, partId, term, live) => {
    const g = nets(bench, live).of(partId, term);
    return g ? g.gnd || g.power || g.pins[0] || null : null;
  });
  /* does this leg lead to that numbered pin? */
  const reaches = (bench, partId, term, pin, live) => { const g = nets(bench, live).of(partId, term); return !!g && g.pins.includes(pin); };
  const isSig = (pin) => !!pin && (SB.isDigital(pin) || SB.isAnalog(pin));
  const powered = (bench, p) => SB.isPower(pinOf(bench, p.id, 'vcc', true)) && SB.isGnd(pinOf(bench, p.id, 'gnd', true));
  /* is the screen wired to power and to the board's two I2C pins? */
  const oledWired = (bench, p) => !!SB.board.i2c && powered(bench, p) && reaches(bench, p.id, 'scl', SB.board.i2c.scl, true) && reaches(bench, p.id, 'sda', SB.board.i2c.sda, true);

  class Hardware {
    constructor(getBench) { liveHw = this; this.getBench = getBench; this.onPrint = null; this.powered = false; this.reset(); }
    reset() { this.pins = {}; this.seg = {}; this.printed = 0; this.rgb = null; this.oleds = SB.Oled ? { 1: new SB.Oled(), 2: new SB.Oled() } : null; this.oled = this.oleds ? this.oleds[1] : null; } // oled is screen 1
    setRgb(r, g, b) { this.rgb = [r, g, b].map((c) => clamp(Math.round(Number(c) || 0), 0, 255)); }
    pin(p) { return this.pins[p] || (this.pins[p] = { mode: null, v: 0, duty: 0, freq: 0, angle: null }); }
    write(p, on) { Object.assign(this.pin(p), { mode: 'out', v: on ? 1 : 0 }); }
    pwm(p, pct) { Object.assign(this.pin(p), { mode: 'pwm', duty: clamp(Number(pct) || 0, 0, 100) / 100 }); }
    tone(p, f) { Object.assign(this.pin(p), { mode: 'tone', freq: f }); }
    servo(p, a) { Object.assign(this.pin(p), { mode: 'servo', angle: clamp(Number(a) || 0, 0, 180) }); }
    silence() { Object.values(this.pins).forEach((s) => { if (s.mode === 'tone') s.freq = 0; }); }
    /* how "on" a pin is, 0..1, as an LED would see it */
    level(p) {
      const s = this.pins[p];
      if (!s) return 0;
      return s.mode === 'out' ? s.v : s.mode === 'pwm' ? s.duty : s.mode === 'tone' && s.freq > 0 ? 0.5 : 0;
    }
    print(text) { this.printed++; if (this.onPrint) this.onPrint(String(text)); }
    /* inputs */
    /* A button input reads "pressed" when its pin is joined to ground, which is what a pressed button does. */
    button(pin) {
      const g = nets(this.getBench(), true).pin(pin);
      return !!(g && g.gnd);
    }
    motion(pin) {
      const b = this.getBench();
      return b.parts.some((p) => p.type === 'motion' && p.input.pressed && reaches(b, p.id, 'out', pin, true) && powered(b, p));
    }
    analog(pin) {
      const b = this.getBench();
      const p = b.parts.find((p) => (p.type === 'knob' || p.type === 'light') && reaches(b, p.id, 'out', pin, true) && powered(b, p));
      if (p) return Math.round(p.input.value);
      // a joystick is two knobs: X and Y
      for (const j of b.parts) {
        if (j.type !== 'joystick' || !powered(b, j)) continue;
        if (reaches(b, j.id, 'vrx', pin, true)) return Math.round(j.input.x);
        if (reaches(b, j.id, 'vry', pin, true)) return Math.round(j.input.y);
      }
      return 0;
    }
    /* what: 'temp' (degrees Celsius) or 'hum' (percent) */
    dht(pin, what) {
      const b = this.getBench();
      const p = b.parts.find((p) => p.type === 'dht' && reaches(b, p.id, 'data', pin, true) && powered(b, p));
      return p ? Math.round(p.input[what]) : 0;
    }
    /* the 4-digit display on these two pins shows this text */
    segShow(clk, dio, text) { this.seg[clk + '|' + dio] = String(text).padStart(4, ' ').slice(-4); }
    distance(trig, echo) {
      const b = this.getBench();
      const p = b.parts.find((p) => p.type === 'dist' && reaches(b, p.id, 'trig', trig, true) && reaches(b, p.id, 'echo', echo, true) && powered(b, p));
      return p ? Math.round(p.input.value) : 999;
    }
  }
  SB.Hardware = Hardware;

  /* What a part is doing right now. */
  SB.view = function (bench, hw, p) {
    const pin = (t) => pinOf(bench, p.id, t, true); // live: a pressed button passes electricity along
    if (p.type === 'led') {
      const a = pin('a'), k = pin('k');
      if (!SB.isGnd(k)) return { level: 0 };
      // a power pin only has electricity when the board itself is powered
      return { level: SB.isPower(a) ? (hw.powered ? 1 : 0) : SB.isDigital(a) ? hw.level(a) : 0 };
    }
    if (p.type === 'buzzer') {
      const a = pin('pos'), s = a && hw.pins[a];
      return { freq: SB.isGnd(pin('neg')) && s && s.mode === 'tone' ? s.freq : 0 };
    }
    if (p.type === 'servo') {
      const a = pin('sig'), s = a && hw.pins[a];
      return { angle: powered(bench, p) && s && s.mode === 'servo' ? s.angle : null };
    }
    const lvl = (a) => (SB.isPower(a) ? (hw.powered ? 1 : 0) : a && SB.isDigital(a) ? hw.level(a) : 0);
    const alive = () => hw.powered && powered(bench, p);
    if (p.type === 'rgbled') return SB.isGnd(pin('gnd')) ? { r: lvl(pin('r')), g: lvl(pin('g')), b: lvl(pin('b')) } : { r: 0, g: 0, b: 0 };
    if (p.type === 'motor') return { speed: alive() ? lvl(pin('in1')) - lvl(pin('in2')) : 0 };
    if (p.type === 'relay') return { on: alive() && lvl(pin('in')) >= 0.5 };
    if (p.type === 'seg') {
      const text = hw.seg[pin('clk') + '|' + pin('dio')];
      return { on: alive() && text != null, text: text || '' };
    }
    if (p.type === 'oled') return { on: !!(hw.powered && hw.oled && oledWired(bench, p)) };
    return {};
  };

  /* Friendly wiring problems, checked when Run is pressed. */
  SB.benchIssues = function (bench, program) {
    const out = [], u = SB.scan(program), board = SB.board, esp = board.id === 'esp32';
    const name = (p) => SB.PARTS[p.type].name(p);
    const dig = `a digital pin (${board.dHint})`, ana = `an analog pin (${board.aHint})`;
    bench.parts.forEach((p) => {
      const pin = (t) => pinOf(bench, p.id, t, 'closed'), n = name(p); // a part behind a button still counts as wired
      const terms = SB.PARTS[p.type].terms.map((t) => pin(t.id));
      if (terms.every((t) => !t)) { out.push(`${n} has no wires yet.`); return; }
      const needPower = (best) => {
        if (!SB.isPower(pin('vcc'))) out.push(`${n}: the VCC leg needs a wire to the ${best || board.power} pin.`);
        if (!SB.isGnd(pin('gnd'))) out.push(`${n}: the GND leg needs a wire to a GND pin.`);
      };
      if (p.type === 'led') {
        if (SB.isGnd(pin('a')) && isSig(pin('k'))) out.push(`${n} is in backwards. Swap the two wires: + goes to the numbered pin, – goes to GND.`);
        else {
          if (!pin('a')) out.push(`${n}: the + leg needs a wire to ${dig}.`);
          else if (!SB.isDigital(pin('a')) && SB.isAnalog(pin('a'))) out.push(`${n}: the + leg is on an analog pin. Move it to ${dig}.`);
          if (!SB.isGnd(pin('k'))) out.push(`${n}: the – leg needs a wire to a GND pin.`);
        }
      } else if (p.type === 'button') {
        // a button either tells the board it is pressed (pin on one leg, GND on the other) or sits in line with another part as a switch
        const a = pinOf(bench, p.id, 'p1'), b = pinOf(bench, p.id, 'p2');
        const legWired = (t) => bench.wires.some((w) => (w.part === p.id && w.term === t) || (w.to && w.to.part === p.id && w.to.term === t));
        const reads = (isSig(a) && SB.isGnd(b)) || (isSig(b) && SB.isGnd(a));
        if (!reads && !(legWired('p1') && legWired('p2'))) out.push(`${n}: both legs need a wire. To read it, wire one leg to a digital pin and the other to GND. To use it as a switch, put it in line with another part.`);
      } else if (p.type === 'buzzer') {
        if (!isSig(pin('pos'))) out.push(`${n}: the + leg needs a wire to ${dig}.`);
        if (!SB.isGnd(pin('neg'))) out.push(`${n}: the – leg needs a wire to a GND pin.`);
      } else if (p.type === 'knob' || p.type === 'light') {
        needPower();
        if (!SB.isAnalog(pin('out'))) out.push(`${n}: the OUT leg needs a wire to ${ana}.`);
        if (esp && SB.is5V(pin('vcc'))) out.push(`${n}: on an ESP32, power analog sensors from 3V3, not 5V. A pin can be damaged by more than 3.3 volts.`);
      } else if (p.type === 'servo') {
        needPower('5V');
        if (!SB.isDigital(pin('sig'))) out.push(`${n}: the SIG leg needs a wire to ${dig}.`);
      } else if (p.type === 'dist') {
        needPower('5V');
        if (!SB.isDigital(pin('trig'))) out.push(`${n}: the TRIG leg needs a wire to ${dig}.`);
        if (!SB.isDigital(pin('echo'))) out.push(`${n}: the ECHO leg needs a wire to ${dig}.`);
        if (esp) out.push(`${n}: this works here, but a real one sends 5 volts back on ECHO, which is too much for an ESP32 pin. Use the 3.3 volt version of the sensor, or a level shifter.`);
      } else if (p.type === 'motion') {
        needPower();
        if (!SB.isDigital(pin('out'))) out.push(`${n}: the OUT leg needs a wire to ${dig}.`);
      } else if (p.type === 'rgbled') {
        if (!SB.isGnd(pin('gnd'))) out.push(`${n}: the – leg (the longest one) needs a wire to a GND pin.`);
        if (!['r', 'g', 'b'].some((t) => SB.isDigital(pin(t)) || SB.isPower(pin(t)))) out.push(`${n}: wire at least one of the R, G and B legs to ${dig}.`);
      } else if (p.type === 'dht') {
        needPower();
        if (!SB.isDigital(pin('data'))) out.push(`${n}: the DATA leg needs a wire to ${dig}.`);
      } else if (p.type === 'motor') {
        needPower('5V');
        if (!SB.isDigital(pin('in1'))) out.push(`${n}: the A leg needs a wire to ${dig}.`);
        if (!SB.isDigital(pin('in2'))) out.push(`${n}: the B leg needs a wire to ${dig}.`);
      } else if (p.type === 'joystick') {
        needPower();
        if (!SB.isAnalog(pin('vrx')) && !SB.isAnalog(pin('vry'))) out.push(`${n}: wire the X or Y leg to ${ana}.`);
        if (esp && SB.is5V(pin('vcc'))) out.push(`${n}: on an ESP32, power the joystick from 3V3, not 5V. A pin can be damaged by more than 3.3 volts.`);
      } else if (p.type === 'relay') {
        needPower('5V');
        if (!SB.isDigital(pin('in'))) out.push(`${n}: the IN leg needs a wire to ${dig}.`);
      } else if (p.type === 'seg') {
        needPower();
        if (!SB.isDigital(pin('clk'))) out.push(`${n}: the CLK leg needs a wire to ${dig}.`);
        if (!SB.isDigital(pin('dio'))) out.push(`${n}: the DIO leg needs a wire to ${dig}.`);
      } else if (p.type === 'oled') {
        needPower('3V3');
        if (!board.i2c) out.push(`${n}: this board has no screen pins set up in Sparkbench yet. Use it with the ESP32-S3 board.`);
        else {
          if (pin('scl') !== board.i2c.scl) out.push(`${n}: the SCL leg needs a wire to ${board.i2c.scl}.`);
          if (pin('sda') !== board.i2c.sda) out.push(`${n}: the SDA leg needs a wire to ${board.i2c.sda}.`);
        }
      }
    });
    // wires between parts
    nets(bench).all.forEach((g) => {
      if (g.gnd && g.power) out.push('Short circuit: wires join a power pin straight to GND. On a real board that can damage it. Remove one of those wires.');
      else if (g.pins.length > 1) out.push(`Pins ${g.pins.join(' and ')} are joined together by wires. Each pin should have its own job.`);
    });
    nets(bench, 'closed').all.forEach((g) => { // with every button pressed, does each group of legs lead somewhere?
      const wired = ([id, t]) => bench.wires.some((w) => (w.part === id && w.term === t) || (w.to && w.to.part === id && w.to.term === t));
      const legs = g.terms.filter(wired).map(([id, t]) => { const p = bench.parts.find((p) => p.id === id); return p ? `${name(p)} (${(SB.PARTS[p.type].terms.find((x) => x.id === t) || {}).label || 'leg'})` : ''; }).filter(Boolean);
      if (!g.gnd && !g.power && !g.pins.length && legs.length > 1) out.push(`${legs.join(' and ')} are wired to each other, but neither leads to the board yet.`);
    });
    // wires that end on a pin the board keeps for itself
    const special = new Set(bench.wires.map((w) => w.pin).filter((pin) => SB.PINS[pin] && SB.PINS[pin].note));
    special.forEach((pin) => out.push(`${SB.PINS[pin].label === String(SB.pinNum(pin)) ? pin : SB.PINS[pin].label} is a special pin. ${SB.PINS[pin].note} Pick another pin.`));
    const used = new Set([...u.out, ...u.pwm, ...u.tone, ...u.servo, ...u.button, ...u.motion, ...u.adc]);
    u.dist.forEach((d) => { used.add(d.trig); used.add(d.echo); });
    u.motor.forEach((m) => { used.add(m.a); used.add(m.b); });
    u.seg.forEach((d) => { used.add(d.clk); used.add(d.dio); });
    u.dht.forEach((p) => used.add(p));
    used.forEach((pin) => {
      if (pin === board.led && (u.out.has(pin) || u.pwm.has(pin))) return; // built-in LED
      if (!bench.wires.some((w) => w.pin === pin)) out.push(`Your code uses pin ${pin}, but nothing is wired to ${pin}.`);
    });
    if (u.oled) {
      const have = (k) => bench.parts.some((p) => p.type === 'oled' && SB.screenNo(p.n) === k);
      if (!bench.parts.some((p) => p.type === 'oled')) out.push('Your code draws on a screen, but there is no screen on the bench.');
      else [1, 2].forEach((k) => { if (u.screens.has(k) && !have(k)) out.push(`Your code draws on screen ${k}, but there is no screen ${k} on the bench.`); });
      if (u.oledDraws && !u.oledShows) out.push('Your code draws on the screen but never uses “update the screen”. Nothing appears until you do.');
    }
    return out;
  };

  /* ---- running blocks ---- */
  const STOP = { stop: true };
  const pause = (ms) => new Promise((r) => setTimeout(r, ms));

  class Runner {
    constructor(program, hw, hooks) { this.program = program; this.hw = hw; this.hooks = hooks || {}; this.vars = {}; this.stopped = false; }
    stop() { this.stopped = true; }
    check() { if (this.stopped) throw STOP; }
    async run() {
      try { await this.list(this.program); return 'done'; }
      catch (e) { if (e === STOP) return 'stopped'; throw e; }
    }
    async sleep(ms) {
      const end = performance.now() + ms;
      for (;;) {
        this.check();
        const left = end - performance.now();
        if (left <= 0) return;
        await pause(Math.min(left, 40));
      }
    }
    val(v) {
      const hw = this.hw;
      switch (v.k) {
        case 'num': return Number(v.v) || 0;
        case 'knob': case 'light': case 'joy': return hw.analog(v.pin);
        case 'temp': return hw.dht(v.pin, 'temp');
        case 'humid': return hw.dht(v.pin, 'hum');
        case 'dist': return hw.distance(v.trig, v.echo);
        case 'var': return this.vars[v.name] || 0;
        case 'button': return hw.button(v.pin);
        case 'motion': return hw.motion(v.pin);
        case 'cmp': {
          const a = this.val(v.a), b = this.val(v.b);
          return v.op === '<' ? a < b : v.op === '>' ? a > b : a === b;
        }
      }
      return 0;
    }
    async list(blocks) {
      for (const b of blocks) {
        this.check();
        if (this.hooks.onBlock) this.hooks.onBlock(b.id);
        await this.exec(b);
      }
    }
    async exec(b) {
      const f = b.f, hw = this.hw;
      switch (b.type) {
        case 'forever':
          for (;;) { await this.list(b.body); await pause(4); this.check(); }
        case 'repeat': {
          const n = clamp(Math.floor(Number(f.times) || 0), 0, 10000);
          for (let i = 0; i < n; i++) { await this.list(b.body); if (i % 25 === 24) { await pause(0); this.check(); } }
          break;
        }
        case 'if': await this.list(this.val(f.cond) ? b.body : b.else); break;
        case 'wait': await this.sleep(clamp(Number(f.secs) || 0, 0, 3600) * 1000); break;
        case 'pin_on': hw.write(f.pin, f.state === 'on'); break;
        case 'brightness': hw.pwm(f.pin, this.val(f.value)); break;
        case 'tone': hw.tone(f.pin, SB.NOTES[f.note] || 262); break;
        case 'tone_off': hw.tone(f.pin, 0); break;
        case 'servo': hw.servo(f.pin, this.val(f.value)); break;
        case 'motor': { const s = clamp(this.val(f.value), 0, 100), back = f.dir === 'backward'; hw.pwm(f.a, back ? 0 : s); hw.pwm(f.b, back ? s : 0); break; }
        case 'motor_stop': hw.pwm(f.a, 0); hw.pwm(f.b, 0); break;
        case 'seg_number': hw.segShow(f.clk, f.dio, clamp(Math.round(this.val(f.value)), -999, 9999)); break;
        case 'seg_clear': hw.segShow(f.clk, f.dio, ''); break;
        case 'print_text': hw.print(f.text); break;
        case 'print_val': { const v = this.val(f.value); hw.print(Number.isInteger(v) ? v : Math.round(v * 100) / 100); break; }
        case 'set_var': this.vars[f.name] = this.val(f.value); break;
        case 'change_var': this.vars[f.name] = (this.vars[f.name] || 0) + (Number(f.by) || 0); break;
        case 'rgb': hw.setRgb(...(SB.RGB[f.color] || SB.RGB.off)); break;
        case 'oled_clear': hw.oleds[SB.screenNo(f.scr)].fill(0); break;
        case 'oled_text': hw.oleds[SB.screenNo(f.scr)].text(f.text, f.x, f.y); break;
        case 'oled_value': { const v = this.val(f.value); hw.oleds[SB.screenNo(f.scr)].text(Number.isInteger(v) ? v : Math.round(v * 100) / 100, f.x, f.y); break; }
        case 'oled_bar': hw.oleds[SB.screenNo(f.scr)].rect(0, Number(f.y) || 0, Math.floor(clamp(this.val(f.value), 0, 100) * 128 / 100), 8, true); break;
        case 'oled_box': hw.oleds[SB.screenNo(f.scr)].rect(Number(f.x) || 0, Number(f.y) || 0, Number(f.w) || 0, Number(f.h) || 0, f.fill === 'filled'); break;
        case 'oled_line': hw.oleds[SB.screenNo(f.scr)].line(Number(f.x1) || 0, Number(f.y1) || 0, Number(f.x2) || 0, Number(f.y2) || 0); break;
        case 'oled_dot': hw.oleds[SB.screenNo(f.scr)].px(this.val(f.x), this.val(f.y), 1); break;
        case 'oled_show': hw.oleds[SB.screenNo(f.scr)].show(); break;
      }
    }
  }
  SB.Runner = Runner;
})();
