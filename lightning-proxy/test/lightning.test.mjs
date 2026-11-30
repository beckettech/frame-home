// Run: node test/lightning.test.mjs   (uses a recorded real GOES-19 GLM-L2-LCFA file; no network)
import assert from 'node:assert';
import fs from 'node:fs';
import { offsetMiles, clearParsedCache, haversineMiles, hourPrefix, parseListKeys, keyEndMs, parseGlm, evaluate, check, listUrl } from '../lib/glm.js';
import { MAP_CENTER, tokenOk, numEnv, run, homeFromEnv, thresholdFromEnv } from '../api/lightning.js';

const KEY = 'GLM-L2-LCFA/2026/289/12/OR_GLM-L2-LCFA_G19_s20262891254000_e20262891254200_c20262891254218.nc';
const buf = fs.readFileSync(new URL('./fixtures/glm-sample.nc', import.meta.url));
const ab = () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length);
const endMs = keyEndMs(KEY); assert.equal(new Date(endMs).toISOString(), '2026-10-16T12:54:20.000Z');

// --- haversine / prefix / listing helpers
assert(Math.abs(haversineMiles(0, 0, 0, 1) - 69.09) < 0.2); assert.equal(haversineMiles(10, 20, 10, 20), 0);
assert.equal(hourPrefix(new Date('2026-10-16T12:54:00Z')), 'GLM-L2-LCFA/2026/289/12/');
assert.equal(hourPrefix(new Date('2026-10-16T12:05:00Z'), 1), 'GLM-L2-LCFA/2026/289/11/');
assert.equal(hourPrefix(new Date('2026-10-16T00:05:00Z'), 1), 'GLM-L2-LCFA/2026/288/23/');          // day rollover
assert.equal(hourPrefix(new Date('2027-01-01T00:10:00Z'), 1), 'GLM-L2-LCFA/2026/365/23/');          // year rollover
assert.equal(hourPrefix(new Date('2028-03-01T00:10:00Z'), 1), 'GLM-L2-LCFA/2028/060/23/');          // leap year
assert(listUrl('GLM-L2-LCFA/2026/289/12/').endsWith('?list-type=2&prefix=GLM-L2-LCFA/2026/289/12/'));
assert.deepEqual(parseListKeys('<Key>b/z.nc</Key><Key>a/y.nc</Key><Key>x.txt</Key>'), ['a/y.nc', 'b/z.nc']);

// --- real file parse
const flashes = parseGlm(ab()); assert(flashes.length > 50, 'flashes parsed: ' + flashes.length);
for (const f of flashes) { assert(f.lat >= -90 && f.lat <= 90 && f.lon >= -180 && f.lon <= 0 + 180); assert(f.t > endMs - 40e3 && f.t < endMs + 5e3, 'flash time inside the 20 s file window'); }

// --- alert logic with a fake home derived from the fixture (NOT a real location)
const target = flashes[0], now = endMs + 30e3;
const near = { lat: target.lat + 0.05, lon: target.lon };            // ~3.5 mi north of a real flash
let r = evaluate(flashes, near, { now, threshold: 10 });
assert.equal(r.alert, true); assert(r.nearestMiles > 3 && r.nearestMiles <= 3.6, 'nearest ' + r.nearestMiles); assert(r.count >= 1); assert.equal(r.threshold, 10);
assert(r.ageSeconds >= 5 && r.ageSeconds <= 60, 'age ' + r.ageSeconds); assert(!isNaN(Date.parse(r.asOf)));
// same flash, tight threshold -> no alert but distance still reported
r = evaluate(flashes, near, { now, threshold: 2 }); assert.equal(r.alert, false); assert.equal(r.count, 0); assert(r.nearestMiles > 3);
// far home (pick a spot ~1000 mi from every flash) -> no alert
r = evaluate(flashes, { lat: -80, lon: 100 }, { now }); assert.equal(r.alert, false); assert(r.nearestMiles > 500);
assert.equal(Object.keys(r).sort().join(), 'ageSeconds,alert,asOf,count,nearestMiles,radius,strikes,threshold,windowMin');
// no flashes -> quiet null
r = evaluate([], near, { now }); assert.equal(r.alert, false); assert.equal(r.nearestMiles, null); assert.equal(r.ageSeconds, null); assert.equal(r.count, 0);

