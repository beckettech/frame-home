import assert from 'node:assert';
globalThis.window = globalThis; globalThis.location = { search: '', hash: '' }; const ls = {}; globalThis.localStorage = { getItem: k => ls[k] ?? null, setItem: (k, v) => { ls[k] = v; }, key: () => null, length: 0 };
const P = await import('../src/lib/photo.js');
assert.equal(P.pick([], new Date()), null); assert.equal(P.pick(['a.jpg'], new Date(2026, 0, 1)), 'a.jpg');
const list = ['a.jpg', 'b.jpg', 'c.jpg'];
// deterministic: same day -> same photo (any time of day), consecutive days cycle through all photos before repeating
assert.equal(P.pick(list, new Date(2026, 9, 15, 0, 1)), P.pick(list, new Date(2026, 9, 15, 23, 59)));
const seq = [0, 1, 2, 3, 4, 5].map(i => P.pick(list, new Date(2026, 9, 15 + i, 12))); assert.deepEqual(new Set(seq.slice(0, 3)).size, 3); assert.deepEqual(seq.slice(0, 3), seq.slice(3));
assert.equal(P.dayNumber(new Date(2026, 9, 15, 23)), P.dayNumber(new Date(2026, 9, 15, 1)));
// list sanitising: only safe image names, sorted
assert.deepEqual(P.parseList({ photos: ['z.png', '../x.jpg', 'a.JPG', 'notes.txt', '.hid.jpg', 'ok-1_2.webp'] }), ['a.JPG', 'ok-1_2.webp', 'z.png']); assert.deepEqual(P.parseList(null), []);
// toggle: on by default (v11e), on/off persists
assert.equal(P.isEnabled(), true); P.setEnabled(false); assert.equal(P.isEnabled(), false); P.setEnabled(true); assert.equal(P.isEnabled(), true); // v11e: on by default
console.log('photo tests passed');
