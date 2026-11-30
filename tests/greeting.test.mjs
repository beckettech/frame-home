process.env.VITE_DEMO = '1'; // sample logic runs against the demo flag
import assert from 'node:assert';
globalThis.window = globalThis; const ls = {}; globalThis.localStorage = { getItem: k => ls[k] ?? null, setItem: (k, v) => { ls[k] = v; } };
const { greeting } = await import('../src/lib/util.js');
const at = (h, m = 0) => new Date(2026, 9, 15, h, m);
for (const [d, g] of [[at(0), 'Good morning'], [at(5), 'Good morning'], [at(11, 59), 'Good morning'], [at(12), 'Good afternoon'], [at(16, 59), 'Good afternoon'], [at(17), 'Good evening'], [at(23, 59), 'Good evening']]) assert.equal(greeting(d), g);
for (const h of [0, 6, 12, 18]) assert(!/Alex|Sam/.test(greeting(at(h))));
console.log('greeting ok');
const P = await import('../src/lib/photo.js');
assert.equal(P.displayPhoto(new Date()), null, 'no sample unless opted in'); P.setSample(true);
assert(P.displayPhoto(new Date()).sample && /^Sample:/.test(P.displayPhoto(new Date()).name)); P.setSample(false); assert.equal(P.displayPhoto(new Date()), null);
console.log('photo sample ok');
