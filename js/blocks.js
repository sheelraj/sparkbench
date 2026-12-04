/* Sparkbench — block definitions and the MicroPython generator. */
(function () {
  const SB = (window.SB = window.SB || {});

  SB.NOTES = { C4: 262, D4: 294, E4: 330, F4: 349, G4: 392, A4: 440, B4: 494, C5: 523 };
  SB.VARS = ['count', 'level', 'speed', 'angle'];
  SB.OPS = ['<', '>', '='];

  SB.CATS = [
    { id: 'ctrl', name: 'Control' },
    { id: 'out', name: 'Lights' },
    { id: 'screen', name: 'Screen' },
    { id: 'digits', name: 'Number display' },
    { id: 'sound', name: 'Sound' },
    { id: 'move', name: 'Movement' },
    { id: 'say', name: 'Print' },
    { id: 'var', name: 'Variables' },
  ];

  /* parts: strings are label text, objects are fields. t = field type, d = default.
     A default like '@pwm' means "this board's usual pin for that job" (see defaults in each board).
     boards lists the boards a block belongs to; leave it out for a block every board has. */
  SB.BLOCKS = {
    forever: { cat: 'ctrl', label: 'repeat forever', parts: ['repeat forever'], body: true },
    repeat: { cat: 'ctrl', label: 'repeat 3 times', parts: ['repeat', { f: 'times', t: 'num', d: 3 }, 'times'], body: true },
    if: { cat: 'ctrl', label: 'if … else', parts: ['if', { f: 'cond', t: 'cond', d: { k: 'button', pin: '@button' } }], body: true, else: true },
    wait: { cat: 'ctrl', label: 'wait 1 second', parts: ['wait', { f: 'secs', t: 'num', d: 1 }, 'seconds'] },
    pin_on: { cat: 'out', label: 'turn pin ON / OFF', parts: ['turn pin', { f: 'pin', t: 'dpin', d: '@out' }, { f: 'state', t: 'onoff', d: 'on' }] },
    brightness: { cat: 'out', label: 'set brightness', parts: ['set pin', { f: 'pin', t: 'dpin', d: '@pwm' }, 'brightness to', { f: 'value', t: 'value', d: { k: 'num', v: 50 } }, '%'] },
    tone: { cat: 'sound', label: 'play note', parts: ['play note', { f: 'note', t: 'note', d: 'C4' }, 'on pin', { f: 'pin', t: 'dpin', d: '@buzzer' }] },
    tone_off: { cat: 'sound', label: 'stop sound', parts: ['stop sound on pin', { f: 'pin', t: 'dpin', d: '@buzzer' }] },
    servo: { cat: 'move', label: 'move servo', parts: ['move servo on pin', { f: 'pin', t: 'dpin', d: '@servo' }, 'to', { f: 'value', t: 'value', d: { k: 'num', v: 90 } }, '°'] },
    print_text: { cat: 'say', label: 'print words', parts: ['print', { f: 'text', t: 'text', d: 'hello' }] },
    print_val: { cat: 'say', label: 'print a value', parts: ['print', { f: 'value', t: 'value', d: { k: 'knob', pin: '@adc' } }] },
    set_var: { cat: 'var', label: 'set variable', parts: ['set', { f: 'name', t: 'var', d: 'count' }, 'to', { f: 'value', t: 'value', d: { k: 'num', v: 0 } }] },
    change_var: { cat: 'var', label: 'change variable', parts: ['change', { f: 'name', t: 'var', d: 'count' }, 'by', { f: 'by', t: 'num', d: 1 }] },
    motor: { cat: 'move', label: 'spin motor', parts: ['spin motor A', { f: 'a', t: 'dpin', d: '@ma' }, 'B', { f: 'b', t: 'dpin', d: '@mb' }, { f: 'dir', t: 'dir', d: 'forward' }, 'at', { f: 'value', t: 'value', d: { k: 'num', v: 60 } }, '%'] },
    motor_stop: { cat: 'move', label: 'stop motor', parts: ['stop motor A', { f: 'a', t: 'dpin', d: '@ma' }, 'B', { f: 'b', t: 'dpin', d: '@mb' }] },
    /* 4-digit number display */
    seg_number: { cat: 'digits', label: 'show a number', parts: ['show', { f: 'value', t: 'value', d: { k: 'var', name: 'count' } }, 'on display CLK', { f: 'clk', t: 'dpin', d: '@clk' }, 'DIO', { f: 'dio', t: 'dpin', d: '@dio' }] },
    seg_clear: { cat: 'digits', label: 'clear the display', parts: ['clear display CLK', { f: 'clk', t: 'dpin', d: '@clk' }, 'DIO', { f: 'dio', t: 'dpin', d: '@dio' }] },
    /* the ESP32-S3's built-in RGB light */
    rgb: { cat: 'out', boards: ['esp32'], label: 'set built-in light', parts: ['set built-in light to', { f: 'color', t: 'rgb', d: 'green' }] },
    /* OLED screen. Drawing happens on a hidden page; "update the screen" puts that page on the glass. */
    oled_clear: { cat: 'screen', boards: ['esp32'], label: 'clear the screen', parts: ['clear the screen', { f: 'scr', t: 'scr', d: '1' }] },
    oled_text: { cat: 'screen', boards: ['esp32'], label: 'write words', parts: ['write', { f: 'text', t: 'text', d: 'Hello' }, 'at x', { f: 'x', t: 'num', d: 0 }, 'y', { f: 'y', t: 'num', d: 0 }, { f: 'scr', t: 'scr', d: '1' }] },
    oled_value: { cat: 'screen', boards: ['esp32'], label: 'write a value', parts: ['write value', { f: 'value', t: 'value', d: { k: 'var', name: 'count' } }, 'at x', { f: 'x', t: 'num', d: 0 }, 'y', { f: 'y', t: 'num', d: 16 }, { f: 'scr', t: 'scr', d: '1' }] },
    oled_bar: { cat: 'screen', boards: ['esp32'], label: 'draw a bar', parts: ['draw bar at y', { f: 'y', t: 'num', d: 32 }, 'length', { f: 'value', t: 'value', d: { k: 'knob', pin: '@adc' } }, '%', { f: 'scr', t: 'scr', d: '1' }] },
    oled_box: { cat: 'screen', boards: ['esp32'], label: 'draw a box', parts: ['draw', { f: 'fill', t: 'fill', d: 'outline' }, 'box at x', { f: 'x', t: 'num', d: 10 }, 'y', { f: 'y', t: 'num', d: 10 }, 'width', { f: 'w', t: 'num', d: 40 }, 'height', { f: 'h', t: 'num', d: 20 }, { f: 'scr', t: 'scr', d: '1' }] },
    oled_line: { cat: 'screen', boards: ['esp32'], label: 'draw a line', parts: ['draw line from x', { f: 'x1', t: 'num', d: 0 }, 'y', { f: 'y1', t: 'num', d: 0 }, 'to x', { f: 'x2', t: 'num', d: 127 }, 'y', { f: 'y2', t: 'num', d: 63 }, { f: 'scr', t: 'scr', d: '1' }] },
    oled_dot: { cat: 'screen', boards: ['esp32'], label: 'draw a dot', parts: ['draw dot at x', { f: 'x', t: 'value', d: { k: 'num', v: 64 } }, 'y', { f: 'y', t: 'value', d: { k: 'num', v: 32 } }, { f: 'scr', t: 'scr', d: '1' }] },
    oled_show: { cat: 'screen', boards: ['esp32'], label: 'update the screen', parts: ['update the screen', { f: 'scr', t: 'scr', d: '1' }] },
  };
  SB.blockOnBoard = (type) => { const d = SB.BLOCKS[type]; return !!d && (!d.boards || d.boards.includes(SB.board.id)); };

  SB.VALUE_KINDS = { num: 'number', knob: 'knob on', light: 'light on', joy: 'joystick on', temp: 'temperature (°C) on', humid: 'humidity (%) on', dist: 'distance (cm)', var: 'variable' };
  SB.COND_KINDS = { button: 'button pressed on', motion: 'motion seen on', cmp: 'compare' };
  const dflt = (k) => SB.board.defaults[k];
  SB.KIND_DEFAULT = {
    num: () => ({ k: 'num', v: 50 }),
    knob: () => ({ k: 'knob', pin: dflt('adc') }),
    light: () => ({ k: 'light', pin: dflt('adc') }),
    joy: () => ({ k: 'joy', pin: dflt('adc') }),
    temp: () => ({ k: 'temp', pin: dflt('dht') }),
    humid: () => ({ k: 'humid', pin: dflt('dht') }),
    dist: () => ({ k: 'dist', trig: dflt('trig'), echo: dflt('echo') }),
    var: () => ({ k: 'var', name: 'count' }),
    button: () => ({ k: 'button', pin: dflt('button') }),
    motion: () => ({ k: 'motion', pin: dflt('motion') }),
    cmp: () => ({ k: 'cmp', a: { k: 'knob', pin: dflt('adc') }, op: '<', b: { k: 'num', v: 50 } }),
  };
  /* swap '@job' defaults for the current board's pins */
  function resolve(v) {
    if (typeof v === 'string') return v[0] === '@' ? dflt(v.slice(1)) : v;
    if (v && typeof v === 'object') Object.keys(v).forEach((k) => { v[k] = resolve(v[k]); });
    return v;
  }

  let seq = 1;
  SB.uid = () => 'b' + Date.now().toString(36) + (seq++).toString(36);
  const clone = (SB.clone = (o) => JSON.parse(JSON.stringify(o)));

  /* B('wait', {secs: 1}) or B('forever', {}, [children], [elseChildren]) */
  SB.B = function (type, f, body, els) {
    const d = SB.BLOCKS[type], b = { id: SB.uid(), type, f: {} };
    d.parts.forEach((p) => { if (typeof p === 'object') b.f[p.f] = resolve(clone(p.d)); });
    Object.assign(b.f, clone(f || {}));
    if (d.body) b.body = body || [];
    if (d.else) b.else = els || [];
    return b;
  };
  SB.reId = function (list) {
    list.forEach((b) => { b.id = SB.uid(); if (b.body) SB.reId(b.body); if (b.else) SB.reId(b.else); });
    return list;
  };

  /* ---- walking the program ---- */
  SB.flat = function (list, out) {
    out = out || [];
    list.forEach((b) => { out.push(b); if (b.body) SB.flat(b.body, out); if (b.else) SB.flat(b.else, out); });
    return out;
  };
  SB.flatIn = function (list, type) {
    const out = [];
    SB.flat(list).filter((b) => b.type === type).forEach((b) => { SB.flat(b.body || [], out); SB.flat(b.else || [], out); });
    return out;
  };
  function valuesOf(b) {
    const out = [];
    const visit = (v) => { if (!v || typeof v !== 'object') return; out.push(v); if (v.k === 'cmp') { visit(v.a); visit(v.b); } };
    SB.BLOCKS[b.type].parts.forEach((p) => { if (typeof p === 'object' && (p.t === 'value' || p.t === 'cond')) visit(b.f[p.f]); });
    return out;
  }
  SB.valuesOf = valuesOf;

  /* Which pins does the program use, and how? */
  SB.scan = function (program) {
    const u = { out: new Set(), pwm: new Set(), tone: new Set(), servo: new Set(), button: new Set(), motion: new Set(), adc: new Set(), adcNames: new Set(), dist: [], motor: [], seg: [], dht: new Set(), temp: false, humid: false, vars: new Set(), wait: false, rgb: false, oled: false, screens: new Set(), oledDraws: false, oledShows: false, bar: false };
    SB.flat(program).forEach((b) => {
      const f = b.f;
      if (b.type === 'pin_on') u.out.add(f.pin);
      if (b.type === 'brightness') u.pwm.add(f.pin);
      if (b.type === 'tone' || b.type === 'tone_off') u.tone.add(f.pin);
      if (b.type === 'servo') u.servo.add(f.pin);
      if ((b.type === 'motor' || b.type === 'motor_stop') && !u.motor.some((m) => m.a === f.a && m.b === f.b)) u.motor.push({ a: f.a, b: f.b });
      if ((b.type === 'seg_number' || b.type === 'seg_clear') && !u.seg.some((d) => d.clk === f.clk && d.dio === f.dio)) u.seg.push({ clk: f.clk, dio: f.dio });
      if (b.type === 'wait') u.wait = true;
      if (b.type === 'rgb') u.rgb = true;
      if (b.type.startsWith('oled_')) { u.oled = true; u.screens.add(SB.screenNo(f.scr)); if (b.type === 'oled_show') u.oledShows = true; else if (b.type !== 'oled_clear') u.oledDraws = true; }
      if (b.type === 'oled_bar') u.bar = true;
      if (b.type === 'set_var' || b.type === 'change_var') u.vars.add(f.name);
      valuesOf(b).forEach((v) => {
        if (v.k === 'button') u.button.add(v.pin);
        if (v.k === 'motion') u.motion.add(v.pin);
        if (v.k === 'temp' || v.k === 'humid') { u.dht.add(v.pin); u[v.k] = true; }
        if (v.k === 'knob' || v.k === 'light' || v.k === 'joy') { u.adc.add(v.pin); u.adcNames.add(v.k + '|' + v.pin); }
        if (v.k === 'var') u.vars.add(v.name);
        if (v.k === 'dist' && !u.dist.some((d) => d.trig === v.trig && d.echo === v.echo)) u.dist.push({ trig: v.trig, echo: v.echo });
      });
    });
    return u;
  };

  /* ---- MicroPython ---- */
  const pv = (p) => SB.board.pinVar(p);   // the pin's part of a variable name
  const pc = (p) => SB.board.pinCode(p);  // the pin as written in code
  const num = (n) => String(Number(n) || 0);
  const px = (n) => String(Math.round(Number(n) || 0)); // a place on the screen is a whole number of dots; a real screen refuses anything else
  const kind = (p) => p.replace(/\d+/g, '');
  const byPin = (a, b) => (kind(a) === kind(b) ? SB.pinNum(a) - SB.pinNum(b) : a < b ? -1 : 1);

  function expr(v) {
    switch (v.k) {
      case 'num': return num(v.v);
      case 'knob': case 'light': case 'joy': return `read_percent(${v.k}_${pv(v.pin)})`;
      case 'temp': return `read_temperature(dht_${pv(v.pin)})`;
      case 'humid': return `read_humidity(dht_${pv(v.pin)})`;
      case 'dist': return `distance_cm(trig_${pv(v.trig)}, echo_${pv(v.echo)})`;
      case 'var': return v.name;
      case 'button': return `button_${pv(v.pin)}.value() == 0`;
      case 'motion': return `motion_${pv(v.pin)}.value() == 1`;
      case 'cmp': return `${expr(v.a)} ${v.op === '=' ? '==' : v.op} ${expr(v.b)}`;
    }
    return '0';
  }

  /* Returns [{t: 'line of code', id: blockId|null}] */
  const segName = (d) => `display_${pv(d.clk)}_${pv(d.dio)}`;
  const scr = (f) => (SB.screenNo(f.scr) === 2 ? 'oled2' : 'oled'); // the name a screen has in the code
  SB.generate = function (program, forEditing) {
    const L = [], add = (t, id) => L.push({ t, id: id || null });
    const esp = SB.board.id === 'esp32';
    if (!program.length && forEditing) { // a starting point for someone typing Python from scratch
      ['from machine import Pin', 'import time', '', '# Type your MicroPython here. Start by setting up a pin, for example:', `# led = Pin(${pc(SB.board.defaults.out)}, Pin.OUT)`, ''].forEach((t) => add(t));
      return L;
    }
    if (!program.length) {
      add('# Drag blocks into your program.');
      add('# The MicroPython for them shows up here.');
      return L;
    }
    const u = SB.scan(program), sorted = (s) => [...s].sort(byPin);
    const usesPwm = u.pwm.size || u.tone.size || u.servo.size || u.motor.length;
    const anyPin = u.out.size || usesPwm || u.button.size || u.motion.size || u.adc.size || u.dist.length || u.seg.length || u.dht.size;
    const names = [];
    if (anyPin || u.rgb || u.oled) names.push('Pin');
    if (usesPwm) names.push('PWM');
    if (u.adc.size) names.push('ADC');
    if (u.oled) names.push('I2C');
    if (u.dist.length) names.push('time_pulse_us');
    if (names.length) add(`from machine import ${names.join(', ')}`);
    if (u.rgb) add('from neopixel import NeoPixel');
    if (u.oled) add('from ssd1306 import SSD1306_I2C');
    if (u.dht.size) add('import dht');
    if (u.seg.length) add('import tm1637  # a small library file you copy onto the board');
    add('import time');
    add('');
    if (anyPin || u.rgb || u.oled) add('# Tell the board what is plugged in where');
    if (u.rgb) add(`light = NeoPixel(Pin(${SB.board.rgb}), 1)  # the built-in RGB light`);
    if (u.oled) {
      add(`i2c = I2C(0, scl=Pin(${pc(SB.board.i2c.scl)}), sda=Pin(${pc(SB.board.i2c.sda)}))`);
      if (u.screens.has(1)) add('oled = SSD1306_I2C(128, 64, i2c)');
      if (u.screens.has(2)) add('oled2 = SSD1306_I2C(128, 64, i2c, addr=0x3D)  # the second screen has its own address');
    }
    sorted(u.out).forEach((p) => add(`pin_${pv(p)} = Pin(${pc(p)}, Pin.OUT)`));
    sorted(u.pwm).forEach((p) => add(`led_${pv(p)} = PWM(Pin(${pc(p)}), freq=1000)`));
    sorted(u.tone).forEach((p) => add(`buzzer_${pv(p)} = PWM(Pin(${pc(p)}))`));
    sorted(u.servo).forEach((p) => add(`servo_${pv(p)} = PWM(Pin(${pc(p)}), freq=50)`));
    const mp = new Set(); // a motor has two speed pins, A and B
    u.motor.forEach((m) => [['a', m.a], ['b', m.b]].forEach(([side, p]) => { if (!mp.has(side + p)) add(`motor_${side}_${pv(p)} = PWM(Pin(${pc(p)}), freq=1000)`); mp.add(side + p); }));
    u.seg.forEach((d) => add(`${segName(d)} = tm1637.TM1637(clk=Pin(${pc(d.clk)}), dio=Pin(${pc(d.dio)}))`));
    sorted(u.dht).forEach((p) => add(`dht_${pv(p)} = dht.DHT22(Pin(${pc(p)}))`));
    sorted(u.button).forEach((p) => add(`button_${pv(p)} = Pin(${pc(p)}, Pin.IN, Pin.PULL_UP)`));
    sorted(u.motion).forEach((p) => add(`motion_${pv(p)} = Pin(${pc(p)}, Pin.IN)`));
    // the name says which sensor it is, so reading the code back gives the same block
    [...u.adcNames].sort().forEach((nm) => {
      const [k, p] = nm.split('|');
      add(`${k}_${pv(p)} = ADC(Pin(${pc(p)}))`);
      if (esp) add(`${k}_${pv(p)}.atten(ADC.ATTN_11DB)  # measure the full 0 to 3.3 volts`);
    });
    const dp = new Set();
    u.dist.forEach((d) => {
      if (!dp.has('t' + d.trig)) add(`trig_${pv(d.trig)} = Pin(${pc(d.trig)}, Pin.OUT)`);
      if (!dp.has('e' + d.echo)) add(`echo_${pv(d.echo)} = Pin(${pc(d.echo)}, Pin.IN)`);
      dp.add('t' + d.trig); dp.add('e' + d.echo);
    });
    if (anyPin || u.rgb || u.oled) add('');
    const helper = (lines) => { lines.forEach((l) => add(l)); add(''); };
    if (u.adc.size) helper(['def read_percent(adc):', '    # 0 to 65535 becomes 0 to 100', '    return adc.read_u16() * 100 // 65535']);
    if (u.pwm.size) helper(['def set_brightness(pwm, percent):', '    percent = max(0, min(100, percent))', '    pwm.duty_u16(int(percent * 65535 / 100))']);
    if (u.servo.size) helper(['def set_servo(pwm, angle):', '    # a pulse of 0.5 to 2.5 ms means 0 to 180 degrees', '    angle = max(0, min(180, angle))', '    pwm.duty_ns(int(500000 + angle * 2000000 / 180))']);
    if (u.dist.length) helper(['def distance_cm(trig, echo):', '    trig.value(0)', '    time.sleep_us(2)', '    trig.value(1)', '    time.sleep_us(10)', '    trig.value(0)', '    t = time_pulse_us(echo, 1, 30000)', '    if t < 0:', '        return 999  # nothing in range', '    return t / 58']);
    if (u.motor.length) helper(['def spin_motor(a, b, speed):', '    # speed goes from -100 (full speed backward) to 100 (full speed forward). 0 stops.', '    speed = max(-100, min(100, speed))', '    a.duty_u16(int(max(speed, 0) * 65535 / 100))', '    b.duty_u16(int(max(-speed, 0) * 65535 / 100))']);
    if (u.temp) helper(['def read_temperature(sensor):', '    sensor.measure()  # take a fresh reading', '    return sensor.temperature()  # degrees Celsius']);
    if (u.humid) helper(['def read_humidity(sensor):', '    sensor.measure()  # take a fresh reading', '    return sensor.humidity()  # percent']);
    if (u.bar) helper(['def draw_bar(screen, y, percent):', '    # a bar across the screen: 100 percent is the full width', '    percent = max(0, min(100, percent))', '    screen.fill_rect(0, y, int(percent * 128 / 100), 8, 1)']);
    if (u.vars.size) { [...u.vars].sort().forEach((v) => add(`${v} = 0`)); add(''); }

    const emit = (list, ind) => {
      const pad = '    '.repeat(ind);
      if (!list.length) { add(pad + 'pass'); return; }
      list.forEach((b) => {
        const f = b.f, a = (t) => add(pad + t, b.id);
        switch (b.type) {
          case 'forever': a('while True:'); emit(b.body, ind + 1); break;
          case 'repeat': a(`for i in range(${Math.max(0, Math.floor(Number(f.times) || 0))}):`); emit(b.body, ind + 1); break;
          case 'if':
            a(`if ${expr(f.cond)}:`); emit(b.body, ind + 1);
            if (b.else.length) { a('else:'); emit(b.else, ind + 1); }
            break;
          case 'wait': a(`time.sleep(${num(Math.max(0, Number(f.secs) || 0))})`); break; // a wait cannot be negative
          case 'pin_on': a(`pin_${pv(f.pin)}.value(${f.state === 'on' ? 1 : 0})`); break;
          case 'brightness': a(`set_brightness(led_${pv(f.pin)}, ${expr(f.value)})`); break;
          case 'tone': a(`buzzer_${pv(f.pin)}.freq(${SB.NOTES[f.note]})  # note ${f.note}`); a(`buzzer_${pv(f.pin)}.duty_u16(32768)`); break;
          case 'tone_off': a(`buzzer_${pv(f.pin)}.duty_u16(0)`); break;
          case 'servo': a(`set_servo(servo_${pv(f.pin)}, ${expr(f.value)})`); break;
          case 'motor': {
            const v = f.value, back = f.dir === 'backward';
            const sp = v.k === 'num' ? num(back ? -Math.abs(Number(v.v) || 0) : v.v) : (back ? '-' : '') + expr(v);
            a(`spin_motor(motor_a_${pv(f.a)}, motor_b_${pv(f.b)}, ${sp})`);
            break;
          }
          case 'motor_stop': a(`spin_motor(motor_a_${pv(f.a)}, motor_b_${pv(f.b)}, 0)`); break;
          case 'seg_number': a(`${segName(f)}.number(int(${expr(f.value)}))`); break;
          case 'seg_clear': a(`${segName(f)}.show("    ")`); break;
          case 'print_text': a(`print(${JSON.stringify(String(f.text))})`); break;
          case 'print_val': a(`print(${expr(f.value)})`); break;
          case 'set_var': a(`${f.name} = ${expr(f.value)}`); break;
          case 'change_var': a(`${f.name} = ${f.name} + ${num(f.by)}`); break;
          case 'rgb': a(`light[0] = (${(SB.RGB[f.color] || SB.RGB.off).join(', ')})  # ${f.color}`); a('light.write()'); break;
          case 'oled_clear': a(`${scr(f)}.fill(0)`); break;
          case 'oled_text': a(`${scr(f)}.text(${JSON.stringify(String(f.text))}, ${px(f.x)}, ${px(f.y)})`); break;
          case 'oled_value': a(`${scr(f)}.text(str(${expr(f.value)}), ${px(f.x)}, ${px(f.y)})`); break;
          case 'oled_bar': a(`draw_bar(${scr(f)}, ${px(f.y)}, ${expr(f.value)})`); break;
          case 'oled_box': a(`${scr(f)}.${f.fill === 'filled' ? 'fill_rect' : 'rect'}(${px(f.x)}, ${px(f.y)}, ${px(f.w)}, ${px(f.h)}, 1)`); break;
          case 'oled_line': a(`${scr(f)}.line(${px(f.x1)}, ${px(f.y1)}, ${px(f.x2)}, ${px(f.y2)}, 1)`); break;
          case 'oled_dot': a(`${scr(f)}.pixel(${expr(f.x)}, ${expr(f.y)}, 1)`); break;
          case 'oled_show': a(`${scr(f)}.show()`); break;
        }
      });
    };
    emit(program, 0);
    return L;
  };
})();