// --- full pipeline with mocked S3 (listing + files), incl. rollover fallback
const mk = (hits) => async (url) => {
  if (url.includes('list-type=2') && !url.includes('/11/')) clearParsedCache();
  hits.push(url);
  if (url.includes('list-type=2')) {
    const p = decodeURIComponent(url.split('prefix=')[1]);
    if (p.endsWith('/12/')) return { ok: true, text: async () => '<Key>' + KEY + '</Key>' };
    if (p.endsWith('/11/')) return { ok: true, text: async () => ['a', 'b', 'c'].map((x) => '<Key>GLM-L2-LCFA/2026/289/11/OR_GLM-L2-LCFA_G19_s2026289115' + x + '000_e2026289115' + x + '200_c0.nc</Key>').join('') };
    return { ok: false, status: 404 };
  }
  return { ok: true, arrayBuffer: async () => ab() };
};
let hits = []; r = await check(mk(hits), near, { now, files: 1 }); assert.equal(r.alert, true); assert.equal(hits.filter((u) => u.includes('list-type')).length, 1, 'no fallback when the hour has enough files');
hits = []; r = await check(mk(hits), near, { now, files: 4 }); assert.equal(r.alert, true);
assert.equal(hits.filter((u) => u.includes('list-type')).length, 2, 'falls back to the previous hour when the current hour has < 4 files');
assert.equal(hits.filter((u) => u.endsWith('.nc')).length, 4);
// S3 down -> rejects (API turns that into a quiet error)
await assert.rejects(check(async () => ({ ok: false, status: 503 }), near, { now }));
await assert.rejects(check(async () => { throw new Error('net'); }, near, { now }));
// stale data (satellite outage) -> no alert
await assert.rejects(check(mk([]), near, { now: endMs + 3600e3 }), /stale/);
// one corrupt file does not break the others
const mixed = async (url) => url.includes('list-type') ? mk([])(url) : (url.includes('/11/') ? { ok: true, arrayBuffer: async () => new ArrayBuffer(100) } : mk([])(url));
r = await check(mixed, near, { now }); assert.equal(r.alert, true);

// --- strikes layer: offsets only, window, cap, privacy
const o1 = offsetMiles({ lat: 40.71, lon: -74.01 }, 40.71 + 1 / 69.093, -74.01); assert(Math.abs(o1.dy - 1) < 1e-3 && Math.abs(o1.dx) < 1e-6);
const o2 = offsetMiles({ lat: 40.71, lon: -74.01 }, 40.71, -74.01 + 1 / (69.093 * Math.cos(40.71 * Math.PI / 180))); assert(Math.abs(o2.dx - 1) < 1e-3);
const sh = { lat: 10, lon: 20 }, FL = [{ lat: 10.1, lon: 20, t: now - 60e3 }, { lat: 10, lon: 20.2, t: now - 600e3 }, { lat: 11.5, lon: 20, t: now }, { lat: 9.95, lon: 19.95, t: now - 1200e3 }];
r = evaluate(FL, sh, { now, radius: 40 });
assert.equal(r.strikes.length, 3, 'the 100 mi flash is outside the 40 mi radius'); assert(r.strikes[0].d === undefined);
assert.deepEqual(r.strikes[0], { dx: -3.4, dy: -3.5, ageMin: 20 }, 'nearest first, offsets rounded to 0.1 mi');
assert.deepEqual(r.strikes[1], { dx: 0, dy: 6.9, ageMin: 1 });
assert.equal(evaluate(FL, sh, { now, radius: 40, maxStrikes: 2 }).strikes.length, 2);
const many = Array.from({ length: 400 }, (_, i) => ({ lat: 10 + (i % 20) * 0.01, lon: 20 + Math.floor(i / 20) * 0.01, t: now - i * 1000 })); assert.equal(evaluate(many, sh, { now }).strikes.length, 150);
r = evaluate(FL, sh, { now, homeMarker: true, mapCenter: { lat: 10.1, lon: 20 } }); assert.deepEqual(r.home, { dx: 0, dy: -6.9 });
assert.equal(evaluate(FL, sh, { now, mapCenter: { lat: 10.1, lon: 20 } }).home, undefined, 'home marker is opt-in');
// window: 30 min fetches ~92 files; the 4-file alert subset only drives the alert
clearParsedCache(); hits = []; r = await check(mk(hits), near, { now, windowMin: 30 }); assert.equal(r.windowMin, 30); assert(r.strikes.length >= 1);
assert.equal(MAP_CENTER.lat, 40.71); assert.equal(MAP_CENTER.lon, -74.01); assert.equal(numEnv('500', 30, 5, 60), 30); assert.equal(numEnv('15', 30, 5, 60), 15);
// privacy: no lat/lon-like keys anywhere, no absolute coordinates, every offset bounded by the radius
const walk = (v, f) => { if (v && typeof v === 'object') for (const k of Object.keys(v)) { f(k, v[k]); walk(v[k], f); } };
const banned = (k) => /^(lat|lon|lng|latitude|longitude|coords?|position|loc|location)$/i.test(k);
for (const body of [evaluate(flashes, near, { now, homeMarker: true, mapCenter: MAP_CENTER }), await check(mk([]), near, { now, windowMin: 30 })]) {
  walk(body, (k) => assert(!banned(k), 'no lat/lon-like field: ' + k));
  for (const s of body.strikes) { assert.deepEqual(Object.keys(s), ['dx', 'dy', 'ageMin']); assert(Math.hypot(s.dx, s.dy) <= 40.5); }
  const j = JSON.stringify(body); assert(!j.includes(String(near.lat).slice(0, 6)) && !j.includes(String(near.lon).slice(0, 6)));
}

