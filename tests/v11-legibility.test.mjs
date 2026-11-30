// v11 legibility: night ink band 0.25/0.45, 10 min dwell, night only from sunset to sunrise, daytime dim capped at 0.15.
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
const src = f => readFileSync(new URL('../src/' + f, import.meta.url), 'utf8');
globalThis.window = globalThis;
const ls = {};
globalThis.localStorage = { getItem: k => ls[k] ?? null, setItem: (k, v) => { ls[k] = String(v); }, removeItem: k => { delete ls[k]; }, key: () => null, length: 0 };
const themeAttr = {};
const dimEl = { style: {} };
const ssn = { style: { setProperty() {} }, toggleAttribute() {} };
globalThis.document = {
  getElementById: id => id === 'dim' ? dimEl : id === 'ssn' ? ssn : null,
  addEventListener() {},
  documentElement: { className: '', setAttribute(k, v) { themeAttr[k] = v; }, getAttribute(k) { return themeAttr[k]; }, classList: { toggle() {}, add() {}, remove() {} } },
  createElement: () => ({ style: {} }),
};
globalThis.location = { search: '', hash: '' };
globalThis.fetch = () => new Promise(() => {});
const ticks = [];
globalThis.setInterval = f => { ticks.push(f); return 0; };
const RD = Date;
let now = new RD(2026, 10, 1, 14, 0, 0).getTime();
globalThis.Date = class extends RD { constructor(...a) { super(...(a.length ? a : [now])); } static now() { return now; } };

const amb = await import('../src/lib/ambient.js');
const { scheduleDark } = await import('../src/lib/theme.js');
const { sunTimes } = await import('../src/lib/sun.js');
const wx = (await import('../src/config.js')).default.weather;
const nov1 = new RD(2026, 10, 1, 12, 0, 0);
const sun = sunTimes(nov1, wx.lat, wx.lon);
assert.ok(sun.sunrise && sun.sunset && !sun.polar);

// band edges: on above 0.45, off below 0.25, sticky inside
assert.equal(amb.nightFlip(false, 0.45), false);
assert.equal(amb.nightFlip(false, 0.4501), true);
assert.equal(amb.nightFlip(true, 0.25), true);
assert.equal(amb.nightFlip(true, 0.2499), false);
assert.equal(amb.nightFlip(false, 0.3), false);
assert.equal(amb.nightFlip(true, 0.3), true);

// time window is the same clock as the theme (sunset inclusive, sunrise exclusive)
assert.equal(scheduleDark(new Date(+sun.sunset - 1000)), false);
assert.equal(scheduleDark(sun.sunset), true);
assert.equal(scheduleDark(new Date(+sun.sunrise - 1000)), true);
assert.equal(scheduleDark(sun.sunrise), false);

// dwell: 10 min either way, and night is refused outright outside the window
const dwell = amb.NIGHT_DWELL;
let st = { night: false, ncand: null, nsince: 0 };
assert.equal(amb.nightGate(st, 0.9, 0, true), false, 'wants night, dwell just started');
assert.equal(amb.nightGate(st, 0.9, dwell - 1, true), false);
assert.equal(amb.nightGate(st, 0.9, dwell, true), true);
assert.equal(amb.nightGate(st, 0.1, dwell, true), true, 'wants day, dwell restarts');
assert.equal(amb.nightGate(st, 0.1, dwell * 2 - 1, true), true);
assert.equal(amb.nightGate(st, 0.1, dwell * 2, true), false);
st = { night: true, ncand: null, nsince: 0 };
assert.equal(amb.nightGate(st, 0.9, 0, false), false, 'outside the night window: off at once');
assert.equal(st.ncand, null);
st = { night: false, ncand: null, nsince: 0 };
assert.equal(amb.nightGate(st, 0.9, dwell * 5, false), false, 'cannot turn on in the daytime');
// a cancelled candidate has to wait the full dwell again
st = { night: false, ncand: null, nsince: 0 };
amb.nightGate(st, 0.9, 1000, true);
amb.nightGate(st, 0.1, 2000, true); // dropped back under the band: cancel, full dwell again
assert.equal(st.ncand, null);
const t0 = 5000;
assert.equal(amb.nightGate(st, 0.9, t0, true), false);
assert.equal(amb.nightGate(st, 0.9, t0 + dwell - 1, true), false);
assert.equal(amb.nightGate(st, 0.9, t0 + dwell, true), true);

