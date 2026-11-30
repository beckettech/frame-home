// v11e: the Photos tile shows ONE photo of the day (on by default) and opens the album (#app/photo): every p- photo in a lazy, async-decoded grid
import assert from 'node:assert';
globalThis.window = globalThis; const ls = {}; globalThis.localStorage = { getItem: k => ls[k] ?? null, setItem: (k, v) => { ls[k] = String(v); }, removeItem: k => { delete ls[k]; }, key: () => null, length: 0 };
globalThis.document = { getElementById: () => null, addEventListener() {}, createElement: () => ({ style: {} }) }; globalThis.location = { search: '', hash: '' };
globalThis.fetch = () => Promise.reject(new Error('no network in tests'));
const config = (await import('../src/config.js')).default;
const P = await import('../src/lib/photo.js');
const { photosTile } = await import('../src/v10/ui.js');
const dash = (await import('node:fs')).readFileSync(new URL('../src/v10/dash.js', import.meta.url), 'utf8');
const album = await import('../src/apps/photo.js');
const { cachePut } = await import('../src/lib/offline.js');
const now = new Date(2026, 9, 28, 18, 30), B = config.photoBridge + '?f=';
const tileOf = () => ({ body: photosTile(now) }); // the photos tile body (page 2 is gone; home uses the bare variant)
assert.match(dash, /photosTile\(now, true\), 'sq phst nopad', '#app\/photo'\)/, 'the home photo square opens the album');

assert.equal(config.photoOfDay.enabled, true, 'photo of the day is on by default');
assert.equal(P.isEnabled(), true);
let t = tileOf();
assert(/class="tile0"[\s\S]*<b>No photos yet<\/b><span>Add photos to the shared iCloud album/.test(t.body) && !/pbig/.test(t.body), 'empty album: a real empty state, not a blank box (Tester M8)');

const list = ['p-a.jpg', 'p-b.jpg', 'p-c.jpg', 'p-d.jpg', 'p-e.jpg', 'p-f.jpg', 'ss-a.jpg', 'ss-b.jpg'];
cachePut('photo.list', list);
const w = P.widgetList(), today = P.todayPhoto(now).name;
t = tileOf();
assert(t.body.includes('<img class="pcov" alt="" src="' + B + today + '"'), 'tile shows today\'s p- photo');
assert(!/class="thr"|class="th"/.test(t.body) && (t.body.match(/<img /g) || []).length === 1, 'one cropped photo, not a thumbnail row');
assert(/class="pbig solo"/.test(t.body) && /Shared iCloud album · 6 photos/.test(t.body), 'big photo + small label');
cachePut('photo.list', ['p-a.jpg']); assert(/· 1 photo</.test(tileOf().body), 'singular');
cachePut('photo.list', ['ss-a.jpg']); assert(/No photos yet/.test(tileOf().body), 'only screensaver files: empty state');

// album grid: every p- photo (no ss-), lazy + async decode at grid size, tap index
const g = album.gridHtml(w), imgs = g.match(/<img [^>]*>/g);
assert.equal(imgs.length, 6, 'all p- photos');
imgs.forEach((x, i) => { assert(x.includes('src="' + B + w[i] + '"') && x.includes('data-i="' + i + '"')); assert(/width="\d+" height="\d+" loading="lazy" decoding="async"/.test(x), 'small, lazy, async'); });
assert(!/ss-/.test(g), 'no screensaver files in the album');
assert.equal(album.default.id, 'photo', 'album is the #app/photo screen');
