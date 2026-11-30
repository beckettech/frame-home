import assert from 'node:assert';
globalThis.window = globalThis;
const L = await import('../src/lib/lightning.js');
const sleep0 = () => new Promise((r) => setImmediate(r));

// --- response parsing: strict, silent on junk, never trusts extra fields
assert.equal(L.parseResponse(null), null); assert.equal(L.parseResponse({}), null); assert.equal(L.parseResponse({ alert: 'yes' }), null); assert.equal(L.parseResponse([]), null);
let p = L.parseResponse({ alert: true, nearestMiles: 6.2, ageSeconds: 40, threshold: 10, radius: 40, windowMin: 30, lat: 1, lon: 2, strikes: [{ dx: 1.5, dy: -2, ageMin: 3, lat: 9 }, { dx: 'x', dy: 1, ageMin: 1 }, null, { dx: 0, dy: 0, ageMin: -4 }], home: { dx: -6, dy: 4 } });
assert.equal(p.alert, true); assert.equal(p.miles, 6.2); assert.deepEqual(p.strikes, [{ dx: 1.5, dy: -2, ageMin: 3 }, { dx: 0, dy: 0, ageMin: 0 }]); assert.deepEqual(p.home, { dx: -6, dy: 4 }); assert(!('lat' in p));
assert.equal(L.parseResponse({ alert: false }).home, null); assert.equal(L.parseResponse({ alert: true, home: { dx: 'a' } }).home, null);
assert.equal(L.parseResponse({ alert: true, strikes: Array.from({ length: 500 }, () => ({ dx: 1, dy: 1, ageMin: 1 })) }).strikes.length, 150);
assert.equal(L.titleText(6.2), 'Lightning 6 mi away'); assert.equal(L.titleText(0.4), 'Lightning less than 1 mi away'); assert.equal(L.titleText(null), 'Lightning nearby');
assert.equal(L.apiUrl({ apiUrl: '' }), ''); assert.equal(L.apiUrl({ apiUrl: 'http://evil.example/x' }), ''); assert.equal(L.apiUrl({ apiUrl: 'https://p.vercel.app/api/lightning' }), 'https://p.vercel.app/api/lightning'); assert.equal(L.apiUrl({ apiUrl: 'http://localhost:3010/api/lightning' }), 'http://localhost:3010/api/lightning');