// daytime dim cap
assert.equal(amb.capDim(0.15, false), 0.15);
assert.equal(amb.capDim(0.151, false), 0.15);
assert.equal(amb.capDim(0.72, false), 0.15);
assert.equal(amb.capDim(0.04, false), 0.04);
assert.equal(amb.capDim(0.72, true), 0.72);
// manual dim is the floor; the 0.15 cap only limits the auto part above it
[0.25, 0.6, 1].forEach(function (a) { assert.equal(amb.dimFor(1, a, 1, false), amb.capDim(1 - a, false), 'manual 1 matches the old cap at ' + a); });
assert.equal(amb.dimFor(0.5, 1, 1, false), 0.5);
assert.equal(amb.dimFor(0.5, 0.25, 1, false), 0.5 + 0.15 * 0.5);
assert.equal(amb.dimFor(0.5, 0.25, 1, true), amb.nightCap(0.5));
[0.3, 0.5, 0.8, 1].forEach(function (m) { [0, 0.25, 0.5, 1].forEach(function (a) {
  var raw = 1 - m * a, cap = amb.nightCap(m), got = amb.dimFor(m, a, 1, true);
  assert(got <= cap + 1e-9, 'night overlay floor ' + m + ' ' + a);
  assert(Math.abs(got - Math.min(raw, cap)) < 1e-9, 'night clamps only the stacked product');
}); });
assert(amb.nightCap(0.3) - amb.nightCap(1) >= 0.12, 'manual 0.3 is visibly dimmer than manual 1 at night');

// apply(): a dim room at 2 PM stays light and the overlay stays <= 0.15; after sunset the cap lifts, theme is dark at once, night ink waits 10 min
amb.initAmbient();
window.__setLux(10);
let op = +dimEl.style.opacity;
assert(op <= 0.15 && op > 0, 'daytime cap, got ' + op);
assert.equal(window.__ambient().night, false);
assert.equal(themeAttr['data-theme'], 'light', 'dim afternoon stays on the light theme');
now = new RD(2026, 10, 1, 21, 0, 0).getTime();
window.__setLux(2);
op = +dimEl.style.opacity;
assert(op > 0.15, 'evening dim is not capped, got ' + op);
assert.equal(window.__ambient().night, false, 'night ink waits out the dwell');
assert.equal(themeAttr['data-theme'], 'dark', 'Auto is dark after sunset, no sensor dwell');
now += dwell;
window.__setLux(2);
assert.equal(window.__ambient().night, false, 'the bright night scrim stays under the ink threshold');
assert.equal(themeAttr['data-theme'], 'dark');
now = +sun.sunrise;
window.__setLux(2);
assert.equal(window.__ambient().night, false, 'sunrise turns night ink off immediately');
assert(+dimEl.style.opacity <= 0.15, 'after sunrise is daytime for the dim cap');

// F1: manual 0.3 at night with 3 lux must stay legible. The scrim is black, so both ink and paper scale by (1 - op).
function nightRel(c) { c /= 255; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); }
function nightLuma(rgb) { return 0.2126 * nightRel(rgb[0]) + 0.7152 * nightRel(rgb[1]) + 0.0722 * nightRel(rgb[2]); }
function nightRatio(a, b) { var y1 = nightLuma(a), y2 = nightLuma(b); return (Math.max(y1, y2) + 0.05) / (Math.min(y1, y2) + 0.05); }
function scrim(rgb, k) { return [rgb[0] * k, rgb[1] * k, rgb[2] * k]; }
const cfg = (await import('../src/config.js')).default.ambient;
const auto3 = amb.levelFor(3, cfg);
const opNight = amb.dimFor(0.3, auto3, 1, true);
const opBright = amb.dimFor(1, auto3, 1, true);
assert(opNight <= amb.NIGHT_OP_MAX, 'manual 0.3 at 3 lux is capped, got ' + opNight);
assert(opNight < 0.87, 'no longer the stacked 0.87');
assert(opNight - opBright >= 0.12, 'manual 0.3 and 1.0 differ at night, ' + opNight.toFixed(2) + ' vs ' + opBright.toFixed(2));
const kNight = 1 - opNight;
assert(nightRatio(scrim([236, 230, 239], kNight), scrim([28, 24, 32], kNight)) >= 4.5, 'dark clock contrast');
assert(nightRatio(scrim([59, 36, 48], kNight), scrim([255, 247, 244], kNight)) >= 4.5, 'light clock contrast');
const hySrc = src('v10/hybrid.css');
const darkBlock = /body\.hy\.dark\{([^}]+)\}/.exec(hySrc)[1];
function cssHex(block, name) {
  var m = new RegExp(name + ':#([0-9a-fA-F]{6})').exec(block);
  assert(m, name + ' in ' + block.slice(0, 40));
  return [1, 3, 5].map(function (i) { return parseInt(m[1].slice(i - 1, i + 1), 16); });
}
const dateInk = cssHex(darkBlock, '--acc');
const tileBg = [32, 28, 39];
[opNight, opBright].forEach(function (op) {
  var k = 1 - op;
  assert(nightRatio(scrim(dateInk, k), scrim(tileBg, k)) >= 4.5, 'night date contrast at op ' + op.toFixed(2));
  ['--b', '--e', '--be'].forEach(function (name) {
    var r = nightRatio(scrim([255, 255, 255], k), scrim(cssHex(darkBlock, name), k));
    assert(r >= 4.5, 'night chip ' + name + ' at op ' + op.toFixed(2) + ' is ' + r.toFixed(2));
  });
  var grey = nightRatio(scrim([255, 255, 255], k), scrim(cssHex(hySrc, '\\.hy\\.dark #stage \\.c-n\\{background'), k));
  assert(grey >= 4.5, 'night grey chip at op ' + op.toFixed(2));
  var cell = [29, 27, 39];
  [['c-b', [90, 140, 230], 0.16], ['c-e', [230, 110, 160], 0.15], ['c-be', [160, 120, 230], 0.16], ['c-n', [235, 235, 245], 0.12]].forEach(function (row) {
    var ink = cssHex(hySrc, '\\.hy\\.dark #stage \\.cell\\.past \\.' + row[0] + '\\{[^}]*color');
    var bg = row[1].map(function (c, i) { return c * row[2] + cell[i] * (1 - row[2]); });
    var r = nightRatio(scrim(ink, k), scrim(bg, k));
    assert(r >= 4.5, 'night past ' + row[0] + ' at op ' + op.toFixed(2) + ' is ' + r.toFixed(2));
  });
});
now = new RD(2026, 10, 1, 21, 0, 0).getTime();
amb.setManualLevel(0.3);
window.__setLux(3);
op = +dimEl.style.opacity;
assert(op <= amb.NIGHT_OP_MAX + 0.001 && op > 0.15, 'apply() at 21:00 / 3 lux / manual 0.3, got ' + op);

