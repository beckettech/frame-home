// Lightning near the frame. Distances are statute miles from config.weather (the same lat/lon the forecast uses).
// A strike under 25 mi keeps a badge for 30 min after the last one. Under 10 mi opens the weather radar once;
// it stays shut until 30 min pass with no strike inside 10 mi. A failed poll is not a reading: the caller hides the badge.
export var LT_NEAR = 25, LT_CLOSE = 10, LT_QUIET = 30 * 60 * 1000, LT_POLL_MS = 3 * 60 * 1000;
export var LT_FEED = 'https://pocketworld.org/api/lightning'; // keyless Blitzortung JSON (CORS). Nothing secret in the URL.
var EARTH_MI = 3958.7613;

export function haversineMiles(lat1, lon1, lat2, lon2) {
  var r = Math.PI / 180, dLat = (lat2 - lat1) * r, dLon = (lon2 - lon1) * r;
  var a = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return 2 * EARTH_MI * Math.asin(Math.min(1, Math.sqrt(a)));
}
export function offsetMiles(home, lat, lon) {
  var k = Math.PI / 180 * EARTH_MI;
  return { dx: (lon - home.lon) * k * Math.cos(home.lat * Math.PI / 180), dy: (lat - home.lat) * k };
}
function strikeTime(s) {
  if (!s) return NaN;
  if (typeof s.timestamp === 'number' && isFinite(s.timestamp)) return s.timestamp < 1e12 ? s.timestamp * 1000 : s.timestamp;
  if (typeof s.time === 'number' && isFinite(s.time)) return s.time < 1e12 ? s.time * 1000 : s.time;
  if (typeof s.time === 'string') return Date.parse(s.time);
  return NaN;
}
function walk(home, strikes, now, fn) {
  if (!home || !isFinite(+home.lat) || !isFinite(+home.lon) || !Array.isArray(strikes)) return;
  for (var i = 0; i < strikes.length && i < 4000; i++) {
    var s = strikes[i], lat = +s.lat, lon = s.lon != null ? +s.lon : +s.lng, t = strikeTime(s);
    if (!isFinite(lat) || !isFinite(lon) || !isFinite(t)) continue;
    if (now - t > LT_QUIET) continue;
    fn(haversineMiles(+home.lat, +home.lon, lat, lon), lat, lon, t);
  }
}
export function nearestMiles(home, strikes, now) {
  var best = null;
  walk(home, strikes, now, function (d) { if (best == null || d < best) best = d; });
  return best;
}
export function nearbyDots(home, strikes, now, radius) {
  var cap = radius || 40, out = [];
  walk(home, strikes, now, function (d, lat, lon, t) {
    if (d > cap) return;
    var o = offsetMiles(home, lat, lon);
    out.push({ dx: Math.round(o.dx * 10) / 10, dy: Math.round(o.dy * 10) / 10, ageMin: Math.round(Math.max(0, now - t) / 6000) / 10 });
  });
  return out;
}
export function miLabel(m) {
  var r = Math.round(m * 10) / 10;
  return (Math.abs(r - Math.round(r)) < 0.05 ? String(Math.round(r)) : r.toFixed(1)) + ' mi';
}
export function ltBadge(s) {
  if (!s || !s.live || !s.show || s.miles == null) return '';
  return '<span class="ltag"><svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M9.2 1 3 9.2h4.2L6.2 15 13 6.6H8.6z" fill="#e0a800"/></svg>' + miLabel(s.miles) + '</span>';
}
// st: {nearAt, closeAt, armed, miles}. miles === null means this poll had no fresh strike (a failed poll must not call this).
export function ltStep(st, miles, now) {
  var s = st || {}, nearAt = s.nearAt == null ? null : s.nearAt, closeAt = s.closeAt == null ? null : s.closeAt, armed = s.armed !== false, shown = s.miles;
  if (closeAt == null || now - closeAt >= LT_QUIET) armed = true;
  var near = miles != null && miles < LT_NEAR, close = miles != null && miles < LT_CLOSE, open = false;
  if (near) { nearAt = now; shown = miles; }
  if (close) { closeAt = now; if (armed) { open = true; armed = false; } }
  var show = nearAt != null && now - nearAt < LT_QUIET;
  return { nearAt: nearAt, closeAt: closeAt, armed: armed, miles: show ? shown : null, show: show, open: open };
}
