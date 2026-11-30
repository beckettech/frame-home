process.env.VITE_DEMO = '1'; // sample logic runs against the demo flag
import assert from 'node:assert';
globalThis.window = globalThis; const ls = {}; globalThis.localStorage = { getItem: k => ls[k] ?? null, setItem: (k, v) => { ls[k] = v; } };
const A = await import('../src/lib/arrivals.js');
assert.deepEqual(A.getArrivals(), [], 'hidden (empty) by default');
A.setSample(true); const s = A.getArrivals();
assert.equal(s.length, 1); assert(s[0].sample); assert.equal(A.label(s[0]), 'Alex is 20 min from home');
A.setSample(false); assert.deepEqual(A.getArrivals(), []);
assert.equal(A.label({ name: 'Sam', minutes: 12 }), 'Sam is 12 min from home');
assert.equal(A.label({ name: 'Alex', minutes: 5 }), 'Alex is 5 min from home');
const both = [{ name: 'Alex', minutes: 20 }, { name: 'Sam', minutes: 12 }];
assert.equal(A.nearest(both).name, 'Sam'); assert.deepEqual(A.sortArrivals(both).map(x => x.name), ['Sam', 'Alex']); assert.equal(A.nearest([]), null);
assert.equal(A.minutesText(75), '1 hr 15 min'); assert.equal(A.minutesText(60), '1 hr');
assert(A.sampleArrivals().every(a => ['Alex', 'Sam'].includes(a.name)));
console.log('arrivals ok');
