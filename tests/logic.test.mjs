// Pure-logic tests: node tests/logic.test.mjs (stubs the few browser globals the modules touch at import time)
import assert from 'node:assert';
globalThis.location = { search: '', hash: '' };
globalThis.document = { documentElement: {}, addEventListener() {}, getElementById() { return null; } };
globalThis.window = globalThis;
const store = {}; globalThis.localStorage = { getItem: k => store[k] ?? null, setItem: (k, v) => { store[k] = v; }, key: () => null, length: 0 };
const { fallbackLux, levelFor, hysteresis, suddenChange } = await import('../src/lib/ambient.js');
const { isSleepTime, sleepState } = await import('../src/lib/sleep.js');
const config = (await import('../src/config.js')).default, c = config.ambient;
const at = (h, m = 0) => new Date(2026, 9, 15, h, m);
// sleep window 23:00-05:00
assert(isSleepTime(at(23, 0)) && isSleepTime(at(2)) && isSleepTime(at(4, 59)));
assert(!isSleepTime(at(5, 0)) && !isSleepTime(at(12)) && !isSleepTime(at(22, 59)));
// fallback: dark at 2am, bright at noon, log-interpolated dusk
assert(fallbackLux(at(2), c.fallback) < c.darkBelow && fallbackLux(at(12), c.fallback) > c.lightAbove);
assert(fallbackLux(at(19, 30), c.fallback) < 60 && fallbackLux(at(19, 30), c.fallback) > 10);
// level curve
assert(Math.abs(levelFor(0, c) - c.minLevel) < 1e-9 && Math.abs(levelFor(300, c) - 1) < 1e-9 && levelFor(5000, c) === 1);
// hysteresis: no flap between 8 and 30 lx; flips only after dwell
const st = { dark: false, cand: null, since: 0 }; let t = 1e6; const c20 = Object.assign({}, c, { dwellSeconds: 20 }); // timing below uses a 20 s dwell
assert.equal(c.dwellSeconds, 600); // v11 H7: 10 min dwell on the frame
assert.equal(hysteresis(st, 5, t, c20), false);            // below threshold, dwell starts
assert.equal(hysteresis(st, 5, t + 10e3, c20), false);     // 10 s < 20 s
assert.equal(hysteresis(st, 5, t + 21e3, c20), true); st.dark = true;
assert.equal(hysteresis(st, 20, t + 60e3, c20), true);     // between thresholds: stays dark
assert.equal(hysteresis(st, 50, t + 61e3, c20), true);     // light, dwell starts
assert.equal(hysteresis(st, 10, t + 70e3, c20), true);     // came back into the band: cancel
assert.equal(st.cand, null);
assert.equal(hysteresis(st, 50, t + 100e3, c20), true); assert.equal(hysteresis(st, 50, t + 125e3, c20), false);
// sudden change
assert(suddenChange(3, 120, c) && suddenChange(300, 20, c));
assert(!suddenChange(3, 8, c) /* small abs delta */ && !suddenChange(100, 250, c) /* ratio < 4 */ && !suddenChange(null, 5, c));
console.log('logic tests passed');
void sleepState;
