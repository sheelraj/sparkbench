/* Sparkbench — the ESP32-S3 dev board (laid out like an ESP32-S3-DevKitC-1 v1.1).
   The real board is long and thin with a row of 22 pins down each side. Here it lies on its side: USB ports on the
   left, the module and its antenna on the right, so the two pin rows run along the top and bottom edges.
   Pin order follows the real board's J1 (top edge here) and J3 (bottom edge here) headers. No logos are drawn. */
(function () {
  const SB = (window.SB = window.SB || {});
  const box = { x: 140, y: 208, w: 480, h: 184, k: 1 }, pins = {};

  // left to right, from the USB end to the antenna end
  const TOP = ['GND', '5V', 14, 13, 12, 11, 10, 9, 46, 3, 8, 18, 17, 16, 15, 7, 6, 5, 4, 'RST', '3V3', '3V3'];
  const BOT = ['GND', 'GND', 19, 20, 21, 47, 48, 45, 0, 35, 36, 37, 38, 39, 40, 41, 42, 2, 1, 'RX', 'TX', 'GND'];
  /* pins kids should leave alone, and why */
  const BOOT = 'The board reads this pin while it starts up. Using it can stop the board from starting.';
  const NOTE = {
    0: BOOT, 3: BOOT, 45: BOOT, 46: BOOT,
    19: 'This pin is wired to the USB port.', 20: 'This pin is wired to the USB port.',
    35: 'The board uses this pin for its own memory.', 36: 'The board uses this pin for its own memory.', 37: 'The board uses this pin for its own memory.',
    38: 'This pin drives the built-in RGB light.',
    RX: 'The board uses this pin to talk to the computer.', TX: 'The board uses this pin to talk to the computer.',
    RST: 'This is the reset pin. Connecting it to GND restarts the board.',
  };
  const gnd = { top: [], bot: [] };
  let nGnd = 0, n3v3 = 0;
  [[TOP, 'top'], [BOT, 'bot']].forEach(([row, side]) => row.forEach((p, i) => {
    const x = box.x + 30 + i * 20, y = side === 'top' ? box.y + 12 : box.y + box.h - 12;
    let id, net;
    if (p === 'GND') { id = 'GND' + ++nGnd; net = 'GND'; gnd[side].push(id); }
    else if (p === '3V3') { id = '3V3' + 'ab'[n3v3++]; net = '3V3'; }
    else if (p === '5V') { id = net = '5V'; }
    else if (typeof p === 'number') { id = net = 'GPIO' + p; }
    else { id = net = p; }
    pins[id] = { id, side, net, x, y, label: String(p) };
    if (NOTE[p] != null) pins[id].note = NOTE[p];
  }));
  const usable = [1, 2, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 21, 39, 40, 41, 42, 47, 48];

  const E = (SB.BOARDS.esp32 = {
    id: 'esp32', name: 'ESP32-S3', box, pins, pitch: 20,
    dpins: usable.map((n) => 'GPIO' + n),
    apins: [1, 2, 4, 5, 6, 7, 8, 9, 10].map((n) => 'GPIO' + n), // ADC1; the other analog pins stop working when Wi-Fi is on
    gnd, led: null, rgb: 38, i2c: { sda: 'GPIO8', scl: 'GPIO9' },
    dHint: 'a numbered GPIO pin that is not greyed out', aHint: 'GPIO1 to GPIO10', power: '3V3',
    defaults: { out: 'GPIO4', pwm: 'GPIO5', buzzer: 'GPIO6', servo: 'GPIO7', button: 'GPIO15', motion: 'GPIO16', adc: 'GPIO1', trig: 'GPIO17', echo: 'GPIO18', dht: 'GPIO10', ma: 'GPIO11', mb: 'GPIO12', clk: 'GPIO13', dio: 'GPIO14' },
    pinCode: (id) => String(SB.pinNum(id)),
    pinVar: (id) => String(SB.pinNum(id)),
    fromCode(t) { return /^\d+$/.test(t.trim()) ? 'GPIO' + Number(t) : null; },
    plugs: { usb: { x: box.x - 6, y: box.y + 52 }, alt: { x: box.x - 6, y: box.y + 132, kind: 'bank', label: 'Power bank' } },
  });

  E.tour = {
    usb: { t: 'Two USB-C ports', d: 'Either one powers the board. The computer sends your program through the one marked UART.', r: [-10, 34, 40, 116] },
    btn: { t: 'BOOT and RST buttons', d: 'RST restarts your program. BOOT is held down only when the board needs new software.', r: [44, 70, 60, 36] },
    rgb: { t: 'Built-in RGB light', d: 'One tiny light that can glow any colour. Blocks can set it to red, green, blue and more.', r: [100, 44, 34, 30] },
    module: { t: 'The ESP32-S3 module', d: 'Under the metal cover is the tiny computer that runs your code, with Wi-Fi and Bluetooth built in. The gold zigzag is its antenna.', r: [320, 32, 166, 120] },
    gpio: { t: 'GPIO pins', d: 'The numbers are GPIO numbers. Any pin with a bright number can switch things on and off, or read a button or sensor.', r: [58, 0, 346, 40] },
    analog: { t: 'Analog pins', d: 'Only GPIO1 to GPIO10 can measure how much. Wire knobs and light sensors to those.', r: [348, 144, 54, 40] },
    power: { t: 'Power pins', d: 'An ESP32 works at 3.3 volts. 3V3 powers small sensors and screens. 5V comes straight from USB, for servos. GND is the way back.', r: [404, 0, 66, 40] },
    dim: { t: 'Greyed-out pins', d: 'The board uses these itself, for starting up, USB and memory. Leave them alone.', r: [196, 144, 90, 40] },
  };

  E.draw = function (hw, running, powered) {
    const B = box, X = B.x, Y = B.y;
    const rgb = powered && hw && hw.rgb && hw.rgb.map((c) => Math.min(255, c * 5)); // code uses gentle values; show them brighter
    const lit = rgb && (rgb[0] || rgb[1] || rgb[2]);
    let s = '';
    s += `<rect x="${X + 2}" y="${Y + 6}" width="${B.w}" height="${B.h}" rx="9" fill="#000" opacity=".32"/>`;
    s += `<rect x="${X}" y="${Y}" width="${B.w}" height="${B.h}" rx="9" fill="#17191d"/>`;
    s += `<rect x="${X + 4}" y="${Y + 4}" width="${B.w - 8}" height="${B.h - 8}" rx="6" fill="none" stroke="#fff" stroke-opacity=".1"/>`;
    s += `<g stroke="#fff" stroke-opacity=".07" fill="none" stroke-width="1.5"><path d="M${X + 24} ${Y + 52}h80M${X + 24} ${Y + 132}h60v-30h66M${X + 176} ${Y + 92}h60v-30h90M${X + 236} ${Y + 110}v24h90"/></g>`;
    // the module: antenna strip sticking out past the board edge, and the metal cover
    s += `<rect x="${X + 328}" y="${Y + 37}" width="162" height="114" rx="3" fill="#000" opacity=".3"/>`;
    s += `<rect x="${X + 324}" y="${Y + 34}" width="162" height="114" rx="3" fill="#22252a"/>`;
    s += `<path d="M${X + 446} ${Y + 44}h30v12h-22v12h22v12h-22v12h22v12h-22v12h22v12h-30" fill="none" stroke="#d8b44c" stroke-width="2.2" stroke-linejoin="round"/>`;
    s += `<rect x="${X + 329}" y="${Y + 39}" width="108" height="104" rx="2.500" fill="url(#sbMetal)" stroke="#6b7580" stroke-width="1"/>`;
    s += `<rect x="${X + 334}" y="${Y + 44}" width="98" height="94" rx="2" fill="none" stroke="#8b95a0" stroke-width=".8"/><circle cx="${X + 340}" cy="${Y + 50}" r="1.800" fill="#6b7580"/>`;
    s += `<text x="${X + 383}" y="${Y + 88}" text-anchor="middle" class="e-mod">ESP32-S3</text><text x="${X + 383}" y="${Y + 101}" text-anchor="middle" class="e-mod s">Wi-Fi + Bluetooth</text>`;
    // two USB-C sockets
    [[40, 'UART'], [120, 'USB']].forEach(([y, name]) => {
      s += `<rect x="${X - 6}" y="${Y + y}" width="30" height="24" rx="7" fill="url(#sbMetal)" stroke="#6b7580" stroke-width="1"/><path d="M${X} ${Y + y + 6}h16M${X} ${Y + y + 18}h16" stroke="#8b95a0" stroke-width="1"/>` +
        `<text x="${X + 29}" y="${Y + y + 15}" class="b-sub">${name}</text>`;
    });
    // BOOT and RST buttons
    [[50, 'BOOT'], [78, 'RST']].forEach(([x, name]) => {
      s += `<rect x="${X + x}" y="${Y + 82}" width="18" height="18" rx="3" fill="url(#sbMetal)" stroke="#6b7580" stroke-width=".8"/><circle cx="${X + x + 9}" cy="${Y + 91}" r="5" fill="#1b1e23"/>` +
        `<text x="${X + x + 9}" y="${Y + 79}" text-anchor="middle" class="b-sub">${name}</text>`;
    });
    // built-in RGB light and the power light
    if (lit) s += `<circle cx="${X + 116}" cy="${Y + 60}" r="20" fill="rgb(${rgb.join(',')})" opacity=".55"/>`;
    s += `<rect x="${X + 110}" y="${Y + 54}" width="12" height="12" rx="2" fill="${lit ? `rgb(${rgb.map((c) => Math.min(255, c + 110)).join(',')})` : '#e8ecef'}" stroke="#9aa5b1" stroke-width=".8"/>` +
      `<circle cx="${X + 116}" cy="${Y + 60}" r="3.600" fill="${lit ? '#fff' : '#c5ccd4'}"/><text x="${X + 126}" y="${Y + 64}" class="b-lab">RGB</text>`;
    if (powered) s += `<circle cx="${X + 115}" cy="${Y + 121}" r="8" fill="#ff4336" opacity=".4"/>`;
    s += `<rect x="${X + 110}" y="${Y + 118}" width="10" height="6" rx="1.2" fill="${powered ? '#ff8177' : '#5c2420'}" stroke="#cfd6de" stroke-width=".6"/><text x="${X + 124}" y="${Y + 124.500}" class="b-lab">PWR</text>`;
    // USB bridge chip, regulator and small parts
    for (let i = 0; i < 6; i++) {
      const o = 156 + i * 4;
      s += `<rect x="${X + o}" y="${Y + 77.500}" width="2" height="3.500" fill="#cfd6de"/><rect x="${X + o}" y="${Y + 105}" width="2" height="3.500" fill="#cfd6de"/>` +
        `<rect x="${X + 149.500}" y="${Y + o - 72}" width="3.500" height="2" fill="#cfd6de"/><rect x="${X + 179}" y="${Y + o - 72}" width="3.500" height="2" fill="#cfd6de"/>`;
    }
    s += `<rect x="${X + 153}" y="${Y + 81}" width="26" height="24" rx="2" fill="#0e0f11"/><circle cx="${X + 157}" cy="${Y + 85}" r="1.300" fill="#4a5059"/>`;
    s += `<rect x="${X + 204}" y="${Y + 112}" width="18" height="11" rx="1.500" fill="#0e0f11"/><rect x="${X + 207}" y="${Y + 123}" width="3" height="4" fill="#cfd6de"/><rect x="${X + 216}" y="${Y + 123}" width="3" height="4" fill="#cfd6de"/>`;
    [[200, 62, 8, 4, '#b98d57'], [216, 62, 8, 4, '#14161a'], [250, 84, 4, 8, '#b98d57'], [262, 84, 4, 8, '#14161a'], [236, 126, 8, 4, '#b98d57'], [268, 126, 8, 4, '#14161a'],
      [290, 70, 8, 4, '#b98d57'], [296, 112, 4, 8, '#14161a'], [150, 126, 8, 4, '#b98d57'], [140, 62, 8, 4, '#14161a']].forEach((a) => { s += SB.kit.smd(X + a[0], Y + a[1], a[2], a[3], a[4]); });
    s += `<text x="${X + 196}" y="${Y + 98}" class="b-name">ESP32-S3 board</text><text x="${X + 196}" y="${Y + 108}" class="b-sub">runs MicroPython</text>`;
    // pin headers
    s += `<rect x="${X + 18}" y="${Y + 3}" width="444" height="18" rx="2.500" fill="#0b0c0e"/><rect x="${X + 18}" y="${Y + B.h - 21}" width="444" height="18" rx="2.500" fill="#0b0c0e"/>`;
    Object.values(pins).forEach((p) => {
      const ty = p.side === 'top' ? p.y + 20 : p.y - 14;
      s += `<rect x="${p.x - 6}" y="${p.y - 6}" width="12" height="12" rx="2" fill="#2c3037"/><rect x="${p.x - 3.200}" y="${p.y - 3.200}" width="6.400" height="6.400" rx="1" fill="#050607"/><rect x="${p.x - 3.200}" y="${p.y - 3.200}" width="6.400" height="1.600" fill="#d8b44c" opacity=".55"/>`;
      s += `<text x="${p.x}" y="${ty}" text-anchor="middle" class="b-pin e${p.net === '5V' || p.net === '3V3' ? ' v5' : p.net === 'GND' ? ' gnd' : p.note ? ' rsv' : ''}">${p.label}</text>`;
    });
    return s;
  };
})();
