// v11 M-B (Tester): the first theme decision waits for the first real reading (or the first poll to settle), so the
// boot-time clock fallback ("night" -> dark) can't hold the wrong theme for the 10-minute dwell in a lit room.
import assert from 'node:assert';
globalThis.window = globalThis; const ls = {}; globalThis.localStorage = { getItem: k => ls[k] ?? null, setItem: (k, v) => { ls[k] = String(v); }, removeItem: k => { delete ls[k]; }, key: () => null, length: 0 };
const dimEl = { style: {} };
globalThis.document = { getElementById: id => id === 'dim' ? dimEl : null, addEventListener() {}, documentElement: { className: '', setAttribute() {}, classList: { toggle() {}, add() {}, remove() {} } }, createElement: () => ({ style: {} }) };
globalThis.location = { search: '', hash: '' };
const RD = Date, NIGHT = new RD(2026, 9, 29, 23, 30).getTime(); let now = NIGHT;
globalThis.Date = class extends RD { constructor(...a) { super(...(a.length ? a : [now])); } static now() { return now; } };
let answer; globalThis.fetch = () => new Promise(r => { answer = lux => r({ text: () => Promise.resolve(JSON.stringify({ lux })) }); });
const ticks = []; globalThis.setInterval = f => { ticks.push(f); return 0; };
const config = (await import('../src/config.js')).default;
assert(config.ambient.bridgeUrl && config.ambient.dwellSeconds >= 600, 'sensor polled, 10-min dwell');
const amb = await import('../src/lib/ambient.js');
amb.initAmbient();
assert.equal(window.__ambient().init, undefined, 'no decision before the first poll settles (clock fallback says night)');
now += 400; answer(200); await new Promise(r => setTimeout(r, 5));
let s = window.__ambient();
assert.equal(s.init, true); assert.equal(s.dark, false, 'first real reading (200 lx) decides light right away, no dwell');
for (let i = 0; i < 5; i++) { now += 2000; ticks.forEach(f => f()); }
assert.equal(window.__ambient().dark, false, 'stays light');
console.log('v11-ambient-init: ok');
process.exit(0);
