import assert from 'node:assert';
// Frame Home settings (v10): settings.json via the loopback data CGI; every field validated, bad/missing -> config.js defaults.
globalThis.window = globalThis; globalThis.location = { search: '', hash: '' }; const ls = {}; globalThis.localStorage = { getItem: k => ls[k] ?? null, setItem: (k, v) => { ls[k] = v; }, removeItem: k => { delete ls[k]; }, key: () => null, length: 0 };
const cls = new Set(); globalThis.document = { documentElement: { classList: { add: c => cls.add(c), remove: c => cls.delete(c), toggle: (c, on) => on ? cls.add(c) : cls.delete(c), contains: c => cls.has(c) }, setAttribute() {}, style: {} }, querySelector: () => null, querySelectorAll: () => [], getElementById: () => null, body: { classList: { add() {}, remove() {}, toggle() {}, contains: () => false } } };
const config = (await import('../src/config.js')).default;
const S = await import('../src/lib/frame-settings.js');
const C = await import('../src/lib/countdowns.js');
const good = { v: 1, rev: 7, theme: 'dark', boost: 30, quiet: { start: '22:00', end: '07:00' }, alerts: { lightningMi: 10, chime: true, vol: 0.5 },
  countdowns: [{ title: 'Trip', date: '2099-01-02' }], photos: { secs: 20, idleMin: 7, mode: 'slideshow' } };
assert.deepEqual(S.parseSettings(good), { rev: 7, theme: 'dark', boost: 30, quiet: { start: '22:00', end: '07:00' }, alerts: { lightningMi: 10, chime: true, vol: 0.5 }, countdowns: good.countdowns, secs: 20, idleMin: 7, mode: 'slideshow' });
// wrong version / not an object -> nothing applied
for (const j of [null, [], 'x', { ...good, v: 2 }, { ...good, v: '1' }]) assert.deepEqual(S.parseSettings(j), {});
// each bad field dropped alone, the rest kept
const bad = S.parseSettings({ v: 1, rev: -1, theme: 'neon', boost: 51, quiet: { start: '7:00', end: '25:00' }, alerts: { lightningMi: 0, chime: 'yes', vol: 2 }, countdowns: 'x', photos: { secs: 1.5, idleMin: 0, mode: 'random' }, evil: '<script>' });
assert.deepEqual(bad, {});
assert.equal(S.parseSettings({ v: 1, boost: 0 }).boost, 0);
assert.equal(S.parseSettings({ v: 1, quiet: { start: '07:00', end: '07:00' } }).quiet, undefined, 'empty window rejected');
// quiet hours wrap midnight and mute only the chime
const q = { start: '22:00', end: '07:00' }, at = (h, m) => new Date(2026, 9, 28, h, m);
assert.equal(S.inQuiet(q, at(23, 0)), true); assert.equal(S.inQuiet(q, at(6, 59)), true); assert.equal(S.inQuiet(q, at(7, 0)), false); assert.equal(S.inQuiet(q, at(12, 0)), false);
assert.equal(S.inQuiet({ start: '13:00', end: '14:00' }, at(13, 30)), true);
// apply: theme once per rev, boost, chime, countdowns. photos.idleMin / mode / secs / dim are ignored.
S.applySettings(good);
assert.equal(JSON.parse(ls['theme.pref']), 'dark'); assert.equal(S.boost(), 30);
assert.equal(S.chimeAllowed(at(23, 0)), false); assert.equal(S.chimeAllowed(at(12, 0)), true); assert.equal(S.chimeVolume(), 0.5);
assert.ok(C.getAll(new Date(2026, 9, 28)).some(c => c.title === 'Trip'), 'phone countdowns shown');
ls['theme.pref'] = JSON.stringify('light'); S.applySettings(good);
assert.equal(JSON.parse(ls['theme.pref']), 'light', 'same rev: the on-frame theme choice stays');
S.applySettings({ ...good, rev: 8 }); assert.equal(JSON.parse(ls['theme.pref']), 'dark', 'new rev applies again');
// settings removed / invalid -> defaults back
S.applySettings(null);
assert.equal(S.boost(), 0); assert.equal(S.chimeAllowed(at(23, 0)), true);
assert.ok(!C.getAll(new Date(2026, 9, 28)).some(c => c.title === 'Trip'));
assert.equal(config.phoneSite, 'http://127.0.0.1:8706');
// photos.dim is still parsed (percent) but no longer applied
assert.equal(S.parseSettings({ v: 1, photos: { dim: 20 } }).ssDim, 0.2);
assert.equal(S.parseSettings({ v: 1, photos: { dim: 0 } }).ssDim, 0);
assert.equal(S.parseSettings({ v: 1, photos: { dim: 60 } }).ssDim, 0.6);
for (const d of [61, -1, 'x', 1.5]) assert.equal(S.parseSettings({ v: 1, photos: { dim: d } }).ssDim, undefined, 'dropped dim ' + d);
S.applySettings({ v: 1, rev: 3, photos: { dim: 20 } }); assert.equal(ls['ss.dim'], undefined, 'dim is not applied');
assert.equal(S.parseSettings({ v: 1, photos: { albumName: 'Family photos' } }).albumName, 'Family photos');
assert.equal(S.parseSettings({ v: 1, photos: { albumName: '  Beach  ' } }).albumName, 'Beach');
for (const n of ['', 'http://x', 'a/b', 'album.jpg', 'x'*41, 'has:colon']) assert.equal(S.parseSettings({ v: 1, photos: { albumName: n } }).albumName, undefined, 'dropped albumName ' + n);
console.log('frame-settings: ok');
