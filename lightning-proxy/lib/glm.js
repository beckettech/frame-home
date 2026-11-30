// GOES-19 (GOES-East) GLM L2 LCFA helpers: S3 listing, netCDF-4/HDF5 parsing (jsfive, pure JS), haversine distance, alert decision.
// Nothing here logs or returns coordinates. Home is passed in by the caller (the API reads it from env vars only).
import * as jsfive from 'jsfive';

export const BUCKET = 'https://noaa-goes19.s3.amazonaws.com';
const PREFIX = 'GLM-L2-LCFA';
const EARTH_MI = 3958.7613;
const J2000 = Date.UTC(2000, 0, 1, 12, 0, 0); // product_time is "seconds since 2000-01-01 12:00:00" (UTC)
const OFFSET_SCALE = 0.00038147554, OFFSET_ADD = -5; // flash_time_offset_* : uint16 * scale + add (seconds from product_time)

export function haversineMiles(lat1, lon1, lat2, lon2) {
  var r = Math.PI / 180, dLat = (lat2 - lat1) * r, dLon = (lon2 - lon1) * r;
  var a = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return 2 * EARTH_MI * Math.asin(Math.min(1, Math.sqrt(a)));
}

// S3 prefix for the UTC hour containing `date` (day-of-year, zero padded). Hour rollover (and year/day rollover) is handled by Date arithmetic.
export function hourPrefix(date, hoursBack) {
  var d = new Date(date.getTime() - (hoursBack || 0) * 3600e3);
  var y = d.getUTCFullYear(), doy = Math.floor((Date.UTC(y, d.getUTCMonth(), d.getUTCDate()) - Date.UTC(y, 0, 1)) / 86400e3) + 1;
  var p = function (n, w) { return String(n).padStart(w, '0'); };
  return PREFIX + '/' + y + '/' + p(doy, 3) + '/' + p(d.getUTCHours(), 2) + '/';
}
export function listUrl(prefix) { return BUCKET + '/?list-type=2&prefix=' + encodeURIComponent(prefix).replace(/%2F/g, '/'); }
export function parseListKeys(xml) {
  var keys = [], re = /<Key>([^<]+\.nc)<\/Key>/g, m;
  while ((m = re.exec(String(xml || '')))) keys.push(m[1]);
  return keys.sort(); // names embed the scan start time, so lexical order = time order
}
// OR_GLM-L2-LCFA_G19_s20262891254000_e20262891254200_c....nc -> ms epoch of the scan END (e...), tenth-of-second digit dropped
export function keyEndMs(key) {
  var m = /_e(\d{4})(\d{3})(\d{2})(\d{2})(\d{2})\d_c/.exec(key || ''); if (!m) return NaN;
  return Date.UTC(+m[1], 0, 1) + ((+m[2] - 1) * 86400 + (+m[3]) * 3600 + (+m[4]) * 60 + (+m[5])) * 1000;
}

// Parse one GLM LCFA file (ArrayBuffer) -> [{lat, lon, t}] with t in ms epoch. Only flash centroids; events/groups are never read.
export function parseGlm(arrayBuffer) {
  var f = new jsfive.File(arrayBuffer);
  var lat = f.get('flash_lat').value, lon = f.get('flash_lon').value, off = f.get('flash_time_offset_of_first_event').value;
  var pt = f.get('product_time').value[0], base = J2000 + pt * 1000, out = [];
  for (var i = 0; i < lat.length; i++) {
    if (!isFinite(lat[i]) || !isFinite(lon[i])) continue;
    out.push({ lat: lat[i], lon: lon[i], t: base + ((off[i] & 0xffff) * OFFSET_SCALE + OFFSET_ADD) * 1000 });
  }
  return out;
}

// Offsets in statute miles east (dx) / north (dy) of home. Flat-earth is accurate to well under 0.1 mi inside 50 mi.
export function offsetMiles(home, lat, lon) {
  var k = Math.PI / 180 * EARTH_MI;
  return { dx: (lon - home.lon) * k * Math.cos(home.lat * Math.PI / 180), dy: (lat - home.lat) * k };
}
var r1 = function (x) { return Math.round(x * 10) / 10; };

