// v13 polish: tooltip clamping, WCAG contrast of the fixed colors, Us scroll CSS. (Scenes / Home controls were removed 11/16.)
import assert from 'node:assert';
import fs from 'node:fs';
globalThis.window = globalThis; const ls = {}; globalThis.localStorage = { getItem: k => ls[k] ?? null, setItem: (k, v) => { ls[k] = v; }, removeItem: k => { delete ls[k]; }, key: () => null, length: 0 };
const { clampLeft } = await import('../src/lib/tip.js');
assert.equal(clampLeft(1200, 250, 1280), 1280 - 8 - 250, 'tooltip pulled back inside the right edge');
assert.equal(clampLeft(-40, 250, 1280), 8, 'and the left edge');
assert.equal(clampLeft(300, 250, 1280), 300, 'untouched when it fits');
assert.equal(clampLeft(10, 2000, 1280), 8, 'wider than viewport: pinned left, never negative');

const read = f => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const idx = read('src/apps/index.js'), css = read('src/style.css'), us = read('src/apps/us.js');
assert.ok(!/scenes|haTiles|ha-tiles/.test(idx), 'Scenes and Home controls are not registered');
assert.ok(!fs.existsSync(new URL('../src/apps/scenes.js', import.meta.url)) && !fs.existsSync(new URL('../src/apps/ha-tiles.js', import.meta.url)), 'Scenes / Home controls sources deleted');
assert.match(us, /us-page/); assert.match(css, /\.us-page \.us-grid\{[^}]*min-height:0/); assert.match(css, /\.us-card\{overflow:auto/);
assert.ok(!/backlink|127\.0\.0\.1:8080/.test(read('index.html') + css), 'no Back link to the on-device viewer');
assert.ok(!/#sidebar|#side\b|\.navbtn|#themepick/.test(css), 'no v9 sidebar CSS');

// WCAG contrast (AA 4.5:1) for the colors this polish pass fixed
const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const lum = c => { const f = c.map(v => { v /= 255; return v <= .03928 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4); }); return .2126 * f[0] + .7152 * f[1] + .0722 * f[2]; };
const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + .05) / (Math.min(x, y) + .05); };
const over = (fg, a, bg) => fg.map((v, i) => Math.round(v * a + bg[i] * (1 - a)));
const LB = hex('#efc9c4'), DB = hex('#100e1a');
const pairs = {
  'light .btn': [hex('#2a1520'), hex('#ffffff')], 'light banner': [hex('#3d2c00'), hex('#fff0bd')], 'light banner Hide': [hex('#ffffff'), hex('#3d2c00')],
  'dark banner': [hex('#ffe9a6'), hex('#3a2d06')], 'dark banner Hide': [hex('#241a00'), hex('#ffe08a')],
  'dark .btn': [hex('#ffffff'), over([255, 255, 255], .18, DB)], 'light soon-pill': [hex('#3b2430'), over([59, 36, 48], .14, LB)], 'dark soon-pill': [hex('#f1ecf4'), over([255, 255, 255], .18, DB)],
  'light muted on glass': [over([59, 36, 48], .82, over([255, 255, 255], .58, LB)), over([255, 255, 255], .58, LB)],
  'dark muted on glass': [over([232, 226, 236], .78, over([255, 255, 255], .075, DB)), over([255, 255, 255], .075, DB)],
  'light stale': [hex('#9a5400'), over([255, 255, 255], .58, LB)], 'dark stale': [hex('#ffc46b'), over([255, 255, 255], .075, DB)],
};
for (const [k, [a, b]] of Object.entries(pairs)) assert.ok(ratio(a, b) >= 4.5, k + ' contrast ' + ratio(a, b).toFixed(2));
// the CSS really uses those colors
for (const s of ['#3d2c00', '#fff0bd', '#3a2d06', '#ffe9a6', '#ffe08a', '#241a00', '#2a1520', '#9a5400', '#ffc46b']) assert.ok(css.includes(s), s + ' in style.css');
console.log('polish ok', Object.entries(pairs).map(([k, [a, b]]) => k + ' ' + ratio(a, b).toFixed(1)).join(', '));
