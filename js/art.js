/* Sparkbench — the drawings: an UNO R4 WiFi style board and realistic parts, all as SVG.
   No logos or brand names are drawn. Each part gets:
     art(part, view)          the component itself. It is drawn with its legs ending at the bottom edge (y = h);
                              the app flips or mirrors it to face the board, so art must not contain text.
     ui(part, view, flipped)  controls and readouts (sliders, numbers). Never flipped. */
(function () {
  const SB = (window.SB = window.SB || {});
  const UNO = SB.BOARDS.uno, BOARD = UNO.box, K = BOARD.k, PINS = UNO.pins, COLORS = SB.LED_COLORS;

  /* mix a hex colour toward white (t > 0) or black (t < 0) */
  function shade(hex, t) {
    const n = parseInt(hex.slice(1), 16), to = t > 0 ? 255 : 0, a = Math.abs(t);
    const ch = (s) => Math.round(((n >> s) & 255) * (1 - a) + to * a).toString(16).padStart(2, '0');
    return '#' + ch(16) + ch(8) + ch(0);
  }

  /* gradients and patterns shared by every drawing */
  SB.DEFS = (function () {
    let d = '<defs>' +
      '<linearGradient id="sbPcb" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#17939f"/><stop offset="1" stop-color="#0a6170"/></linearGradient>' +
      '<linearGradient id="sbMetal" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f6f8fa"/><stop offset=".55" stop-color="#c3cad2"/><stop offset="1" stop-color="#8b95a0"/></linearGradient>' +
      '<linearGradient id="sbBlue" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3f8cf0"/><stop offset="1" stop-color="#1b55b6"/></linearGradient>' +
      '<radialGradient id="sbBlack" cx=".35" cy=".3" r=".85"><stop offset="0" stop-color="#5a606a"/><stop offset=".55" stop-color="#24272c"/><stop offset="1" stop-color="#0c0d0f"/></radialGradient>' +
      '<radialGradient id="sbDome" cx=".36" cy=".3" r=".85"><stop offset="0" stop-color="#ffffff"/><stop offset=".7" stop-color="#e3e8ed"/><stop offset="1" stop-color="#bcc5ce"/></radialGradient>' +
      '<radialGradient id="sbCap" cx=".38" cy=".32" r=".8"><stop offset="0" stop-color="#ff8a7d"/><stop offset=".6" stop-color="#e5483d"/><stop offset="1" stop-color="#a3261c"/></radialGradient>' +
      '<pattern id="sbMesh" width="3.2" height="3.2" patternUnits="userSpaceOnUse"><rect width="3.2" height="3.2" fill="#30353c"/><circle cx="1.6" cy="1.6" r=".95" fill="#07080a"/></pattern>';
    Object.entries(COLORS).forEach(([k, c]) => {
      d += `<radialGradient id="sbGlow-${k}"><stop offset="0" stop-color="${shade(c, 0.5)}" stop-opacity=".95"/><stop offset=".4" stop-color="${c}" stop-opacity=".5"/><stop offset="1" stop-color="${c}" stop-opacity="0"/></radialGradient>` +
        `<linearGradient id="sbLens-${k}" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="${shade(c, -0.25)}"/><stop offset=".3" stop-color="${shade(c, 0.25)}"/><stop offset=".65" stop-color="${c}"/><stop offset="1" stop-color="${shade(c, -0.4)}"/></linearGradient>`;
    });
    return d + '</defs>';
  })();

  /* ---- small helpers ---- */
  const metal = (d, w) => `<path d="${d}" fill="none" stroke="#7d8792" stroke-width="${w || 3.4}" stroke-linecap="round" stroke-linejoin="round"/>` +
    `<path d="${d}" fill="none" stroke="#e9edf1" stroke-width="${(w || 3.4) * 0.38}" stroke-linecap="round" stroke-linejoin="round"/>`;
  const pads = (def) => def.terms.map((t) =>
    `<rect x="${t.x - 4.5}" y="${def.h - 11}" width="9" height="11" rx="1.5" fill="#d8b44c" stroke="#8a6d1f" stroke-width=".8"/><circle cx="${t.x}" cy="${def.h - 5}" r="2" fill="#5b4a17"/>`).join('');
  const pcb = (x, y, w, h, fill) =>
    `<rect x="${x + 1.5}" y="${y + 3}" width="${w}" height="${h}" rx="5" fill="#000" opacity=".28"/>` +
    `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="5" fill="${fill}"/>` +
    `<rect x="${x + 2}" y="${y + 2}" width="${w - 4}" height="${h - 4}" rx="3.5" fill="none" stroke="#fff" stroke-opacity=".16"/>`;
  const hole = (x, y) => `<circle cx="${x}" cy="${y}" r="3.6" fill="#d8b44c"/><circle cx="${x}" cy="${y}" r="2.2" fill="#12503f"/>`;
  const smd = (x, y, w, h, c) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx=".8" fill="${c}"/><rect x="${x}" y="${y}" width="${Math.min(w, h) * 0.3}" height="${h}" fill="#cfd6de"/><rect x="${x + w - Math.min(w, h) * 0.3}" y="${y}" width="${Math.min(w, h) * 0.3}" height="${h}" fill="#cfd6de"/>`;
  const waves = (cx, cy, r) =>
    `<g fill="none" stroke="#ff6a13" stroke-width="2.5" stroke-linecap="round">` +
    `<path d="M${cx + r} ${cy - 9} q7 9 0 18"/><path d="M${cx + r + 7} ${cy - 15} q12 15 0 30"/>` +
    `<path d="M${cx - r} ${cy - 9} q-7 9 0 18"/><path d="M${cx - r - 7} ${cy - 15} q-12 15 0 30"/></g>`;
  function slider(p, x0, x1, y, min, max, key) { // key: which input it changes ('value' unless said)
    const tx = x0 + ((p.input[key || 'value'] - min) / (max - min)) * (x1 - x0);
    return `<line x1="${x0}" y1="${y}" x2="${x1}" y2="${y}" class="sl-track"/><line x1="${x0}" y1="${y}" x2="${tx}" y2="${y}" class="sl-fill"/>` +
      `<circle cx="${tx}" cy="${y}" r="6.5" class="sl-thumb"/>` +
      `<rect x="${x0 - 10}" y="${y - 12}" width="${x1 - x0 + 20}" height="24" fill="transparent" class="grab-x" data-act="slider" data-part="${p.id}" data-key="${key || 'value'}" data-x0="${x0}" data-x1="${x1}" data-min="${min}" data-max="${max}"/>`;
  }
  const pill = (x, y, w) => `<rect x="${x}" y="${y - 11}" width="${w}" height="22" rx="11" class="ui-pill"/>`;
  const uiY = (def, fl, y) => (fl ? def.h - y : y);

  /* drawing helpers for other files that add parts or boards */
  SB.kit = { shade, metal, pads, pcb, hole, smd, waves, slider, pill, uiY };

  /* ---- the parts ---- */
  const ART = {
    /* 5 mm LED: tinted lens with the two metal posts visible inside, flange, bent legs */
    led: {
      art(p, v) {
        const k = COLORS[p.color] ? p.color : 'red', l = v.level || 0;
        return (
          (l > 0.02 ? `<circle cx="32" cy="30" r="34" fill="url(#sbGlow-${k})" opacity="${l.toFixed(2)}"/>` : '') +
          metal('M27 56V63L20 72V92') + metal('M37 56V63L44 72V91') +
          `<ellipse cx="33" cy="58" rx="17" ry="3.5" fill="#000" opacity=".25"/>` +
          `<path d="M19 53V22a13 13 0 0 1 26 0v31z" fill="url(#sbLens-${k})" opacity=".93"/>` +
          `<path d="M24 53V37h5v-5h-3zM34 53V29l6-3v27z" fill="#000" opacity=".2"/>` +
          (l > 0.02 ? `<ellipse cx="32" cy="31" rx="9" ry="12" fill="#fff" opacity="${(0.8 * l).toFixed(2)}"/>` : '') +
          `<path d="M23.500 42V23a8.500 8.500 0 0 1 3.500-6.500" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" opacity=".6"/>` +
          // the flange has a flat edge on the – side, as on a real LED
          `<path d="M18 51h27.500v6.500H18a2 2 0 0 1-2-2v-2.500a2 2 0 0 1 2-2z" fill="url(#sbLens-${k})"/><rect x="16" y="54.500" width="29.500" height="3" fill="#000" opacity=".2"/>`
        );
      },
    },
    /* 12 mm tactile push button, seen from above */
    button: {
      art(p) {
        const d = p.input.pressed;
        return (
          metal('M22 54V92', 4) + metal('M50 54V92', 4) + metal('M22 8V16', 4) + metal('M50 8V16', 4) +
          `<rect x="15.500" y="17" width="44" height="44" rx="5" fill="#000" opacity=".28"/>` +
          `<rect x="14" y="14" width="44" height="44" rx="5" fill="#1b1e23"/>` +
          `<rect x="17.500" y="17.500" width="37" height="37" rx="4" fill="url(#sbMetal)" stroke="#6b7580" stroke-width=".8"/>` +
          [[22, 22], [50, 22], [22, 50], [50, 50]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="2.2" fill="#59616b"/>`).join('') +
          `<circle cx="36" cy="${d ? 37 : 36}" r="${d ? 11.5 : 12.5}" fill="url(#sbCap)" stroke="#7d1b14" stroke-width="1.2" ${d ? 'opacity=".8"' : ''} class="pressable" data-act="press" data-part="${p.id}"/>` +
          (d ? '' : `<path d="M28.500 33a8.500 8.500 0 0 1 6-5.500" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" opacity=".55" pointer-events="none"/>`)
        );
      },
    },
    /* piezo buzzer: black can with a sound hole */
    buzzer: {
      art(p, v) {
        return (
          metal('M22 50V92') + metal('M50 50V92') +
          (v.freq > 0 ? waves(36, 36, 31) : '') +
          `<circle cx="37.500" cy="39.500" r="27" fill="#000" opacity=".28"/>` +
          `<circle cx="36" cy="36" r="27" fill="url(#sbBlack)"/><circle cx="36" cy="36" r="26.300" fill="none" stroke="#000" stroke-opacity=".5" stroke-width="1.4"/>` +
          `<circle cx="36" cy="36" r="21" fill="#1a1c20" stroke="#3d424a" stroke-width="1.2"/>` +
          `<circle cx="36" cy="36" r="5" fill="#050506" stroke="#4a5059" stroke-width="1.5"/>` +
          `<path d="M49 24h6M52 21v6" stroke="#8b929b" stroke-width="1.4" stroke-linecap="round"/>`
        );
      },
    },
    /* potentiometer on a small breakout board */
    knob: {
      art(p) {
        const def = SB.PARTS.knob, a = -135 + 2.7 * p.input.value;
        let knurl = '';
        for (let i = 0; i < 24; i++) knurl += `<line x1="48" y1="19.500" x2="48" y2="22.500" stroke="#000" stroke-opacity=".55" stroke-width="1.3" transform="rotate(${i * 15} 48 34)"/>`;
        return (
          pcb(6, 2, 84, 102, '#1f3f8f') + hole(14, 10) + hole(82, 10) + pads(def) +
          `<circle cx="49" cy="36.500" r="22" fill="#000" opacity=".3"/>` +
          `<circle cx="48" cy="34" r="22" fill="url(#sbMetal)" stroke="#6b7580" stroke-width="1"/>` +
          `<circle cx="48" cy="34" r="15.500" fill="url(#sbBlack)"/>` + knurl +
          `<circle cx="48" cy="34" r="10.500" fill="#2b2f35"/>` +
          `<line x1="48" y1="34" x2="48" y2="21" stroke="#fff" stroke-width="2.6" stroke-linecap="round" transform="rotate(${a.toFixed(1)} 48 34)"/>`
        );
      },
      ui(p, v, fl) { const y = uiY(SB.PARTS.knob, fl, 72); return pill(10, y, 76) + slider(p, 22, 74, y, 0, 100); },
    },
    /* photoresistor (LDR) module */
    light: {
      art(p) {
        const def = SB.PARTS.light, l = p.input.value / 100;
        return (
          pcb(6, 2, 84, 102, '#22262c') + hole(14, 10) + hole(82, 10) + pads(def) +
          smd(16, 46, 9, 4.5, '#14161a') + smd(70, 46, 9, 4.5, '#b98d57') +
          `<circle cx="48" cy="32" r="25" fill="#ffd54a" opacity="${(0.06 + 0.5 * l).toFixed(2)}"/>` +
          `<circle cx="49" cy="34" r="15" fill="#000" opacity=".3"/>` +
          `<circle cx="48" cy="32" r="15" fill="#efe2c4" stroke="#b08a4a" stroke-width="1.2"/>` +
          `<path d="M38.500 24.500h19v3.800h-19v3.800h19v3.800h-19v3.600h19" fill="none" stroke="#c8502a" stroke-width="1.7" stroke-linejoin="round"/>` +
          `<path d="M38 27a11 11 0 0 1 8-8" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round" opacity=".7"/>`
        );
      },
      ui(p, v, fl) {
        const y = uiY(SB.PARTS.light, fl, 72);
        return pill(10, y, 76) + `<path d="M20 ${y - 4.500}a4.500 4.500 0 1 0 4 6.500a4 4 0 0 1-4-6.500z" fill="#c5d0db"/><circle cx="77" cy="${y}" r="4" fill="#ffcf33"/>` + slider(p, 31, 67, y, 0, 100);
      },
    },
    /* micro servo seen from above: body with mounting ears, white horn, three-wire lead */
    servo: {
      art(p, v) {
        const a = v.shown || 0;
        const lead = (x0, x1, c) => `<path d="M${x0} 66C${x0} 80 ${x1} 74 ${x1} 88" fill="none" stroke="${shade(c, -0.35)}" stroke-width="4.2" stroke-linecap="round"/><path d="M${x0} 66C${x0} 80 ${x1} 74 ${x1} 88" fill="none" stroke="${c}" stroke-width="2.8" stroke-linecap="round"/>` +
          `<rect x="${x1 - 5}" y="86" width="10" height="18" rx="1.5" fill="#17191c"/><rect x="${x1 - 2}" y="98" width="4" height="6" fill="#d8b44c"/>`;
        let holes = '';
        for (let i = 0; i < 4; i++) holes += `<circle cx="${50 + i * 5.500}" cy="46" r="1.1" fill="#8b95a0"/>`;
        return (
          lead(46, 24, '#f08a1c') + lead(52, 52, '#d93a2f') + lead(58, 80, '#7a4a2a') +
          `<rect x="10" y="38" width="88" height="22" rx="4" fill="#000" opacity=".28"/>` +
          `<rect x="8" y="35" width="88" height="22" rx="4" fill="#1e5fc6"/>` + hole(14.500, 46) + hole(89.500, 46) +
          `<rect x="22" y="22" width="60" height="48" rx="5" fill="url(#sbBlue)" stroke="#164a9c" stroke-width="1"/>` +
          `<path d="M22 34h60M22 58h60" stroke="#164a9c" stroke-opacity=".6" stroke-width="1"/>` +
          `<rect x="58" y="37" width="20" height="18" rx="2" fill="#eef4ff" opacity=".9"/><path d="M61 42h14M61 46h14M61 50h9" stroke="#1e5fc6" stroke-width="1.3"/>` +
          `<circle cx="40" cy="46" r="11" fill="#2d74e0" stroke="#164a9c" stroke-width="1"/>` +
          `<g transform="rotate(${(-a).toFixed(1)} 40 46)"><rect x="34.500" y="41" width="37" height="10" rx="5" fill="#fbfcfd" stroke="#8b95a0" stroke-width="1"/>${holes}</g>` +
          `<circle cx="40" cy="46" r="5.500" fill="#fbfcfd" stroke="#8b95a0" stroke-width="1"/><path d="M37.500 46h5M40 43.500v5" stroke="#5b646e" stroke-width="1.2" stroke-linecap="round"/>`
        );
      },
      ui(p, v, fl) { return `<text x="4" y="${fl ? SB.PARTS.servo.h - 5 : 13}" class="p-read">${Math.round(v.shown || 0)}°</text>`; },
    },
    /* ultrasonic distance sensor: two transducers and a crystal on a blue board */
    dist: {
      art() {
        const def = SB.PARTS.dist;
        const eye = (x) => `<circle cx="${x + 1.2}" cy="36.500" r="20" fill="#000" opacity=".3"/><circle cx="${x}" cy="34" r="20" fill="url(#sbMetal)" stroke="#6b7580" stroke-width="1"/>` +
          `<circle cx="${x}" cy="34" r="15.500" fill="url(#sbMesh)" stroke="#2a2e35" stroke-width="1.5"/><path d="M${x - 11} ${27}a14 14 0 0 1 9-8" fill="none" stroke="#fff" stroke-width="1.6" stroke-linecap="round" opacity=".5"/>`;
        return (
          pcb(2, 4, 120, 100, '#1f55b5') + hole(8, 10) + hole(116, 10) + pads(def) +
          `<rect x="53" y="8" width="18" height="8" rx="4" fill="url(#sbMetal)" stroke="#6b7580" stroke-width=".8"/>` +
          `<rect x="57" y="26" width="10" height="14" rx="1" fill="#14161a"/>` + smd(57, 46, 10, 4, '#14161a') +
          eye(34) + eye(90)
        );
      },
      ui(p, v, fl) {
        const y = uiY(SB.PARTS.dist, fl, 72);
        return pill(8, y, 108) + slider(p, 20, 68, y, 2, 150) + `<text x="110" y="${y + 3.500}" text-anchor="end" class="p-read">${Math.round(p.input.value)} cm</text>`;
      },
    },
    /* PIR motion sensor: white faceted dome on a green board */
    motion: {
      art(p) {
        const def = SB.PARTS.motion, d = p.input.pressed;
        let facets = '';
        for (let i = 0; i < 12; i++) facets += `<line x1="48" y1="19" x2="48" y2="48" stroke="#aab4be" stroke-width=".7" transform="rotate(${i * 30} 48 33.500)"/>`;
        return (
          pcb(6, 2, 84, 102, '#1f7a4a') + hole(14, 10) + hole(82, 10) + pads(def) +
          (d ? waves(48, 34, 30) : '') +
          `<rect x="23" y="9" width="52" height="52" rx="6" fill="#000" opacity=".25"/>` +
          `<rect x="22" y="7" width="52" height="53" rx="6" fill="#eef1f4" stroke="#aeb7c0" stroke-width="1"/>` +
          `<circle cx="48" cy="33.500" r="23" fill="url(#sbDome)" stroke="#9aa5b1" stroke-width="1.2" class="pressable" data-act="press" data-part="${p.id}"/>` +
          `<g pointer-events="none">${facets}<circle cx="48" cy="33.500" r="8" fill="none" stroke="#aab4be" stroke-width=".7"/><circle cx="48" cy="33.500" r="15.500" fill="none" stroke="#aab4be" stroke-width=".7"/>` +
          (d ? `<circle cx="48" cy="33.500" r="23" fill="#ff6a13" opacity=".28"/>` : '') + '</g>'
        );
      },
      ui(p, v, fl) { const y = uiY(SB.PARTS.motion, fl, 72); return pill(14, y, 68) + `<text x="48" y="${y + 3.200}" text-anchor="middle" class="p-tip">hold to wave</text>`; },
    },
  };
  Object.entries(ART).forEach(([type, a]) => Object.assign(SB.PARTS[type], a));

  /* ---- the board: UNO R4 WiFi style layout ---- */
  UNO.tour = SB.TOUR = {
    usb: { t: 'USB-C port', d: 'Plugs into your computer. The cable carries power and your program to the board.', r: [-10, 44, 38, 36] },
    jack: { t: 'Power jack', d: 'For a battery or wall adapter, so the board can run on its own, away from the computer.', r: [-10, 146, 50, 48] },
    reset: { t: 'Reset button', d: 'Starts your program again from the top.', r: [3, 7, 30, 30] },
    chip: { t: 'Microcontroller', d: 'The tiny computer that runs your code, one line at a time.', r: [142, 122, 42, 42] },
    wifi: { t: 'Wi-Fi and Bluetooth module', d: 'A second chip under a metal cover. It lets the board talk to phones and the internet without wires.', r: [58, 102, 80, 60] },
    matrix: { t: 'LED matrix', d: '96 tiny red lights in a grid, 12 across and 8 down. Programs can draw pictures and scroll words on it.', r: [181, 48, 126, 84] },
    digital: { t: 'Digital pins D2–D13', d: 'Each one can switch ON or OFF, or listen for ON/OFF from a button or sensor.', r: [58, 2, 296, 42] },
    led: { t: 'Built-in LED “L”', d: 'A tiny light already wired to pin D13. Perfect for your first program.', r: [33, 51, 30, 15] },
    power: { t: 'Power pins', d: '5V gives parts their electricity. GND is the way back. Every circuit needs both.', r: [138, 172, 74, 42] },
    analog: { t: 'Analog pins A0–A5', d: 'These measure how much, not just on or off. Knobs and light sensors plug in here.', r: [220, 172, 136, 42] },
  };

  /* ---- power: a computer on a USB-C cable, and a 9V battery on the barrel jack ----
     power = { usb: bool, batt: bool }. Each one is clickable to plug it in or pull it out. */
  SB.drawPower = function (power) {
    const any = power.usb || power.batt;
    const P = SB.board.plugs, usbY = P.usb.y, jackY = P.alt.y, portX = P.usb.x, jackX = P.alt.x;
    const dev = (k, on, body, label) => `<g class="power-dev${on ? ' on' : ''}${any ? '' : ' ask'}" data-act="power" data-k="${k}"><title>${on ? 'Click to unplug' : 'Click to plug in'}</title>${body}` +
      `<text x="48" y="${label.y}" text-anchor="middle" class="p-name">${label.t}</text><text x="48" y="${label.y + 11}" text-anchor="middle" class="p-tip">${on ? 'plugged in' : 'click to plug in'}</text></g>`;
    // computer: a small laptop with code on its screen
    const px = power.usb ? portX - 20 : portX - 46; // where the plug sits
    let usb = `<path d="M84 ${usbY + 14}C104 ${usbY + 14} ${px - 22} ${usbY} ${px} ${usbY}" fill="none" stroke="#0c0d0f" stroke-width="5.500" stroke-linecap="round"/><path d="M84 ${usbY + 14}C104 ${usbY + 14} ${px - 22} ${usbY} ${px} ${usbY}" fill="none" stroke="#3a3f47" stroke-width="3" stroke-linecap="round"/>` +
      `<rect x="${px - 2}" y="${usbY - 8}" width="16" height="16" rx="3.500" fill="#2b2f35"/><rect x="${px + 13}" y="${usbY - 5.500}" width="9" height="11" rx="3" fill="url(#sbMetal)" stroke="#6b7580" stroke-width=".8"/>` +
      `<rect x="13" y="${usbY - 37}" width="70" height="48" rx="4" fill="#000" opacity=".25"/><rect x="12" y="${usbY - 40}" width="70" height="48" rx="4" fill="#2b3138"/>` +
      `<rect x="16" y="${usbY - 36}" width="62" height="40" rx="2" fill="${power.usb ? '#101820' : '#1b2026'}"/>` +
      (power.usb ? [[20, 0, 22, '#ff9d5c'], [26, 7, 30, '#7cc7ff'], [26, 14, 18, '#9be28c'], [20, 21, 26, '#ff9d5c'], [26, 28, 34, '#d7e0ea']].map(([x, dy, w, c]) => `<rect x="${x}" y="${usbY - 31 + dy}" width="${w}" height="3" rx="1.5" fill="${c}"/>`).join('') : '') +
      `<path d="M4 ${usbY + 8}h86l4 9a3 3 0 0 1-3 4H3a3 3 0 0 1-3-4z" fill="url(#sbMetal)" stroke="#6b7580" stroke-width=".8"/><rect x="36" y="${usbY + 13}" width="22" height="4" rx="2" fill="#aab3bd"/>`;
    if (P.alt.kind === 'bank') { // a USB power bank on the board's second USB-C port
      const qx = power.batt ? jackX - 20 : jackX - 46, qy = jackY;
      const cable = `M74 ${qy + 12}C96 ${qy + 12} ${qx - 22} ${qy} ${qx} ${qy}`;
      const bank = `<path d="${cable}" fill="none" stroke="#0c0d0f" stroke-width="5.500" stroke-linecap="round"/><path d="${cable}" fill="none" stroke="#e9edf1" stroke-width="3" stroke-linecap="round"/>` +
        `<rect x="${qx - 2}" y="${qy - 8}" width="16" height="16" rx="3.500" fill="#e9edf1"/><rect x="${qx + 13}" y="${qy - 5.500}" width="9" height="11" rx="3" fill="url(#sbMetal)" stroke="#6b7580" stroke-width=".8"/>` +
        `<rect x="22" y="${qy - 17}" width="56" height="56" rx="9" fill="#000" opacity=".28"/><rect x="20" y="${qy - 20}" width="56" height="56" rx="9" fill="#2c3a4b"/>` +
        `<rect x="23" y="${qy - 17}" width="50" height="50" rx="7" fill="none" stroke="#fff" stroke-opacity=".14"/>` +
        [0, 1, 2, 3].map((i) => `<circle cx="${33 + i * 10}" cy="${qy + 24}" r="2.500" fill="${power.batt ? '#7df0b0' : '#4a5a6c'}"/>`).join('') +
        `<path d="M50 ${qy - 10}l-9 13h7l-3 11 10-14h-7z" fill="#ffcf33" opacity=".9"/>`;
      return dev('usb', power.usb, usb, { y: usbY + 37, t: 'Computer (USB)' }) + dev('batt', power.batt, bank, { y: qy + 50, t: P.alt.label });
    }
    // 9V battery with a snap clip and a barrel plug
    const bx = power.batt ? jackX - 24 : jackX - 50, by = jackY;
    let batt = `<path d="M60 ${by - 30}C84 ${by - 30} ${bx - 24} ${by - 2} ${bx} ${by - 2}" fill="none" stroke="#b3261e" stroke-width="2.600" stroke-linecap="round"/><path d="M60 ${by - 26}C82 ${by - 26} ${bx - 24} ${by + 2} ${bx} ${by + 2}" fill="none" stroke="#111315" stroke-width="2.600" stroke-linecap="round"/>` +
      `<rect x="${bx - 2}" y="${by - 7}" width="18" height="14" rx="3" fill="#17191c"/><rect x="${bx + 15}" y="${by - 4}" width="11" height="8" rx="1.5" fill="url(#sbMetal)" stroke="#6b7580" stroke-width=".8"/>` +
      `<rect x="29" y="${by - 21}" width="42" height="66" rx="5" fill="#000" opacity=".28"/>` +
      `<rect x="27" y="${by - 24}" width="42" height="66" rx="5" fill="#16181b"/><path d="M27 ${by - 2}v-17a5 5 0 0 1 5-5h32a5 5 0 0 1 5 5v17z" fill="#d98b2b"/><rect x="27" y="${by - 4}" width="42" height="3" fill="#f3c06a"/>` +
      `<rect x="32" y="${by - 24}" width="5" height="66" fill="#fff" opacity=".1"/>` +
      `<path d="M41 ${by + 14}v10M36 ${by + 19}h10M52 ${by + 19}h9" stroke="#d98b2b" stroke-width="1.800" stroke-linecap="round" opacity=".9"/>` +
      `<rect x="29" y="${by - 36}" width="38" height="11" rx="3" fill="#24272c"/><circle cx="39" cy="${by - 30.500}" r="4" fill="url(#sbMetal)"/><circle cx="57" cy="${by - 30.500}" r="4.800" fill="url(#sbMetal)"/>`;
    return dev('usb', power.usb, usb, { y: usbY + 37, t: 'Computer (USB)' }) + dev('batt', power.batt, batt, { y: by + 58, t: '9V battery' });
  };

  const HEART = ['...XX..XX...', '..XXXXXXXX..', '..XXXXXXXX..', '..XXXXXXXX..', '...XXXXXX...', '....XXXX....', '.....XX.....', '............'];

  /* where the power plugs go in, and what the second power source is */
  UNO.plugs = { usb: { x: BOARD.x - 6 * K, y: BOARD.y + 62 * K }, alt: { x: BOARD.x - 8 * K, y: BOARD.y + 170 * K, kind: '9v', label: '9V battery' } };
  SB.drawBoard = (hw, running, powered) => SB.board.draw(hw, running, powered);

  UNO.draw = function (hw, running, powered) {
    const W = 360, H = 216, l13 = hw && powered ? hw.level('D13') : 0; // the L light needs board power, like everything else
    let s = `<g transform="translate(${BOARD.x} ${BOARD.y}) scale(${K})">`;
    s += `<rect x="2" y="7" width="${W}" height="${H}" rx="12" fill="#000" opacity=".3"/>`;
    s += `<rect width="${W}" height="${H}" rx="12" fill="url(#sbPcb)"/>`;
    s += `<rect x="5" y="5" width="${W - 10}" height="${H - 10}" rx="8.500" fill="none" stroke="#fff" stroke-opacity=".12"/>`;
    // copper traces under the solder mask
    s += `<g stroke="#fff" stroke-opacity=".1" fill="none" stroke-width="1.6"><path d="M24 62h14M60 60h70v40M134 132h14M178 142h60v-12M163 128V50h20M244 130v34h80M305 90h13M300 118h18M70 158v20h66"/></g>`;
    // mounting holes
    [[52, 184], [346, 170], [26, 108]].forEach(([x, y]) => { s += `<circle cx="${x}" cy="${y}" r="6.200" fill="#d8b44c"/><circle cx="${x}" cy="${y}" r="4.200" fill="#14574a"/>`; });
    // USB-C socket
    s += `<rect x="-6" y="50" width="30" height="24" rx="7" fill="url(#sbMetal)" stroke="#6b7580" stroke-width="1"/><path d="M0 56h16M0 68h16" stroke="#8b95a0" stroke-width="1"/><rect x="18" y="53" width="5" height="4" fill="#d8b44c"/><rect x="18" y="67" width="5" height="4" fill="#d8b44c"/>`;
    // barrel jack
    s += `<rect x="-8" y="150" width="44" height="40" rx="4" fill="#15171a"/><rect x="-8" y="150" width="44" height="9" rx="4" fill="#30343a"/><rect x="-8" y="164" width="30" height="14" rx="7" fill="#232629"/><rect x="34" y="158" width="5" height="6" fill="#cfd6de"/><rect x="34" y="176" width="5" height="6" fill="#cfd6de"/>`;
    // reset button
    s += `<rect x="8" y="12" width="20" height="20" rx="3" fill="url(#sbMetal)" stroke="#6b7580" stroke-width=".8"/><circle cx="18" cy="22" r="5.800" fill="#1b1e23"/><circle cx="16.500" cy="20.500" r="1.800" fill="#fff" opacity=".25"/>`;
    // built-in LED "L" and power LED
    if (l13 > 0.02) s += `<circle cx="43" cy="59" r="11" fill="#ffb81f" opacity="${(0.6 * l13).toFixed(2)}"/>`;
    s += `<rect x="38" y="56" width="10" height="6" rx="1.2" fill="${l13 > 0.05 ? '#ffe89a' : '#7a6420'}" stroke="#cfd6de" stroke-width=".6"/><text x="52" y="62.500" class="b-lab">L</text>`;
    // the ON light only glows when the board has power
    s += (powered ? `<circle cx="43" cy="71" r="7" fill="#35d07f" opacity=".35"/>` : '') + `<rect x="38" y="68" width="10" height="6" rx="1.2" fill="${powered ? '#7df0b0' : '#255c40'}" stroke="#cfd6de" stroke-width=".6"/><text x="52" y="74.500" class="b-lab">ON</text>`;
    s += `<text x="66" y="86" class="b-name">UNO-style board</text><text x="66" y="96" class="b-sub">runs MicroPython</text>`;
    // Wi-Fi module: antenna strip and metal shield
    s += `<rect x="63" y="108" width="72" height="52" rx="2" fill="#000" opacity=".25"/><rect x="62" y="106" width="19" height="52" fill="#16181b"/>` +
      `<path d="M66 111h11v6.500h-11v6.500h11v6.500h-11v6.500h11v6.500h-11v6.500h11" fill="none" stroke="#d8b44c" stroke-width="1.5"/>` +
      `<rect x="81" y="106" width="53" height="52" rx="2" fill="url(#sbMetal)" stroke="#6b7580" stroke-width=".9"/><rect x="85" y="110" width="45" height="44" rx="1.5" fill="none" stroke="#8b95a0" stroke-width=".7"/><circle cx="89" cy="114" r="1.3" fill="#6b7580"/>`;
    // microcontroller (square chip with legs on all four sides)
    for (let i = 0; i < 8; i++) {
      const o = 150.500 + i * 3.600;
      s += `<rect x="${o}" y="125.500" width="1.800" height="3.500" fill="#cfd6de"/><rect x="${o}" y="157" width="1.800" height="3.500" fill="#cfd6de"/>` +
        `<rect x="145.500" y="${o - 20}" width="3.500" height="1.800" fill="#cfd6de"/><rect x="177" y="${o - 20}" width="3.500" height="1.800" fill="#cfd6de"/>`;
    }
    s += `<rect x="148" y="128" width="30" height="30" rx="2" fill="#17191c"/><rect x="149.500" y="129.500" width="27" height="27" rx="1.500" fill="none" stroke="#fff" stroke-opacity=".08"/><circle cx="153" cy="133" r="1.500" fill="#4a5059"/>`;
    // 12 x 8 LED matrix: shows a heart while a program runs
    s += `<rect x="183" y="50" width="122" height="80" rx="4" fill="#084c5a"/>`;
    for (let r = 0; r < 8; r++) for (let c = 0; c < 12; c++) {
      const on = running && HEART[r][c] === 'X', x = 188.500 + c * 9.600, y = 55.500 + r * 9.200;
      s += `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="5.400" height="4.600" rx="1" fill="${on ? '#ff4336' : '#6a2f2c'}"${on ? ' stroke="#ffb3ab" stroke-width=".6"' : ''}/>`;
    }
    // Qwiic-style connector and the 6-pin programming header
    s += `<rect x="318" y="70" width="26" height="16" rx="2" fill="#15171a"/>` + [0, 1, 2, 3].map((i) => `<rect x="${322 + i * 5}" y="73" width="2.400" height="10" fill="#d8b44c"/>`).join('');
    s += `<rect x="318" y="104" width="24" height="40" rx="2" fill="#15171a"/>` + [112, 124, 136].map((y) => `<circle cx="325" cy="${y}" r="2.700" fill="#d8b44c"/><circle cx="335" cy="${y}" r="2.700" fill="#d8b44c"/>`).join('');
    // small surface-mount parts
    [[96, 60, 7, 3.500, '#b98d57'], [110, 60, 7, 3.500, '#14161a'], [124, 60, 7, 3.500, '#b98d57'], [142, 70, 3.500, 7, '#14161a'], [140, 100, 7, 3.500, '#b98d57'],
      [192, 140, 7, 3.500, '#14161a'], [206, 150, 7, 3.500, '#b98d57'], [224, 146, 3.500, 7, '#14161a'], [262, 150, 7, 3.500, '#b98d57'], [282, 146, 7, 3.500, '#14161a'],
      [100, 172, 7, 3.500, '#14161a'], [118, 176, 7, 3.500, '#b98d57'], [300, 152, 3.500, 7, '#b98d57']].forEach((a) => { s += smd(...a); });
    s += `<rect x="232" y="140" width="16" height="7" rx="3.500" fill="url(#sbMetal)" stroke="#6b7580" stroke-width=".6"/>`;
    // pin headers
    s += `<rect x="34" y="5" width="316" height="20" rx="2.500" fill="#101215"/><rect x="34" y="5" width="316" height="3" rx="1.500" fill="#fff" opacity=".1"/>`;
    s += `<rect x="140" y="${H - 25}" width="216" height="20" rx="2.500" fill="#101215"/><rect x="140" y="${H - 25}" width="216" height="3" rx="1.500" fill="#fff" opacity=".1"/>`;
    s += `<text x="${W - 8}" y="56" text-anchor="end" class="b-sub">DIGITAL</text><text x="230" y="${H - 42}" class="b-sub">ANALOG IN</text><text x="144" y="${H - 42}" class="b-sub">POWER</text>`;
    s += '</g>';
    Object.values(PINS).forEach((p) => {
      const ty = p.side === 'top' ? p.y + 31 : p.y - 21;
      s += `<rect x="${p.x - 7.500}" y="${p.y - 7.500}" width="15" height="15" rx="2.500" fill="#2c3037"/><rect x="${p.x - 4}" y="${p.y - 4}" width="8" height="8" rx="1" fill="#050607"/><rect x="${p.x - 4}" y="${p.y - 4}" width="8" height="2" fill="#d8b44c" opacity=".55"/>`;
      s += `<text x="${p.x}" y="${ty}" text-anchor="middle" class="b-pin${p.net === '5V' ? ' v5' : p.net === 'GND' ? ' gnd' : ''}">${p.label}</text>`;
    });
    return s;
  };
})();