// --- API wrapper: env handling, no coordinates in responses, cache + status
assert.equal(homeFromEnv({}), null); assert.equal(homeFromEnv({ HOME_LAT: '99', HOME_LON: '1' }), null); assert.deepEqual(homeFromEnv({ HOME_LAT: '1.5', HOME_LON: '-2' }), { lat: 1.5, lon: -2 });
assert.equal(thresholdFromEnv({}), 10); assert.equal(thresholdFromEnv({ LIGHTNING_MILES: '5' }), 5); assert.equal(thresholdFromEnv({ LIGHTNING_MILES: 'x' }), 10);
const TOK = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
let a = await run({}, mk([]), now, TOK); assert.equal(a.status, 503); assert.equal(a.body.alert, false);
a = await run({ LIGHTNING_TOKEN: 'short' }, mk([]), now, 'short'); assert.equal(a.status, 503, 'too-short token is treated as not configured');
a = await run({ LIGHTNING_TOKEN: TOK, HOME_LAT: '1', HOME_LON: '2' }, mk([]), now, ''); assert.equal(a.status, 404); assert.deepEqual(a.body, { error: 'not_found' });
a = await run({ LIGHTNING_TOKEN: TOK, HOME_LAT: '1', HOME_LON: '2' }, mk([]), now, TOK + 'x'); assert.equal(a.status, 404); assert.equal(a.cache, 'no-store');
assert.equal(tokenOk({ LIGHTNING_TOKEN: TOK }, TOK), true); assert.equal(tokenOk({ LIGHTNING_TOKEN: TOK }, TOK.toUpperCase()), false);
const env = { HOME_LAT: String(near.lat), HOME_LON: String(near.lon), LIGHTNING_TOKEN: TOK };
a = await run(env, mk([]), now, TOK); assert.equal(a.status, 200); assert.equal(a.body.alert, true); assert.equal(a.body.home, undefined, 'default: no home marker data'); assert(a.body.strikes.length >= 1);
let am = await run({ ...env, HOME_MARKER: '1' }, mk([]), now, TOK); assert(typeof am.body.home.dx === 'number'); assert(/s-maxage=2\d/.test(a.cache) && /stale-while-revalidate/.test(a.cache));
const txt = JSON.stringify(a.body); assert(!txt.includes(String(near.lat).slice(0, 7)) && !txt.includes(String(near.lon).slice(0, 7)), 'no coordinates in response');
a = await run({ ...env, LIGHTNING_MILES: '2' }, mk([]), now, TOK); assert.equal(a.body.alert, false); assert.equal(a.body.threshold, 2);
a = await run(env, async () => ({ ok: false, status: 500 }), now, TOK); assert.equal(a.status, 502); assert.equal(a.body.alert, false);
assert(!JSON.stringify(a.body).match(/\d+\.\d{3}/));
assert(!JSON.stringify(a.body).match(/\d+\.\d{3}/));
console.log('lightning proxy tests passed (' + flashes.length + ' real flashes parsed)');
