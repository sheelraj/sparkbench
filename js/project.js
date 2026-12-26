/* SparkBop — projects. A project is one bench and its program, written small enough to keep in a file or carry in
   a link, and read back without trusting a word of it. This file also keeps the earlier versions that Undo and
   Redo step through. Nothing here touches the page; js/app.js does that.

   A project, as it is written out (the same for a file and for a link):
     { sparkbop: 1, board: 'uno',
       parts:  [[id, type, x, y, { color, n, mirror }?], ...],
       wires:  [[part, leg, pin]  or  [part, leg, otherPart, otherLeg], ...],
       blocks: [[type, fields, inside?, else?], ...],
       python: 'only when someone typed their own',
       power:  1 for the computer, 2 for the battery or power bank, 3 for both }
   What is left out on purpose: knob and sensor positions, which mission steps are ticked, and anything about
   the person who made it. (Words they typed into the program are part of the program, and go with it.) */
(function () {
  const SB = (window.SB = window.SB || {});

  /* Limits on what will be read back in. Far more than anyone builds by hand; they only stop a made-up file or
     link from filling the page. */
  const MOST = { parts: 200, wires: 1000, blocks: 2000, deep: 30, python: 100000 };
  SB.LINK_MOST = 6000; // letters of project in a link; longer ones get cut short by chat and mail apps
  const NAME = /^[A-Za-z_]\w{0,23}$/, PART_ID = /^\w{1,32}$/;
  const has = (o, k) => typeof k === 'string' && Object.prototype.hasOwnProperty.call(o, k); // "constructor" is not a board
  const list = (x) => (Array.isArray(x) ? x : []);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  /* Pins, parts and blocks all depend on the board. Do something as if this board were on the bench, then put
     the real one back. */
  SB.onBoard = function (id, fn) {
    const was = SB.board.id;
    SB.useBoard(id);
    try { return fn(); } finally { SB.useBoard(was); }
  };
  /* the Python a program turns into when nobody has typed any: how typed Python is told from the ready-made kind */
  const written = (program) => SB.generate(program, true).map((l) => l.t).join('\n') + '\n';
  const bare = (blocks) => blocks.map((b) => [b.type, b.f].concat(b.body ? [bare(b.body)] : [], b.else ? [bare(b.else)] : []));

  /* ---- writing a project out ---- */
  SB.packProject = function (w, board) {
    return SB.onBoard(board, () => {
      const out = {
        sparkbop: 1, board,
        parts: w.bench.parts.map((p) => {
          const more = Object.assign({}, p.type === 'led' ? { color: p.color } : {}, p.type === 'oled' && SB.screenNo(p.n) === 2 ? { n: 2 } : {}, p.mirror ? { mirror: 1 } : {});
          return [p.id, p.type, p.x, p.y].concat(Object.keys(more).length ? [more] : []);
        }),
        wires: w.bench.wires.map((x) => (x.to ? [x.part, x.term, x.to.part, x.to.term] : [x.part, x.term, x.pin])),
        blocks: bare(w.program),
      };
      if (w.pyText != null && w.pyText !== written(w.program)) out.python = w.pyText;
      const pw = w.power || {};
      if (pw.usb || pw.batt) out.power = (pw.usb ? 1 : 0) + (pw.batt ? 2 : 0);
      return SB.clone(out); // a copy, so nothing in it is shared with the bench it came from
    });
  };

  /* ---- reading a project back in ----
     Every piece is checked against what this version knows, and built afresh from the pieces that pass. Anything
     else is left out and counted, so the page can say so. Nothing from the file or link is used as it stands. */
  const CHOICES = {
    dpin: () => SB.DPINS, apin: () => SB.APINS, onoff: () => ['on', 'off'], note: () => Object.keys(SB.NOTES), op: () => SB.OPS,
    rgb: () => Object.keys(SB.RGB), dir: () => ['forward', 'backward'], fill: () => ['outline', 'filled'],
  };
  /* what each kind of value or question holds besides its kind */
  const HOLDS = {
    num: { v: 'num' }, knob: { pin: 'apin' }, light: { pin: 'apin' }, joy: { pin: 'apin' }, temp: { pin: 'dpin' }, humid: { pin: 'dpin' },
    dist: { trig: 'dpin', echo: 'dpin' }, var: { name: 'var' }, button: { pin: 'dpin' }, motion: { pin: 'dpin' }, cmp: { a: 'value', op: 'op', b: 'value' },
  };
  function readField(t, v, fresh) { // fresh: what a new block has here; used whenever v will not do
    if (CHOICES[t]) return CHOICES[t]().includes(v) ? v : fresh;
    if (t === 'num') return Number.isFinite(v) ? v : fresh;
    if (t === 'text') return typeof v === 'string' ? v.slice(0, 200) : fresh;
    if (t === 'var') return typeof v === 'string' && NAME.test(v) ? v : fresh;
    if (t === 'scr') return String(SB.screenNo(v));
    // a value or a question: its kind decides what else it holds
    if (!v || typeof v !== 'object' || !has(t === 'cond' ? SB.COND_KINDS : SB.VALUE_KINDS, v.k)) return fresh;
    const out = SB.KIND_DEFAULT[v.k]();
    Object.keys(HOLDS[v.k]).forEach((key) => { out[key] = readField(HOLDS[v.k][key], v[key], out[key]); });
    return out;
  }
  function readBlocks(given, lost, deep, seen) {
    const out = [];
    list(given).forEach((a) => {
      const [type, f, body, els] = list(a);
      if (!has(SB.BLOCKS, type) || !SB.blockOnBoard(type) || deep >= MOST.deep || seen.n >= MOST.blocks) { lost.n++; return; }
      seen.n++;
      const d = SB.BLOCKS[type], b = SB.B(type), fields = f && typeof f === 'object' ? f : {};
      d.parts.forEach((p) => { if (typeof p === 'object') b.f[p.f] = readField(p.t, fields[p.f], b.f[p.f]); });
      if (d.body) b.body = readBlocks(body, lost, deep + 1, seen);
      if (d.else) b.else = readBlocks(els, lost, deep + 1, seen);
      out.push(b);
    });
    return out;
  }
  function readBench(data, lost) {
    const parts = [], wires = [], screens = [];
    list(data.parts).forEach((a) => {
      const [id, type, x, y, more] = list(a), d = has(SB.PARTS, type) ? SB.PARTS[type] : null, m = more && typeof more === 'object' ? more : {};
      let n = 0; // which screen this is: two at most, each with its own address
      if (type === 'oled') { n = m.n === 2 ? 2 : 1; if (screens.includes(n)) n = 3 - n; }
      if (parts.length >= MOST.parts || !d || (d.boards && !d.boards.includes(SB.board.id)) || typeof id !== 'string' || !PART_ID.test(id)
        || parts.some((p) => p.id === id) || !Number.isFinite(x) || !Number.isFinite(y) || screens.includes(n)) { lost.n++; return; }
      const extra = {};
      if (type === 'led') extra.color = has(SB.LED_COLORS, m.color) ? m.color : 'red';
      if (n) screens.push(n);
      if (n === 2) extra.n = 2; // the first screen needs no number, as in a mission's own bench
      if (m.mirror) extra.mirror = true;
      parts.push(SB.makePart(type, id, { x: Math.round(clamp(x, 0, SB.VIEW.w - d.w)), y: Math.round(clamp(y, 0, SB.VIEW.h - d.h)) }, extra));
    });
    const leg = (id, term) => { const p = parts.find((q) => q.id === id); return !!p && SB.PARTS[p.type].terms.some((t) => t.id === term); };
    list(data.wires).forEach((a) => {
      const [part, term, c, d] = list(a), toLeg = list(a).length === 4;
      const twin = (x, p1, t1, p2, t2) => !!x.to && x.part === p1 && x.term === t1 && x.to.part === p2 && x.to.term === t2;
      const ok = wires.length < MOST.wires && leg(part, term) && (toLeg
        ? leg(c, d) && !(part === c && term === d) && !wires.some((x) => twin(x, part, term, c, d) || twin(x, c, d, part, term)) // leg to leg, once
        : list(a).length === 3 && has(SB.PINS, c) && !wires.some((x) => !!x.pin && x.part === part && x.term === term));      // leg to pin: one for each leg
      if (ok) wires.push(toLeg ? { part, term, to: { part: c, term: d } } : { part, term, pin: c }); else lost.n++;
    });
    return { parts, wires };
  }
  /* Give it the text of a file, or the thing that text says. Returns
       { ok: true, board, w: { bench, program, got, power, pyText? }, lost: how many pieces were left out }
       { ok: false, why: 'not' | 'newer' | 'board', msg: words for the person } */
  SB.readProject = function (data) {
    const no = (why, msg) => ({ ok: false, why, msg });
    if (typeof data === 'string') { try { data = JSON.parse(data); } catch (e) { data = null; } }
    if (!data || typeof data !== 'object' || !Number.isFinite(data.sparkbop)) return no('not', 'That is not a SparkBop project.');
    if (data.sparkbop > 1) return no('newer', 'That project was made with a newer SparkBop. Reload this page to get the newest one, then try again.');
    if (!has(SB.BOARDS, data.board)) return no('board', 'That project uses a board this SparkBop does not have.');
    return SB.onBoard(data.board, () => {
      const lost = { n: 0 }, bench = readBench(data, lost), program = readBlocks(data.blocks, lost, 0, { n: 0 });
      const w = { bench, program, got: {}, power: { usb: !!(data.power & 1), batt: !!(data.power & 2) } };
      if (typeof data.python === 'string' && data.python.length <= MOST.python) w.pyText = data.python;
      return { ok: true, board: data.board, w, lost: lost.n };
    });
  };

  /* ---- a project as the end of a link ----
     The project goes after the # in the address. Browsers never send that part to a web server, so a shared
     project is not stored anywhere: the link itself is the project. It is written in the 64 letters that are
     safe in an address (base64url), from the project's text as bytes (UTF-8), so any language survives. */
  const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  SB.toLinkText = function (text) {
    const bytes = new TextEncoder().encode(text);
    let s = '';
    for (let i = 0; i < bytes.length; i += 3) {
      const left = bytes.length - i, n = (bytes[i] << 16) | ((bytes[i + 1] || 0) << 8) | (bytes[i + 2] || 0);
      s += B64[n >> 18] + B64[(n >> 12) & 63] + (left > 1 ? B64[(n >> 6) & 63] : '') + (left > 2 ? B64[n & 63] : '');
    }
    return s;
  };
  SB.fromLinkText = function (s) { // the text, or null if these letters were never made by toLinkText
    if (typeof s !== 'string' || /[^\w-]/.test(s) || s.length % 4 === 1) return null;
    const bytes = new Uint8Array(Math.floor((s.length * 3) / 4));
    for (let i = 0, o = 0; i < s.length; i += 4) {
      const c = [0, 1, 2, 3].map((k) => (i + k < s.length ? B64.indexOf(s[i + k]) : 0));
      const n = (c[0] << 18) | (c[1] << 12) | (c[2] << 6) | c[3];
      [n >> 16, (n >> 8) & 255, n & 255].forEach((byte) => { if (o < bytes.length) bytes[o++] = byte; });
    }
    try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch (e) { return null; }
  };
  SB.projectLink = (address, w, board) => address + '#p=' + SB.toLinkText(JSON.stringify(SB.packProject(w, board)));
  /* What the end of an address holds: null when it carries no project, otherwise what SB.readProject says. */
  SB.linkProject = function (hash) {
    const m = /[#&]p=([^&]*)/.exec(String(hash));
    if (!m) return null;
    const text = SB.fromLinkText(m[1]), r = text == null ? { ok: false, why: 'not' } : SB.readProject(text);
    if (!r.ok && r.why === 'not') r.msg = 'That link did not open. A piece of it may be missing. Ask for the link again, or ask for the project as a file.';
    return r;
  };

  /* ---- Undo and Redo ----
     A snapshot is a bench and program at one moment. "same" is that moment written as text, which is how two
     moments are compared: block ids are left out (typing Python makes new blocks with new ids each time), and so
     is where a knob or slider sits (turning a knob is not a change to undo). "keep" is what Undo puts back. */
  SB.snapshot = function (w, board) {
    const parts = w.bench.parts.map((p) => Object.assign({}, p, { input: undefined }));
    return {
      same: JSON.stringify(SB.packProject(w, board)),
      keep: SB.clone({ bench: { parts, wires: w.bench.wires }, program: w.program, pyText: w.pyText, power: w.power || {} }),
      got: SB.clone(w.got || {}),
    };
  };
  /* One list of earlier versions for each bench (each mission, and Free build on each board), kept only while the
     page is open. now is the time in milliseconds; soft marks one more keystroke of the same edit. */
  SB.History = function (most) { this.most = most || 100; this.lists = {}; };
  SB.History.prototype = {
    /* Tell it what the bench looks like now. Returns true if that was a change worth a step of Undo. */
    note(key, snap, soft, now) {
      const h = this.lists[key];
      if (!h) { this.lists[key] = { cur: snap, undo: [], redo: [], softAt: 0 }; return false; }
      if (snap.same === h.cur.same) { h.cur = snap; return false; }
      // keystrokes that follow one another closely are one step, not one step each
      const join = soft && h.softAt && now - h.softAt < 2500;
      if (!join) { h.undo.push(h.cur); if (h.undo.length > this.most) h.undo.shift(); }
      h.cur = snap; h.redo = []; h.softAt = soft ? now : 0;
      return true;
    },
    /* After stepping back or forward the page may tidy what it was given. This is what it ended up showing. */
    settle(key, snap) { this.lists[key].cur = snap; },
    undo(key) { return this.step(key, 'undo', 'redo'); },
    redo(key) { return this.step(key, 'redo', 'undo'); },
    step(key, from, to) {
      const h = this.lists[key];
      if (!h || !h[from].length) return null;
      h[to].push(h.cur); h.cur = h[from].pop(); h.softAt = 0;
      return h.cur;
    },
    can(key) { const h = this.lists[key]; return { undo: !!h && h.undo.length > 0, redo: !!h && h.redo.length > 0 }; },
  };
})();