const ambSrc = src('lib/ambient.js');
assert(/scheduleDark\(clockNow\(\)\)/.test(ambSrc) && /capDim\(/.test(ambSrc) && /nightGate\(/.test(ambSrc), 'window and cap are applied in apply()');
assert(!/Math\.min\(op/.test(ambSrc), 'sticky --dim is not lightened below the overlay');

console.log('v11-legibility ambient: ok');

// wall-distance type, --sub contrast, photo scrim, Today chevron
const v10 = src('v10/v10.css'), hy = src('v10/hybrid.css'), css = src('style.css');
assert(/font-family:FrameSans,"Helvetica Neue"/.test(v10) && !/font-family:Inter/.test(v10), 'FrameSans, not Inter');
assert(/--t-xs:16px;--t-s:16px;--t-m:18px/.test(v10), 'body 18, labels/chips 16');
assert(/#stage\{[^}]*font-size:18px/.test(v10), 'stage body size');
assert(/--sub:#5b4a55/.test(hy) && /--sub:rgba\(255,255,255,\.78\)/.test(hy), 'hybrid --sub');
assert(/--sub:#5b4a55/.test(v10) && /--sub:rgba\(255,255,255,\.78\)/.test(v10), 'v10 --sub');
assert(/--muted:#5b4a55/.test(css) && /--muted:rgba\(255,255,255,\.78\)/.test(css), 'legacy --muted');
assert(/font-size:18px/.test(css) && /font-size:16px/.test(css), 'legacy floor');
assert(/background:rgba\(0,0,0,\.4\)/.test(hy), 'photo caption scrim');
assert(/\.bbtn\{[^}]*min-width:56px;min-height:56px;height:56px/.test(v10), 'Today button is 56px');
assert(/\.bbtn:before\{content:"‹"/.test(v10) && /content:"‹"/.test(hy), 'visible chevron');
function lin(c) { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }
function L(p) { return 0.2126 * lin(p[0]) + 0.7152 * lin(p[1]) + 0.0722 * lin(p[2]); }
function ratio(a, b) { const A = L(a), B = L(b); return (Math.max(A, B) + 0.05) / (Math.min(A, B) + 0.05); }
function blend(fg, a, bg) { return fg.map((c, i) => c * a + bg[i] * (1 - a)); }
const sub = [0x5b, 0x4a, 0x55];
const cards = { white: [255, 255, 255], pink: [250, 224, 218], paper: [245, 243, 238] };
for (const [name, bg] of Object.entries(cards)) {
  const r = ratio(sub, bg);
  assert(r >= 4.5, 'light --sub on ' + name + ' ' + r.toFixed(2));
}
const nights = { ground: [16, 14, 26], panel: [27, 22, 33], glass: blend([255, 255, 255], 0.08, [16, 14, 26]) };
for (const [name, bg] of Object.entries(nights)) {
  const r = ratio(blend([255, 255, 255], 0.78, bg), bg);
  assert(r >= 4.5, 'dark --sub on ' + name + ' ' + r.toFixed(2));
}
console.log('v11-legibility type: ok');