// flashes: [{lat,lon,t}], home: {lat,lon}. Returns the public response body: distances/offsets only, never coordinates.
// alertFlashes (optional) = the newest subset used for the alert; strikes = everything in `flashes` within radius (nearest first, capped).
export function evaluate(flashes, home, opts) {
  var o = opts || {}, threshold = o.threshold || 10, now = o.now || Date.now(), radius = o.radius || 40, cap = o.maxStrikes || 150;
  var af = o.alertFlashes || flashes, best = null, within = 0, i, d;
  for (i = 0; i < af.length; i++) {
    d = haversineMiles(home.lat, home.lon, af[i].lat, af[i].lon);
    if (d <= threshold) within++;
    if (!best || d < best.d) best = { d: d, t: af[i].t };
  }
  var pts = [];
  for (i = 0; i < flashes.length; i++) {
    d = haversineMiles(home.lat, home.lon, flashes[i].lat, flashes[i].lon);
    if (d > radius) continue;
    var off = offsetMiles(home, flashes[i].lat, flashes[i].lon);
    pts.push({ dx: r1(off.dx), dy: r1(off.dy), ageMin: r1(Math.max(0, now - flashes[i].t) / 60e3), d: d });
  }
  pts.sort(function (a, b) { return a.d - b.d; });
  var strikes = pts.slice(0, cap).map(function (p) { return { dx: p.dx, dy: p.dy, ageMin: p.ageMin }; });
  var body = {
    alert: !!best && best.d <= threshold,
    nearestMiles: best ? r1(best.d) : null,
    ageSeconds: best ? Math.max(0, Math.round((now - best.t) / 1000)) : null,
    count: within,
    threshold: threshold,
    radius: radius,
    windowMin: o.windowMin || null,
    strikes: strikes,
    asOf: o.asOf || new Date(now).toISOString(),
  };
  if (o.homeMarker && o.mapCenter) { var m = offsetMiles(o.mapCenter, home.lat, home.lon); body.home = { dx: r1(m.dx), dy: r1(m.dy) }; } // opt-in only
  return body;
}

async function getWithTimeout(fetchFn, url, ms, asBuffer) {
  var ctl = new AbortController(), timer = setTimeout(function () { ctl.abort(); }, ms);
  try {
    var r = await fetchFn(url, { signal: ctl.signal });
    if (!r.ok) throw new Error('s3 ' + r.status);
    return asBuffer ? await r.arrayBuffer() : await r.text();
  } finally { clearTimeout(timer); }
}

// Newest `count` file keys, walking back one UTC hour at a time (up to `maxHours`) until enough are found. Handles hour/day/year rollover.
export async function newestKeys(fetchFn, now, count, timeoutMs, maxHours) {
  var keys = [], firstErr = null;
  for (var back = 0; back < (maxHours || 2) && keys.length < count; back++) {
    try { keys = parseListKeys(await getWithTimeout(fetchFn, listUrl(hourPrefix(now, back)), timeoutMs, false)).concat(keys); }
    catch (e) { if (!firstErr) firstErr = e; }
  }
  if (!keys.length && firstErr) throw firstErr;
  return keys.slice(-count);
}

// small warm-instance cache of parsed files (key -> flashes); files never change once published. Bounded.
var parsedCache = new Map();
export function clearParsedCache() { parsedCache.clear(); }
async function loadFlashes(fetchFn, key, tmo) {
  if (parsedCache.has(key)) return parsedCache.get(key);
  var f = parseGlm(await getWithTimeout(fetchFn, BUCKET + '/' + key, tmo, true));
  parsedCache.set(key, f); if (parsedCache.size > 140) parsedCache.delete(parsedCache.keys().next().value);
  return f;
}
async function pool(items, n, fn) {
  var out = new Array(items.length), i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async function () { while (i < items.length) { var k = i++; out[k] = await fn(items[k]); } }));
  return out;
}

// Whole pipeline. Throws 'no_data' / 'stale' / S3 errors; the API turns those into a quiet {alert:false,error}.
// o.windowMin = strike history to fetch (20 s per file => 3 files/min). The alert itself only looks at the newest o.alertFiles (default 4) files.
export async function check(fetchFn, home, opts) {
  var o = opts || {}, now = o.now || Date.now(), alertFiles = o.alertFiles || o.files || 4, windowMin = o.windowMin || 0;
  var count = windowMin ? Math.max(alertFiles, windowMin * 3 + 2) : alertFiles, tmo = o.timeoutMs || 6000, maxStaleMs = (o.maxStaleMinutes || 20) * 60e3;
  var keys = await newestKeys(fetchFn, new Date(now), count, tmo, Math.ceil(count / 150) + 1);
  if (!keys.length) throw new Error('no_data');
  var newestEnd = keyEndMs(keys[keys.length - 1]);
  if (isFinite(newestEnd) && now - newestEnd > maxStaleMs) throw new Error('stale');
  var parts = await pool(keys, o.concurrency || 12, function (k) { return loadFlashes(fetchFn, k, tmo).catch(function () { return null; }); });
  var ok = parts.filter(Boolean); if (!ok.length) throw new Error('no_data');
  var recent = parts.slice(-alertFiles).filter(Boolean);
  var flat = function (a) { return [].concat.apply([], a); };
  return evaluate(flat(ok), home, { threshold: o.threshold, radius: o.radius, maxStrikes: o.maxStrikes, windowMin: windowMin || null, homeMarker: o.homeMarker, mapCenter: o.mapCenter, alertFlashes: flat(recent), now: now, asOf: isFinite(newestEnd) ? new Date(newestEnd).toISOString() : undefined });
}