// --- monitor: trigger / cooldown / auto-close / offline silence (mocked fetch + fake clock + fake timers)
function rig(over) {
  const r = { t: 1e9, resp: { alert: true, nearestMiles: 6.2, strikes: [] }, fail: null, calls: 0, opened: [], updates: 0, closed: 0, timers: [], active: true, saved: 0 };
  r.fetchFn = async () => { r.calls++; if (r.fail === 'throw') throw new Error('offline'); if (r.fail === 'http') return { ok: false, status: 500, json: async () => ({}) }; if (r.fail === 'badjson') return { ok: true, json: async () => { throw new Error('bad'); } }; return { ok: true, json: async () => r.resp }; };
  r.mon = L.createMonitor(Object.assign({ url: 'https://p.example/api/lightning', fetchFn: r.fetchFn, now: () => r.t, isActive: () => r.active,
    setT: (f, ms) => { const x = { f, ms, on: true }; r.timers.push(x); return x; }, clearT: (x) => { if (x) x.on = false; },
    onOpen: (i, at) => r.opened.push([i, at]), onUpdate: () => r.updates++, onClose: () => r.closed++, load: () => 0, save: () => r.saved++ }, over));
  return r;
}
let r = rig();
assert.equal(await r.mon.poll(), 'shown'); assert.equal(r.opened.length, 1); assert.equal(r.opened[0][0].miles, 6.2); assert.equal(r.opened[0][1], 1e9 + 300000); assert(r.mon.isOpen());
// while open: updates, never a second popup
assert.equal(await r.mon.poll(), 'updated'); assert.equal(r.opened.length, 1); assert.equal(r.updates, 1);
// auto-close after 5 min (the timer the monitor armed)
const ac = r.timers.filter((x) => x.on && x.ms === 300000); assert.equal(ac.length, 1); r.t += 300000; ac[0].f(); assert(!r.mon.isOpen()); assert.equal(r.closed, 1); assert.equal(r.saved, 1);
// cooldown: 30 min after dismissal, still alerting -> nothing
r.t += 29 * 60e3; assert.equal(await r.mon.poll(), 'cooldown'); assert.equal(r.opened.length, 1);
r.t += 61e3; assert.equal(await r.mon.poll(), 'shown'); assert.equal(r.opened.length, 2);
// touch/Back dismiss = same path; dismissing twice is a no-op; cooldown restarts from the dismissal
assert(r.mon.dismiss()); assert(!r.mon.dismiss()); assert.equal(r.closed, 2); r.t += 10 * 60e3; assert.equal(await r.mon.poll(), 'cooldown');
assert.equal(r.timers.filter((x) => x.on && x.ms === 300000).length, 0, 'auto-close timer cleared on dismiss');
// alert false -> clear, nothing shown
r = rig({ cooldownMs: 0 }); r.resp = { alert: false, nearestMiles: 80, strikes: [] }; assert.equal(await r.mon.poll(), 'clear'); assert.equal(r.opened.length, 0);
// offline / proxy failures: completely silent (no popup, no throw, state unchanged)
for (const mode of ['throw', 'http', 'badjson']) { r = rig(); r.fail = mode; assert.equal(await r.mon.poll(), 'error'); assert.equal(r.opened.length, 0); assert(!r.mon.isOpen()); assert.equal(r.closed, 0); }
r = rig(); r.resp = { weird: 1 }; assert.equal(await r.mon.poll(), 'error'); assert.equal(r.opened.length, 0);
// inactive (screen asleep / page hidden / offline) -> no network request at all
r = rig(); r.active = false; assert.equal(await r.mon.poll(), 'inactive'); assert.equal(r.calls, 0);
// no URL configured -> inert
r = rig({ url: '' }); assert.equal(await r.mon.poll(), 'off'); assert.equal(r.calls, 0);
// overlapping polls don't double fire
r = rig(); const [a, b] = await Promise.all([r.mon.poll(), r.mon.poll()]); assert.deepEqual([a, b].sort(), ['busy', 'shown']); assert.equal(r.opened.length, 1);
// persisted cooldown survives a reload
r = rig({ load: () => 1e9 - 60e3 }); assert.equal(await r.mon.poll(), 'cooldown');
// forced (demo) trigger bypasses cooldown
r = rig({ load: () => 1e9 - 60e3 }); r.mon.force({ miles: 3 }); assert(r.mon.isOpen()); assert.equal(r.opened.length, 1);

