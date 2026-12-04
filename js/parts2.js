/* Sparkbench — more parts: RGB LED, temperature and humidity sensor (DHT22), motor with driver, joystick,
   relay and a 4-digit number display (TM1637). Each part brings its size, legs, drawing, controls and i-card text.
   As in art.js, art() is flipped to face the board so it holds no text; ui() is never flipped. */
(function () {
  const SB = (window.SB = window.SB || {});
  const k = SB.kit;
  const read = (x, y, t, anchor) => `<text x="${x}" y="${y + 3.5}" text-anchor="${anchor || 'middle'}" class="p-read">${t}</text>`;
  const POWER = 'Power in. Wire it to 5V (on an ESP32, use 3V3).';

  /* ---- RGB LED: three little LEDs (red, green, blue) in one clear lens, sharing one ground leg ---- */
  SB.PARTS.rgbled = {
    name: () => 'RGB LED', w: 84, h: 96,
    terms: [{ id: 'r', label: 'R', x: 15, dx: -3, ext: -6 }, { id: 'gnd', label: '–', x: 33 }, { id: 'g', label: 'G', x: 51, ext: -6 }, { id: 'b', label: 'B', x: 69, dx: 3, ext: -11 }],
    info: {
      does: 'Three tiny lights in one: red, green and blue. Mixing them makes other colours. Red and green make yellow; all three make white.',
      pins: { r: 'The red light. Wire it to a digital pin.', gnd: 'The longest leg. All three lights share it. Wire it to GND.', g: 'The green light. Wire it to a digital pin.', b: 'The blue light. Wire it to a digital pin.' },
      kind: 'digital', dir: 'in',
      signal: 'It does not send any signal. Each colour is its own LED: switch a pin ON or OFF, or use “set brightness” on each pin to mix any colour.',
    },
    art(p, v) {
      const r = v.r || 0, g = v.g || 0, b = v.b || 0, l = Math.max(r, g, b);
      const col = l > 0.02 ? `rgb(${Math.round(255 * r / l)},${Math.round(255 * g / l)},${Math.round(255 * b / l)})` : '#fff';
      return (
        (l > 0.02 ? `<circle cx="42" cy="32" r="36" fill="${col}" opacity="${(0.42 * l).toFixed(2)}"/>` : '') +
        k.metal('M33 56V64L15 76V90') + k.metal('M39 56V66L33 76V96') + k.metal('M45 56V66L51 76V90') + k.metal('M51 56V64L69 76V85') +
        `<ellipse cx="43" cy="58" rx="19" ry="3.5" fill="#000" opacity=".25"/>` +
        `<path d="M27 53V23a15 15 0 0 1 30 0v30z" fill="#eef3f7" opacity=".9" stroke="#b9c3cd" stroke-width="1"/>` +
        `<path d="M33 53V38h4v-5h-3zM46 53V31l5-3v25z" fill="#000" opacity=".16"/>` +
        (l > 0.02 ? `<path d="M27 53V23a15 15 0 0 1 30 0v30z" fill="${col}" opacity="${(0.25 + 0.65 * l).toFixed(2)}"/><ellipse cx="42" cy="32" rx="9" ry="12" fill="#fff" opacity="${(0.55 * l).toFixed(2)}"/>` : '') +
        `<path d="M32 42V24a9 9 0 0 1 4-7" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" opacity=".7"/>` +
        `<path d="M26 51h32a2 2 0 0 1 2 2v2.5a2 2 0 0 1-2 2H26a2 2 0 0 1-2-2V53a2 2 0 0 1 2-2z" fill="#dfe6ec" stroke="#b9c3cd" stroke-width=".8"/>`
      );
    },
  };

  /* ---- DHT22: temperature and humidity in one white case ---- */
  SB.PARTS.dht = {
    name: () => 'Temp + humidity', w: 104, h: 130, input: { temp: 22, hum: 45 },
    terms: [{ id: 'vcc', label: 'VCC', x: 24 }, { id: 'data', label: 'DATA', x: 52 }, { id: 'gnd', label: 'GND', x: 80 }],
    info: {
      does: 'Measures how warm the air is, in degrees Celsius, and how damp it is, as a percentage. This kind is called a DHT22.',
      pins: { vcc: POWER, data: 'The readings. Wire it to a digital pin.', gnd: 'Wire it to GND.' },
      kind: 'digital', dir: 'out',
      signal: 'Digital. It sends both numbers down one wire as a quick burst of ONs and OFFs, which the board decodes. A real one needs about 2 seconds between readings.',
    },
    art() {
      const def = SB.PARTS.dht;
      let grid = '';
      for (let r = 0; r < 4; r++) for (let c = 0; c < 5; c++) grid += `<rect x="${31 + c * 9}" y="${13 + r * 9}" width="6" height="6" rx="1" fill="#aab4be"/>`;
      return (
        k.pcb(6, 2, 92, 126, '#1f3f8f') + k.hole(14, 10) + k.hole(90, 10) + k.pads(def) +
        `<rect x="26" y="9" width="54" height="48" rx="4" fill="#000" opacity=".28"/>` +
        `<rect x="24" y="6" width="56" height="48" rx="4" fill="#f4f6f8" stroke="#aeb7c0" stroke-width="1"/>` + grid +
        k.smd(14, 50, 7, 4, '#14161a')
      );
    },
    ui(p, v, fl) {
      const def = SB.PARTS.dht, y1 = k.uiY(def, fl, fl ? 94 : 72), y2 = k.uiY(def, fl, fl ? 72 : 94);
      return (
        k.pill(6, y1, 92) + read(40, y1, Math.round(p.input.temp) + '°C', 'end') + k.slider(p, 50, 88, y1, -10, 50, 'temp') +
        k.pill(6, y2, 92) + read(40, y2, Math.round(p.input.hum) + '%', 'end') + k.slider(p, 50, 88, y2, 0, 100, 'hum')
      );
    },
  };

  /* ---- DC motor with a small driver board (the L9110 kind): two pins choose direction and speed ---- */
  SB.PARTS.motor = {
    name: () => 'Motor + driver', w: 124, h: 120,
    terms: [{ id: 'vcc', label: 'VCC', x: 20 }, { id: 'gnd', label: 'GND', x: 48 }, { id: 'in1', label: 'A', x: 76 }, { id: 'in2', label: 'B', x: 104 }],
    info: {
      does: 'A motor that spins a wheel, with a driver board. A board pin is too weak to run a motor, so the driver does the heavy lifting.',
      pins: { vcc: 'Power for the motor. Wire it to 5V.', gnd: 'Wire it to GND.', in1: 'Input A. Wire it to a digital pin. A on and B off spins the wheel forward.', in2: 'Input B. Wire it to a digital pin. B on and A off spins it backward.' },
      kind: 'digital', dir: 'in',
      signal: 'It does not send any signal. The board switches A and B. Flicking a pin on and off very fast (PWM) sets the speed. Both on, or both off, stops the wheel. A real motor can need more power than a board can give, so real projects feed the driver from its own battery pack.',
    },
    art() {
      const def = SB.PARTS.motor;
      return (
        k.pcb(6, 60, 112, 60, '#a3261c') + k.hole(14, 68) + k.hole(110, 68) + k.pads(def) +
        `<rect x="42" y="74" width="40" height="20" rx="2" fill="#17191c"/><path d="M46 74v-4M54 74v-4M62 74v-4M70 74v-4M78 74v-4M46 94v4M54 94v4M62 94v4M70 94v4M78 94v4" stroke="#c3cad2" stroke-width="2"/>` +
        k.smd(20, 80, 9, 4.5, '#14161a') + k.smd(94, 80, 9, 4.5, '#b98d57') +
        // the yellow gear motor behind the wheel
        `<rect x="14" y="24" width="96" height="34" rx="6" fill="#000" opacity=".25"/>` +
        `<rect x="12" y="21" width="96" height="34" rx="6" fill="#f2c230" stroke="#b98a10" stroke-width="1"/>` +
        `<rect x="92" y="27" width="20" height="22" rx="3" fill="url(#sbMetal)" stroke="#6b7580" stroke-width=".8"/>` +
        `<circle cx="62" cy="38" r="34" fill="#000" opacity=".25"/>`
      );
    },
    /* the wheel is drawn here, not in art(), so it never spins the wrong way when the part is flipped */
    wheel(cy, a) {
      let spokes = '';
      for (let i = 0; i < 3; i++) spokes += `<line x1="62" y1="${cy - 20}" x2="62" y2="${cy + 20}" stroke="#dfe6ec" stroke-width="5" stroke-linecap="round" transform="rotate(${(a + i * 60).toFixed(1)} 62 ${cy})"/>`;
      return `<g pointer-events="none"><circle cx="62" cy="${cy}" r="33" fill="#17191c" stroke="#000" stroke-width="1"/><circle cx="62" cy="${cy}" r="33" fill="none" stroke="#3d424a" stroke-width="4" stroke-dasharray="5 5" transform="rotate(${a.toFixed(1)} 62 ${cy})"/>` +
        `<circle cx="62" cy="${cy}" r="25" fill="#f2c230" stroke="#b98a10" stroke-width="1"/>${spokes}<circle cx="62" cy="${cy}" r="6" fill="#8b95a0" stroke="#59616b" stroke-width="1"/>` +
        `<circle cx="62" cy="${cy - 14}" r="3" fill="#e5483d" transform="rotate(${a.toFixed(1)} 62 ${cy})"/></g>`;
    },
    thumb() { return this.art() + this.wheel(36, 0); },
    ui(p, v, fl) {
      const def = SB.PARTS.motor, cy = k.uiY(def, fl, 36), sp = v.speed || 0, a = v.spin || 0;
      const label = Math.abs(sp) < 0.02 ? 'stopped' : (sp > 0 ? 'forward ' : 'backward ') + Math.round(Math.abs(sp) * 100) + '%';
      return this.wheel(cy, a) + k.pill(16, k.uiY(def, fl, 84), 92) + read(62, k.uiY(def, fl, 84), label);
    },
  };

  /* ---- thumb joystick: two knobs in one (left-right and up-down) plus a push button ---- */
  const JOY = { cx: 66, cy: 46, r: 17 };
  SB.PARTS.joystick = {
    name: () => 'Joystick', w: 132, h: 124, input: { x: 50, y: 50, pressed: false },
    terms: [{ id: 'gnd', label: 'GND', x: 18 }, { id: 'vcc', label: 'VCC', x: 42 }, { id: 'vrx', label: 'X', x: 66 }, { id: 'vry', label: 'Y', x: 90 }, { id: 'sw', label: 'SW', x: 114 }],
    info: {
      does: 'A thumb stick like the one on a game controller. It is two knobs in one, for left-right and up-down, and the stick is also a button.',
      pins: { gnd: 'Wire it to GND.', vcc: POWER, vrx: 'Left-right reading, 0 to 100, with 50 in the middle. Wire it to an analog pin.', vry: 'Up-down reading, 0 to 100, with 50 in the middle. Wire it to an analog pin.', sw: 'The push button. Wire it to a digital pin and use “button pressed on”.' },
      kind: 'analog', dir: 'out',
      signal: 'X and Y are analog: smooth values that follow the stick. SW is digital: pressed or not. In a block, choose “joystick on” and the pin for X or Y. Drag the stick to move it; it springs back when you let go.',
    },
    art() {
      const def = SB.PARTS.joystick;
      return (
        k.pcb(6, 2, 120, 120, '#17191c') + k.hole(14, 10) + k.hole(118, 10) + k.pads(def) +
        `<rect x="36" y="16" width="60" height="60" rx="6" fill="url(#sbMetal)" stroke="#6b7580" stroke-width="1"/>` +
        `<circle cx="66" cy="46" r="26" fill="#0c0d0f"/><circle cx="66" cy="46" r="26" fill="none" stroke="#3d424a" stroke-width="1.5"/>`
      );
    },
    thumb() {
      return this.art() + `<g pointer-events="none"><circle cx="${JOY.cx}" cy="${JOY.cy}" r="14.5" fill="url(#sbBlack)" stroke="#000" stroke-width="1"/><circle cx="${JOY.cx}" cy="${JOY.cy}" r="8" fill="none" stroke="#5a606a" stroke-width="1.2"/></g>`;
    },
    ui(p, v, fl) {
      const def = SB.PARTS.joystick, cy = k.uiY(def, fl, JOY.cy), i = p.input;
      const sx = JOY.cx + ((i.x - 50) / 50) * JOY.r, sy = cy - ((i.y - 50) / 50) * JOY.r, by = k.uiY(def, fl, 92);
      return (
        `<g pointer-events="none"><line x1="${JOY.cx}" y1="${cy}" x2="${sx.toFixed(1)}" y2="${sy.toFixed(1)}" stroke="#59616b" stroke-width="9" stroke-linecap="round"/>` +
        `<circle cx="${sx.toFixed(1)}" cy="${sy.toFixed(1)}" r="${i.pressed ? 13 : 14.5}" fill="url(#sbBlack)" stroke="#000" stroke-width="1"/><circle cx="${sx.toFixed(1)}" cy="${sy.toFixed(1)}" r="8" fill="none" stroke="#5a606a" stroke-width="1.2"/></g>` +
        `<circle cx="${JOY.cx}" cy="${cy}" r="30" fill="transparent" style="cursor: grab" data-act="pad" data-part="${p.id}" data-cx="${JOY.cx}" data-cy="${cy}" data-r="${JOY.r}"/>` +
        k.pill(10, by, 62) + read(41, by, `X ${Math.round(i.x)}  Y ${Math.round(i.y)}`) +
        `<g class="pressable" data-act="press" data-part="${p.id}"><rect x="78" y="${by - 11}" width="44" height="22" rx="11" fill="${i.pressed ? '#ff6a13' : 'rgba(6, 14, 20, .66)'}" stroke="#fff" stroke-opacity=".5"/><text x="100" y="${by + 3.5}" text-anchor="middle" class="p-tip">press</text></g>`
      );
    },
  };

  /* ---- relay module: a switch that the board flips with a small signal ---- */
  SB.PARTS.relay = {
    name: () => 'Relay', w: 140, h: 112,
    terms: [{ id: 'vcc', label: 'VCC', x: 18 }, { id: 'gnd', label: 'GND', x: 44 }, { id: 'in', label: 'IN', x: 70 }, { id: 'com', label: 'COM', x: 98 }, { id: 'no', label: 'NO', x: 124 }],
    info: {
      does: 'A switch worked by electricity. When the board turns IN on, a magnet inside clicks the switch shut and joins COM to NO. It lets a tiny signal switch something much bigger.',
      pins: { vcc: 'Power for the relay itself. Wire it to 5V.', gnd: 'Wire it to GND.', in: 'Signal in. Wire it to a digital pin. ON closes the switch.', com: 'One side of the switch. For example, wire it to 5V or 3V3.', no: 'The other side of the switch (“normally open”). For example, wire it to the + leg of an LED. It only connects to COM while the relay is on.' },
      kind: 'digital', dir: 'in',
      signal: 'It does not send any signal. The board sends it ON or OFF. COM and NO are not signals at all: they are just a switch, like the two legs of a button. On real projects, never use a relay with mains electricity without an adult.',
    },
    art(p, v) {
      const def = SB.PARTS.relay;
      return (
        k.pcb(4, 2, 132, 108, '#1b4fa8') + k.hole(12, 10) + k.hole(128, 10) + k.pads(def) +
        `<rect x="34" y="13" width="72" height="50" rx="3" fill="#000" opacity=".28"/>` +
        `<rect x="32" y="10" width="72" height="50" rx="3" fill="url(#sbBlue)" stroke="#164a9c" stroke-width="1"/>` +
        `<path d="M40 22h56M40 30h40M40 38h48" stroke="#eef4ff" stroke-opacity=".55" stroke-width="2" stroke-linecap="round"/>` +
        `<circle cx="18" cy="40" r="6" fill="${v.on ? '#ff4b3e' : '#5a1712'}"/>` + (v.on ? `<circle cx="18" cy="40" r="11" fill="#ff4b3e" opacity=".35"/>` : '') +
        k.smd(12, 56, 9, 4.5, '#14161a') + k.smd(114, 30, 9, 4.5, '#b98d57') +
        // the switch itself, drawn open or shut between COM and NO
        `<path d="M98 86V78M124 86V78" stroke="#d8b44c" stroke-width="2.5" stroke-linecap="round"/><circle cx="98" cy="76" r="3" fill="#d8b44c"/><circle cx="124" cy="76" r="3" fill="#d8b44c"/>` +
        `<line x1="98" y1="76" x2="${v.on ? 124 : 119}" y2="${v.on ? 76 : 63}" stroke="#f6f8fa" stroke-width="3" stroke-linecap="round"/>`
      );
    },
    ui(p, v, fl) { const def = SB.PARTS.relay; return read(58, k.uiY(def, fl, 76), v.on ? 'ON' : 'OFF'); },
  };

  /* ---- 4-digit number display (TM1637): 7 little bars per digit ---- */
  //            top  top-right  bottom-right  bottom  bottom-left  top-left  middle
  const SEGS = { 0: 'abcdef', 1: 'bc', 2: 'abged', 3: 'abgcd', 4: 'fgbc', 5: 'afgcd', 6: 'afgedc', 7: 'abc', 8: 'abcdefg', 9: 'abfgcd', '-': 'g', ' ': '' };
  function digit(x, y, ch, lit) {
    const on = SEGS[ch] == null ? '' : SEGS[ch], W = 20, H = 38, t = 4.2, m = H / 2;
    const bar = (id, bx, by, bw, bh) => `<rect x="${(x + bx).toFixed(1)}" y="${(y + by).toFixed(1)}" width="${bw}" height="${bh}" rx="1.6" fill="${lit && on.includes(id) ? '#ff3b30' : '#3a1210'}"/>`;
    return bar('a', t, 0, W - 2 * t, t) + bar('b', W - t, t, t, m - t * 1.25) + bar('c', W - t, m + t * 0.25, t, m - t * 1.25) + bar('d', t, H - t, W - 2 * t, t) +
      bar('e', 0, m + t * 0.25, t, m - t * 1.25) + bar('f', 0, t, t, m - t * 1.25) + bar('g', t, m - t / 2, W - 2 * t, t);
  }
  SB.PARTS.seg = {
    name: () => 'Number display', w: 152, h: 104,
    terms: [{ id: 'clk', label: 'CLK', x: 40 }, { id: 'dio', label: 'DIO', x: 64 }, { id: 'vcc', label: 'VCC', x: 88 }, { id: 'gnd', label: 'GND', x: 112 }],
    info: {
      does: 'Four digits, each made of 7 little light bars. It shows numbers from -999 to 9999: scores, timers, temperatures.',
      pins: { clk: 'Clock. It keeps the board and display in step. Wire it to a digital pin.', dio: 'Data. The number travels along this wire. Wire it to a digital pin.', vcc: POWER, gnd: 'Wire it to GND.' },
      kind: 'digital', dir: 'in',
      signal: 'It does not send any signal. The board sends it digital messages over two wires. A small chip on the back (a TM1637) remembers the number and keeps the bars lit.',
    },
    art() {
      const def = SB.PARTS.seg;
      return (
        k.pcb(0, 2, 152, 100, '#17191c') + k.hole(8, 10) + k.hole(144, 10) + k.hole(8, 86) + k.hole(144, 86) + k.pads(def) +
        `<rect x="18" y="12" width="116" height="58" rx="3" fill="#0a0506" stroke="#000" stroke-width="1"/>`
      );
    },
    thumb(p) { return this.art() + this.ui(p, { on: true, text: '1234' }, false); },
    /* the digits are drawn here so they are never upside down */
    ui(p, v, fl) {
      const def = SB.PARTS.seg, y = fl ? def.h - 70 + 10 : 22, text = String(v.text == null ? '' : v.text).padStart(4, ' ').slice(-4);
      let s = '<g pointer-events="none">';
      for (let i = 0; i < 4; i++) s += digit(27 + i * 26, y, text[i], !!v.on);
      return s + '</g>';
    },
  };
})();
