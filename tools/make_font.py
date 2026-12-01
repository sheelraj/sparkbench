#!/usr/bin/env python3
"""Turn tools/font5x7.txt into js/font.js. Run from the project folder: python3 tools/make_font.py"""
import os, re
here = os.path.dirname(os.path.abspath(__file__))
glyphs, cur = {}, None
for line in open(os.path.join(here, 'font5x7.txt')):
    line = line.rstrip('\n')
    m = re.match(r'^@ (\d+)', line)
    if m:
        cur = int(m.group(1)); glyphs[cur] = []
    elif cur is not None and re.fullmatch(r'[#.]{5}', line):
        glyphs[cur].append(line)
assert sorted(glyphs) == list(range(32, 127)), 'need one block for every character from 32 to 126'
digits = '0123456789abcdefghijklmnopqrstuv'  # one character per row: the 5 pixels as a number 0-31
out = ''
for c in range(32, 127):
    assert len(glyphs[c]) == 7, f'character {c} needs 7 rows'
    out += ''.join(digits[int(r.replace('#', '1').replace('.', '0'), 2)] for r in glyphs[c])
js = f"""/* Sparkbench — the OLED's 5x7 font. Made by tools/make_font.py from tools/font5x7.txt; do not edit by hand.
   Seven characters per glyph, one per row from the top; each is the row's 5 pixels as a base-32 digit. Starts at space. */
(function () {{
  const SB = (window.SB = window.SB || {{}});
  SB.FONT5X7 = '{out}';
}})();
"""
open(os.path.join(here, '..', 'js', 'font.js'), 'w').write(js)
print('wrote js/font.js,', len(out) // 7, 'characters')
