/* Sparkbench — the user interface: bench, block editor, code view, missions. */
(function () {
  const SB = window.SB;
  const $ = (s, r) => (r || document).querySelector(s);
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  const svg = $('#bench'), panel = $('#panel'), paletteEl = $('#palette'), progEl = $('#program');
  const pyEl = $('#py'), outEl = $('#out'), hintEl = $('#benchHint'), tourCard = $('#tourCard'), runBtn = $('#runBtn');

  /* ---------- saved state ---------- */
  const KEY = 'sparkbench.v1';
  let store = { mode: 'mission', mi: 0, done: {}, frees: {}, board: null, lastMi: {}, m: {}, editor: 'blocks' }; // board: worked out below when the save does not name one
  let newHere = true; // nothing saved in this browser yet: a first visit
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (raw && raw.m && typeof raw.mi === 'number') { store = Object.assign(store, raw); newHere = false; }
  } catch (e) { /* storage may be blocked; the app still works */ }
  store.mi = clamp(store.mi | 0, 0, SB.MISSIONS.length - 1);
  if (store.editor !== 'python') store.editor = 'blocks';
  if (!store.frees || typeof store.frees !== 'object') store.frees = {};
  if (store.free) { store.frees.uno = store.frees.uno || store.free; delete store.free; } // from before there were two boards
  /* One board is chosen for the whole app (the dropdown in the top bar). The current mission always belongs to it. */
  const boardOf = (i) => (SB.MISSIONS[i] && SB.MISSIONS[i].board) || 'uno';
  /* The order missions are played in: board by board. A save remembers a mission by its place in SB.MISSIONS, so
     new missions are added at the end of that list, and this is what puts each one with its own board. */
  const playOrder = Object.keys(SB.BOARDS).flatMap((id) => SB.MISSIONS.map((x, i) => i).filter((i) => boardOf(i) === id));
  if (!store.lastMi || typeof store.lastMi !== 'object') store.lastMi = {};
  if (!SB.BOARDS[store.board]) store.board = store.mode === 'free' && SB.BOARDS[store.freeBoard] ? store.freeBoard : boardOf(store.mi);
  delete store.freeBoard;
  function missionFor(board) { // where they last were on this board, or its first mission
    const last = store.lastMi[board];
    return last != null && SB.MISSIONS[last] && boardOf(last) === board ? last : Math.max(0, SB.MISSIONS.findIndex((x, i) => boardOf(i) === board));
  }
  if (boardOf(store.mi) !== store.board) store.mi = missionFor(store.board);
  // Put the saved board on the bench straight away: everything below reads pins from the current board.
  SB.useBoard(store.board);
  let saveTimer = null;
  function save() {
    remember(); // every change is saved, so this is also where Undo learns about it
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => { try { localStorage.setItem(KEY, JSON.stringify(store)); } catch (e) { /* ignore */ } }, 300);
  }
  // do not lose the last change if the page is closed or reloaded straight after it
  window.addEventListener('pagehide', () => { try { localStorage.setItem(KEY, JSON.stringify(store)); } catch (e) { /* ignore */ } });

  /* ---------- anonymous counts ----------
     The app tells its web host a few things, so we can see where learners get stuck: that the page was opened,
     that a mission was started or finished, that the answer was shown, and which step someone was on when they
     left. Each goes as one short phrase ("visit", "finish:blink") and the host only adds one to a total (count.php).
     Nothing says who it was: no name, no id, no cookie, nothing typed or built. The notes in store.tally never
     leave this browser; they only stop the same thing being counted twice.
     Add ?counts to the address to watch what is sent. ?counts=off stops this browser being counted; ?counts=on undoes it. */
  const openedAt = Date.now(), counted = [], countAsk = /[?&]counts(?:=(\w+))?/.exec(location.search);
  if (!store.tally || typeof store.tally !== 'object') store.tally = {};
  if (countAsk && countAsk[1] === 'off') store.tally.off = 1;
  if (countAsk && countAsk[1] === 'on') delete store.tally.off;
  function count(what) {
    counted.push(what);
    if (countAsk) showCounts();
    if (store.tally.off) return;
    try { navigator.sendBeacon('count.php', what); } catch (e) { /* counting must never get in a learner's way */ }
  }
  function countOnce(what) { // once for each browser, however often it happens
    if (store.tally[what]) return;
    store.tally[what] = 1; save(); count(what);
  }
  function showCounts() {
    let box = $('#countBox');
    if (!box) { box = document.body.appendChild(document.createElement('div')); box.id = 'countBox'; box.className = 'count-box'; }
    box.innerHTML = `<b>Counts preview</b><span>${store.tally.off ? 'This browser is not being counted. These would have been sent:' : 'Sent as totals. Nothing here says who you are.'}</span><ol>${counted.map((c) => `<li>${esc(c)}</li>`).join('')}</ol>`;
  }
  let freeCounted = false; // Free build is counted once for each time the page is opened
  count('visit');
  if (newHere) count('first');
  // the step someone was on when they left a mission they had started and not finished
  window.addEventListener('pagehide', () => {
    const m = mission();
    if (m && store.tally['start:' + m.id] && !store.done[m.id]) count(`stop:${m.id}:${[...panel.querySelectorAll('.step')].findIndex((el) => !el.classList.contains('done'))}`);
  });

  delete store.power; // power used to be shared; now every mission (and the free bench) has its own
  /* Each bench starts unplugged, so powering the board is the first job in every mission. */
  const power = () => { const w = ws(); return w.power || (w.power = { usb: false, batt: false }); };
  const powered = () => { const p = power(); return !!(p.usb || p.batt); };
  const mission = () => (store.mode === 'mission' ? SB.MISSIONS[store.mi] : null);
  /* Make a saved bench and program safe to use: drop anything this version, or this board, does not know. */
  function repair(w) {
    if (!w.bench || !Array.isArray(w.bench.parts)) w.bench = { parts: [], wires: [] };
    if (!Array.isArray(w.bench.wires)) w.bench.wires = [];
    if (!Array.isArray(w.program)) w.program = [];
    if (!w.got || typeof w.got !== 'object') w.got = {};
    const b = w.bench;
    b.parts = b.parts.filter((p) => p && SB.PARTS[p.type] && typeof p.x === 'number' && typeof p.y === 'number');
    b.parts.forEach((p) => { // every control a part has gets a sensible value, whatever was saved
      const saved = p.input && typeof p.input === 'object' ? p.input : {}, fresh = SB.PARTS[p.type].input || {};
      p.input = Object.assign({}, saved);
      Object.keys(fresh).forEach((k) => { if (typeof saved[k] !== typeof fresh[k] || Number.isNaN(saved[k])) p.input[k] = fresh[k]; });
      if (p.input.pressed) p.input.pressed = false;
    });
    b.wires = b.wires.filter((x) => {
      const leg = (id, term) => { const p = b.parts.find((p) => p.id === id); return !!p && SB.PARTS[p.type].terms.some((t) => t.id === term); };
      return !!x && leg(x.part, x.term) && (x.to ? leg(x.to.part, x.to.term) : !!SB.PINS[x.pin]);
    });
    const keep = (list) => list.filter((blk) => blk && SB.BLOCKS[blk.type] && blk.f && typeof blk.f === 'object').map((blk) => {
      if (SB.BLOCKS[blk.type].body) blk.body = keep(Array.isArray(blk.body) ? blk.body : []);
      if (SB.BLOCKS[blk.type].else) blk.else = keep(Array.isArray(blk.else) ? blk.else : []);
      return blk;
    });
    w.program = keep(w.program);
    return w;
  }

  /* which board is on the bench: each mission names its own; Free build has a picker and one bench per board */
  const curBoard = () => store.board;
  function ws() {
    if (store.mode === 'free') return store.frees[store.board] || (store.frees[store.board] = { bench: { parts: [], wires: [] }, program: [], got: {} });
    const m = mission();
    return store.m[m.id] || (store.m[m.id] = { bench: SB.missionBench(m), program: [], got: {} });
  }

  /* ---------- simulator state ---------- */
  const hw = new SB.Hardware(() => ws().bench);
  let runner = null, running = false, mem = {}, lastSig = '';
  const shown = {}; // servo angles as drawn, eased toward their target
  let pending = null, pointer = null, gesture = null; // wiring in progress
  let tourOn = false, tourKey = null, soundOn = true;
  let infoPart = null; // id of the part whose i card is open
  let benchDirty = true;
  const dirty = () => { benchDirty = true; };

  /* ---------- bench drawing ---------- */
  const WIRE_COLORS = ['#ffcf33', '#4aa8ff', '#ff8fd0', '#9be28c', '#ffffff', '#ff9d5c', '#c7a6ff', '#5fe3d6'];
  function wireColor(pin) {
    const net = SB.PINS[pin].net;
    if (net === 'GND') return '#20262d';
    if (net === '5V') return '#e5483d';
    if (net === '3V3') return '#ff8a3d';
    return WIRE_COLORS[(SB.pinNum(pin) + (SB.isAnalog(pin) && !SB.isDigital(pin) ? 3 : 0)) % WIRE_COLORS.length];
  }
  /* the colour for everything joined to this leg: its board pin's colour, or grey if it does not reach the board yet */
  function netColor(bench, part, term) { const pin = SB.pinOf(bench, part, term) || SB.pinOf(bench, part, term, 'closed'); return pin ? wireColor(pin) : '#c9d0d8'; }
  function renderBench() {
    const b = ws().bench;
    hw.powered = powered();
    let s = SB.DEFS + SB.drawBoard(hw, running, hw.powered) + SB.drawPower(power());
    b.parts.forEach((p) => {
      const d = SB.PARTS[p.type], v = SB.view(b, hw, p), fl = SB.isFlipped(p);
      if (p.type === 'oled' && v.on) v.url = SB.oledImage(hw.oleds[SB.screenNo(p.n)]);
      if (p.type === 'servo') v.shown = shown[p.id] || 0;
      if (p.type === 'motor') v.spin = shown[p.id] || 0;
      s += `<g transform="translate(${p.x} ${p.y})" class="part" data-act="part" data-part="${p.id}">`;
      s += `<rect width="${d.w}" height="${d.h}" fill="transparent"/>`; // grab area
      // The artwork is drawn legs-down; flip it to face the board and mirror it if Tidy up turned the part around.
      s += `<g transform="translate(${d.w / 2} ${d.h / 2}) scale(${p.mirror ? -1 : 1} ${fl ? -1 : 1}) translate(${-d.w / 2} ${-d.h / 2})">`;
      d.terms.forEach((t) => { if (12 + (t.ext || 0) > 1) s += `<line x1="${t.x}" y1="${d.h - 1}" x2="${t.x}" y2="${d.h + 12 + (t.ext || 0)}" class="leg"/>`; });
      s += d.art(p, v) + '</g>';
      if (d.ui) s += d.ui(p, v, fl);
      s += `<text x="${d.w / 2}" y="${fl ? d.h + 14 : -5}" text-anchor="middle" class="p-name">${esc(d.name(p))}</text>`;
      d.terms.forEach((t) => { if (t.label) s += `<text x="${SB.termX(p, t) + (t.dx || 0) * (p.mirror ? -1 : 1)}" y="${fl ? 19 : d.h - 15}" text-anchor="middle" class="p-term">${t.label}</text>`; });
      // the i button sits under the remove button (or in its place in missions, where parts cannot be removed)
      const iy = store.mode === 'free' ? 25 : 3;
      if (infoPart === p.id) s += `<rect x="-5" y="-16" width="${d.w + 10}" height="${d.h + 34}" rx="10" class="pinfo-ring"/>`;
      s += `<g data-act="partinfo" data-part="${p.id}" class="pinfo${infoPart === p.id ? ' on' : ''}"><title>What is this part?</title><circle cx="${d.w - 3}" cy="${iy}" r="9"/><text x="${d.w - 3}" y="${iy + 4.500}" text-anchor="middle">i</text></g>`;
      if (store.mode === 'free') s += `<g data-act="delpart" data-part="${p.id}" class="del"><title>Remove part</title><circle cx="${d.w - 3}" cy="3" r="9"/><path d="M${d.w - 7} -1l8 8m0-8l-8 8"/></g>`;
      s += '</g>';
    });
    let around = 0;
    b.wires.forEach((w, i) => {
      const p = b.parts.find((p) => p.id === w.part);
      if (!p) return;
      if (w.to) { // a wire from one part's leg to another's
        const q = b.parts.find((x) => x.id === w.to.part);
        if (!q) return;
        const a = SB.termPos(p, w.term), c = SB.termPos(q, w.to.term), col = netColor(b, w.part, w.term);
        const bend = Math.max(24, Math.min(46, Math.abs(c.x - a.x) / 4));
        const path = `M${a.x} ${a.y}C${a.x} ${a.y + a.dir * bend} ${c.x} ${c.y + c.dir * bend} ${c.x} ${c.y}`;
        s += `<g class="wire" data-act="wire" data-i="${i}"><title>Click to remove this wire</title><path d="${path}" class="w-out"/><path d="${path}" class="w-in" stroke="${col}"/></g>`;
        return;
      }
      if (!SB.PINS[w.pin]) return;
      const a = SB.termPos(p, w.term), c = SB.pinPos(w.pin), col = wireColor(w.pin), B = SB.BOARD;
      let path;
      if (a.dir === c.dir && (a.dir > 0 ? a.y < B.y : a.y > B.y + B.h)) {
        // The pin is on the far edge of the board: go around the side instead of across the board.
        const k = around++ % 4, left = (a.x + c.x) / 2 < B.x + B.w / 2;
        const xs = left ? B.x - 30 - k * 8 : B.x + B.w + 14 + k * 8;
        path = `M${a.x} ${a.y}V${a.y + a.dir * (7 + k * 4)}H${xs}V${c.y + c.dir * (27 + k * 5)}H${c.x}V${c.y}`;
      } else path = `M${a.x} ${a.y}C${a.x} ${a.y + a.dir * 44} ${c.x} ${c.y + c.dir * (56 + (i % 4) * 9)} ${c.x} ${c.y}`;
      s += `<g class="wire" data-act="wire" data-i="${i}"><title>Click to remove this wire</title><path d="${path}" class="w-out"/><path d="${path}" class="w-in" stroke="${col}"/><circle cx="${c.x}" cy="${c.y}" r="5" fill="${col}"/></g>`;
    });
    b.parts.forEach((p) => SB.PARTS[p.type].terms.forEach((t) => {
      const q = SB.termPos(p, t.id);
      const pend = pending && pending.kind === 'term' && pending.part === p.id && pending.term === t.id;
      const wire = b.wires.some((w) => (w.part === p.id && w.term === t.id && (w.to || SB.PINS[w.pin])) || (w.to && w.to.part === p.id && w.to.term === t.id));
      // a wired leg takes the colour of its wire, so both ends of a wire match
      const fill = wire && !pend ? ` style="fill:${netColor(b, p.id, t.id)}"` : '';
      s += `<g data-act="term" data-part="${p.id}" data-term="${t.id}" class="term${pend ? ' pend' : ''}${wire ? ' wired' : ''}"><circle cx="${q.x}" cy="${q.y}" r="13" fill="transparent"/><circle cx="${q.x}" cy="${q.y}" r="6" class="dot"${fill}/></g>`;
    }));
    Object.values(SB.PINS).forEach((p) => {
      const pend = pending && pending.kind === 'pin' && pending.pin === p.id;
      const half = SB.board.pitch / 2 - 1, ring = SB.board.pitch * 0.7;
      s += `<g data-act="pin" data-pin="${p.id}" class="pinhit${pend ? ' pend' : ''}"><title>${esc((p.net === 'GND' || p.net === '3V3' ? p.net : p.id) + (p.note ? ' (special pin: ' + p.note + ')' : ''))}</title><rect x="${p.x - half}" y="${p.y - half - 2}" width="${half * 2}" height="${half * 2 + 4}" fill="transparent"/><rect class="ring" x="${p.x - ring / 2}" y="${p.y - ring / 2}" width="${ring}" height="${ring}" rx="4"/></g>`;
    });
    if (pending && pointer && gesture && gesture.type === 'wire') {
      const a = pending.kind === 'term' ? SB.termPos(b.parts.find((p) => p.id === pending.part), pending.term) : SB.pinPos(pending.pin);
      s += `<path class="rubber" d="M${a.x} ${a.y}L${pointer.x} ${pointer.y}"/>`;
    }
    if (tourOn) s += SB.drawTour(tourKey);
    svg.innerHTML = s;
    $('#tidyBtn').hidden = !b.wires.length;
    svg.classList.toggle('arm-pins', !!pending && pending.kind === 'term');
    svg.classList.toggle('arm-terms', !!pending);
    hintEl.textContent = tourOn ? 'Click a number to learn about that part of the board.'
      : !powered() && !pending ? `The board has no power. Click the computer or the ${SB.board.plugs.alt.label.toLowerCase()} to plug it in.`
      : pending ? (pending.kind === 'term' ? 'Now click a pin on the board, or a leg on another part, to finish the wire.' : 'Now click a leg on a part to finish the wire.')
      : b.parts.length ? 'Click a leg, then a board pin or another leg, to add a wire. Click a wire to remove it.'
      : store.mode === 'free' ? 'Add parts from the drawer below.' : 'No parts needed for this one. The board has its own light.';
  }

  /* ---------- bench interaction ---------- */
  function svgPt(e) {
    const pt = svg.createSVGPoint();
    pt.x = e.clientX; pt.y = e.clientY;
    const m = svg.getScreenCTM();
    return m ? pt.matrixTransform(m.inverse()) : { x: 0, y: 0 }; // untestable: Chrome, which runs the tests, always has a matrix; Firefox has none while the bench is hidden
  }
  const endOf = (el) => (el.dataset.act === 'term' ? { kind: 'term', part: el.dataset.part, term: el.dataset.term } : { kind: 'pin', pin: el.dataset.pin });
  /* a wire can run from a leg to a board pin, or from a leg to a different leg */
  const canLink = (a, b) => !!a && !!b && !(a.kind === 'pin' && b.kind === 'pin') && !(a.kind === 'term' && b.kind === 'term' && a.part === b.part && a.term === b.term);
  function link(a, b) {
    const bench = ws().bench;
    if (!canLink(a, b)) return;
    if (a.kind === 'term' && b.kind === 'term') { // leg to leg: a leg can have several of these
      const same = (w, x, y) => w.to && w.part === x.part && w.term === x.term && w.to.part === y.part && w.to.term === y.term;
      if (!bench.wires.some((w) => same(w, a, b) || same(w, b, a))) bench.wires.push({ part: a.part, term: a.term, to: { part: b.part, term: b.term } });
    } else { // leg to board pin: a leg has one of these, so a new one replaces the old
      const t = a.kind === 'term' ? a : b, p = a.kind === 'pin' ? a : b;
      bench.wires = bench.wires.filter((w) => !(w.pin && w.part === t.part && w.term === t.term));
      bench.wires.push({ part: t.part, term: t.term, pin: p.pin });
    }
    benchChanged();
  }
  function benchChanged() { save(); dirty(); refreshSteps(); }
  function applySlider(pt) {
    const g = gesture, p = ws().bench.parts.find((p) => p.id === g.part);
    if (!p) return;
    p.input[g.key] = Math.round(g.min + clamp((pt.x - p.x - g.x0) / (g.x1 - g.x0), 0, 1) * (g.max - g.min));
    dirty();
  }
  /* dragging a joystick: the stick follows the pointer, inside its round travel */
  function applyPad(pt) {
    const g = gesture, p = ws().bench.parts.find((p) => p.id === g.part);
    if (!p) return;
    let dx = (pt.x - p.x - g.cx) / g.r, dy = (pt.y - p.y - g.cy) / g.r;
    const len = Math.hypot(dx, dy);
    if (len > 1) { dx /= len; dy /= len; }
    p.input.x = Math.round(50 + dx * 50); p.input.y = Math.round(50 - dy * 50);
    dirty();
  }

  svg.addEventListener('pointerdown', (e) => {
    if (e.button) return;
    const el = e.target.closest('[data-act]'), bench = ws().bench, pt = svgPt(e);
    // any other click on the bench puts the part card away
    if (infoPart && !(el && el.dataset.act === 'partinfo')) { infoPart = null; showTour(); }
    if (!el) { pending = null; dirty(); return; }
    e.preventDefault();
    const act = el.dataset.act, part = el.dataset.part && bench.parts.find((p) => p.id === el.dataset.part);
    if (act === 'tour') { tourKey = el.dataset.k; showTour(); }
    else if (act === 'power') {
      const k = el.dataset.k;
      power()[k] = !power()[k];
      pending = null;
      if (running && !powered()) { stop(); log('The board lost power, so the program stopped.', 'warn'); showTab('out'); }
      benchChanged();
    }
    else if (act === 'term' || act === 'pin') {
      const here = endOf(el);
      if (canLink(pending, here)) { link(pending, here); pending = null; }
      else { pending = here; pointer = pt; gesture = { type: 'wire', moved: false, x0: e.clientX, y0: e.clientY }; }
    } else if (act === 'wire') { bench.wires.splice(Number(el.dataset.i), 1); pending = null; benchChanged(); }
    else if (act === 'press' && part) { part.input.pressed = true; gesture = { type: 'press', part: part.id }; }
    else if (act === 'slider' && part) {
      const d = el.dataset;
      gesture = { type: 'slider', part: part.id, key: d.key, x0: +d.x0, x1: +d.x1, min: +d.min, max: +d.max };
      applySlider(pt);
    } else if (act === 'pad' && part) {
      gesture = { type: 'pad', part: part.id, cx: +el.dataset.cx, cy: +el.dataset.cy, r: +el.dataset.r };
      applyPad(pt);
    } else if (act === 'partinfo' && part) {
      const next = infoPart === part.id ? null : part.id;
      if (tourOn) setBoardTour(false);
      infoPart = next; pending = null;
      showTour();
    } else if (act === 'delpart' && part) {
      bench.parts = bench.parts.filter((p) => p !== part);
      bench.wires = bench.wires.filter((w) => w.part !== part.id && !(w.to && w.to.part === part.id));
      pending = null; benchChanged(); // (an open i card was already put away by this click)
      if (part.type === 'oled') renderProgram();
    } else if (act === 'part' && part) { pending = null; gesture = { type: 'move', part: part.id, dx: pt.x - part.x, dy: pt.y - part.y }; }
    dirty();
  });
  window.addEventListener('pointermove', (e) => {
    if (!gesture) return;
    const pt = svgPt(e);
    if (gesture.type === 'wire') {
      if (Math.hypot(e.clientX - gesture.x0, e.clientY - gesture.y0) > 8) gesture.moved = true;
      pointer = pt; dirty();
    } else if (gesture.type === 'slider') applySlider(pt);
    else if (gesture.type === 'pad') applyPad(pt);
    else if (gesture.type === 'move') {
      const p = ws().bench.parts.find((p) => p.id === gesture.part);
      if (!p) return;
      const d = SB.PARTS[p.type];
      p.x = Math.round(clamp(pt.x - gesture.dx, 4, SB.VIEW.w - d.w - 4));
      p.y = Math.round(clamp(pt.y - gesture.dy, 16, SB.VIEW.h - d.h - 62));
      dirty();
    }
  });
  function endGesture(e) {
    if (!gesture) return;
    const g = gesture;
    gesture = null;
    if (g.type === 'wire') {
      if (g.moved) {
        const under = document.elementFromPoint(e.clientX, e.clientY);
        const el = under && under.closest('[data-act="term"],[data-act="pin"]');
        if (el && pending) link(pending, endOf(el));
        pending = null;
      }
      pointer = null;
    } else if (g.type === 'press') {
      const p = ws().bench.parts.find((p) => p.id === g.part);
      if (p) p.input.pressed = false;
    } else if (g.type === 'pad') { // let go and the stick springs back to the middle
      const p = ws().bench.parts.find((p) => p.id === g.part);
      if (p) { p.input.x = 50; p.input.y = 50; }
    } else save();
    dirty();
  }
  window.addEventListener('pointerup', endGesture);
  window.addEventListener('pointercancel', endGesture);

  /* ---------- tidy up ---------- */
  function tidy() {
    const b = ws().bench;
    if (!b.parts.length) return;
    pending = null;
    SB.tidy(b);
    benchChanged();
  }
  $('#tidyBtn').addEventListener('click', tidy);

  /* ---------- expand a panel to fill the window ---------- */
  function setExpanded(which) { // 'bench', 'blocks', 'code' or null
    document.body.classList.toggle('max-bench', which === 'bench');
    document.body.classList.toggle('max-blocks', which === 'blocks');
    document.body.classList.toggle('max-code', which === 'code');
    document.querySelectorAll('.expand-btn').forEach((btn) => {
      const on = btn.dataset.expand === which;
      btn.setAttribute('aria-pressed', on);
      btn.querySelector('span').textContent = on ? 'Shrink' : 'Expand';
      btn.title = on ? 'Back to the normal view (Esc)' : 'Fill the window';
    });
  }
  document.querySelectorAll('.expand-btn').forEach((btn) => btn.addEventListener('click', () =>
    setExpanded(btn.getAttribute('aria-pressed') === 'true' ? null : btn.dataset.expand)));
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (!sheet.hidden) return closeSheet();
    if (e.target.closest('input, select')) return;
    if (guideAt >= 0) showGuide(-1); else setExpanded(null);
  });

  /* ---------- tour ---------- */
  /* One card serves both the board guide and the i button on a part. */
  function showTour() {
    const p = infoPart && ws().bench.parts.find((p) => p.id === infoPart);
    if (infoPart && !p) infoPart = null; // untestable: every way of removing a part closes its card first
    tourCard.hidden = !tourOn && !p;
    tourCard.classList.toggle('wide', !!p);
    // keep the card off the part it is describing: it goes to the opposite corner of the bench
    tourCard.classList.toggle('at-right', !!p && p.x + SB.PARTS[p.type].w / 2 < SB.VIEW.w / 2);
    tourCard.classList.toggle('at-low', !!p && !SB.isFlipped(p));
    if (p) {
      const d = SB.PARTS[p.type], i = d.info;
      const tag = i.kind === 'analog' ? 'Analog' : 'Digital';
      tourCard.innerHTML = `<button type="button" class="card-x" data-close aria-label="Close">×</button><b>${esc(d.name(p))}</b><p>${esc(i.does)}</p>` +
        `<dl class="pins">${d.terms.map((t, n) => `<div><dt>${esc(t.label || 'Leg ' + (n + 1))}</dt><dd>${esc(i.pins[t.id])}</dd></div>`).join('')}</dl>` +
        `<p class="sig"><span class="tag ${i.kind}">${tag} ${i.dir === 'out' ? 'output' : 'input'}</span>${esc(i.signal)}</p>`;
    } else {
      const t = tourKey && SB.TOUR[tourKey];
      tourCard.innerHTML = t ? `<b>${esc(t.t)}</b>${esc(t.d)}` : '<b>Meet the board</b>Click a number on the board to find out what that part does. Click Board again to close.';
    }
    dirty();
  }
  tourCard.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) { infoPart = null; showTour(); } });
  function setBoardTour(on) {
    infoPart = null;
    tourOn = on; tourKey = null; pending = null;
    $('#boardInfoBtn').setAttribute('aria-pressed', tourOn);
    showTour();
  }
  $('#boardInfoBtn').addEventListener('click', () => setBoardTour(!tourOn));

  /* ---------- "Take a tour": walks through the areas of the page, one spotlight at a time ---------- */
  const guide = $('#guide'), guideSpot = $('#guideSpot'), guideCard = $('#guideCard');
  const GUIDE = [
    { el: '.bench-wrap', t: 'The workbench', d: () => 'Your board and parts live here. Click a leg on a part, then a pin on the board, to connect a wire. Click the computer or the battery to give the board power.' },
    { el: '.bench-tools', t: 'Bench buttons', d: () => 'Board explains what each piece of the board does. Expand makes the bench fill the whole window. Tidy, which appears once there are wires, untangles them.' },
    { el: '#panel', t: () => (store.mode === 'free' ? 'Parts drawer' : 'Your mission'), d: () => (store.mode === 'free'
      ? 'In Free build you choose the parts. Click one to put it on the bench.'
      : 'Pick a mission with the numbered circles. Each step gets a green tick when you have done it. Stuck? Open a hint.') },
    { el: '#palette', t: 'Blocks', d: () => 'These are the pieces of your program. Drag one across, or click it to add it at the end.' },
    { el: '#program', t: 'Your program', d: () => 'Blocks run from top to bottom. Blocks inside “repeat forever” run again and again. Drag a block out to delete it.' },
    { el: '.code', t: 'MicroPython and Output', d: () => (pyMode() ? 'Type your MicroPython here. The blocks above rebuild themselves to match. The Output tab shows wiring problems and anything your program prints.' : 'This is the real code your blocks make. The Output tab shows wiring problems and anything your program prints.') },
    { el: '#boardPick', t: 'Choose a board', d: () => 'Pick which board is on the bench. Each board has its own missions and its own Free build bench.' },
    { el: '#editorSeg', t: 'Blocks or Python', d: () => 'Choose how to write your program. Build it from blocks, or type the Python yourself and watch the blocks follow.' },
    { el: '.seg', t: 'Missions or Free build', d: () => 'Missions teach you one idea at a time. Free build is an open bench for your own inventions.' },
    { el: '#keepTools', t: 'Undo, save and share', d: () => 'Undo takes back your last change, and Redo puts it back. Save & share keeps your work in a file, or makes a link you can send to a friend.' },
    { el: '#runBtn', t: 'Run', d: () => 'Starts your program on the board. Press it again to stop.' },
  ];
  let guideAt = -1;
  function placeGuide() {
    if (guideAt < 0) return;
    const step = GUIDE[guideAt], r = $(step.el).getBoundingClientRect(), vw = window.innerWidth, vh = window.innerHeight;
    Object.assign(guideSpot.style, { left: r.left - 5 + 'px', top: r.top - 5 + 'px', width: r.width + 10 + 'px', height: r.height + 10 + 'px' });
    const cw = guideCard.offsetWidth, ch = guideCard.offsetHeight, gap = 14;
    let top, left = clamp(r.left, 12, vw - cw - 12);
    if (r.bottom + gap + ch <= vh - 8) top = r.bottom + gap;            // below
    else if (r.top - gap - ch >= 8) top = r.top - gap - ch;              // above
    else { top = clamp(r.top + r.height / 2 - ch / 2, 8, vh - ch - 8); left = clamp(r.left + r.width / 2 - cw / 2, 12, vw - cw - 12); } // inside a big area
    Object.assign(guideCard.style, { left: left + 'px', top: top + 'px' });
  }
  function showGuide(i) {
    guideAt = i;
    if (i < 0) { guide.hidden = true; return; }
    const step = GUIDE[i], last = i === GUIDE.length - 1;
    guide.hidden = false;
    guideCard.innerHTML = `<p class="eyebrow">${i + 1} of ${GUIDE.length}</p><h2>${esc(typeof step.t === 'function' ? step.t() : step.t)}</h2><p>${esc(step.d())}</p>` +
      `<div class="row"><button type="button" class="btn soft" data-g="close">Close</button><span class="spacer"></span>` +
      (i ? '<button type="button" class="btn soft" data-g="back">Back</button>' : '') + `<button type="button" class="btn" data-g="next">${last ? 'Done' : 'Next'}</button></div>`;
    $(step.el).scrollIntoView({ block: 'nearest' });
    placeGuide();
    guideCard.querySelector('[data-g="next"]').focus();
  }
  $('#guideBtn').addEventListener('click', () => { setExpanded(null); setBoardTour(false); showGuide(0); });
  guideCard.addEventListener('click', (e) => {
    const g = e.target.closest('[data-g]');
    if (!g) return;
    showGuide(g.dataset.g === 'close' ? -1 : g.dataset.g === 'back' ? guideAt - 1 : guideAt + 1 < GUIDE.length ? guideAt + 1 : -1);
  });
  window.addEventListener('resize', placeGuide);
  window.addEventListener('scroll', placeGuide, true);

  /* ---------- block editor ---------- */
  const opt = (v, cur, label) => `<option value="${v}"${v === cur ? ' selected' : ''}>${esc(label || v)}</option>`;
  const sel = (attr, label, opts) => `<select ${attr} aria-label="${label}">${opts}</select>`;
  function field(v, t, path) {
    const P = `data-p="${path}"`;
    switch (t) {
      case 'dpin': return sel(P, 'pin', SB.DPINS.map((p) => opt(p, v)).join(''));
      case 'apin': return sel(P, 'analog pin', SB.APINS.map((p) => opt(p, v)).join(''));
      case 'onoff': return sel(P, 'on or off', opt('on', v, 'ON') + opt('off', v, 'OFF'));
      case 'note': return sel(P, 'note', Object.keys(SB.NOTES).map((n) => opt(n, v)).join(''));
      case 'var': return sel(P, 'variable', [...new Set([...SB.VARS, ...SB.scan(ws().program).vars, v])].map((n) => opt(n, v)).join(''));
      case 'op': return sel(P, 'compare', SB.OPS.map((n) => opt(n, v)).join(''));
      case 'rgb': return sel(P, 'colour', Object.keys(SB.RGB).map((n) => opt(n, v)).join(''));
      case 'scr': // which screen to draw on: only asked when there are two
        return SB.screenNo(v) === 2 || ws().bench.parts.filter((p) => p.type === 'oled').length > 1 ? '<span>on</span>' + sel(P, 'which screen', opt('1', String(SB.screenNo(v)), 'screen 1') + opt('2', String(SB.screenNo(v)), 'screen 2')) : '';
      case 'dir': return sel(P, 'direction', opt('forward', v) + opt('backward', v));
      case 'fill': return sel(P, 'outline or filled', opt('outline', v, 'an outline') + opt('filled', v, 'a filled'));
      case 'num': return `<input type="number" step="any" ${P} value="${Number(v) || 0}" aria-label="number">`;
      case 'text': return `<input type="text" ${P} value="${esc(v)}" maxlength="40" aria-label="words to print">`;
      case 'value': {
        let h = sel(`data-kp="${path}"`, 'kind of value', Object.entries(SB.VALUE_KINDS).map(([k, l]) => opt(k, v.k, l)).join(''));
        if (v.k === 'num') h += field(v.v, 'num', path + '.v');
        else if (v.k === 'knob' || v.k === 'light' || v.k === 'joy') h += field(v.pin, 'apin', path + '.pin');
        else if (v.k === 'temp' || v.k === 'humid') h += field(v.pin, 'dpin', path + '.pin');
        else if (v.k === 'dist') h += '<span>trig</span>' + field(v.trig, 'dpin', path + '.trig') + '<span>echo</span>' + field(v.echo, 'dpin', path + '.echo');
        else if (v.k === 'var') h += field(v.name, 'var', path + '.name');
        return `<span class="slot">${h}</span>`;
      }
      case 'cond': {
        let h = sel(`data-kp="${path}"`, 'kind of question', Object.entries(SB.COND_KINDS).map(([k, l]) => opt(k, v.k, l)).join(''));
        if (v.k === 'cmp') h += field(v.a, 'value', path + '.a') + field(v.op, 'op', path + '.op') + field(v.b, 'value', path + '.b');
        else h += field(v.pin, 'dpin', path + '.pin');
        return `<span class="slot">${h}</span>`;
      }
    }
    return '';
  }
  function blkHtml(b) {
    const d = SB.BLOCKS[b.type];
    let h = `<div class="blk cat-${d.cat}" data-id="${b.id}"><div class="blk-row">`;
    h += d.parts.map((p) => (typeof p === 'string' ? `<span>${p}</span>` : field(b.f[p.f], p.t, p.f))).join('');
    h += '<button type="button" class="blk-x" title="Delete block" aria-label="Delete block">×</button></div>';
    if (d.body) h += `<div class="stack" data-list="${b.id}.body">${b.body.map(blkHtml).join('')}</div>`;
    if (d.else) h += `<div class="blk-row else-row"><span>else</span></div><div class="stack" data-list="${b.id}.else">${b.else.map(blkHtml).join('')}</div>`;
    return h + '</div>';
  }
  function renderProgram() {
    progEl.innerHTML = `<div class="stack root" data-list="root">${ws().program.map(blkHtml).join('')}</div>`;
  }
  function renderPalette() { // only the blocks this board has
    paletteEl.innerHTML = SB.CATS.map((c) => {
      const items = Object.entries(SB.BLOCKS).filter(([t, d]) => d.cat === c.id && SB.blockOnBoard(t));
      return items.length ? `<div class="pal-cat">${c.name}</div>` + items.map(([t, d]) => `<button type="button" class="pal-item cat-${d.cat}" data-type="${t}">${d.label}</button>`).join('') : '';
    }).join('');
  }

  function findBlock(id, list) {
    list = list || ws().program;
    for (let i = 0; i < list.length; i++) {
      const b = list[i];
      if (b.id === id) return { b, list, i };
      const r = (b.body && findBlock(id, b.body)) || (b.else && findBlock(id, b.else));
      if (r) return r;
    }
    return null;
  }
  function getList(path) {
    if (path === 'root') return ws().program;
    const [id, key] = path.split('.'), f = findBlock(id);
    return f ? f.b[key] : null;
  }
  function setPath(obj, path, val) {
    const keys = path.split('.');
    while (keys.length > 1) obj = obj[keys.shift()];
    obj[keys[0]] = val;
  }
  function programChanged(rerender) {
    if (running) stop();
    delete ws().pyText; // typed Python no longer matches; it is written afresh from the blocks when needed
    if (rerender) renderProgram();
    renderCode(); save(); refreshSteps();
  }

  function onField(e) {
    const t = e.target, el = t.closest('.blk');
    if (!el || pyMode()) return;
    const f = findBlock(el.dataset.id);
    if (!f) return;
    if (t.dataset.kp) {
      if (e.type !== 'change') return;
      setPath(f.b.f, t.dataset.kp, SB.KIND_DEFAULT[t.value]());
      programChanged(true);
    } else if (t.dataset.p) {
      setPath(f.b.f, t.dataset.p, t.type === 'number' ? parseFloat(t.value) || 0 : t.value);
      softEdit = true;
      programChanged(false);
    }
  }
  progEl.addEventListener('change', onField);
  progEl.addEventListener('input', onField);
  progEl.addEventListener('click', (e) => {
    const x = e.target.closest('.blk-x');
    if (!x || pyMode()) return;
    const f = findBlock(x.closest('.blk').dataset.id);
    if (f) { f.list.splice(f.i, 1); programChanged(true); }
  });

  /* drag and drop with pointer events, so it works with a mouse and with a finger */
  let drag = null;
  const dropLine = document.createElement('div');
  dropLine.className = 'drop-line';
  function onBlkDown(e) {
    if (e.button || pyMode() || e.target.closest('select,input,.blk-x')) return;
    const pal = e.target.closest('.pal-item'), blk = pal ? null : e.target.closest('.blk');
    if (!pal && !blk) return;
    if (blk) e.preventDefault();
    drag = { x0: e.clientX, y0: e.clientY, started: false, type: pal ? pal.dataset.type : null, id: blk ? blk.dataset.id : null, src: pal || blk, target: null };
    window.addEventListener('pointermove', onBlkMove);
    window.addEventListener('pointerup', onBlkUp);
    window.addEventListener('pointercancel', onBlkCancel);
  }
  function onBlkMove(e) {
    const d = drag;
    if (!d) return; // untestable: this only listens while a drag is under way
    if (!d.started) {
      if (Math.hypot(e.clientX - d.x0, e.clientY - d.y0) < 6) return;
      d.started = true;
      const r = d.src.getBoundingClientRect();
      d.ox = d.x0 - r.left; d.oy = d.y0 - r.top;
      d.ghost = d.src.cloneNode(true);
      d.ghost.classList.add('ghost');
      d.ghost.style.width = r.width + 'px';
      document.body.appendChild(d.ghost);
      if (d.id) d.src.classList.add('dragging');
    }
    d.ghost.style.left = e.clientX - d.ox + 'px';
    d.ghost.style.top = e.clientY - d.oy + 'px';
    const under = document.elementFromPoint(e.clientX, e.clientY);
    let stack = under && under.closest('.stack');
    if (!stack && under && under.closest('#program')) stack = $('.stack.root', progEl);
    if (stack && !progEl.contains(stack)) stack = null; // untestable: block gaps only exist inside the program today
    dropLine.remove();
    d.target = null;
    if (stack) {
      const kids = [...stack.children].filter((c) => c.classList.contains('blk') && c !== d.src);
      let idx = kids.findIndex((k) => { const r = k.getBoundingClientRect(); return e.clientY < r.top + r.height / 2; });
      if (idx < 0) idx = kids.length;
      stack.insertBefore(dropLine, kids[idx] || null);
      d.target = { list: stack.dataset.list, idx };
    }
    d.ghost.classList.toggle('bin', !!d.id && !d.target);
  }
  function endDrag() {
    window.removeEventListener('pointermove', onBlkMove);
    window.removeEventListener('pointerup', onBlkUp);
    window.removeEventListener('pointercancel', onBlkCancel);
    if (drag && drag.ghost) drag.ghost.remove();
    if (drag && drag.src) drag.src.classList.remove('dragging');
    dropLine.remove();
    drag = null;
  }
  function onBlkCancel() { endDrag(); }
  function onBlkUp() {
    const d = drag;
    endDrag();
    if (!d) return; // untestable: this only listens while a drag is under way
    if (!d.started) {
      if (d.type) { // a plain click on the palette adds the block at the end
        ws().program.push(SB.B(d.type));
        programChanged(true);
        progEl.scrollTop = progEl.scrollHeight;
      }
      return;
    }
    let block = null;
    if (d.id) {
      const f = findBlock(d.id);
      if (!f) return;
      if (!d.target) { f.list.splice(f.i, 1); programChanged(true); return; } // dropped outside: delete
      block = f.b;
      f.list.splice(f.i, 1);
    } else if (d.target) block = SB.B(d.type);
    if (!block) return;
    const list = getList(d.target.list) || ws().program;
    list.splice(Math.min(d.target.idx, list.length), 0, block);
    programChanged(true);
  }
  progEl.addEventListener('pointerdown', onBlkDown);
  paletteEl.addEventListener('pointerdown', onBlkDown);
  // keyboard: Enter or Space on a palette button adds the block
  paletteEl.addEventListener('keydown', (e) => {
    const pal = e.target.closest('.pal-item');
    if (pal && !pyMode() && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); ws().program.push(SB.B(pal.dataset.type)); programChanged(true); }
  });

  /* ---------- MicroPython view and output ---------- */
  function hl(line) {
    return line.replace(/(#.*$)|("(?:[^"\\]|\\.)*")|\b(from|import|def|return|if|else|while|for|in|True|False|pass)\b|\b(\d+(?:\.\d+)?)\b|(\w+|[^\w#"]+)/g,
      (m, c, s, k, n) => (c ? `<span class="c">${esc(c)}</span>` : s ? `<span class="s">${esc(s)}</span>` : k ? `<span class="k">${k}</span>` : n ? `<span class="n">${n}</span>` : esc(m)));
  }
  let codeText = '';
  const edWrap = $('#edit'), edText = $('#edText'), edHl = $('#edHl'), edGut = $('#edGutter'), edMsg = $('#edMsg');
  const pyMode = () => store.editor === 'python';
  let pyLines = {}, pyErr = null, pyTimer = null;
  function renderCode() {
    const lines = SB.generate(ws().program);
    codeText = lines.map((l) => l.t).join('\n') + '\n';
    pyEl.innerHTML = lines.map((l, i) => `<div class="ln"${l.id ? ` data-b="${l.id}"` : ''}><span class="no">${i + 1}</span><span>${hl(l.t) || ' '}</span></div>`).join('');
  }
  function showTab(which) {
    const out = which === 'out';
    $('#tabPy').classList.toggle('on', !out); $('#tabOut').classList.toggle('on', out);
    pyEl.hidden = out || pyMode(); edWrap.hidden = out || !pyMode(); outEl.hidden = !out;
    edMsg.hidden = out || !pyMode() || !edMsg.innerHTML;
    $('#copyBtn').hidden = out; $('#tidyCodeBtn').hidden = out || !pyMode();
    if (out) { $('#outDot').hidden = true; outEl.scrollTop = outEl.scrollHeight; }
  }
  function log(text, cls) {
    const d = document.createElement('div');
    if (cls) d.className = cls;
    d.textContent = text;
    outEl.appendChild(d);
    while (outEl.childNodes.length > 200) outEl.removeChild(outEl.firstChild);
    if (outEl.hidden) $('#outDot').hidden = false; else outEl.scrollTop = outEl.scrollHeight;
  }
  /* ---------- Python editor: type MicroPython and the blocks follow ---------- */
  function showPyMsg(html, cls) {
    edMsg.className = 'ed-msg' + (cls ? ' ' + cls : '');
    edMsg.innerHTML = html || '';
    edMsg.hidden = !html || edWrap.hidden;
  }
  function renderEditor() { // repaint the coloured layer and the line numbers behind the text box
    const lines = edText.value.split('\n');
    edHl.innerHTML = lines.map((t, i) => `<div class="l${pyErr && pyErr.line === i + 1 ? ' err' : ''}">${hl(t) || '&#8203;'}</div>`).join('');
    edGut.textContent = lines.map((_, i) => i + 1).join('\n');
    activeEls = activeEls.filter((el) => el.isConnected); // untestable: typing stops the program, so nothing is lit when this runs
  }
  function applyPy(text) { // read the Python; when it makes sense, rebuild the blocks from it
    const w = ws(), r = SB.parsePy(text);
    w.pyText = text;
    if (r.ok) {
      pyErr = null; pyLines = r.lines; w.program = r.program;
      renderProgram(); renderCode();
      showPyMsg(r.notes.map(esc).join(' '), 'note');
    } else {
      pyErr = { line: r.line, msg: r.msg };
      showPyMsg(`<b>Line ${r.line}:</b> ${esc(r.msg)} <span class="dim">The blocks show the last version that worked.</span>`, 'err');
    }
    $('#tidyCodeBtn').disabled = !!pyErr;
    renderEditor(); save(); refreshSteps();
  }
  function syncTyped() { clearTimeout(pyTimer); applyPy(edText.value); } // make the blocks match what has just been typed, without waiting
  function loadEditor() { // on entering Python mode, or changing mission while in it
    const w = ws();
    if (w.pyText == null) w.pyText = SB.generate(w.program, true).map((l) => l.t).join('\n') + '\n';
    edText.value = w.pyText;
    applyPy(w.pyText);
  }
  function setEditor(mode, force) {
    if (mode === store.editor) return;
    if (mode === 'blocks' && pyErr && !force) { // do not silently throw away half-written code
      showPyMsg(`<b>Line ${pyErr.line} still has a problem.</b> Blocks can only show code that works. <button type="button" class="btn soft" data-ed="stay">Keep fixing</button> <button type="button" class="btn" data-ed="leave">Switch and lose my changes</button>`, 'err');
      return;
    }
    stop();
    if (mode === 'blocks' && pyErr) { delete ws().pyText; pyErr = null; }
    store.editor = mode;
    showPyMsg('');
    renderAll();
  }
  $('#edBlocks').addEventListener('click', () => setEditor('blocks'));
  $('#edPython').addEventListener('click', () => setEditor('python'));
  edMsg.addEventListener('click', (e) => {
    const b = e.target.closest('[data-ed]');
    if (!b) return;
    if (b.dataset.ed === 'leave') setEditor('blocks', true); else { applyPy(edText.value); edText.focus(); }
  });
  $('#tidyCodeBtn').addEventListener('click', () => { if (pyErr) return; stop(); delete ws().pyText; loadEditor(); });
  edText.addEventListener('input', () => {
    if (running) stop();
    ws().pyText = edText.value;
    renderEditor();
    clearTimeout(pyTimer);
    pyTimer = setTimeout(() => { softEdit = true; applyPy(edText.value); }, 350);
  });
  edText.addEventListener('keydown', (e) => {
    const s = edText.selectionStart, en = edText.selectionEnd, v = edText.value;
    const put = (t, from) => { edText.setRangeText(t, from == null ? s : from, en, 'end'); edText.dispatchEvent(new Event('input')); };
    const lineStart = v.lastIndexOf('\n', s - 1) + 1, before = v.slice(lineStart, s);
    if (e.key === 'Tab' && !e.shiftKey) { e.preventDefault(); put('    '); }
    else if (e.key === 'Enter') { // keep the indent, and add a level after a colon
      e.preventDefault();
      put('\n' + /^ */.exec(before)[0] + (/:\s*(#.*)?$/.test(before) ? '    ' : ''));
    } else if (e.key === 'Backspace' && s === en && before && /^ +$/.test(before)) { // step back one level at a time
      e.preventDefault();
      put('', s - (((before.length - 1) % 4) + 1));
    } else if (e.key === 'Escape') edText.blur();
  });

  $('#tabPy').addEventListener('click', () => showTab('py'));
  $('#tabOut').addEventListener('click', () => showTab('out'));
  $('#copyBtn').addEventListener('click', (e) => {
    const btn = e.currentTarget, done = (t) => { btn.textContent = t; setTimeout(() => { btn.textContent = 'Copy'; }, 1500); };
    try { navigator.clipboard.writeText(pyMode() ? edText.value : codeText).then(() => done('Copied'), () => done('Select and copy by hand')); }
    catch (err) { done('Select and copy by hand'); }
  });

  /* ---------- sound ---------- */
  let actx = null;
  const voices = {};
  function audioStart() {
    if (!soundOn) return;
    try {
      actx = actx || new (window.AudioContext || window.webkitAudioContext)();
      if (actx.state === 'suspended') Promise.resolve(actx.resume()).catch(() => {}); // a browser may refuse, or the page may close first: carry on without sound
    } catch (e) { actx = null; }
  }
  function audioTick() {
    if (!actx) return;
    const b = ws().bench, want = {};
    if (soundOn) b.parts.forEach((p) => { if (p.type === 'buzzer') { const f = SB.view(b, hw, p).freq; if (f > 0) want[p.id] = f; } });
    try {
      Object.keys(voices).forEach((id) => {
        if (want[id]) return;
        voices[id].g.gain.setTargetAtTime(0, actx.currentTime, 0.01);
        voices[id].o.stop(actx.currentTime + 0.08);
        delete voices[id];
      });
      Object.keys(want).forEach((id) => {
        let v = voices[id];
        if (!v) {
          const o = actx.createOscillator(), g = actx.createGain();
          o.type = 'square'; g.gain.value = 0;
          o.connect(g); g.connect(actx.destination); o.start();
          g.gain.setTargetAtTime(0.04, actx.currentTime, 0.01);
          v = voices[id] = { o, g };
        }
        v.o.frequency.setValueAtTime(want[id], actx.currentTime);
      });
    } catch (e) { /* sound is a nice-to-have */ }
  }
  $('#soundBtn').addEventListener('click', (e) => {
    soundOn = !soundOn;
    e.currentTarget.setAttribute('aria-pressed', soundOn);
    e.currentTarget.title = soundOn ? 'Sound is on' : 'Sound is off';
    if (soundOn && running) audioStart();
  });

  /* ---------- run / stop ---------- */
  let activeEls = [];
  function highlight(id) {
    activeEls.forEach((el) => el.classList.remove('active'));
    activeEls = [];
    if (!id) return;
    const row = progEl.querySelector(`.blk[data-id="${id}"] > .blk-row`);
    if (row) activeEls.push(row);
    pyEl.querySelectorAll(`.ln[data-b="${id}"]`).forEach((el) => activeEls.push(el));
    if (pyMode() && pyLines[id]) { const ln = edHl.children[pyLines[id] - 1]; if (ln) activeEls.push(ln); }
    activeEls.forEach((el) => el.classList.add('active'));
  }
  function setRunUi() {
    runBtn.textContent = running ? 'Stop' : 'Run';
    runBtn.classList.toggle('going', running);
  }
  function stop() {
    if (runner) { runner.stop(); runner = null; }
    running = false;
    hw.reset(); highlight(null); setRunUi(); dirty();
  }
  function run() {
    stop();
    const w = ws();
    outEl.innerHTML = '';
    if (!powered()) { log(`The board has no power, so nothing can run. On the bench, click the computer (USB cable) or the ${SB.board.plugs.alt.label.toLowerCase()} to plug it in.`, 'warn'); showTab('out'); return; }
    if (pyMode()) {
      syncTyped();
      if (pyErr) { log(`Your Python has a problem on line ${pyErr.line}, so it cannot run yet. ${pyErr.msg}`, 'warn'); showTab('out'); return; }
    }
    if (!w.program.length) { log(pyMode() ? 'Your program does not do anything yet. Type some code first.' : 'Your program is empty. Drag some blocks in first.', 'warn'); showTab('out'); return; }
    const issues = SB.benchIssues(w.bench, w.program);
    if (issues.length) { log('Bench check found something to fix:', 'warn'); issues.forEach((i) => log('• ' + i, 'warn')); showTab('out'); }
    else log('Bench check passed. Running your program.', 'ok');
    if (!power().usb) log(`Running on ${SB.board.plugs.alt.kind === 'bank' ? 'a power bank' : 'battery power'}. On a real board the program must already have been sent over USB from a computer.`, 'ok');
    mem = {};
    audioStart();
    const r = (runner = new SB.Runner(SB.clone(w.program), hw, { onBlock: highlight }));
    running = true; setRunUi(); dirty();
    r.run().then((res) => {
      if (runner !== r) return;
      if (res === 'done') { observeMission(); log('Program finished. Put your blocks inside “repeat forever” to keep it going.', 'ok'); runner = null; running = false; hw.silence(); highlight(null); setRunUi(); dirty(); }
    }).catch((err) => { log('Something went wrong: ' + err.message, 'warn'); stop(); });
  }
  hw.onPrint = (t) => log(t);
  runBtn.addEventListener('click', () => (running ? stop() : run()));

  /* ---------- missions panel ---------- */
  const DRAWER = [['led', 'Red LED', 'red'], ['led', 'Yellow LED', 'yellow'], ['led', 'Green LED', 'green'], ['led', 'Blue LED', 'blue'], ['button', 'Button'], ['buzzer', 'Buzzer'], ['knob', 'Knob'], ['light', 'Light sensor'], ['servo', 'Servo'], ['dist', 'Distance sensor'], ['motion', 'Motion sensor'], ['oled', 'OLED screen'], ['rgbled', 'RGB LED'], ['dht', 'Temp + humidity'], ['motor', 'Motor + driver'], ['joystick', 'Joystick'], ['relay', 'Relay'], ['seg', 'Number display']];
  const drawer = () => DRAWER.filter(([t]) => !SB.PARTS[t].boards || SB.PARTS[t].boards.includes(SB.board.id));
  function renderPanel() {
    const m = mission();
    if (m) {
      // one row of numbered circles per board
      const groups = Object.values(SB.BOARDS).map((bd) => ({ bd, list: SB.MISSIONS.map((x, i) => ({ x, i })).filter((e) => (e.x.board || 'uno') === bd.id) })).filter((g) => g.list.length);
      const mine = groups.find((g) => g.bd.id === (m.board || 'uno')), n = mine.list.length, at = mine.list.findIndex((e) => e.i === store.mi) + 1;
      panel.innerHTML =
        `<div class="mis-top"><div class="chip-groups">${[mine].map((g) => `<div class="chips"><span class="chip-label">${esc(g.bd.name)}</span>${g.list.map((e, k) => `<button type="button" class="chip${e.i === store.mi ? ' cur' : ''}${store.done[e.x.id] ? ' done' : ''}" data-go="${e.i}" title="${esc(e.x.title)}" aria-label="${esc(g.bd.name)} mission ${k + 1}: ${esc(e.x.title)}">${k + 1}</button>`).join('')}</div>`).join('')}</div>` +
        `<div id="doneBox"></div><div class="spacer"></div><button type="button" class="link" data-do="answer">Show me the answer</button><button type="button" class="link" data-do="restart">Start over</button></div>` +
        `<div class="mis-body"><div><p class="eyebrow">${esc(mine.bd.name)} mission ${at} of ${n}</p><h2>${esc(m.title)}</h2><p class="story">${esc(m.story)}</p></div>` +
        `<ol class="steps">${m.steps.map((s) => `<li class="step"><span class="tick" aria-hidden="true"></span><div><p>${esc(s.text)}</p><p class="need" hidden></p><details><summary>Hint</summary><p>${esc(s.hint)}</p></details></div></li>`).join('')}</ol></div>`;
    } else {
      panel.innerHTML =
        `<p class="eyebrow">Free build · ${esc(SB.board.name)} board</p><h2>Parts drawer</h2>` +
        `<div class="drawer">${drawer().map(([t, label, c]) => `<button type="button" data-add="${t}"${c ? ` data-color="${c}"` : ''}>${c ? `<span class="sw" style="background:${SB.LED_COLORS[c]}"></span>` : ''}${label}</button>`).join('')}</div>` +
        `<p class="story">Add parts, drag them where you like, wire them up and program anything. Your bench is saved in this browser.</p>` +
        `<div class="row"><button type="button" class="btn soft" data-do="clearBench">Clear the bench</button><button type="button" class="btn soft" data-do="clearProg">Clear the program</button></div>`;
    }
    lastDone = null;
    refreshSteps();
  }
  let lastDone = null;
  function refreshSteps() {
    const m = mission();
    if (!m) return;
    const w = ws(), ctx = { bench: w.bench, program: w.program, got: w.got, power: powered() };
    const els = panel.querySelectorAll('.step');
    let n = 0;
    m.steps.forEach((s, i) => {
      let ok = false;
      try { ok = !!s.check(ctx); } catch (e) { ok = false; }
      if (ok) n++;
      if (!els[i]) return;
      els[i].classList.toggle('done', ok);
      // say what is still missing, once there is something to judge
      let need = '';
      if (!ok && s.need && (w.program.length || i === m.steps.length - 1)) { try { need = s.need(ctx) || ''; } catch (e) { need = ''; } }
      const el = els[i].querySelector('.need');
      if (el) { el.hidden = !need; el.textContent = need ? 'Still needed: ' + need : ''; }
    });
    const complete = n === m.steps.length;
    if (n && !store.done[m.id]) countOnce('start:' + m.id); // a mission counts as started once its first step is ticked
    if (complete && !store.done[m.id]) {
      store.done[m.id] = true; save();
      count('finish:' + m.id);
      // how many minutes a brand-new learner took to finish their first mission (30 means half an hour or more)
      if (newHere && Object.keys(store.done).length === 1) count('win:' + clamp(Math.ceil((Date.now() - openedAt) / 60000), 1, 30));
      const chip = panel.querySelector(`.chip[data-go="${store.mi}"]`);
      if (chip) chip.classList.add('done');
    }
    if (complete !== lastDone) {
      lastDone = complete;
      const box = $('#doneBox', panel), last = store.mi === playOrder[playOrder.length - 1];
      if (box) box.innerHTML = complete
        ? `<div class="done-box"><span>Mission complete.</span>${last ? '<button type="button" class="btn" data-do="free">Try Free build</button>' : '<button type="button" class="btn" data-do="next">Next mission</button>'}</div>`
        : '';
    }
  }
  function addPart(type, color, pos) {
    const d = SB.PARTS[type];
    if (pos) pos = { x: Math.round(clamp(pos.x, 4, SB.VIEW.w - d.w - 4)), y: Math.round(clamp(pos.y, 16, SB.VIEW.h - d.h - 62)) };
    const extra = color ? { color } : {};
    if (type === 'oled') { // two screens at most: each needs its own address
      const used = ws().bench.parts.filter((p) => p.type === 'oled').map((p) => SB.screenNo(p.n));
      if (used.length >= 2) { hintEl.textContent = 'Two screens is the most this bench can hold: there are only two addresses, 0x3C and 0x3D.'; return; }
      extra.n = used.includes(1) ? 2 : 1;
    }
    ws().bench.parts.push(SB.makePart(type, type + '_' + SB.uid(), pos || freeSpot(d), extra));
    benchChanged();
    if (type === 'oled') renderProgram(); // screen blocks ask "which screen" once there are two
  }

  /* ---------- parts bar: shown down the left of the expanded bench in Free build ---------- */
  const partsBar = $('#partsBar');
  function renderPartsBar() {
   partsBar.innerHTML = '<p class="pb-title">Parts</p><p class="pb-tip">drag onto the mat</p>' + drawer().map(([type, label, color]) => {
    const d = SB.PARTS[type], p = SB.makePart(type, 'thumb', { x: 0, y: 0 }, color ? { color } : {});
    return `<button type="button" class="pb-item" data-type="${type}"${color ? ` data-color="${color}"` : ''} title="Drag ${esc(label)} onto the mat">` +
      `<svg viewBox="-2 -2 ${d.w + 4} ${d.h + 4}" aria-hidden="true">${d.thumb ? d.thumb(p) : d.art(p, {})}</svg><span>${esc(label)}</span></button>`;
   }).join('');
  }
  let pbDrag = null;
  function pbMove(e) {
    const g = pbDrag;
    if (!g) return; // untestable: this only listens while a drag is under way
    if (!g.ghost) {
      if (Math.hypot(e.clientX - g.x0, e.clientY - g.y0) < 6) return;
      g.ghost = g.item.querySelector('svg').cloneNode(true);
      g.ghost.setAttribute('class', 'pb-ghost');
      // draw the ghost at the size the part will have on the mat
      const m = svg.getScreenCTM(), d = SB.PARTS[g.item.dataset.type];
      g.w = d.w * (m ? m.a : 1); g.h = d.h * (m ? m.d : 1); // untestable: the parts bar is only on screen when the bench is, so m is always there
      g.ghost.style.width = g.w + 'px'; g.ghost.style.height = g.h + 'px';
      document.body.appendChild(g.ghost);
    }
    g.ghost.style.left = e.clientX - g.w / 2 + 'px';
    g.ghost.style.top = e.clientY - g.h / 2 + 'px';
  }
  function pbUp(e) {
    const g = pbDrag;
    pbDrag = null;
    window.removeEventListener('pointermove', pbMove);
    window.removeEventListener('pointerup', pbUp);
    window.removeEventListener('pointercancel', pbUp);
    if (!g) return; // untestable: this only listens while a drag is under way
    const { type, color } = g.item.dataset;
    if (!g.ghost) { if (e.type === 'pointerup') addPart(type, color); return; } // a plain click adds it in a free spot
    g.ghost.remove();
    const under = e.type === 'pointerup' && document.elementFromPoint(e.clientX, e.clientY);
    if (!under || under.closest('#partsBar') || !under.closest('.bench-wrap')) return; // dropped back on the bar or off the bench
    const pt = svgPt(e), d = SB.PARTS[type];
    addPart(type, color, { x: pt.x - d.w / 2, y: pt.y - d.h / 2 });
  }
  partsBar.addEventListener('pointerdown', (e) => {
    const item = e.target.closest('.pb-item');
    if (!item || e.button) return;
    e.preventDefault();
    pbDrag = { item, x0: e.clientX, y0: e.clientY, ghost: null };
    window.addEventListener('pointermove', pbMove);
    window.addEventListener('pointerup', pbUp);
    window.addEventListener('pointercancel', pbUp);
  });
  partsBar.addEventListener('keydown', (e) => {
    const item = e.target.closest('.pb-item');
    if (item && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); addPart(item.dataset.type, item.dataset.color); }
  });

  /* Where a new part can go without covering another: along the top row first, then the bottom row. */
  function freeSpot(def) {
    const parts = ws().bench.parts, gap = 12;
    const clear = (x, y) => !parts.some((p) => { const d = SB.PARTS[p.type]; return x < p.x + d.w + gap && p.x < x + def.w + gap && y < p.y + d.h + gap && p.y < y + def.h + gap; });
    for (let row = 0; row < 2; row++) {
      const y = SB.slot(row, 0).y;
      for (let x = SB.slot(row, 0).x; x + def.w <= SB.VIEW.w - 4; x += 8) if (clear(x, y)) return { x, y };
    }
    return { x: 30 + Math.round(Math.random() * 500), y: 30 }; // the bench is full: anywhere will do
  }
  panel.addEventListener('click', (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    if (t.dataset.go != null) return goMission(Number(t.dataset.go));
    if (t.dataset.add) return addPart(t.dataset.add, t.dataset.color);
    const m = mission(), w = ws();
    switch (t.dataset.do) {
      case 'next': return goMission(playOrder[playOrder.indexOf(store.mi) + 1]);
      case 'free': return setMode('free');
      case 'restart': stop(); delete store.m[m.id]; return renderAll();
      case 'answer':
        countOnce('answer:' + m.id);
        stop();
        w.bench = SB.missionBench(m);
        w.bench.wires = m.wiring.map(([part, term, pin]) => (Array.isArray(pin) ? { part, term, to: { part: pin[0], term: pin[1] } } : { part, term, pin }));
        w.program = m.solution();
        delete w.pyText;
        w.power = { usb: true, batt: false };
        SB.tidy(w.bench);
        return renderAll();
      case 'clearBench': stop(); w.bench = { parts: [], wires: [] }; return renderAll();
      case 'clearProg': stop(); w.program = []; delete w.pyText; return renderAll();
    }
  });
  function goMission(i) { stop(); store.mi = clamp(i, 0, SB.MISSIONS.length - 1); store.board = boardOf(store.mi); renderAll(); }
  /* the board dropdown in the top bar: it swaps the bench, the blocks, and the set of missions */
  const boardSel = $('#boardSel');
  boardSel.innerHTML = Object.values(SB.BOARDS).map((bd) => `<option value="${bd.id}">${esc(bd.name)}</option>`).join('');
  function setBoard(id) {
    if (!SB.BOARDS[id] || id === curBoard()) return;
    stop();
    store.board = id;
    store.mi = missionFor(id);
    renderAll();
  }
  boardSel.addEventListener('change', () => setBoard(boardSel.value));
  function setMode(mode) { stop(); store.mode = mode; renderAll(); }
  $('#modeMission').addEventListener('click', () => setMode('mission'));
  $('#modeFree').addEventListener('click', () => setMode('free'));

  /* ---------- undo and redo ----------
     save() runs after every change, so that is where each new version of the bench and program is noted; nothing
     else has to remember to ask. Every bench has its own list: each mission, and Free build on each board. The
     lists last until the page is closed. */
  const past = new SB.History(100), undoBtn = $('#undoBtn'), redoBtn = $('#redoBtn');
  let softEdit = false, stepping = false; // softEdit: the change being saved is one more keystroke in a box
  const benchKey = () => (store.mode === 'free' ? 'free:' + store.board : 'm:' + mission().id);
  function remember() {
    const soft = softEdit;
    softEdit = false;
    if (stepping) return;
    past.note(benchKey(), SB.snapshot(ws(), store.board), soft, Date.now());
    showHistory();
  }
  function showHistory() { const can = past.can(benchKey()); undoBtn.disabled = !can.undo; redoBtn.disabled = !can.redo; }
  function stepTo(snap) { // put an earlier or later version back on the bench
    if (!snap) return;
    stop();
    const w = ws(), k = SB.clone(snap.keep), was = {};
    w.bench.parts.forEach((p) => { was[p.id] = p.input; });
    k.bench.parts.forEach((p) => { p.input = was[p.id]; }); // knobs and sliders stay where they are now; a part that comes back gets fresh ones
    w.bench = k.bench; w.program = k.program; w.power = k.power;
    if (k.pyText == null) delete w.pyText; else w.pyText = k.pyText;
    w.got = Object.assign({}, snap.got, w.got); // what a mission has already seen happen stays seen
    stepping = true; renderAll(); stepping = false;
    past.settle(benchKey(), SB.snapshot(ws(), store.board)); // the page may have tidied what it was given
    showHistory();
  }
  function step(way) {
    if (pyMode()) syncTyped(); // Python typed a moment ago is a change too
    stepTo(past[way](benchKey()));
  }
  undoBtn.addEventListener('click', () => step('undo'));
  redoBtn.addEventListener('click', () => step('redo'));
  document.addEventListener('keydown', (e) => { // Ctrl+Z and Ctrl+Y (Cmd on a Mac), except in a text box, where they belong to the typing
    const k = (e.ctrlKey || e.metaKey) && !e.altKey ? e.key.toLowerCase() : '';
    if ((k !== 'z' && k !== 'y') || e.target.closest('input, textarea, select') || !sheet.hidden) return;
    e.preventDefault();
    step(k === 'y' || e.shiftKey ? 'redo' : 'undo');
  });

  /* ---------- save and share ----------
     One card with three jobs: save the bench and program to a file, open such a file, or copy a link that holds
     them (js/project.js says what goes in and how it is checked on the way back). A project that is opened always
     lands in Free build, on the board it was made for, so a mission in progress is never touched. */
  const sheet = $('#sheet'), sheetCard = $('#sheetCard'), fileIn = $('#fileIn'), toastEl = $('#toast'), shareBtn = $('#shareBtn');
  let waiting = null, toastTimer = null; // waiting: a project that needs a yes before it takes a bench's place
  function toast(text) {
    toastEl.textContent = text; toastEl.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toastEl.hidden = true; }, 7000);
  }
  function showSheet(html) {
    sheetCard.innerHTML = '<button type="button" class="card-x" data-s="close" aria-label="Close">×</button>' + html;
    sheet.hidden = false;
    sheetCard.querySelector('[data-s]:not(.card-x)').focus();
  }
  function closeSheet() { sheet.hidden = true; waiting = null; shareBtn.focus(); }
  const sheetSay = (text) => { $('#sheetNote').textContent = text; };
  const SHARE = [
    ['save', 'Save to a file', 'Keeps a copy on this computer or tablet.'],
    ['open', 'Open a file', 'Brings back a project that was saved.'],
    ['link', 'Copy a link', 'Send it to a friend. The link opens this bench and program.'],
  ];
  shareBtn.addEventListener('click', () => {
    const m = mission();
    if (pyMode()) syncTyped();
    showSheet(`<h2 id="sheetTitle">Save and share</h2><p class="sheet-what">${esc(m ? `Your work on “${m.title}”` : 'Your Free build bench')}, ${esc(SB.board.name)} board</p>` +
      `<div class="acts">${SHARE.map(([k, t, d]) => `<button type="button" class="act" data-s="${k}"><b>${t}</b><span>${d}</span></button>`).join('')}</div>` +
      '<p id="sheetNote" class="sheet-note" role="status"></p><input id="sheetLink" class="sheet-link" readonly aria-label="Link to this project" hidden>' +
      '<p class="sheet-small">A file or a link holds your bench and your program, with any words you typed into it. It holds nothing else about you.</p>');
  });
  function saveFile() {
    const m = mission(), name = `sparkbop-${m ? m.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') : 'free-build'}.json`;
    const a = document.createElement('a'), url = URL.createObjectURL(new Blob([JSON.stringify(SB.packProject(ws(), store.board))], { type: 'application/json' }));
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    sheetSay(`Saved as ${name}. Look where this computer or tablet keeps its downloads.`);
  }
  function copyLink() {
    const link = SB.projectLink(location.href.split(/[?#]/)[0], ws(), store.board), box = $('#sheetLink');
    box.hidden = true;
    if (link.length > SB.LINK_MOST) return sheetSay('This project is too big for a link. Save it to a file and send the file.');
    const byHand = () => { box.value = link; box.hidden = false; box.focus(); box.select(); sheetSay('Copy this link and send it:'); };
    try { navigator.clipboard.writeText(link).then(() => sheetSay('Link copied. Paste it into a message to a friend.'), byHand); } catch (err) { byHand(); }
  }
  fileIn.addEventListener('change', () => {
    const f = fileIn.files[0];
    fileIn.value = ''; // so choosing the same file again still counts as a change
    if (!f) return;
    if (f.size > 2e6) return openProject({ ok: false, msg: 'That file is too big to be a SparkBop project.' });
    const rd = new FileReader();
    rd.onloadend = () => openProject(rd.error ? { ok: false, msg: 'That file could not be read. Try saving it again.' } : SB.readProject(String(rd.result)));
    rd.readAsText(f);
  });
  function openProject(r) { // r: what SB.readProject made of a file or a link
    if (!r.ok) return showSheet(`<h2 id="sheetTitle">That did not open</h2><p>${esc(r.msg)}</p><div class="row"><button type="button" class="btn" data-s="close">OK</button></div>`);
    // their own Free build bench on that board is only replaced without asking when there is nothing on it to lose
    const mine = store.frees[r.board] && SB.onBoard(r.board, () => repair(store.frees[r.board]));
    const text = (w) => JSON.stringify(SB.packProject(w, r.board));
    if (!mine || (!mine.bench.parts.length && !mine.program.length) || text(mine) === text(r.w)) return place(r);
    waiting = r;
    const n = r.w.bench.parts.length, b = SB.flat(r.w.program).length;
    showSheet(`<h2 id="sheetTitle">Open this project?</h2><p>It has ${n} ${n === 1 ? 'part' : 'parts'} and ${b} ${b === 1 ? 'block' : 'blocks'}, for the ${esc(SB.BOARDS[r.board].name)} board.</p>` +
      '<p>It will take the place of your own Free build bench on that board. Undo brings yours back, until you close this page.</p>' +
      '<div class="row"><button type="button" class="btn soft" data-s="close">Keep mine</button><button type="button" class="btn" data-s="replace">Open it</button></div>');
  }
  function place(r) {
    const mine = store.frees[r.board];
    stop();
    // so that Undo can bring back the bench this replaces, even if Free build has not been opened since the page loaded
    if (mine) past.note('free:' + r.board, SB.snapshot(mine, r.board), false, 0);
    store.mode = 'free'; store.board = r.board; store.frees[r.board] = r.w;
    sheet.hidden = true; waiting = null;
    renderAll();
    toast('Opened in Free build.' + (r.lost ? ' A few pieces this SparkBop does not know were left out.' : mine && (mine.bench.parts.length || mine.program.length) ? ' Undo brings back the bench that was here.' : ''));
  }
  sheet.addEventListener('click', (e) => {
    const b = e.target.closest('[data-s]'), act = b && b.dataset.s;
    if (e.target === sheet || act === 'close') closeSheet(); // the dark part around the card closes it too
    else if (act === 'save') saveFile();
    else if (act === 'open') fileIn.click();
    else if (act === 'link') copyLink();
    else if (act === 'replace') place(waiting);
  });
  /* A link to a project carries it after the # in the address. Open it once, then take it out of the address, so
     that reloading the page does not open it a second time over whatever has been built since. */
  function openFromAddress() {
    const r = SB.linkProject(location.hash);
    if (!r) return;
    history.replaceState(null, '', location.pathname + location.search);
    openProject(r);
  }
  window.addEventListener('hashchange', openFromAddress);

  function renderAll() {
    SB.useBoard(curBoard());
    repair(ws());
    boardSel.value = SB.board.id;
    svg.setAttribute('aria-label', `Workbench with ${SB.board.name} board and parts`);
    if (store.mode === 'mission') store.lastMi[SB.board.id] = store.mi;
    else if (!freeCounted) { freeCounted = true; count('free'); }
    renderPalette(); renderPartsBar();
    pending = null; gesture = null; infoPart = null; tourKey = null; showTour();
    $('#modeMission').classList.toggle('on', store.mode === 'mission');
    $('#modeFree').classList.toggle('on', store.mode === 'free');
    document.body.classList.toggle('mode-free', store.mode === 'free');
    document.body.classList.toggle('ed-python', pyMode());
    $('#edBlocks').classList.toggle('on', !pyMode());
    $('#edPython').classList.toggle('on', pyMode());
    renderProgram(); renderCode();
    if (pyMode()) loadEditor();
    renderPanel(); showTab('py');
    outEl.innerHTML = '';
    save(); dirty();
  }

  /* ---------- the clock: eases servos, feeds sound, watches mission goals ---------- */
  function tick() {
    const w = ws(), b = w.bench;
    hw.powered = powered();
    b.parts.forEach((p) => {
      if (p.type === 'motor') { const sp = SB.view(b, hw, p).speed; if (sp) { shown[p.id] = ((shown[p.id] || 0) + sp * 30 + 360) % 360; dirty(); } }
      if (p.type !== 'servo') return;
      const tgt = SB.view(b, hw, p).angle, cur = shown[p.id] || 0;
      if (tgt == null) return;
      if (Math.abs(tgt - cur) > 0.5) { shown[p.id] = cur + (tgt - cur) * 0.4; dirty(); }
      else if (cur !== tgt) { shown[p.id] = tgt; dirty(); }
    });
    audioTick();
    const sig = JSON.stringify(hw.pins) + '|' + hw.oleds[1].rev + ',' + hw.oleds[2].rev + '|' + (hw.rgb || '') + '|' + JSON.stringify(hw.seg);
    if (sig !== lastSig) { lastSig = sig; dirty(); }
    if (running) observeMission();
  }
  /* let the mission look at what the circuit is doing right now */
  function observeMission() {
    const m = mission(), w = ws(), b = w.bench;
    if (!m || !m.observe) return;
    const part = (id) => b.parts.find((p) => p.id === id) || { input: {}, id, type: 'none' };
    const v = (id) => SB.view(b, hw, part(id));
    try {
      m.observe({ bench: b, hw, mem, got: w.got, t: performance.now(), part, level: (id) => v(id).level || 0, freq: (id) => v(id).freq || 0, angle: (id) => v(id).angle, screenOn: (id) => !!v(id).on });
    } catch (e) { /* a part was removed mid-run */ }
    refreshSteps();
  }
  // Draw everything once before the clock and the redraw loop start, so they never see a half-set-up page.
  renderAll();
  openFromAddress();
  setInterval(() => { try { tick(); } catch (e) { console.error(e); } }, 50);
  (function frame() {
    if (benchDirty) {
      benchDirty = false;
      try { renderBench(); } catch (e) { console.error(e); } // one bad frame must not stop the page
    }
    requestAnimationFrame(frame);
  })();
  SB.app = { run, stop, store: () => store, ws, hw }; // handy in the browser console
})();
