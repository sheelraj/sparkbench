/* Sparkbench — guided missions.
   Each mission lists its parts, the right wiring, and steps. A step is done when check(ctx) is true.
   ctx = { bench, program, got }. "got" holds things seen while the program ran; observe(o) fills it in. */
(function () {
  const SB = (window.SB = window.SB || {});
  const B = (...a) => SB.B(...a);

  const wire = (c, part, term) => SB.pinOf(c.bench, part, term);
  const gnd = (c, part, term) => SB.isGnd(wire(c, part, term));
  const all = (c) => SB.flat(c.program);
  const looped = (c) => SB.flatIn(c.program, 'forever');
  const has = (list, type, test) => list.some((b) => b.type === type && (!test || test(b.f, b)));
  const count = (list, type) => list.filter((b) => b.type === type).length;
  // a knob and a light sensor are read the same way, so either block counts for an analog pin
  const analog = (v, pin) => (v.k === 'knob' || v.k === 'light') && v.pin === pin;
  const usesValue = (b, k) => SB.valuesOf(b).some((v) => v.k === k);
  /* what a part is doing right now while the program runs: a motor's speed, the text on a number display… */
  const view = (o, id) => SB.view(o.bench, o.hw, o.part(id));

  /* Counts real blinks: the light has to stay on, and stay off, long enough to see. */
  function blink(mem, key, on, t) {
    const s = mem[key] || (mem[key] = { on, since: t, good: 0 });
    if (on !== s.on) { if (t - s.since >= 120) s.good++; s.on = on; s.since = t; }
    return Math.floor(s.good / 2);
  }

  const ledWire = (id, name, pin) => [
    { text: `Wire the ${name}’s + leg to pin ${pin}.`, hint: `Click the + leg under the LED, then click pin ${pin.replace(/\D/g, '')} on the board.`, check: (c) => wire(c, id, 'a') === pin },
    { text: `Wire the ${name}’s – leg to GND.`, hint: 'Electricity needs a way back. Any pin marked GND works.', check: (c) => gnd(c, id, 'k') },
  ];
  const powerWires = (id, name) => [
    { text: `Give the ${name} power: VCC leg to 5V, GND leg to GND.`, hint: 'Sensors need electricity to work. Both power pins are on the bottom edge of the board.', check: (c) => SB.is5V(wire(c, id, 'vcc')) && gnd(c, id, 'gnd') },
  ];

  /* ESP32 helpers */
  const is3V3 = (pin) => !!pin && !!SB.BOARDS.esp32.pins[pin] && SB.BOARDS.esp32.pins[pin].net === '3V3';
  const SCREEN_WIRES = [['oled', 'gnd', 'GND1'], ['oled', 'vcc', '3V3a'], ['oled', 'scl', 'GPIO9'], ['oled', 'sda', 'GPIO8']];
  const screenWires = () => [
    { text: 'Give the screen power: VCC leg to 3V3, GND leg to GND.', hint: 'The 3V3 pins are at the right-hand end of the top edge. Any GND pin will do.', check: (c) => is3V3(wire(c, 'oled', 'vcc')) && gnd(c, 'oled', 'gnd') },
    { text: 'Wire SCL to GPIO9 and SDA to GPIO8.', hint: 'These two wires carry the picture. SCL keeps time and SDA carries the data. Both pins are on the top edge.', check: (c) => wire(c, 'oled', 'scl') === 'GPIO9' && wire(c, 'oled', 'sda') === 'GPIO8' },
  ];
  /* is this leg of screen 2 joined to the same leg of screen 1 by a wire between the two parts? */
  const chained = (c, term) => c.bench.wires.some((w) => w.to && [[w, w.to], [w.to, w]].some(([x, y]) => x.part === 'oled2' && x.term === term && y.part === 'oled' && y.term === term));
  /* does the program write on screen k and update that screen afterwards? */
  const onScr = (b, k) => SB.screenNo(b.f.scr) === k;
  const drawnOn = (c, k) => { const A = all(c), i = A.findIndex((b) => (b.type === 'oled_text' || b.type === 'oled_value') && onScr(b, k)); return i >= 0 && A.slice(i + 1).some((b) => b.type === 'oled_show' && onScr(b, k)); };
  /* true when the program draws with the given block and updates the screen afterwards */
  const shownAfter = (c, type) => { const A = all(c), i = A.findIndex((b) => b.type === type); return i >= 0 && A.slice(i + 1).some((b) => b.type === 'oled_show'); };

  SB.MISSIONS = [
    {
      id: 'blink', title: 'Hello, blink',
      story: 'Every maker starts here. A board does nothing until it has power. Then use the tiny light it already has, marked L and wired to pin D13, and make it blink.',
      parts: [], wiring: [],
      steps: [
        { text: 'Drag a “repeat forever” block into your program.', hint: 'It is at the top of the block list. Anything inside it runs again and again.', check: (c) => has(all(c), 'forever') },
        { text: 'Inside it: turn pin D13 ON, wait, turn pin D13 OFF, wait.', hint: 'You need four blocks inside the loop. Without the second wait, the light turns back on too fast to see.', check: (c) => has(looped(c), 'pin_on', (f) => f.pin === 'D13' && f.state === 'on') && has(looped(c), 'pin_on', (f) => f.pin === 'D13' && f.state === 'off') && count(looped(c), 'wait') >= 2 },
        { text: 'Press Run and watch the L light blink three times.', hint: 'The light sits on the board, just under pin 13.', check: (c) => c.got.blink },
      ],
      observe(o) { if (blink(o.mem, 'L', o.hw.level('D13') > 0.5, o.t) >= 3) o.got.blink = true; },
      solution: () => [B('forever', {}, [B('pin_on', { pin: 'D13', state: 'on' }), B('wait', { secs: 0.5 }), B('pin_on', { pin: 'D13', state: 'off' }), B('wait', { secs: 0.5 })])],
    },
    {
      id: 'wire', title: 'Your first wire',
      story: 'Time to plug something in. An LED has two legs. The longer one is +, where electricity goes in. The shorter one is –, which leads out to GND (ground).',
      parts: [{ id: 'led', type: 'led', color: 'red', slot: [0, 2] }],
      wiring: [['led', 'a', 'D8'], ['led', 'k', 'GND1']],
      steps: [
        ...ledWire('led', 'red LED', 'D8'),
        { text: 'Build a blink program for pin D8.', hint: 'Same as mission 1, but change both pin blocks from D13 to D8.', check: (c) => has(looped(c), 'pin_on', (f) => f.pin === 'D8' && f.state === 'on') && has(looped(c), 'pin_on', (f) => f.pin === 'D8' && f.state === 'off') && count(looped(c), 'wait') >= 2 },
        { text: 'Press Run. The red LED should blink three times.', hint: 'Nothing happening? Look at the Output tab. It tells you which wire is wrong.', check: (c) => c.got.blink },
      ],
      observe(o) { if (blink(o.mem, 'led', o.level('led') > 0.5, o.t) >= 3) o.got.blink = true; },
      solution: () => [B('forever', {}, [B('pin_on', { pin: 'D8', state: 'on' }), B('wait', { secs: 0.5 }), B('pin_on', { pin: 'D8', state: 'off' }), B('wait', { secs: 0.5 })])],
    },
    {
      id: 'traffic', title: 'Traffic light',
      story: 'Three LEDs, three pins. Run them in the right order: green, then yellow, then red, with only one lit at a time.',
      parts: [{ id: 'red', type: 'led', color: 'red', slot: [0, 1] }, { id: 'yellow', type: 'led', color: 'yellow', slot: [0, 2] }, { id: 'green', type: 'led', color: 'green', slot: [0, 3] }],
      wiring: [['red', 'a', 'D10'], ['red', 'k', 'GND1'], ['yellow', 'a', 'D9'], ['yellow', 'k', 'GND1'], ['green', 'a', 'D8'], ['green', 'k', 'GND1']],
      steps: [
        { text: 'Wire red to D10, yellow to D9 and green to D8.', hint: 'That is the + leg of each LED. One wire each.', check: (c) => wire(c, 'red', 'a') === 'D10' && wire(c, 'yellow', 'a') === 'D9' && wire(c, 'green', 'a') === 'D8' },
        { text: 'Wire all three – legs to GND.', hint: 'They can all share the same GND pin.', check: (c) => gnd(c, 'red', 'k') && gnd(c, 'yellow', 'k') && gnd(c, 'green', 'k') },
        { text: 'Program the sequence: each light turns on, waits, then turns off.', hint: 'For each colour you need ON, wait, OFF. Put all nine blocks inside a repeat forever.', check: (c) => ['D8', 'D9', 'D10'].every((p) => has(all(c), 'pin_on', (f) => f.pin === p && f.state === 'on') && has(all(c), 'pin_on', (f) => f.pin === p && f.state === 'off')) && count(all(c), 'wait') >= 3 },
        { text: 'Press Run and watch green, yellow, red.', hint: 'Two lights on together? Check you turn each one OFF before the next one comes ON.', check: (c) => c.got.seq },
      ],
      observe(o) {
        const lit = ['green', 'yellow', 'red'].filter((id) => o.level(id) > 0.5);
        if (!o.mem.started) { o.mem.started = true; o.got.overlap = false; }
        if (lit.length > 1) o.got.overlap = true;
        const sole = lit.length === 1 ? lit[0][0] : lit.length ? 'x' : '';
        if (sole && sole !== o.mem.last) { o.mem.seq = (o.mem.seq || '') + sole; o.mem.last = sole; }
        if (/gyr/.test(o.mem.seq || '')) o.got.seq = true;
      },
      solution: () => [B('forever', {}, [
        B('pin_on', { pin: 'D8', state: 'on' }), B('wait', { secs: 1.5 }), B('pin_on', { pin: 'D8', state: 'off' }),
        B('pin_on', { pin: 'D9', state: 'on' }), B('wait', { secs: 0.6 }), B('pin_on', { pin: 'D9', state: 'off' }),
        B('pin_on', { pin: 'D10', state: 'on' }), B('wait', { secs: 1.5 }), B('pin_on', { pin: 'D10', state: 'off' }),
      ])],
    },
    {
      id: 'doorbell', title: 'Doorbell',
      story: 'So far the board only talks. Now it listens. When someone presses the button, ring the buzzer.',
      parts: [{ id: 'buzzer', type: 'buzzer', slot: [0, 2] }, { id: 'btn', type: 'button', slot: [0, 3] }],
      wiring: [['btn', 'p1', 'D2'], ['btn', 'p2', 'GND1'], ['buzzer', 'pos', 'D6'], ['buzzer', 'neg', 'GND1']],
      steps: [
        { text: 'Wire the button: one leg to D2, the other leg to GND.', hint: 'Pressing the button joins its two legs, so pin D2 gets connected to GND. That is how the board notices.', check: (c) => (wire(c, 'btn', 'p1') === 'D2' && gnd(c, 'btn', 'p2')) || (wire(c, 'btn', 'p2') === 'D2' && gnd(c, 'btn', 'p1')) },
        { text: 'Wire the buzzer: + to D6, – to GND.', hint: 'Just like an LED.', check: (c) => wire(c, 'buzzer', 'pos') === 'D6' && gnd(c, 'buzzer', 'neg') },
        { text: 'Program it: forever, if the button on D2 is pressed, play a note on D6. Else, stop the sound.', hint: 'Use the “if … else” block. Put “play note” in the top gap and “stop sound” in the else gap.', check: (c) => has(looped(c), 'if', (f) => f.cond.k === 'button' && f.cond.pin === 'D2') && has(all(c), 'tone', (f) => f.pin === 'D6') && has(all(c), 'tone_off', (f) => f.pin === 'D6') },
        { text: 'Press Run, then hold the red button and let go.', hint: 'The buzzer should sound only while you hold the button down.', check: (c) => c.got.ring && c.got.quiet },
      ],
      observe(o) {
        const down = o.part('btn').input.pressed, f = o.freq('buzzer');
        if (down && f > 0) o.got.ring = true;
        if (!down && f === 0 && o.got.ring) o.got.quiet = true;
      },
      solution: () => [B('forever', {}, [B('if', { cond: { k: 'button', pin: 'D2' } }, [B('tone', { note: 'E4', pin: 'D6' })], [B('tone_off', { pin: 'D6' })])])],
    },
    {
      id: 'dimmer', title: 'Dimmer knob',
      story: 'ON and OFF are not the only choices. A knob gives a number from 0 to 100, and an LED can glow at any brightness in between.',
      parts: [{ id: 'led', type: 'led', color: 'blue', slot: [0, 2] }, { id: 'knob', type: 'knob', slot: [1, 2] }],
      wiring: [['led', 'a', 'D9'], ['led', 'k', 'GND1'], ['knob', 'vcc', '5V'], ['knob', 'out', 'A0'], ['knob', 'gnd', 'GND2']],
      steps: [
        ...ledWire('led', 'blue LED', 'D9'),
        ...powerWires('knob', 'knob'),
        { text: 'Wire the knob’s OUT leg to analog pin A0.', hint: 'Analog pins measure how much. They are on the bottom edge, marked A0 to A5.', check: (c) => wire(c, 'knob', 'out') === 'A0' },
        { text: 'Program it: forever, set pin D9 brightness to the knob on A0.', hint: 'Drag in “set brightness”. In its value box, change “number” to “knob on”.', check: (c) => has(looped(c), 'brightness', (f) => f.pin === 'D9' && analog(f.value, 'A0')) },
        { text: 'Press Run and slide the knob all the way down, then all the way up.', hint: 'Drag the slider under the knob. The LED should fade with it.', check: (c) => c.got.low && c.got.high },
      ],
      observe(o) {
        const k = o.part('knob').input.value, l = o.level('led');
        if (k <= 15 && l <= 0.2) o.got.low = true;
        if (k >= 85 && l >= 0.8) o.got.high = true;
      },
      solution: () => [B('forever', {}, [B('brightness', { pin: 'D9', value: { k: 'knob', pin: 'A0' } })])],
    },
    {
      id: 'night', title: 'Night light',
      story: 'Now the board decides for itself. Build a light that switches on when the room gets dark.',
      parts: [{ id: 'led', type: 'led', color: 'yellow', slot: [0, 2] }, { id: 'light', type: 'light', slot: [1, 2] }],
      wiring: [['led', 'a', 'D9'], ['led', 'k', 'GND1'], ['light', 'vcc', '5V'], ['light', 'out', 'A1'], ['light', 'gnd', 'GND2']],
      steps: [
        ...ledWire('led', 'yellow LED', 'D9'),
        ...powerWires('light', 'light sensor'),
        { text: 'Wire the light sensor’s OUT leg to A1.', hint: 'Careful: this mission uses A1, not A0.', check: (c) => wire(c, 'light', 'out') === 'A1' },
        { text: 'Program it: forever, if light on A1 < 40, turn D9 ON. Else turn D9 OFF.', hint: 'In the “if” block, change the question to “compare”. Then set the left side to “light on” A1 and the right side to 40.', check: (c) => has(looped(c), 'if', (f, b) => f.cond.k === 'cmp' && SB.valuesOf(b).some((v) => analog(v, 'A1'))) && has(all(c), 'pin_on', (f) => f.pin === 'D9' && f.state === 'on') && has(all(c), 'pin_on', (f) => f.pin === 'D9' && f.state === 'off') },
        { text: 'Press Run. Slide the sensor to dark, then to bright.', hint: 'The LED should be on in the dark and off in the light.', check: (c) => c.got.dark && c.got.bright },
      ],
      observe(o) {
        const v = o.part('light').input.value, l = o.level('led');
        if (v <= 20 && l > 0.5) o.got.dark = true;
        if (v >= 80 && l < 0.1) o.got.bright = true;
      },
      solution: () => [B('forever', {}, [B('if', { cond: { k: 'cmp', a: { k: 'light', pin: 'A1' }, op: '<', b: { k: 'num', v: 40 } } }, [B('pin_on', { pin: 'D9', state: 'on' })], [B('pin_on', { pin: 'D9', state: 'off' })])])],
    },
    {
      id: 'parking', title: 'Parking sensor',
      story: 'Cars beep when they get close to a wall. The distance sensor sends out a sound too high to hear and times the echo.',
      parts: [{ id: 'buzzer', type: 'buzzer', slot: [0, 3] }, { id: 'dist', type: 'dist', slot: [1, 1] }],
      wiring: [['buzzer', 'pos', 'D6'], ['buzzer', 'neg', 'GND1'], ['dist', 'vcc', '5V'], ['dist', 'trig', 'D9'], ['dist', 'echo', 'D10'], ['dist', 'gnd', 'GND2']],
      steps: [
        { text: 'Wire the buzzer: + to D6, – to GND.', hint: 'Same as the doorbell.', check: (c) => wire(c, 'buzzer', 'pos') === 'D6' && gnd(c, 'buzzer', 'neg') },
        ...powerWires('dist', 'distance sensor'),
        { text: 'Wire TRIG to D9 and ECHO to D10.', hint: 'TRIG sends the ping. ECHO hears it come back.', check: (c) => wire(c, 'dist', 'trig') === 'D9' && wire(c, 'dist', 'echo') === 'D10' },
        { text: 'Program it: forever, print the distance. If distance < 20, play a note on D6, else stop the sound. Then wait 0.2 seconds.', hint: 'Use “print a value” and pick “distance (cm)”. The short wait stops the Output tab from flooding.', check: (c) => has(looped(c), 'if', (f, b) => f.cond.k === 'cmp' && usesValue(b, 'dist')) && has(all(c), 'tone', (f) => f.pin === 'D6') && has(all(c), 'tone_off') && has(all(c), 'print_val', (f) => f.value.k === 'dist') },
        { text: 'Press Run. Slide the distance close (under 15 cm), then far (over 40 cm).', hint: 'Open the Output tab to watch the numbers change.', check: (c) => c.got.near && c.got.far && c.got.printed },
      ],
      observe(o) {
        const d = o.part('dist').input.value, f = o.freq('buzzer');
        if (d <= 15 && f > 0) o.got.near = true;
        if (d >= 40 && f === 0 && o.got.near) o.got.far = true;
        if (o.hw.printed > 0) o.got.printed = true;
      },
      solution: () => {
        const d = { k: 'dist', trig: 'D9', echo: 'D10' };
        return [B('forever', {}, [B('print_val', { value: d }), B('if', { cond: { k: 'cmp', a: d, op: '<', b: { k: 'num', v: 20 } } }, [B('tone', { note: 'A4', pin: 'D6' })], [B('tone_off', { pin: 'D6' })]), B('wait', { secs: 0.2 })])];
      },
    },
    {
      id: 'gate', title: 'Robot gate',
      story: 'This mission makes something move. When the motion sensor sees someone, a servo lifts the gate, then lowers it again.',
      parts: [{ id: 'servo', type: 'servo', slot: [0, 2] }, { id: 'motion', type: 'motion', slot: [1, 3] }],
      wiring: [['servo', 'sig', 'D5'], ['servo', 'vcc', '5V'], ['servo', 'gnd', 'GND1'], ['motion', 'vcc', '5V'], ['motion', 'out', 'D3'], ['motion', 'gnd', 'GND2']],
      steps: [
        ...powerWires('servo', 'servo'),
        { text: 'Wire the servo’s SIG leg to D5.', hint: 'SIG is the signal wire. It tells the servo which angle to turn to.', check: (c) => wire(c, 'servo', 'sig') === 'D5' },
        ...powerWires('motion', 'motion sensor'),
        { text: 'Wire the motion sensor’s OUT leg to D3.', hint: 'Two parts can share the 5V pin. On a real board you would use a breadboard for that.', check: (c) => wire(c, 'motion', 'out') === 'D3' },
        { text: 'Program it: forever, if motion is seen on D3, move the servo on D5 to 90. Else move it to 0.', hint: 'Change the question in the “if” block to “motion seen on”. You need two “move servo” blocks.', check: (c) => has(looped(c), 'if', (f) => f.cond.k === 'motion' && f.cond.pin === 'D3') && count(all(c).filter((b) => b.f.pin === 'D5'), 'servo') >= 2 },
        { text: 'Press Run. Hold the white dome to wave at the sensor, then let go.', hint: 'The servo arm should swing up to 90° and back down to 0°.', check: (c) => c.got.open && c.got.closed },
      ],
      observe(o) {
        const m = o.part('motion').input.pressed, a = o.angle('servo');
        if (m && a != null && a >= 80) o.got.open = true;
        if (!m && a != null && a <= 10 && o.got.open) o.got.closed = true;
      },
      solution: () => [B('forever', {}, [B('if', { cond: { k: 'motion', pin: 'D3' } }, [B('servo', { pin: 'D5', value: { k: 'num', v: 90 } })], [B('servo', { pin: 'D5', value: { k: 'num', v: 0 } })])])],
    },
    /* ================= ESP32-S3 missions ================= */
    {
      id: 'e_light', board: 'esp32', title: 'Meet the ESP32',
      story: 'This board is small but mighty: Wi-Fi, Bluetooth, and one tiny built-in light that can glow any colour. Make it change colour.',
      parts: [], wiring: [],
      steps: [
        { text: 'Program it: repeat forever, set the built-in light to one colour, wait, set it to a different colour, wait.', hint: 'The “set built-in light” block is under Lights. Use it twice, with a wait after each one.', check: (c) => new Set(looped(c).filter((b) => b.type === 'rgb').map((b) => b.f.color)).size >= 2 && count(looped(c), 'wait') >= 2 },
        { text: 'Press Run and watch the RGB light change colour.', hint: 'The light is on the board, near the BOOT and RST buttons.', check: (c) => c.got.two },
      ],
      observe(o) {
        const c = o.hw.rgb && o.hw.rgb.some((v) => v > 0) ? o.hw.rgb.join() : '';
        if (c) { o.mem.seen = o.mem.seen || {}; o.mem.seen[c] = true; }
        if (Object.keys(o.mem.seen || {}).length >= 2) o.got.two = true;
      },
      solution: () => [B('forever', {}, [B('rgb', { color: 'red' }), B('wait', { secs: 0.5 }), B('rgb', { color: 'blue' }), B('wait', { secs: 0.5 })])],
    },
    {
      id: 'e_blink', board: 'esp32', title: 'Pins by number',
      story: 'On an ESP32 the pins are called GPIO and each has a number. They work at 3.3 volts, which is plenty for an LED.',
      parts: [{ id: 'led', type: 'led', color: 'green', slot: [0, 3] }],
      wiring: [['led', 'a', 'GPIO4'], ['led', 'k', 'GND1']],
      steps: [
        ...ledWire('led', 'green LED', 'GPIO4'),
        { text: 'Build a blink program for pin GPIO4.', hint: 'Repeat forever: turn pin GPIO4 ON, wait, turn pin GPIO4 OFF, wait.', check: (c) => has(looped(c), 'pin_on', (f) => f.pin === 'GPIO4' && f.state === 'on') && has(looped(c), 'pin_on', (f) => f.pin === 'GPIO4' && f.state === 'off') && count(looped(c), 'wait') >= 2 },
        { text: 'Press Run. The green LED should blink three times.', hint: 'Nothing happening? Look at the Output tab. It tells you which wire is wrong.', check: (c) => c.got.blink },
      ],
      observe(o) { if (blink(o.mem, 'led', o.level('led') > 0.5, o.t) >= 3) o.got.blink = true; },
      solution: () => [B('forever', {}, [B('pin_on', { pin: 'GPIO4', state: 'on' }), B('wait', { secs: 0.5 }), B('pin_on', { pin: 'GPIO4', state: 'off' }), B('wait', { secs: 0.5 })])],
    },
    {
      id: 'e_hello', board: 'esp32', title: 'Hello, screen',
      story: 'An OLED screen is a grid of 128 by 64 tiny lights. It needs just four wires: two for power and two for talking to the board.',
      parts: [{ id: 'oled', type: 'oled', slot: [0, 2] }],
      wiring: SCREEN_WIRES,
      steps: [
        ...screenWires(),
        { text: 'Program it: clear the screen, write your name, then update the screen.', hint: 'Three blocks from the Screen group, in that order. “Update the screen” goes last: your drawing stays hidden until then.', check: (c) => shownAfter(c, 'oled_text') },
        { text: 'Press Run and read your words on the screen.', hint: 'Blank screen? Check the Output tab, and make sure “update the screen” comes after “write”.', check: (c) => c.got.words },
      ],
      observe(o) { if (o.screenOn('oled') && o.hw.oled.shownWords.join('').trim() && o.hw.oled.litCount() > 0) o.got.words = true; },
      solution: () => [B('oled_clear'), B('oled_text', { text: 'Hello!', x: 0, y: 0 }), B('oled_text', { text: 'I am an ESP32', x: 0, y: 16 }), B('oled_show')],
    },
    {
      id: 'e_count', board: 'esp32', title: 'Counter',
      story: 'Screens are best when they change. Keep a number in a variable, show it, add one, and do it again.',
      parts: [{ id: 'oled', type: 'oled', slot: [0, 2] }],
      wiring: SCREEN_WIRES,
      steps: [
        ...screenWires(),
        { text: 'Program it: repeat forever, clear the screen, write the value of count, update the screen, change count by 1, wait 1 second.', hint: 'Use “write a value” and leave it on the variable count. Clearing first wipes the old number so they do not pile up.', check: (c) => has(looped(c), 'oled_value', (f) => f.value.k === 'var') && has(looped(c), 'oled_show') && has(looped(c), 'change_var') && has(looped(c), 'oled_clear') },
        { text: 'Press Run and watch it count up to 3.', hint: 'Each second the number on the screen should go up by one.', check: (c) => c.got.counted },
      ],
      observe(o) {
        if (!o.screenOn('oled')) return;
        // any number on the screen counts, so a label such as "Score" next to it is fine
        o.hw.oled.shownWords.filter((t) => /^-?\d+(\.\d+)?$/.test(t.trim())).forEach((t) => { o.mem.nums = o.mem.nums || {}; o.mem.nums[t.trim()] = true; });
        if (Object.keys(o.mem.nums || {}).length >= 3) o.got.counted = true;
      },
      solution: () => [B('forever', {}, [B('oled_clear'), B('oled_value', { value: { k: 'var', name: 'count' }, x: 0, y: 16 }), B('oled_show'), B('change_var', { name: 'count', by: 1 }), B('wait', { secs: 1 })])],
    },
    {
      id: 'e_meter', board: 'esp32', title: 'Knob meter',
      story: 'Turn a reading into a picture. A knob gives a number from 0 to 100; draw it as a bar that grows and shrinks.',
      parts: [{ id: 'oled', type: 'oled', slot: [0, 2] }, { id: 'knob', type: 'knob', slot: [1, 3] }],
      wiring: [...SCREEN_WIRES, ['knob', 'vcc', '3V3b'], ['knob', 'out', 'GPIO1'], ['knob', 'gnd', 'GND4']],
      steps: [
        ...screenWires(),
        { text: 'Give the knob power: VCC leg to 3V3, GND leg to GND.', hint: 'Use 3V3, not 5V. An ESP32 pin can be damaged by more than 3.3 volts, and the knob passes on whatever it is given.', check: (c) => is3V3(wire(c, 'knob', 'vcc')) && gnd(c, 'knob', 'gnd') },
        { text: 'Wire the knob’s OUT leg to GPIO1.', hint: 'Only GPIO1 to GPIO10 can measure how much. GPIO1 is on the bottom edge.', check: (c) => wire(c, 'knob', 'out') === 'GPIO1' },
        { text: 'Program it: repeat forever, clear the screen, draw a bar whose length is the knob on GPIO1, update the screen, wait 0.1 seconds.', hint: 'The “draw a bar” block already has “knob on” in its length box. Check the pin says GPIO1.', check: (c) => has(looped(c), 'oled_bar', (f) => analog(f.value, 'GPIO1')) && has(looped(c), 'oled_show') && has(looped(c), 'oled_clear') },
        { text: 'Press Run. Slide the knob all the way down, then all the way up.', hint: 'The bar should shrink to almost nothing and grow to fill the screen.', check: (c) => c.got.low && c.got.high },
      ],
      observe(o) {
        if (!o.screenOn('oled')) return;
        const k = o.part('knob').input.value, lit = o.hw.oled.litCount();
        if (k <= 15 && lit < 350 && o.hw.oled.shows > 0) o.got.low = true;
        if (k >= 85 && lit > 700) o.got.high = true;
      },
      solution: () => [B('forever', {}, [B('oled_clear'), B('oled_text', { text: 'Knob', x: 0, y: 0 }), B('oled_bar', { y: 24, value: { k: 'knob', pin: 'GPIO1' } }), B('oled_show'), B('wait', { secs: 0.1 })])],
    },
    {
      id: 'e_daynight', board: 'esp32', title: 'Day or night',
      story: 'Put it all together: a sensor, a decision, a screen and the built-in light. Make the board announce whether it is day or night.',
      parts: [{ id: 'oled', type: 'oled', slot: [0, 2] }, { id: 'light', type: 'light', slot: [1, 3] }],
      wiring: [...SCREEN_WIRES, ['light', 'vcc', '3V3b'], ['light', 'out', 'GPIO2'], ['light', 'gnd', 'GND4']],
      steps: [
        ...screenWires(),
        { text: 'Give the light sensor power: VCC leg to 3V3, GND leg to GND.', hint: 'Use 3V3, not 5V, just like the knob.', check: (c) => is3V3(wire(c, 'light', 'vcc')) && gnd(c, 'light', 'gnd') },
        { text: 'Wire the light sensor’s OUT leg to GPIO2.', hint: 'GPIO2 is on the bottom edge, next to GPIO1.', check: (c) => wire(c, 'light', 'out') === 'GPIO2' },
        { text: 'Program it: repeat forever, clear the screen. If light on GPIO2 < 40, write NIGHT, else write DAY. Then update the screen and wait 0.2 seconds.', hint: 'In the “if” block, change the question to “compare” and set the left side to “light on” GPIO2. Put one “write” block in each gap. You can also set the built-in light to a different colour in each.', check: (c) => has(looped(c), 'if', (f, b) => f.cond.k === 'cmp' && SB.valuesOf(b).some((v) => analog(v, 'GPIO2'))) && count(all(c), 'oled_text') >= 2 && has(looped(c), 'oled_show') },
        { text: 'Press Run. Slide the sensor to dark, then to bright.', hint: 'The words on the screen should change when the light does.', check: (c) => c.got.dark && c.got.bright },
      ],
      observe(o) {
        if (!o.screenOn('oled')) return;
        const v = o.part('light').input.value, t = o.hw.oled.shownWords.join(' ').trim();
        if (!t) return;
        if (v <= 20) o.mem.darkText = t;
        if (v >= 80) o.mem.brightText = t;
        if (o.mem.darkText && o.mem.brightText && o.mem.darkText !== o.mem.brightText) { o.got.dark = true; o.got.bright = true; }
      },
      solution: () => [B('forever', {}, [B('oled_clear'), B('if', { cond: { k: 'cmp', a: { k: 'light', pin: 'GPIO2' }, op: '<', b: { k: 'num', v: 40 } } }, [B('oled_text', { text: 'NIGHT', x: 40, y: 24 }), B('rgb', { color: 'blue' })], [B('oled_text', { text: 'DAY', x: 48, y: 24 }), B('rgb', { color: 'yellow' })]), B('oled_show'), B('wait', { secs: 0.2 })])],
    },
    {
      id: 'e_twin', board: 'esp32', title: 'Two screens, one chain',
      story: 'Advanced. SCL and SDA are a shared road called a bus. Many parts can sit along it, one after another, because each has its own address. Screen 1 answers to 0x3C and screen 2 to 0x3D. Chain the second screen from the first, then send each one its own words.',
      parts: [{ id: 'oled', type: 'oled', slot: [0, 0] }, { id: 'oled2', type: 'oled', slot: [0, 2], n: 2 }],
      wiring: [...SCREEN_WIRES, ['oled2', 'gnd', ['oled', 'gnd']], ['oled2', 'vcc', ['oled', 'vcc']], ['oled2', 'scl', ['oled', 'scl']], ['oled2', 'sda', ['oled', 'sda']]],
      steps: [
        ...screenWires().map((st, i) => Object.assign(st, { text: i ? 'Screen 1: wire SCL to GPIO9 and SDA to GPIO8.' : 'Screen 1: give it power. VCC leg to 3V3, GND leg to GND.' })),
        { text: 'Chain the power: wire screen 2’s VCC leg to screen 1’s VCC leg, and its GND leg to screen 1’s GND leg.', hint: 'Click a leg on screen 2, then the leg with the same name on screen 1. The electricity passes along from one screen to the next, so screen 2 needs no wires of its own to the board.', check: (c) => chained(c, 'vcc') && chained(c, 'gnd') && is3V3(wire(c, 'oled2', 'vcc')) && gnd(c, 'oled2', 'gnd') },
        { text: 'Chain the bus: wire screen 2’s SCL leg to screen 1’s SCL leg, and SDA leg to SDA leg.', hint: 'Both screens now listen on the same two wires. The board says an address first, and only the screen with that address answers.', check: (c) => chained(c, 'scl') && chained(c, 'sda') && wire(c, 'oled2', 'scl') === 'GPIO9' && wire(c, 'oled2', 'sda') === 'GPIO8' },
        { text: 'Program it: write some words on screen 1 and update screen 1. Then write different words on screen 2 and update screen 2.', hint: 'Each Screen block now ends with “on screen 1”. Change it to “on screen 2” for the second screen. Each screen needs its own “update the screen”.', check: (c) => [1, 2].every((k) => drawnOn(c, k)) },
        { text: 'Press Run. Each screen should show its own words.', hint: 'If a screen stays dark, check its four wires and that its “update the screen” block is set to the right screen.', check: (c) => c.got.twin },
      ],
      observe(o) {
        if (!o.screenOn('oled') || !o.screenOn('oled2')) return;
        const a = o.hw.oleds[1].shownWords.join(' ').trim(), b = o.hw.oleds[2].shownWords.join(' ').trim();
        if (a && b && a !== b) o.got.twin = true;
      },
      solution: () => [B('oled_clear'), B('oled_text', { text: 'I am screen 1', x: 0, y: 24 }), B('oled_show'), B('oled_clear', { scr: '2' }), B('oled_text', { text: 'I am screen 2', x: 0, y: 24, scr: '2' }), B('oled_show', { scr: '2' })],
    },
    /* ================= Missions added after the first 15 =================
       A new mission always goes at the END of this list, whatever its board. A save remembers a mission by its
       place here, so adding one in the middle would send returning learners to the wrong mission. The app shows
       and plays missions board by board (see playOrder in app.js), so each one still lands with its own board. */
    {
      id: 'mood', title: 'Colour mixer',
      story: 'An RGB LED is three tiny lights in one lens: red, green and blue. Switch on two at once and your eye sees a new colour. Every screen you have ever looked at makes its colours this way.',
      parts: [{ id: 'rgb', type: 'rgbled', slot: [0, 2] }],
      wiring: [['rgb', 'gnd', 'GND1'], ['rgb', 'r', 'D9'], ['rgb', 'g', 'D10'], ['rgb', 'b', 'D11']],
      steps: [
        { text: 'Wire the RGB LED’s – leg to GND.', hint: 'It is the longest leg. All three colours share it as their way back.', check: (c) => gnd(c, 'rgb', 'gnd') },
        { text: 'Wire R to D9, G to D10 and B to D11.', hint: 'Each colour gets a pin of its own, so the board can switch them one at a time.', check: (c) => wire(c, 'rgb', 'r') === 'D9' && wire(c, 'rgb', 'g') === 'D10' && wire(c, 'rgb', 'b') === 'D11' },
        { text: 'Program it: repeat forever. Turn D9 and D10 ON to make yellow, and wait. Then turn D10 OFF and D11 ON to make purple, and wait. Last, turn D9 and D11 OFF.', hint: 'Red and green together look yellow. Red and blue together look purple. That is eight blocks inside the loop: six “turn pin” blocks and two waits.', check: (c) => !moodNeed(c) },
        { text: 'Press Run and watch for two different mixed colours.', hint: 'Only ever white? Then a colour is not being turned OFF before the next mix.', check: (c) => c.got.mixes },
      ],
      observe(o) {
        // a mix is two or three colours lit together, for long enough to see
        const v = view(o, 'rgb'), mix = ['r', 'g', 'b'].filter((k) => v[k] > 0.5).join('');
        const s = o.mem.mix || (o.mem.mix = { now: mix, since: o.t, seen: {} });
        if (mix !== s.now) { s.now = mix; s.since = o.t; } else if (mix.length >= 2 && o.t - s.since >= 120) s.seen[mix] = true;
        if (Object.keys(s.seen).length >= 2) o.got.mixes = true;
      },
      solution: () => [B('forever', {}, [
        B('pin_on', { pin: 'D9', state: 'on' }), B('pin_on', { pin: 'D10', state: 'on' }), B('wait', { secs: 1 }),
        B('pin_on', { pin: 'D10', state: 'off' }), B('pin_on', { pin: 'D11', state: 'on' }), B('wait', { secs: 1 }),
        B('pin_on', { pin: 'D9', state: 'off' }), B('pin_on', { pin: 'D11', state: 'off' }),
      ])],
    },
    {
      id: 'thermo', title: 'Thermometer',
      story: 'Time to measure the real world. This sensor feels how warm the air is, and a number display shows the reading. A measurement is only useful once somebody can see it.',
      parts: [{ id: 'dht', type: 'dht', slot: [0, 1] }, { id: 'disp', type: 'seg', slot: [0, 3] }],
      wiring: [['dht', 'vcc', '5V'], ['dht', 'data', 'D4'], ['dht', 'gnd', 'GND1'], ['disp', 'clk', 'D7'], ['disp', 'dio', 'D12'], ['disp', 'vcc', '5V'], ['disp', 'gnd', 'GND1']],
      steps: [
        ...powerWires('dht', 'temperature sensor'),
        { text: 'Wire the sensor’s DATA leg to D4.', hint: 'Both of its readings, temperature and humidity, travel down this one wire.', check: (c) => wire(c, 'dht', 'data') === 'D4' },
        { text: 'Give the number display power: VCC leg to 5V, GND leg to GND.', hint: 'It can share the 5V pin with the sensor. Any GND pin will do.', check: (c) => SB.is5V(wire(c, 'disp', 'vcc')) && gnd(c, 'disp', 'gnd') },
        { text: 'Wire the display’s CLK leg to D7 and its DIO leg to D12.', hint: 'CLK keeps the board and the display in step. DIO carries the number.', check: (c) => wire(c, 'disp', 'clk') === 'D7' && wire(c, 'disp', 'dio') === 'D12' },
        { text: 'Program it: repeat forever, show the temperature on D4 on the display, then wait 2 seconds.', hint: 'Drag in “show a number” from the Number display group. In its value box choose “temperature (°C) on” and check the pin says D4. A real sensor needs about 2 seconds between readings.', check: (c) => !thermoNeed(c) },
        { text: 'Press Run. Slide the temperature down to 5° or less, then up to 35° or more.', hint: 'The slider marked °C sets the temperature. The display catches up within two seconds.', check: (c) => c.got.cold && c.got.hot },
      ],
      observe(o) {
        const t = Math.round(o.part('dht').input.temp), d = view(o, 'disp');
        if (!d.on || !d.text.trim() || Number(d.text) !== t) return; // the display has to show what the sensor reads
        if (t <= 5) o.got.cold = true;
        if (t >= 35) o.got.hot = true;
      },
      solution: () => [B('forever', {}, [B('seg_number', { value: { k: 'temp', pin: 'D4' }, clk: 'D7', dio: 'D12' }), B('wait', { secs: 2 })])],
    },
    {
      id: 'fan', title: 'Cooling fan',
      story: 'A reading can do more than show a number. It can make a decision. Build a fan that starts by itself when the air gets hot, and stops again when it cools down.',
      parts: [{ id: 'dht', type: 'dht', slot: [0, 1] }, { id: 'motor', type: 'motor', slot: [0, 3] }],
      wiring: [['dht', 'vcc', '5V'], ['dht', 'data', 'D4'], ['dht', 'gnd', 'GND1'], ['motor', 'vcc', '5V'], ['motor', 'gnd', 'GND1'], ['motor', 'in1', 'D10'], ['motor', 'in2', 'D11']],
      steps: [
        ...powerWires('dht', 'temperature sensor'),
        { text: 'Wire the sensor’s DATA leg to D4.', hint: 'Just like the thermometer.', check: (c) => wire(c, 'dht', 'data') === 'D4' },
        { text: 'Give the motor driver power: VCC leg to 5V, GND leg to GND.', hint: 'The small red board is the driver. A board pin is too weak to turn a motor, so the driver does the heavy lifting.', check: (c) => SB.is5V(wire(c, 'motor', 'vcc')) && gnd(c, 'motor', 'gnd') },
        { text: 'Wire the driver’s A leg to D10 and its B leg to D11.', hint: 'A on and B off spins the wheel forward. The other way round spins it backward.', check: (c) => wire(c, 'motor', 'in1') === 'D10' && wire(c, 'motor', 'in2') === 'D11' },
        { text: 'Program it: repeat forever. If the temperature on D4 > 28, spin the motor forward. Else, stop the motor.', hint: 'In the “if” block choose “compare”. Put “temperature (°C) on” D4 on the left, > in the middle and 28 on the right. “spin motor” and “stop motor” are in the Movement group.', check: (c) => !fanNeed(c) },
        { text: 'Press Run. Slide the temperature up to 35° or more, then down to 20° or less.', hint: 'The wheel should spin while it is hot and stop once it cools down.', check: (c) => c.got.hot && c.got.cool },
      ],
      observe(o) {
        const t = o.part('dht').input.temp, speed = Math.abs(view(o, 'motor').speed || 0);
        if (t >= 35 && speed > 0.2) o.got.hot = true;
        if (t <= 20 && speed < 0.02 && o.got.hot) o.got.cool = true;
      },
      solution: () => [B('forever', {}, [B('if', { cond: { k: 'cmp', a: { k: 'temp', pin: 'D4' }, op: '>', b: { k: 'num', v: 28 } } }, [B('motor', { a: 'D10', b: 'D11', dir: 'forward', value: { k: 'num', v: 80 } })], [B('motor_stop', { a: 'D10', b: 'D11' })])])],
    },
    {
      id: 'e_stick', board: 'esp32', title: 'Stick signals',
      story: 'A joystick is two knobs and a button in one. Tilt it and the X leg sends a number from 0 to 100, with 50 in the middle. Push it down and the SW leg works like a button. Use both to choose the colour of the built-in light.',
      parts: [{ id: 'joy', type: 'joystick', slot: [0, 2] }],
      wiring: [['joy', 'gnd', 'GND1'], ['joy', 'vcc', '3V3b'], ['joy', 'vrx', 'GPIO1'], ['joy', 'sw', 'GPIO15']],
      steps: [
        { text: 'Give the joystick power: VCC leg to 3V3, GND leg to GND.', hint: 'Use 3V3, not 5V. The joystick passes on whatever it is given, and an ESP32 pin can be damaged by more than 3.3 volts.', check: (c) => is3V3(wire(c, 'joy', 'vcc')) && gnd(c, 'joy', 'gnd') },
        { text: 'Wire the X leg to GPIO1 and the SW leg to GPIO15.', hint: 'X is the left-right reading, so it needs a pin that can measure how much: GPIO1 to GPIO10. SW is a button, so any pin with a bright number will do.', check: (c) => wire(c, 'joy', 'vrx') === 'GPIO1' && wire(c, 'joy', 'sw') === 'GPIO15' },
        { text: 'Program it: repeat forever. If the button on GPIO15 is pressed, set the built-in light to white. Else, if joystick on GPIO1 > 60, set it to red, else set it to blue.', hint: 'You need two “if … else” blocks, the second one inside the else gap of the first. For the second, choose “compare” with “joystick on” GPIO1 on the left.', check: (c) => !stickNeed(c) },
        { text: 'Press Run. Push the stick to the right, let it go, then press it down.', hint: 'Drag the stick with your pointer. The “press” button beside it pushes the stick down.', check: (c) => c.got.three },
      ],
      observe(o) {
        const j = o.part('joy').input, colour = o.hw.rgb && o.hw.rgb.some((v) => v > 0) ? o.hw.rgb.join() : '';
        if (!colour) return;
        const s = o.mem.stick || (o.mem.stick = {});
        if (j.pressed) s.press = colour; else if (j.x >= 80) s.right = colour; else if (j.x <= 60) s.rest = colour;
        if (new Set([s.press, s.right, s.rest].filter(Boolean)).size === 3) o.got.three = true;
      },
      solution: () => [B('forever', {}, [B('if', { cond: { k: 'button', pin: 'GPIO15' } }, [B('rgb', { color: 'white' })], [
        B('if', { cond: { k: 'cmp', a: { k: 'joy', pin: 'GPIO1' }, op: '>', b: { k: 'num', v: 60 } } }, [B('rgb', { color: 'red' })], [B('rgb', { color: 'blue' })]),
      ])])],
    },
  ];

  /* ---- "Still needed" messages: what an unticked coding step is missing, in plain words ---- */
  const onOff = (list, pin, state) => has(list, 'pin_on', (f) => f.pin === pin && f.state === state);
  function blinkNeed(c, pin) {
    const A = all(c), L = looped(c);
    if (!has(A, 'forever')) return 'Add a “repeat forever” block and put your blocks inside it.';
    for (const state of ['on', 'off']) {
      const S = state.toUpperCase();
      if (onOff(L, pin, state)) continue;
      if (onOff(A, pin, state)) return `Your “turn pin ${pin} ${S}” block is outside the loop. Drag it inside “repeat forever”.`;
      return has(A, 'pin_on', (f) => f.pin !== pin) && !has(A, 'pin_on', (f) => f.pin === pin)
        ? `Your pin blocks use a different pin. Change them to ${pin}.`
        : `Pin ${pin} is never turned ${S}.`;
    }
    const n = count(L, 'wait');
    if (n < 2) return `You need two “wait” blocks inside the loop, one after ON and one after OFF. You have ${n}.`;
    return null;
  }
  /* test(f, b) says whether an "if" block asks the right question; ask describes that question */
  function ifNeed(c, test, ask) {
    const A = all(c);
    if (!has(A, 'if')) return 'Add an “if … else” block.';
    if (!has(A, 'if', test)) return `Set the question in the “if” block to ${ask}.`;
    if (!has(looped(c), 'if', test)) return 'Put the “if … else” block inside “repeat forever” so the board keeps checking.';
    return null;
  }
  const NEED = {
    blink: { 1: (c) => blinkNeed(c, 'D13') },
    wire: { 2: (c) => blinkNeed(c, 'D8') },
    traffic: {
      2: (c) => {
        const A = all(c);
        for (const [pin, name] of [['D8', 'green'], ['D9', 'yellow'], ['D10', 'red']]) {
          if (!onOff(A, pin, 'on')) return `The ${name} light (pin ${pin}) is never turned ON.`;
          if (!onOff(A, pin, 'off')) return `The ${name} light (pin ${pin}) is never turned OFF. Add “turn pin ${pin} OFF” after its wait.`;
        }
        const n = count(A, 'wait');
        return n < 3 ? `Each light needs a “wait” while it is on, so three in total. You have ${n}.` : null;
      },
      3: (c) => (c.got.overlap ? 'Last run, more than one light was on at the same time. Turn each light OFF before the next one comes ON.' : null),
    },
    doorbell: {
      2: (c) => ifNeed(c, (f) => f.cond.k === 'button' && f.cond.pin === 'D2', '“button pressed on” D2')
        || (!has(all(c), 'tone', (f) => f.pin === 'D6') ? 'Add “play note … on pin D6” in the top gap of the “if” block.' : null)
        || (!has(all(c), 'tone_off', (f) => f.pin === 'D6') ? 'Add “stop sound on pin D6” in the else gap.' : null),
    },
    dimmer: {
      4: (c) => {
        const A = all(c), ok = (f) => f.pin === 'D9' && analog(f.value, 'A0');
        if (!has(A, 'brightness')) return 'Add a “set brightness” block.';
        if (!has(A, 'brightness', (f) => f.pin === 'D9')) return 'Set the pin in the brightness block to D9.';
        if (!has(A, 'brightness', ok)) return 'In the brightness block, change “number” to “knob on” and pick A0.';
        if (!has(looped(c), 'brightness', ok)) return 'Put the brightness block inside “repeat forever” so the LED keeps following the knob.';
        return null;
      },
    },
    night: {
      4: (c) => ifNeed(c, (f, b) => f.cond.k === 'cmp' && SB.valuesOf(b).some((v) => analog(v, 'A1')), '“compare”, with “light on” A1 on the left')
        || (!onOff(all(c), 'D9', 'on') ? 'Add “turn pin D9 ON” in the top gap of the “if” block.' : null)
        || (!onOff(all(c), 'D9', 'off') ? 'Add “turn pin D9 OFF” in the else gap.' : null),
    },
    parking: {
      3: (c) => (!has(all(c), 'print_val', (f) => f.value.k === 'dist') ? 'Add “print a value” and change its value to “distance (cm)”.' : null)
        || ifNeed(c, (f, b) => f.cond.k === 'cmp' && usesValue(b, 'dist'), '“compare”, with “distance (cm)” on the left')
        || (!has(all(c), 'tone', (f) => f.pin === 'D6') ? 'Add “play note … on pin D6” in the top gap of the “if” block.' : null)
        || (!has(all(c), 'tone_off') ? 'Add “stop sound on pin D6” in the else gap.' : null),
    },
    gate: {
      4: (c) => {
        const r = ifNeed(c, (f) => f.cond.k === 'motion' && f.cond.pin === 'D3', '“motion seen on” D3');
        if (r) return r;
        const n = count(all(c).filter((b) => b.f.pin === 'D5'), 'servo');
        return n < 2 ? `You need two “move servo on pin D5” blocks: one to 90 in the top gap and one to 0 in the else gap. You have ${n}.` : null;
      },
    },
  };
  const screenNeed = (c, drawType, drawName) => {
    const A = all(c);
    if (!has(A, drawType)) return `Add a “${drawName}” block.`;
    if (!has(A, 'oled_show')) return 'Add “update the screen”. Your drawing stays hidden until then.';
    if (!shownAfter(c, drawType)) return 'Move “update the screen” so it comes after the drawing blocks.';
    return null;
  };
  const loopNeed = (c) => (has(all(c), 'forever') ? null : 'Add a “repeat forever” block and put your blocks inside it.');
  Object.assign(NEED, {
    e_light: {
      0: (c) => {
        const L = looped(c), colours = new Set(L.filter((b) => b.type === 'rgb').map((b) => b.f.color)).size;
        if (!has(all(c), 'forever')) return loopNeed(c);
        if (colours === 0) return 'Put a “set built-in light” block inside the loop.';
        if (colours < 2) return 'Use a second “set built-in light” block with a different colour.';
        const n = count(L, 'wait');
        return n < 2 ? `You need a “wait” after each colour, so two in total. You have ${n}.` : null;
      },
    },
    e_blink: { 2: (c) => blinkNeed(c, 'GPIO4') },
    e_hello: { 2: (c) => screenNeed(c, 'oled_text', 'write words') },
    e_twin: {
      4: (c) => {
        const A = all(c), writes = (k) => A.some((b) => (b.type === 'oled_text' || b.type === 'oled_value') && onScr(b, k)), shows = (k) => A.some((b) => b.type === 'oled_show' && onScr(b, k));
        if (!A.some((b) => b.type === 'oled_text' || b.type === 'oled_value')) return 'Add a “write words” block.';
        for (const k of [1, 2]) {
          if (!writes(k)) return k === 2 ? 'Every block draws on screen 1 so far. Add another “write words” block and change its end to “on screen 2”.' : 'Add a “write words” block set to “on screen 1”.';
          if (!shows(k)) return `Add an “update the screen” block set to “on screen ${k}”. Each screen is updated on its own.`;
          if (!drawnOn(c, k)) return `Move the “update the screen” block for screen ${k} so it comes after the words for screen ${k}.`;
        }
        return null;
      },
    },
    e_count: {
      2: (c) => loopNeed(c) || screenNeed(c, 'oled_value', 'write a value')
        || (!has(looped(c), 'oled_clear') ? 'Add “clear the screen” at the start of the loop, or the numbers will pile up on top of each other.' : null)
        || (!has(looped(c), 'change_var') ? 'Add “change count by 1” inside the loop.' : null)
        || (!has(looped(c), 'oled_value', (f) => f.value.k === 'var') ? 'In “write a value”, choose “variable” so it shows count.' : null),
    },
    e_meter: {
      4: (c) => loopNeed(c) || screenNeed(c, 'oled_bar', 'draw a bar')
        || (!has(looped(c), 'oled_bar', (f) => analog(f.value, 'GPIO1')) ? 'In “draw a bar”, set the length to “knob on” GPIO1.' : null)
        || (!has(looped(c), 'oled_clear') ? 'Add “clear the screen” at the start of the loop, or the bar can never shrink.' : null),
    },
    e_daynight: {
      4: (c) => loopNeed(c)
        || ifNeed(c, (f, b) => f.cond.k === 'cmp' && SB.valuesOf(b).some((v) => analog(v, 'GPIO2')), '“compare”, with “light on” GPIO2 on the left')
        || (count(all(c), 'oled_text') < 2 ? 'Put a “write words” block in each gap of the “if”: one for night, one for day.' : null)
        || screenNeed(c, 'oled_text', 'write words'),
    },
  });
  /* The later missions tick their coding step when nothing is still needed, so a tick and a note can never disagree. */
  function moodNeed(c) {
    const A = all(c), L = looped(c), pins = [['D9', 'red'], ['D10', 'green'], ['D11', 'blue']];
    if (!has(A, 'forever')) return loopNeed(c);
    for (const [pin, name] of pins) {
      if (onOff(L, pin, 'on')) continue;
      return onOff(A, pin, 'on') ? `Your “turn pin ${pin} ON” block is outside the loop. Drag it inside “repeat forever”.` : `The ${name} light (pin ${pin}) is never turned ON.`;
    }
    if (!pins.some(([pin]) => onOff(L, pin, 'off'))) return 'Nothing is ever turned OFF, so the colours pile up into white. Turn a colour OFF before you mix the next one.';
    const n = count(L, 'wait');
    return n < 2 ? `You need a “wait” after each mix so there is time to see it, two in total. You have ${n}.` : null;
  }
  function thermoNeed(c) {
    const A = all(c), temp = (f) => f.value.k === 'temp', onPin = (f) => temp(f) && f.value.pin === 'D4', right = (f) => onPin(f) && f.clk === 'D7' && f.dio === 'D12';
    return loopNeed(c)
      || (!has(A, 'seg_number') ? 'Add a “show a number” block. It is in the Number display group.' : null)
      || (!has(A, 'seg_number', temp) ? 'In “show a number”, change the value to “temperature (°C) on”.' : null)
      || (!has(A, 'seg_number', onPin) ? 'Set the temperature’s pin to D4, where the DATA leg is wired.' : null)
      || (!has(A, 'seg_number', right) ? 'Set the display pins in “show a number” to CLK D7 and DIO D12.' : null)
      || (!has(looped(c), 'seg_number', right) ? 'Put “show a number” inside “repeat forever” so the display keeps up with the sensor.' : null)
      || (!has(looped(c), 'wait') ? 'Add a “wait” of 2 seconds inside the loop. A real sensor needs that long between readings.' : null);
  }
  function fanNeed(c) {
    const onPins = (f) => f.a === 'D10' && f.b === 'D11';
    return ifNeed(c, (f, b) => f.cond.k === 'cmp' && SB.valuesOf(b).some((v) => v.k === 'temp' && v.pin === 'D4'), '“compare”, with “temperature (°C) on” D4 on the left')
      || (!has(all(c), 'motor', onPins) ? 'Add “spin motor” in the top gap of the “if” block, with A on D10 and B on D11.' : null)
      || (!has(all(c), 'motor_stop', onPins) ? 'Add “stop motor” in the else gap, with A on D10 and B on D11.' : null);
  }
  function stickNeed(c) {
    const A = all(c), L = looped(c);
    const press = (f) => f.cond.k === 'button' && f.cond.pin === 'GPIO15', tilt = (f, b) => f.cond.k === 'cmp' && SB.valuesOf(b).some((v) => v.k === 'joy' && v.pin === 'GPIO1');
    const colours = new Set(A.filter((b) => b.type === 'rgb' && b.f.color !== 'off').map((b) => b.f.color)).size;
    return loopNeed(c)
      || (!has(A, 'if', press) ? 'Add an “if … else” block and set its question to “button pressed on” GPIO15.' : null)
      || (!has(A, 'if', tilt) ? 'Add a second “if … else” block inside the else gap of the first. Set its question to “compare”, with “joystick on” GPIO1 on the left.' : null)
      || (!has(L, 'if', press) || !has(L, 'if', tilt) ? 'Put both “if … else” blocks inside “repeat forever” so the board keeps checking.' : null)
      || (colours < 3 ? `Use three “set built-in light” blocks, each with a different colour: one for pressed, one for right and one for the middle. Colours so far: ${colours}.` : null);
  }
  Object.assign(NEED, { mood: { 2: moodNeed }, thermo: { 4: thermoNeed }, fan: { 4: fanNeed }, e_stick: { 2: stickNeed } });
  // a typo in a mission id or step number here stops the page loading, so it cannot go unnoticed
  Object.entries(NEED).forEach(([id, steps]) => { const m = SB.MISSIONS.find((x) => x.id === id); Object.entries(steps).forEach(([i, fn]) => { m.steps[i].need = fn; }); });

  /* Every mission starts the same way: a board does nothing until it has power. */
  SB.MISSIONS.forEach((m) => m.steps.unshift(m.board === 'esp32' ? {
    text: 'Give the board power: click the computer or the power bank on the bench.',
    hint: 'Either USB-C port powers the board. The computer also sends your program down its cable. A power bank brings power only, so the board can run on its own. The red PWR light shows the board is awake.',
    check: (c) => c.power,
  } : {
    text: 'Give the board power: click the computer or the 9V battery on the bench.',
    hint: 'The USB cable brings power and also carries your program from the computer. A battery brings power only, so the board can run on its own. The green ON light shows the board is awake.',
    check: (c) => c.power,
  }));

  SB.missionBench = function (m) {
    return { parts: m.parts.map((p) => SB.makePart(p.type, p.id, SB.slot(p.slot[0], p.slot[1]), Object.assign({}, p.color ? { color: p.color } : {}, p.n ? { n: p.n } : {}))), wires: [] };
  };
})();
