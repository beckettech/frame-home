// Photo of the day: one p- photo per local day; leftover ss- files stay off the tile and album.
import assert from 'node:assert';
const ls = {}; globalThis.window = globalThis; globalThis.localStorage = { getItem: k => ls[k] ?? null, setItem: (k, v) => { ls[k] = String(v); }, removeItem: k => { delete ls[k]; }, key: () => null, length: 0 };
globalThis.location = { search: '', hash: '' };
globalThis.fetch = () => Promise.reject(new Error('no network in tests'));
const P = await import('../src/lib/photo.js');
const { cachePut } = await import('../src/lib/offline.js');
const at = (y, m, d, h = 0, min = 0) => new Date(y, m, d, h, min);
const L = Array.from({ length: 30 }, (_, i) => 'p-' + String(i + 1).padStart(2, '0') + '.jpg');
cachePut('photo.list', L.concat(['ss-a.jpg']));
assert.deepEqual(P.widgetList(), L);
assert.equal(P.todayPhoto(at(2026, 10, 28)).name, P.pick(L, at(2026, 10, 28)));
assert.equal(P.todayPhoto(at(2026, 10, 28, 14)).name, P.todayPhoto(at(2026, 10, 28, 23)).name, 'the whole day is one photo');
assert.notEqual(P.todayPhoto(at(2026, 10, 28)).name, P.todayPhoto(at(2026, 10, 29)).name);
cachePut('photo.list', ['p-a.jpg', 'ss-a.jpg', 'usb.jpg']);
assert.deepEqual(P.widgetList(), ['p-a.jpg', 'usb.jpg']);
assert.deepEqual(P.albumSets(['p-a.jpg', 'ss-a.jpg', 'usb.jpg']).map(s => s.id), ['album']);
assert.deepEqual(P.albumSets(['ss-a.jpg']), []);
console.log('photo-hourly: ok');