// --- map math
const c = L.CENTER, Z = L.VIEW_Z; assert.equal(Z, 10); const wp = L.worldPx(c.lat, c.lon, Z); assert(Math.abs(wp.x - (c.lon + 180) / 360 * 262144) < 1e-6);
assert.deepEqual(c, { lat: 40.71, lon: -74.01 }); // public New York; the proxy must use the same centre for the home offset
const fs = await import('node:fs'); const apiSrc = fs.readFileSync(new URL('../lightning-proxy/api/lightning.js', import.meta.url), 'utf8');
assert(apiSrc.includes('MAP_CENTER = { lat: ' + c.lat + ', lon: ' + c.lon + ' }'), 'proxy MAP_CENTER must equal the dashboard CENTER');
// miles -> pixels: the offset math must agree with true Web Mercator at this latitude (ring, strikes and marker line up with the tiles)
const ppm = L.pxPerMile(c.lat, Z); assert(Math.abs(ppm - 13.89) < 0.1, 'px/mi at z10, 40.71N: ' + ppm);
const MI = 1 / 69.0934; // degrees of latitude per mile
for (const [dxMi, dyMi] of [[0, 10], [10, 0], [-10, 0], [0, -10], [7, 7], [-20, 15], [25, -12]]) {
  const hp0 = L.homePx({ home: null }, 1280, 640, Z), p = L.strikePx({ dx: dxMi, dy: dyMi }, hp0);
  const lat = c.lat + dyMi * MI, lon = c.lon + dxMi * MI / Math.cos(c.lat * Math.PI / 180), w = L.worldPx(lat, lon, Z);
  const ex = 640 + (w.x - wp.x), ey = 320 + (w.y - wp.y);
  assert(Math.abs(p.x - ex) < 0.9 && Math.abs(p.y - ey) < 0.9, 'offset ' + dxMi + ',' + dyMi + ' -> px (' + p.x.toFixed(1) + ',' + p.y.toFixed(1) + ') vs mercator (' + ex.toFixed(1) + ',' + ey.toFixed(1) + ')');
}
assert(Math.abs(10 * ppm - 138.9) < 1.2, '10 mi ring radius px'); assert(2 * 10 * ppm < 640, 'the 10 mi ring fits the 640 px tall map');
// opt-in home marker: offset from the map centre lands at the right pixel, and strikes are relative to it
const hm = L.homePx({ home: { dx: 2.5, dy: -1.5 } }, 1280, 640, Z); assert(Math.abs(hm.x - (640 + 2.5 * ppm)) < 1e-9 && Math.abs(hm.y - (320 + 1.5 * ppm)) < 1e-9);
const sk = L.strikePx({ dx: 1, dy: 1 }, hm); assert(Math.abs(sk.x - (hm.x + ppm)) < 1e-9 && Math.abs(sk.y - (hm.y - ppm)) < 1e-9);
const g9 = L.tileGrid(c, Z, Z, 1280, 640), g7 = L.tileGrid(c, Z, L.MESONET_Z, 1280, 640), gr = L.tileGrid(c, Z, L.RADAR_Z, 1280, 640);
assert(g9.length >= 15 && g9.length <= 36, 'base tiles ' + g9.length); assert(g7.length >= 4 && g7.length <= 12, 'radar tiles/frame ' + g7.length); assert.equal(g7[0].size, 512); assert(gr.length >= 1 && gr.length <= 4); assert.equal(gr[0].size, 2048);
assert(g9.length + 6 * g7.length <= 100, 'total tile requests per popup stays capped: ' + (g9.length + 6 * g7.length));
for (const t of g9) { assert(t.left > -256 && t.left < 1280 && t.top > -256 && t.top < 640); }
const cen = g9.find((t) => t.left <= 640 && t.left + 256 > 640 && t.top <= 320 && t.top + 256 > 320); assert(cen, 'a tile covers the centre');
let hp = L.homePx({ home: null }, 1280, 640, Z); assert.deepEqual([hp.x, hp.y], [640, 320]); // default: ring centred on the screen
const sp = L.strikePx({ dx: 10, dy: 5 }, hp); assert(Math.abs(sp.x - (640 + 10 * hp.ppm)) < 1e-9 && Math.abs(sp.y - (320 - 5 * hp.ppm)) < 1e-9, 'east = right, north = up');
hp = L.homePx({ home: { dx: -6, dy: 4 } }, 1280, 640, Z); assert(hp.x < 640 && hp.y < 320);
assert.equal(L.ageBucket(1), 0); assert.equal(L.ageBucket(5), 1); assert.equal(L.ageBucket(14.9), 1); assert.equal(L.ageBucket(15), 2);
// radar frames: host validated, newest last, max 6, junk dropped
const maps = { host: 'https://tilecache.rainviewer.com', radar: { past: Array.from({ length: 13 }, (_, i) => ({ time: 100 + i, path: '/v2/radar/ab' + i })) } };
const fr = L.radarUrls(maps, 6); assert.equal(fr.length, 6); assert.equal(fr[5].time, 112); assert.equal(L.radarTile(fr[5], 35, 55), 'https://tilecache.rainviewer.com/v2/radar/ab12/512/7/35/55/2/1_1.png');
assert.deepEqual(L.radarUrls({ host: 'http://evil', radar: maps.radar }), []); assert.deepEqual(L.radarUrls({ host: maps.host, radar: { past: [{ time: 1, path: '/x/../y' }] } }), []); assert.deepEqual(L.radarUrls(null), []);
assert.equal(L.baseTile(true, 1, 2, 9), 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/9/2/1'); assert(/World_Light_Gray_Base/.test(L.baseTile(false, 1, 1, 9)));
// Mesonet loop: 6 frames, 50..0 min ago, valid layer names
const mf = L.mesonetFrames(6, 10); assert.deepEqual(mf.map((f) => f.minutesAgo), [50, 40, 30, 20, 10, 0]); assert.equal(mf[5].layer, 'nexrad-n0q-900913'); assert.equal(mf[0].layer, 'nexrad-n0q-900913-m50m');
assert.equal(L.mesonetTile(mf[4], 279, 433), 'https://mesonet.agron.iastate.edu/cache/tile.py/1.0.0/nexrad-n0q-900913-m10m/9/279/433.png'); assert.equal(L.radarLabel(0), 'Radar · latest'); assert.equal(L.radarLabel(30), 'Radar · 30 min ago');
// proxy URL with the secret token in the query is accepted as-is (https only)
assert.equal(L.apiUrl({ apiUrl: 'https://p.vercel.app/api/lightning?k=abc123' }), 'https://p.vercel.app/api/lightning?k=abc123');
const di = L.demoInfo(false); assert(di.strikes.length > 30 && di.home === null && L.demoInfo(true).home);
console.log('lightning tests passed');
