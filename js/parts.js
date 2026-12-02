/* Sparkbench — board geometry, part sizes and legs, and the Tidy up layout. Drawings are in art.js.
   Everything hangs off the global SB namespace so the app works from file:// and GitHub Pages with no build step. */
(function () {
  const SB = (window.SB = window.SB || {});

  SB.VIEW = { w: 760, h: 640 };

  /* ---- boards ----
     Each board is one entry in SB.BOARDS: where it sits, its pins, which pins blocks may use, and how its
     MicroPython is written. SB.useBoard(id) makes one of them current; the rest of the app reads SB.board,
     SB.BOARD (its box), SB.PINS, SB.DPINS and SB.APINS.
       pins[id] = { id, side: 'top'|'bot', net, x, y, label, note? }
         net is 'GND', '5V' or '3V3' for power pins, otherwise the pin's own id.
         note marks a pin kids should leave alone, and says why.
       dpins / apins   pins offered in the blocks' digital and analog pin lists
       gnd             ground pin ids on each edge, used by Tidy up
       led             pin id of a plain built-in LED, if the board has one
       defaults        starting pin for each kind of block
       pinCode(id)     how the pin is written in MicroPython, e.g. "D8" in quotes, or 4
       pinVar(id)      the pin's part of a variable name, e.g. d8, or 4
       fromCode(text)  the reverse of pinCode: a pin id, or null */
  SB.BOARDS = {};
  SB.useBoard = function (id) {
    const b = SB.BOARDS[id] || SB.BOARDS.uno;
    SB.board = b; SB.BOARD = b.box; SB.PINS = b.pins; SB.DPINS = b.dpins; SB.APINS = b.apins; SB.TOUR = b.tour || {};
    return b;
  };

  /* UNO-style board. It is drawn in a 360 x 216 box and scaled up by k. */
  (function () {
    const box = { x: 155, y: 158, w: 450, h: 270, k: 1.25 }, K = box.k, pins = {};
    ['GND', 'D13', 'D12', 'D11', 'D10', 'D9', 'D8', 'D7', 'D6', 'D5', 'D4', 'D3', 'D2'].forEach((p, i) => {
      const id = p === 'GND' ? 'GND1' : p;
      pins[id] = { id, side: 'top', net: p, x: box.x + K * (44 + i * 24 + (i > 6 ? 10 : 0)), y: box.y + K * 15, label: p === 'GND' ? 'GND' : p.slice(1) };
    });
    ['5V', 'GND2', 'GND3', 'A0', 'A1', 'A2', 'A3', 'A4', 'A5'].forEach((id, i) => {
      const net = id.startsWith('GND') ? 'GND' : id;
      pins[id] = { id, side: 'bot', net, label: net, x: box.x + K * (150 + i * 24 + (i > 2 ? 10 : 0)), y: box.y + K * 201 };
    });
    SB.BOARDS.uno = {
      id: 'uno', name: 'UNO-style', box, pins, pitch: 30,
      dpins: ['D2', 'D3', 'D4', 'D5', 'D6', 'D7', 'D8', 'D9', 'D10', 'D11', 'D12', 'D13'],
      apins: ['A0', 'A1', 'A2', 'A3', 'A4', 'A5'],
      gnd: { top: ['GND1'], bot: ['GND2', 'GND3'] },
      led: 'D13', dHint: 'D2 to D13', aHint: 'A0 to A5', power: '5V',
      defaults: { out: 'D13', pwm: 'D9', buzzer: 'D6', servo: 'D5', button: 'D2', motion: 'D3', adc: 'A0', trig: 'D9', echo: 'D10', dht: 'D4', ma: 'D10', mb: 'D11', clk: 'D7', dio: 'D12' },
      pinCode: (id) => `"${id}"`,
      pinVar: (id) => id.toLowerCase(),
      fromCode(t) {
        const m = /^(?:"([^"]*)"|'([^']*)'|(\d+))$/.exec(t.trim());
        if (!m) return null;
        const id = (m[1] || m[2] || 'D' + m[3]).toUpperCase();
        return /^\d+$/.test(id) ? 'D' + id : id;
      },
    };
  })();
  SB.useBoard('uno');

  SB.isGnd = (pin) => !!pin && !!SB.PINS[pin] && SB.PINS[pin].net === 'GND';
  SB.is5V = (pin) => !!pin && !!SB.PINS[pin] && SB.PINS[pin].net === '5V';
  SB.isPower = (pin) => !!pin && !!SB.PINS[pin] && (SB.PINS[pin].net === '5V' || SB.PINS[pin].net === '3V3');
  SB.isDigital = (pin) => SB.DPINS.includes(pin);
  SB.isAnalog = (pin) => SB.APINS.includes(pin);
  SB.pinNum = (pin) => Number(String(pin).replace(/\D/g, '')) || 0;

  /* ---- part slots on the mat ---- */
  SB.slot = (row, col) => ({ x: 20 + col * 148, y: row === 0 ? 18 : 464 });

  SB.LED_COLORS = { red: '#ff4b3e', yellow: '#ffcf33', green: '#35d07f', blue: '#4aa8ff' };

  /* Each part: size, legs (x along the edge the wires leave from; dx nudges the leg's label sideways) and its
     starting input. The drawings live in art.js, which adds art(part, view) and ui(part, view, flipped). */
  SB.PARTS = {
    led: {
      name: (p) => p.color[0].toUpperCase() + p.color.slice(1) + ' LED', w: 64, h: 92,
      // ext shortens (or lengthens) a leg: on a real LED the + leg is the longer one
      terms: [{ id: 'a', label: '+', x: 20, dx: -9 }, { id: 'k', label: '–', x: 44, dx: 9, ext: -11 }],
    },
    button: {
      name: () => 'Button', w: 72, h: 92, input: { pressed: false },
      terms: [{ id: 'p1', label: '', x: 22 }, { id: 'p2', label: '', x: 50 }],
    },
    buzzer: {
      name: () => 'Buzzer', w: 72, h: 92,
      terms: [{ id: 'pos', label: '+', x: 22, dx: -9 }, { id: 'neg', label: '–', x: 50, dx: 9 }],
    },
    knob: {
      name: () => 'Knob', w: 96, h: 104, input: { value: 50 },
      terms: [{ id: 'vcc', label: 'VCC', x: 20 }, { id: 'out', label: 'OUT', x: 48 }, { id: 'gnd', label: 'GND', x: 76 }],
    },
    light: {
      name: () => 'Light sensor', w: 96, h: 104, input: { value: 70 },
      terms: [{ id: 'vcc', label: 'VCC', x: 20 }, { id: 'out', label: 'OUT', x: 48 }, { id: 'gnd', label: 'GND', x: 76 }],
    },
    servo: {
      name: () => 'Servo', w: 104, h: 104,
      terms: [{ id: 'sig', label: 'SIG', x: 24 }, { id: 'vcc', label: 'VCC', x: 52 }, { id: 'gnd', label: 'GND', x: 80 }],
    },
    dist: {
      name: () => 'Distance sensor', w: 124, h: 104, input: { value: 60 },
      terms: [{ id: 'vcc', label: 'VCC', x: 20 }, { id: 'trig', label: 'TRIG', x: 48 }, { id: 'echo', label: 'ECHO', x: 76 }, { id: 'gnd', label: 'GND', x: 104 }],
    },
    motion: {
      name: () => 'Motion sensor', w: 96, h: 104, input: { pressed: false },
      terms: [{ id: 'vcc', label: 'VCC', x: 20 }, { id: 'out', label: 'OUT', x: 48 }, { id: 'gnd', label: 'GND', x: 76 }],
    },
  };


  /* What the i button on each part says: what it does, what each leg is for, and what kind of signal it deals in.
     kind: 'analog' or 'digital'; dir: 'out' = the part sends a signal to the board, 'in' = the board sends one to the part. */
  const INFO = {
    led: {
      does: 'A tiny light. It glows when electricity flows through it, and only in one direction.',
      pins: { a: 'Long leg. Electricity comes in here. Wire it to a digital pin.', k: 'Short leg. Electricity leaves here. Wire it to GND.' },
      kind: 'digital', dir: 'in',
      signal: 'An LED does not send any signal. The board sends it a digital signal: ON or OFF. For brightness, the board flicks the pin on and off very fast.',
    },
    button: {
      does: 'A switch. Pressing it joins its two legs together.',
      pins: { p1: 'Wire one leg to a digital pin. It does not matter which leg.', p2: 'Wire the other leg to GND.' },
      kind: 'digital', dir: 'out',
      signal: 'Digital. The board only learns one of two things: pressed or not pressed.',
    },
    buzzer: {
      does: 'A tiny speaker. It makes a note when its pin is switched on and off hundreds of times a second.',
      pins: { pos: 'Signal in. Wire it to a digital pin.', neg: 'Wire it to GND.' },
      kind: 'digital', dir: 'in',
      signal: 'A buzzer does not send any signal. The board sends it fast digital pulses. Faster pulses make a higher note.',
    },
    knob: {
      does: 'A dial, also called a potentiometer. Turning it changes how much electricity comes out of the OUT leg.',
      pins: { vcc: 'Power in. Wire it to 5V (on an ESP32, use 3V3).', out: 'The reading. Wire it to an analog pin (A0 to A5).', gnd: 'Wire it to GND.' },
      kind: 'analog', dir: 'out',
      signal: 'Analog. It gives a smooth range of values, which the blocks show as 0 to 100.',
    },
    light: {
      does: 'Measures how bright it is. More light makes a bigger reading.',
      pins: { vcc: 'Power in. Wire it to 5V (on an ESP32, use 3V3).', out: 'The reading. Wire it to an analog pin (A0 to A5).', gnd: 'Wire it to GND.' },
      kind: 'analog', dir: 'out',
      signal: 'Analog. It gives a smooth range of values, which the blocks show as 0 (dark) to 100 (bright).',
    },
    servo: {
      does: 'A small motor that turns its arm to an exact angle, from 0 to 180 degrees, and holds it there.',
      pins: { sig: 'Signal in. Wire it to a digital pin. The board tells it which angle to go to.', vcc: 'Power in. Wire it to 5V (on an ESP32, use 3V3).', gnd: 'Wire it to GND.' },
      kind: 'digital', dir: 'in',
      signal: 'A servo does not send any signal. The board sends it digital pulses, and the length of each pulse sets the angle.',
    },
    dist: {
      does: 'Measures how far away something is. It sends out a sound too high to hear and times the echo, like a bat.',
      pins: { vcc: 'Power in. Wire it to 5V (on an ESP32, use 3V3).', trig: 'Trigger. The board pulses this digital pin to send a ping.', echo: 'Echo. This digital pin stays ON for as long as the ping took to come back.', gnd: 'Wire it to GND.' },
      kind: 'digital', dir: 'out',
      signal: 'Digital. ECHO is only ever ON or OFF. The board measures how long it stays ON and turns that into centimetres.',
    },
    motion: {
      does: 'Notices warm things moving nearby, such as a person or a pet.',
      pins: { vcc: 'Power in. Wire it to 5V (on an ESP32, use 3V3).', out: 'Turns ON when it sees movement. Wire it to a digital pin.', gnd: 'Wire it to GND.' },
      kind: 'digital', dir: 'out',
      signal: 'Digital. The board only learns one of two things: movement or no movement.',
    },
  };
  Object.entries(INFO).forEach(([type, info]) => { SB.PARTS[type].info = info; });

  SB.makePart = function (type, id, pos, extra) {
    const def = SB.PARTS[type];
    return Object.assign(
      { id, type, x: pos.x, y: pos.y, input: def.input ? Object.assign({}, def.input) : {} },
      type === 'led' ? { color: 'red' } : {},
      extra || {}
    );
  };

  /* ---- geometry helpers ---- */
  SB.termX = (p, t) => (p.mirror ? SB.PARTS[p.type].w - t.x : t.x);
  SB.isFlipped = (p) => p.y + SB.PARTS[p.type].h / 2 > SB.BOARD.y + SB.BOARD.h / 2;
  SB.termPos = function (p, termId) {
    const def = SB.PARTS[p.type], t = def.terms.find((t) => t.id === termId), fl = SB.isFlipped(p);
    const len = 12 + (t.ext || 0);
    return { x: p.x + SB.termX(p, t), y: fl ? p.y - len : p.y + def.h + len, dir: fl ? -1 : 1 };
  };

  /* ---- Tidy up: move parts next to the pins they use, so wires cross as little as possible ----
     1. Each part goes to the edge of the board (top or bottom) where most of its wires end.
     2. GND wires move to the nearest GND pin. Every GND pin is the same connection, so nothing changes electrically.
     3. A part is turned around (p.mirror) if that untangles its own legs.
     4. Parts in a row are put in the same left-to-right order as their pins. */
  SB.tidy = function (bench) {
    const rows = { top: [], bot: [] };
    bench.parts.forEach((p) => {
      const def = SB.PARTS[p.type], ws = bench.wires.filter((w) => w.part === p.id && w.pin); // wires to the board; leg-to-leg wires just follow along
      const side = (w) => SB.PINS[w.pin].side;
      const sig = ws.filter((w) => SB.PINS[w.pin].net !== 'GND');
      const nTop = sig.filter((w) => side(w) === 'top').length, nBot = sig.length - nTop;
      const row = nTop === nBot ? (sig.length || !ws.length ? (SB.isFlipped(p) ? 'bot' : 'top') : side(ws[0])) : nTop > nBot ? 'top' : 'bot';
      const termOf = (w) => def.terms.find((t) => t.id === w.term);
      // nearest ground on this part's side of the board
      const grounds = SB.board.gnd[row].length ? SB.board.gnd[row] : SB.board.gnd[row === 'top' ? 'bot' : 'top'];
      ws.filter((w) => SB.PINS[w.pin].net === 'GND').forEach((w, i) => { w.pin = grounds[i % grounds.length]; });
      const near = ws.filter((w) => side(w) === row);
      // would turning the part around cross fewer of its own wires?
      const crossings = (mirror) => {
        let n = 0;
        for (let i = 0; i < near.length; i++) for (let j = i + 1; j < near.length; j++) {
          const a = termOf(near[i]).x, b = termOf(near[j]).x;
          const dt = mirror ? b - a : a - b, dp = SB.PINS[near[i].pin].x - SB.PINS[near[j].pin].x;
          if (dt * dp < 0) n++;
        }
        return n;
      };
      if (near.length > 1) p.mirror = crossings(true) < crossings(false);
      const use = near.length ? near : ws;
      const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;
      const want = use.length ? mean(use.map((w) => SB.PINS[w.pin].x)) - mean(use.map((w) => SB.termX(p, termOf(w)))) : p.x;
      rows[row].push({ p, w: def.w, want });
    });
    Object.entries(rows).forEach(([row, list]) => {
      const gap = 14, lo = 4, hi = SB.VIEW.w - 4;
      list.sort((a, b) => a.want - b.want);
      let x = lo;
      list.forEach((it) => { it.x = Math.max(it.want, x); x = it.x + it.w + gap; });
      x = hi;
      for (let i = list.length - 1; i >= 0; i--) { const it = list[i]; it.x = Math.min(it.x, x - it.w); x = it.x - gap; }
      list.forEach((it) => { it.p.x = Math.round(Math.max(lo, it.x)); it.p.y = SB.slot(row === 'top' ? 0 : 1, 0).y; });
    });
  };
  SB.pinPos = (pin) => ({ x: SB.PINS[pin].x, y: SB.PINS[pin].y, dir: SB.PINS[pin].side === 'top' ? -1 : 1 });

  SB.drawTour = function (current) {
    const B = SB.BOARD;
    return Object.entries(SB.TOUR).map(([k, t], i) => {
      const [x, y, w, h] = t.r.map((n) => n * (B.k || 1));
      return `<g class="tour-spot${current === k ? ' on' : ''}" data-act="tour" data-k="${k}"><rect x="${B.x + x}" y="${B.y + y}" width="${w}" height="${h}" rx="8"/>` +
        `<circle cx="${B.x + x + 2}" cy="${B.y + y + 2}" r="10"/><text x="${B.x + x + 2}" y="${B.y + y + 6}" text-anchor="middle">${i + 1}</text></g>`;
    }).join('');
  };
})();
