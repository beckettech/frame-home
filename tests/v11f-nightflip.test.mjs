// v11f (Tester FAIL on 7bc76b7, night flip): (1) sticky night ink has hysteresis (on > 0.45, off < 0.25),
// (3) Alex/Sam names keep their colour while the ink darkens (op 0.37..0.40), (4) doorKick re-checks awake() when its timer fires.
import assert from 'node:assert';
import fs from 'node:fs';
globalThis.window = globalThis; const ls = {}; globalThis.localStorage = { getItem: k => ls[k] ?? null, setItem: (k, v) => { ls[k] = String(v); }, removeItem: k => { delete ls[k]; }, key: () => null, length: 0 };
let flips = 0, night = false, dim = null;
const ssn = { style: { setProperty: (k, v) => { if (k === '--dim') dim = +v; } }, toggleAttribute: (a, on) => { if (a === 'data-night' && on !== night) { night = on; flips++; } } };
const dimEl = { style: {} };
globalThis.document = { getElementById: id => id === 'ssn' ? ssn : id === 'dim' ? dimEl : null, addEventListener() {}, documentElement: { className: '', setAttribute() {}, classList: { toggle() {}, add() {}, remove() {} } }, createElement: () => ({ style: {} }) };
globalThis.location = { search: '', hash: '' }; globalThis.fetch = () => new Promise(() => {});
const RD = Date; let now = new RD(2026, 10, 1, 21, 0, 0).getTime(); // 9 PM: night window open, daytime dim cap does not apply
globalThis.Date = class extends RD { constructor(...a) { super(...(a.length ? a : [now])); } static now() { return now; } };
const ticks = []; const si = globalThis.setInterval; globalThis.setInterval = f => { ticks.push(f); return 0; };
const amb = await import('../src/lib/ambient.js');
// (1) pure hysteresis
assert.equal(amb.nightFlip(false, 0.45), false); assert.equal(amb.nightFlip(false, 0.451), true);
assert.equal(amb.nightFlip(true, 0.25), true); assert.equal(amb.nightFlip(true, 0.249), false);
assert.equal(amb.nightFlip(false, 0.35), false); assert.equal(amb.nightFlip(true, 0.35), true);
// (1) Tester's repro: alternate __setLux(11.5) / __setLux(15.5) every 4 s for 120 s (the 2 s apply tick keeps running)
amb.initAmbient(); globalThis.setInterval = si;
const ops = [];
for (let t = 0; t < 120; t += 2) {
  now += 2000; if (t % 4 === 0) window.__setLux(t % 8 === 0 ? 11.5 : 15.5); ticks.forEach(f => f());
  ops.push(+dimEl.style.opacity); if (t === 20) flips = 0; // count only after the first settle
}
assert(Math.max(...ops.slice(10)) <= amb.nightCap(1) + 0.001, 'full brightness stays on the bright night cap (' + Math.min(...ops).toFixed(3) + '..' + Math.max(...ops).toFixed(3) + ')');
assert.equal(flips, 0, 'no night flips while lux alternates 11.5 / 15.5');
// (4) doorKick: the timer re-checks awake() when it fires (asleep/hidden during the wait -> no pull)
const { snapGap } = await import('../src/v10/doorbell.js');
const dash = fs.readFileSync(new URL('../src/v10/dash.js', import.meta.url), 'utf8');
const body = /function doorKick\(\) \{[\s\S]*?\n\}/.exec(dash)[0];
let up = false, pulls = 0, timer = null;
const kick = Function('S', 'hasCamera', 'isMax', 'awake', 'fetchDoor', 'setTimeout', 'clearTimeout', 'Date', 'snapGap', 'camKick', 'var doorT = 0, ring = null, route = "today", page = 2, doorAt = 0, doorLive = false, doorBusy = false, camBusy = false, busy = 0;\n' + body + '\nreturn doorKick;')(
  { door: {} }, () => true, () => false, () => !up, () => { pulls++; }, f => { timer = f; return 1; }, () => { timer = null; }, { now: () => 0 }, snapGap, () => {});
kick(); assert(timer, 'timer armed while awake'); up = true; timer(); assert.equal(pulls, 0, 'not awake when the timer fired: no pull');
up = false; kick(); timer(); assert.equal(pulls, 1, 'awake: pulls');
console.log('v11f-nightflip: ok');
process.exit(0);
