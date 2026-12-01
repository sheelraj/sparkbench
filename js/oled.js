/* Sparkbench — the OLED screen: a 0.96 inch, 128 x 64 pixel, I2C display (the SSD1306 kind).
   SB.Oled is the pretend screen. Like the real one it has a hidden drawing area (buf): drawing changes buf,
   and nothing reaches the glass (shown) until show() is called. */
(function () {
  const SB = (window.SB = window.SB || {});
  const W = 128, H = 64, DIGITS = '0123456789abcdefghijklmnopqrstuv';

  class Oled {
    constructor() { this.buf = new Uint8Array(W * H); this.shown = new Uint8Array(W * H); this.rev = 0; this.words = []; this.shownWords = []; this.shows = 0; }
    px(x, y, on) { x = Math.round(x); y = Math.round(y); if (x >= 0 && x < W && y >= 0 && y < H) this.buf[y * W + x] = on ? 1 : 0; }
    fill(on) { this.buf.fill(on ? 1 : 0); this.words = []; }
    /* 8 x 8 character cells, like MicroPython's built-in font; each glyph is 5 x 7 inside its cell */
    text(str, x, y) {
      str = String(str); x = Math.round(Number(x) || 0); y = Math.round(Number(y) || 0);
      this.words.push(str);
      for (let i = 0; i < str.length; i++) {
        const c = str.charCodeAt(i), g = c >= 32 && c < 127 ? (c - 32) * 7 : ('?'.charCodeAt(0) - 32) * 7;
        for (let r = 0; r < 7; r++) {
          const bits = DIGITS.indexOf(SB.FONT5X7[g + r]);
          for (let col = 0; col < 5; col++) if ((bits >> (4 - col)) & 1) this.px(x + i * 8 + 1 + col, y + r, 1);
        }
      }
    }
    line(x0, y0, x1, y1) {
      x0 = Math.round(x0); y0 = Math.round(y0); x1 = Math.round(x1); y1 = Math.round(y1);
      const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0), sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
      let err = dx + dy;
      for (let n = 0; n < 400; n++) {
        this.px(x0, y0, 1);
        if (x0 === x1 && y0 === y1) break;
        const e2 = 2 * err;
        if (e2 >= dy) { err += dy; x0 += sx; }
        if (e2 <= dx) { err += dx; y0 += sy; }
      }
    }
    rect(x, y, w, h, filled) {
      x = Math.round(x); y = Math.round(y); w = Math.round(w); h = Math.round(h);
      if (w <= 0 || h <= 0) return;
      for (let j = 0; j < Math.min(h, H + 1); j++) for (let i = 0; i < Math.min(w, W + 1); i++) {
        if (filled || j === 0 || j === h - 1 || i === 0 || i === w - 1) this.px(x + i, y + j, 1);
      }
    }
    show() { this.shown.set(this.buf); this.shownWords = this.words.slice(); this.rev++; this.shows++; }
    litCount() { let n = 0; for (let i = 0; i < this.shown.length; i++) n += this.shown[i]; return n; }
  }
  SB.Oled = Oled;

  /* The glass as a picture, for the bench. Made again only when the screen has changed. */
  SB.oledImage = function (oled) {
    const cache = oled.img || {};
    if (cache.rev === oled.rev) return cache.url;
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    const g = c.getContext('2d'), img = g.createImageData(W, H);
    for (let i = 0; i < W * H; i++) {
      const on = oled.shown[i];
      img.data[i * 4] = on ? 170 : 4; img.data[i * 4 + 1] = on ? 235 : 8; img.data[i * 4 + 2] = on ? 255 : 12; img.data[i * 4 + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    oled.img = { rev: oled.rev, url: c.toDataURL() };
    return oled.img.url;
  };

  /* ---- the part ---- */
  const SCALE = 1.25, SX = 8, SY = 20; // the 128 x 64 screen is drawn 160 x 80, starting here
  SB.PARTS.oled = {
    name: (p) => (p && p.n === 2 ? 'OLED screen 2' : 'OLED screen'), w: 176, h: 132, boards: ['esp32'],
    terms: [{ id: 'gnd', label: 'GND', x: 52 }, { id: 'vcc', label: 'VCC', x: 76 }, { id: 'scl', label: 'SCL', x: 100 }, { id: 'sda', label: 'SDA', x: 124 }],
    info: {
      does: 'A tiny screen, 128 dots wide and 64 dots tall. Each dot is its own little light, so it needs no backlight.',
      pins: { gnd: 'Wire it to GND.', vcc: 'Power in. Wire it to 3V3.', scl: 'Clock. It keeps the board and screen in step. Wire it to GPIO9.', sda: 'Data. The picture travels along this wire. Wire it to GPIO8.' },
      kind: 'digital', dir: 'in',
      signal: 'The screen does not send any signal. The board sends it digital messages over two wires, a system called I2C. Your drawing only appears when the code updates the screen. Every screen has an address, printed on its corner. Screen 1 is 0x3C and screen 2 is 0x3D, so two screens can share the same two wires.',
    },
    art() {
      const k = SB.kit, def = SB.PARTS.oled;
      return (
        k.pcb(0, 2, 176, 130, '#1b4fa8') + k.hole(8, 10) + k.hole(168, 10) + k.hole(8, 112) + k.hole(168, 112) + k.pads(def) +
        `<rect x="62" y="104" width="52" height="12" rx="2" fill="#c98f3d" opacity=".9"/><path d="M68 104v12M76 104v12M84 104v12M92 104v12M100 104v12M108 104v12" stroke="#8a5f22" stroke-width="1"/>` +
        `<rect x="${SX - 4}" y="${SY - 6}" width="${128 * SCALE + 8}" height="${64 * SCALE + 12}" rx="3" fill="#06080b" stroke="#000" stroke-width="1"/>` +
        `<path d="M${SX - 2} ${SY - 4}h${128 * SCALE + 4}l-18 14h-${128 * SCALE - 20}z" fill="#fff" opacity=".04"/>`
      );
    },
    /* the picture itself is never flipped or mirrored, so words stay readable */
    ui(p, v, fl) {
      const def = SB.PARTS.oled, y = fl ? def.h - SY - 64 * SCALE : SY;
      // the address this screen answers to, printed on the board
      const addr = `<text x="138" y="${fl ? 24 : 116}" font-size="9" font-family="ui-monospace, Menlo, monospace" fill="#dbe7ff" opacity=".85" pointer-events="none">${p.n === 2 ? '0x3D' : '0x3C'}</text>`;
      if (!v.on || !v.url) return addr;
      return addr + `<image x="${SX}" y="${y}" width="${128 * SCALE}" height="${64 * SCALE}" href="${v.url}" preserveAspectRatio="none" style="image-rendering: pixelated" pointer-events="none"/>`;
    },
  };

  /* colours for the built-in RGB light: what the block calls them, and the gentle values written in code */
  /* which screen a part or a block means: 1 (address 0x3C) or 2 (address 0x3D) */
  SB.screenNo = (x) => (x === 2 || x === '2' ? 2 : 1);
  SB.RGB = { red: [50, 0, 0], green: [0, 50, 0], blue: [0, 0, 50], yellow: [50, 35, 0], purple: [35, 0, 50], white: [40, 40, 40], off: [0, 0, 0] };
})();
