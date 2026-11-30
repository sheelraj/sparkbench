/* Sparkbench — reading MicroPython back into blocks.
   SB.parsePy(text) understands the same vocabulary the blocks have, written the way SB.generate writes it
   (variable names are free). It returns { ok: true, program, lines, notes } or { ok: false, line, msg }.
   lines maps a block id to the line number it came from, so the editor can light up the running line. */
(function () {
  const SB = (window.SB = window.SB || {});

  const HELPERS = ['read_percent', 'set_brightness', 'set_servo', 'distance_cm'];
  const KEYWORDS = ['True', 'False', 'None', 'and', 'or', 'not', 'if', 'else', 'elif', 'while', 'for', 'in', 'def', 'return', 'import', 'from', 'pass', 'print', 'time', 'machine', 'Pin', 'PWM', 'ADC', 'range'];
  const NUM = /^-?\d+(\.\d+)?$/;
  const IDENT = /^[A-Za-z_]\w*$/;

  function fail(line, msg) { const e = new Error(msg); e.pyLine = line; throw e; }

  /* cut a trailing # comment, leaving any # inside quotes alone */
  function stripComment(s) {
    let q = null;
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (q) { if (c === '\\') i++; else if (c === q) q = null; }
      else if (c === '"' || c === "'") q = c;
      else if (c === '#') return s.slice(0, i);
    }
    return s;
  }

  function parsePin(src, n, want) {
    const m = /^Pin\(\s*(?:"([^"]*)"|'([^']*)'|(\d+))\s*(?:,\s*Pin\.(\w+)\s*(?:,\s*Pin\.(\w+))?)?\s*\)$/.exec(src);
    if (!m) fail(n, 'A pin looks like this: Pin("D8", Pin.OUT)');
    let pin = (m[1] || m[2] || 'D' + m[3]).toUpperCase();
    if (/^\d+$/.test(pin)) pin = 'D' + pin;
    const ok = want === 'analog' ? SB.APINS.includes(pin) : SB.DPINS.includes(pin);
    if (!ok) fail(n, want === 'analog' ? `"${pin}" is not an analog pin. Use A0 to A5.` : `"${pin}" is not a pin you can use here. Use D2 to D13.`);
    return { pin, mode: m[4], pull: m[5] };
  }

  SB.parsePy = function (text) {
    try { return Object.assign({ ok: true }, parse(String(text || ''))); }
    catch (e) {
      if (e.pyLine == null) throw e;
      return { ok: false, line: e.pyLine, msg: e.message };
    }
  };

  function parse(text) {
    /* 1. lines, with comments and blanks removed */
    const L = [];
    text.split('\n').forEach((raw, i) => {
      const n = i + 1;
      if (/^\s*\t/.test(raw)) fail(n, 'This line starts with a Tab. Use spaces to indent: 4 for each level.');
      const s = stripComment(raw).replace(/\s+$/, '');
      if (!s.trim()) return;
      L.push({ n, ind: s.length - s.trimStart().length, s: s.trim().replace(/\bmachine\./g, '') });
    });

    const decl = {};      // name -> { kind: 'out' | 'in' | 'pullup' | 'pwm' | 'adc', pin }
    const defined = {};   // helper functions the code defines itself
    const used = {};      // helper functions the code calls
    const lines = {};
    let sawBlock = false; // becomes true at the first line that makes a block
    let pos = 0;

    const need = (name, n, kinds, what) => {
      const d = decl[name];
      if (!d) fail(n, `“${name}” has not been set up yet. Near the top, add a line like: ${name} = ${what}`);
      if (!kinds.includes(d.kind)) fail(n, `“${name}” is set up as ${{ out: 'an output', in: 'an input', pullup: 'a button input', pwm: 'a PWM output', adc: 'an analog input' }[d.kind]}, so it cannot be used like this.`);
      return d;
    };

    function value(src, n) {
      src = src.trim();
      let m;
      if (NUM.test(src)) return { k: 'num', v: Number(src) };
      if ((m = /^read_percent\(\s*(\w+)\s*\)$/.exec(src))) {
        used.read_percent = true;
        const d = need(m[1], n, ['adc'], 'ADC(Pin("A0"))');
        return { k: /light|ldr|bright/i.test(m[1]) ? 'light' : 'knob', pin: d.pin };
      }
      if ((m = /^distance_cm\(\s*(\w+)\s*,\s*(\w+)\s*\)$/.exec(src))) {
        used.distance_cm = true;
        return { k: 'dist', trig: need(m[1], n, ['out'], 'Pin("D9", Pin.OUT)').pin, echo: need(m[2], n, ['in', 'pullup'], 'Pin("D10", Pin.IN)').pin };
      }
      if (IDENT.test(src)) {
        if (decl[src]) fail(n, `“${src}” is a pin, not a number. To read a sensor use read_percent(${src}).`);
        if (KEYWORDS.includes(src)) fail(n, `“${src}” cannot be used as a value here.`);
        return { k: 'var', name: src };
      }
      if (/["']/.test(src)) fail(n, 'Words in quotes only work inside print("...").');
      if (/[-+*\/%]/.test(src.replace(/^-/, ''))) fail(n, 'Blocks cannot do sums yet. Use one number, one sensor reading or one variable here.');
      fail(n, `Sparkbench does not understand “${src}” here. Use a number, a variable, read_percent(...) or distance_cm(...).`);
    }

    function condition(src, n) {
      src = src.trim();
      let m;
      if (/\b(and|or)\b/.test(src)) fail(n, 'There is no block for “and” or “or” yet. Ask one question at a time.');
      if ((m = /^not\s+(\w+)\.value\(\)$/.exec(src))) { need(m[1], n, ['pullup'], 'Pin("D2", Pin.IN, Pin.PULL_UP)'); return { k: 'button', pin: decl[m[1]].pin }; }
      if ((m = /^(\w+)\.value\(\)$/.exec(src))) { need(m[1], n, ['in'], 'Pin("D3", Pin.IN)'); return { k: 'motion', pin: decl[m[1]].pin }; }
      // find the comparison sign that is not inside brackets
      let depth = 0, at = -1, op = '';
      for (let i = 0; i < src.length && at < 0; i++) {
        const c = src[i];
        if (c === '(') depth++; else if (c === ')') depth--;
        else if (!depth && /[<>=!]/.test(c)) { at = i; op = /[<>=!]=/.test(src.substr(i, 2)) ? src.substr(i, 2) : c; }
      }
      if (at < 0) fail(n, 'An “if” needs a question, such as: if distance_cm(trig, echo) < 20:');
      if (op === '=') fail(n, 'To compare two things, use two equals signs: ==');
      if (op === '<=' || op === '>=' || op === '!=') fail(n, `There is no block for “${op}” yet. Use <, > or ==.`);
      const left = src.slice(0, at).trim(), right = src.slice(at + op.length).trim();
      if ((m = /^(\w+)\.value\(\)$/.exec(left)) && op === '==' && (right === '0' || right === '1')) {
        const d = need(m[1], n, ['in', 'pullup'], 'Pin("D2", Pin.IN, Pin.PULL_UP)');
        if (d.kind === 'pullup') {
          if (right === '1') fail(n, 'A button reads 0 while it is pressed. There is no block for “not pressed”, so use == 0 and put the other case under else.');
          return { k: 'button', pin: d.pin };
        }
        if (right === '0') fail(n, 'A motion sensor reads 1 when it sees movement. Use == 1 and put the other case under else.');
        return { k: 'motion', pin: d.pin };
      }
      return { k: 'cmp', a: value(left, n), op: op === '==' ? '=' : op, b: value(right, n) };
    }

    const mk = (n, type, f, body, els) => { const b = SB.B(type, f, body, els); lines[b.id] = n; sawBlock = true; return b; };

    /* lines indented under the line at L[pos - 1] */
    function body(parent) {
      if (pos >= L.length || L[pos].ind <= parent.ind) fail(parent.n, 'The lines that belong to this one go underneath it, moved in by 4 spaces. To leave it empty, write: pass');
      return block(L[pos].ind);
    }

    function block(ind) {
      const out = [];
      while (pos < L.length) {
        const ln = L[pos];
        if (ln.ind < ind) break;
        if (ln.ind > ind) fail(ln.n, 'The spaces at the start of this line do not line up with the lines around it. Lines in the same group start in the same column, and only lines under a colon (:) move in.');
        pos++;
        const b = statement(ln, out);
        if (b) out.push(b);
      }
      return out;
    }

    function statement(ln, sibs) {
      const s = ln.s, n = ln.n;
      let m;
      if (s === 'pass') return null;
      if (/^(import|from)\b/.test(s)) return null;
      if (/^(while|for|if|elif|else|def)\b/.test(s) && !/:$/.test(s)) fail(n, 'This line needs a colon (:) at the end.');

      if ((m = /^def\s+(\w+)\s*\(.*\)\s*:$/.exec(s))) {
        if (!HELPERS.includes(m[1])) fail(n, 'There is no block for making your own functions yet.');
        defined[m[1]] = true;
        while (pos < L.length && L[pos].ind > ln.ind) pos++; // the helper's own lines are not blocks
        return null;
      }
      if (/^while\s+True\s*:$/.test(s)) return mk(n, 'forever', {}, body(ln));
      if (/^while\b/.test(s)) fail(n, 'Blocks only know one kind of while loop: while True:');
      if ((m = /^for\s+\w+\s+in\s+range\(\s*(\d+)\s*\)\s*:$/.exec(s))) return mk(n, 'repeat', { times: Number(m[1]) }, body(ln));
      if (/^for\b/.test(s)) fail(n, 'Blocks only know this kind of for loop: for i in range(3):');
      if (/^elif\b/.test(s)) fail(n, 'There is no block for elif yet. Put a second “if” inside the else part.');
      if (/^else\s*:$/.test(s)) fail(n, 'This else has no “if” above it at the same level.');
      if ((m = /^if\s+(.+):$/.exec(s))) {
        const cond = condition(m[1], n), then = body(ln);
        let els = [];
        if (pos < L.length && L[pos].ind === ln.ind && /^else\b/.test(L[pos].s)) {
          const e = L[pos++];
          if (!/^else\s*:$/.test(e.s)) fail(e.n, 'This line should be just: else:');
          els = body(e);
        }
        const b = mk(n, 'if', { cond }, then, els);
        return b;
      }

      // setting things up: name = Pin(...), PWM(...), ADC(...)
      if ((m = /^(\w+)\s*=(?!=)\s*(Pin|PWM|ADC)\((.*)\)$/.exec(s))) {
        const name = m[1], rhs = s.slice(s.indexOf('=') + 1).trim();
        if (KEYWORDS.includes(name)) fail(n, `“${name}” is a word Python already uses. Pick another name.`);
        if (ln.ind > 0) fail(n, 'Set up your pins at the top of the program, not inside a loop.');
        if (m[2] === 'Pin') {
          const p = parsePin(rhs, n);
          if (p.mode !== 'OUT' && p.mode !== 'IN') fail(n, 'Say whether the pin is an output or an input: Pin("D8", Pin.OUT) or Pin("D2", Pin.IN)');
          decl[name] = { kind: p.mode === 'OUT' ? 'out' : p.pull === 'PULL_UP' ? 'pullup' : 'in', pin: p.pin };
        } else if (m[2] === 'PWM') {
          const q = /^PWM\(\s*(Pin\([^)]*\))\s*(?:,\s*freq\s*=\s*\d+\s*)?\)$/.exec(rhs);
          if (!q) fail(n, 'A PWM pin looks like this: PWM(Pin("D9"), freq=1000)');
          decl[name] = { kind: 'pwm', pin: parsePin(q[1], n).pin };
        } else {
          const q = /^ADC\(\s*(Pin\([^)]*\))\s*\)$/.exec(rhs);
          if (!q) fail(n, 'An analog input looks like this: ADC(Pin("A0"))');
          decl[name] = { kind: 'adc', pin: parsePin(q[1], n, 'analog').pin };
        }
        return null;
      }

      if ((m = /^(\w+)\.(value|on|off)\((.*)\)$/.exec(s))) {
        const d = need(m[1], n, ['out'], 'Pin("D8", Pin.OUT)'), a = m[3].trim();
        if (m[2] === 'value' && a !== '0' && a !== '1') fail(n, a === '' ? 'To switch a pin, put 1 (on) or 0 (off) in the brackets. To read a pin, use it in an “if”.' : 'Put 1 for ON or 0 for OFF in the brackets.');
        return mk(n, 'pin_on', { pin: d.pin, state: m[2] === 'on' || a === '1' ? 'on' : 'off' });
      }
      if ((m = /^(\w+)\.freq\(\s*(.+?)\s*\)$/.exec(s))) {
        const d = need(m[1], n, ['pwm'], 'PWM(Pin("D6"))');
        const note = Object.keys(SB.NOTES).find((k) => String(SB.NOTES[k]) === m[2]);
        if (!note) fail(n, 'Blocks know these notes: ' + Object.entries(SB.NOTES).map(([k, f]) => `${f} (${k})`).join(', ') + '.');
        return mk(n, 'tone', { pin: d.pin, note });
      }
      if ((m = /^(\w+)\.duty_u16\(\s*(.+?)\s*\)$/.exec(s))) {
        const d = need(m[1], n, ['pwm'], 'PWM(Pin("D6"))');
        if (!NUM.test(m[2])) fail(n, 'Put a number in the brackets: 32768 for sound on, 0 for sound off.');
        if (Number(m[2]) === 0) return mk(n, 'tone_off', { pin: d.pin });
        const prev = sibs[sibs.length - 1];
        if (!prev || prev.type !== 'tone' || prev.f.pin !== d.pin) fail(n, `Choose the note on the line before this one, like: ${m[1]}.freq(262)`);
        return null; // second half of a "play note" block
      }
      if ((m = /^(set_brightness|set_servo)\(\s*(\w+)\s*,\s*(.+)\)$/.exec(s))) {
        used[m[1]] = true;
        const d = need(m[2], n, ['pwm'], m[1] === 'set_servo' ? 'PWM(Pin("D5"), freq=50)' : 'PWM(Pin("D9"), freq=1000)');
        return mk(n, m[1] === 'set_servo' ? 'servo' : 'brightness', { pin: d.pin, value: value(m[3], n) });
      }
      if ((m = /^time\.sleep(_ms)?\(\s*(.*?)\s*\)$/.exec(s))) {
        if (!NUM.test(m[2]) || Number(m[2]) < 0) fail(n, 'Put a number of seconds in the brackets, like time.sleep(0.5)');
        return mk(n, 'wait', { secs: m[1] ? Number(m[2]) / 1000 : Number(m[2]) });
      }
      if (/^sleep\(/.test(s)) fail(n, 'Write time.sleep(1), with “time.” in front.');
      if ((m = /^print\((.*)\)$/.exec(s))) {
        const a = m[1].trim();
        let q;
        if ((q = /^"((?:[^"\\]|\\.)*)"$/.exec(a)) || (q = /^'((?:[^'\\]|\\.)*)'$/.exec(a))) return mk(n, 'print_text', { text: q[1].replace(/\\(.)/g, '$1') });
        if (a === '') fail(n, 'Put something to print in the brackets, like print("hello")');
        if (/^f["']/.test(a) || /,/.test(a.replace(/\([^)]*\)/g, ''))) fail(n, 'Blocks can print one thing at a time: either words in quotes or one value.');
        return mk(n, 'print_val', { value: value(a, n) });
      }
      if ((m = /^(\w+)\s*(\+=|-=)\s*(.+)$/.exec(s))) {
        if (decl[m[1]]) fail(n, `“${m[1]}” is a pin, so it cannot be changed like a number.`);
        if (!NUM.test(m[3].trim())) fail(n, 'Change a variable by a plain number, like count += 1');
        return mk(n, 'change_var', { name: m[1], by: Number(m[3]) * (m[2] === '-=' ? -1 : 1) });
      }
      if ((m = /^(\w+)\s*=(?!=)\s*(.+)$/.exec(s))) {
        const name = m[1], rhs = m[2].trim();
        if (decl[name]) fail(n, `“${name}” is already the name of a pin. Pick another name for this variable.`);
        if (KEYWORDS.includes(name) || HELPERS.includes(name)) fail(n, `“${name}” is a word Python already uses. Pick another name.`);
        const c = new RegExp('^' + name + '\\s*([+-])\\s*(-?\\d+(?:\\.\\d+)?)$').exec(rhs);
        if (c) return mk(n, 'change_var', { name, by: Number(c[2]) * (c[1] === '-' ? -1 : 1) });
        // "count = 0" before anything else just gives the variable its starting value: no block needed
        if (ln.ind === 0 && !sawBlock && rhs === '0') return null;
        return mk(n, 'set_var', { name, value: value(rhs, n) });
      }

      if ((m = /^(\w+)\.(\w+)\(/.exec(s)) && decl[m[1]]) {
        const can = { out: '.value(1), .value(0), .on() or .off()', pwm: '.freq(262) and .duty_u16(32768), or use set_brightness / set_servo', in: '.value() inside an “if”', pullup: '.value() inside an “if”', adc: `read_percent(${m[1]})` }[decl[m[1]].kind];
        fail(n, `“${m[1]}” cannot do “.${m[2]}(...)”. Check the spelling. It can do: ${can}.`);
      }
      if ((m = /^time\.(\w+)\(/.exec(s))) fail(n, `“time.${m[1]}” is not known here. To wait, write time.sleep(1).`);
      if (/\[|\]/.test(s)) fail(n, 'There are no blocks for lists yet.');
      if (/^return\b/.test(s)) fail(n, 'There is no block for making your own functions yet.');
      if ((m = /^(\w+)\s*\(/.exec(s)) && !decl[m[1]]) fail(n, `Sparkbench does not know “${m[1]}(...)”. Check the spelling.`);
      fail(n, 'Sparkbench does not understand this line. There may be no block for it yet, or a spelling mistake.');
    }

    if (L.length && L[0].ind > 0) fail(L[0].n, 'The first line of a program starts at the left edge, with no spaces in front.');
    const program = block(0);
    if (pos < L.length) fail(L[pos].n, 'This line is not lined up with the lines above it.');
    const notes = [];
    const missing = HELPERS.filter((h) => used[h] && !defined[h]);
    if (missing.length) notes.push(`${missing.join(', ')} ${missing.length > 1 ? 'are helpers' : 'is a helper'} that Sparkbench knows. A real board needs ${missing.length > 1 ? 'them' : 'it'} written out; “Tidy code” adds ${missing.length > 1 ? 'them' : 'it'}.`);
    return { program, lines, notes };
  }
})();
