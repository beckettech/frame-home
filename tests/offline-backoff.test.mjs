// offline.js retry backoff. Offline (every feed failing): 30 s retries, no backoff (late Wi-Fi join may send no 'online').
// Some feeds OK + one stuck: 30 s for 3 tries, then 60/120/240 s, capped at 5 min. A feed recovering or 'online' resets it.
import assert from 'node:assert';
import { mock } from 'node:test';
const ls = {}; globalThis.localStorage = { get length() { return Object.keys(ls).length; }, key: i => Object.keys(ls)[i], getItem: k => k in ls ? ls[k] : null, setItem: (k, v) => { ls[k] = String(v); }, removeItem: k => { delete ls[k]; } };
const L = {}; globalThis.window = globalThis; globalThis.addEventListener = (e, f) => { (L[e] = L[e] || []).push(f); };
globalThis.document = { body: { classList: { add() {}, remove() {} }, appendChild() {} }, createElement: () => ({ style: {}, textContent: '' }) };
mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
const O = await import('../src/lib/offline.js');
let at = [], t = 0, t0 = 0; O.onRetry(() => at.push((t - t0) / 1000));
const run = s => { for (let i = 0; i < s / 30; i++) { t += 30000; mock.timers.tick(30000); } };
const from = () => { at = []; t0 = t; };
O.initOffline();
O.markFailed('weather', false); from(); O.markFailed('cal0', true); run(1200);
assert.deepEqual(at, [30, 60, 90, 150, 270, 510, 810, 1110], 'one stuck feed: 30,30,30,60,120,240, then every 300 s');
O.markFailed('cal0', false); from(); run(600); assert.deepEqual(at, [], 'no retries while everything is OK');
O.markFailed('cal0', true); run(90); from(); O.markFailed('weather', true); O.markFailed('door', true); O.markFailed('fh', true); run(1200);
assert.equal(at.length, 40, 'offline (door + Frame Home + calendar failing): every 30 s for 20 min, no backoff'); assert.equal(at[0], 30);
O.markFailed('weather', false); O.markFailed('door', false); O.markFailed('fh', false); run(1200); from(); O.markFailed('cal0', false); O.markFailed('cal0', true); run(90);
assert.deepEqual(at, [30, 60, 90], 'feed recovering (even if it fails again before the next tick) resets to 30 s');
run(1200); from(); L.online.forEach(f => f()); run(90);
assert.deepEqual(at, [0, 30, 60, 90], "'online' retries now and resets to 30 s");
O.markFailed('weather', false); O.markFailed('cal0', true);
assert.equal(O.isOffline(), false, 'calendar failing while weather is OK is not offline');
O.markFailed('weather', null); assert.equal(O.isOffline(), false, 'calendar 500 before weather reports: no offline pill (boot flash)');
O.markFailed('weather', true); assert.equal(O.isOffline(), false, 'weather + calendar alone is not offline');
O.markFailed('door', true); O.markFailed('fh', true); assert.equal(O.isOffline(), true, 'door + Frame Home + calendar failing: offline');
console.log('offline-backoff ok');
