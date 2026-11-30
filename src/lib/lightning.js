// Lightning alert logic (no DOM): polls the lightning proxy (see lightning-proxy/), decides when to pop the radar up, handles
// cooldown / auto-close, and holds the pure map math. UI lives in components/LightningRadar.js.
// Fails SILENT: any fetch error, bad JSON, offline or hidden page just means "no popup" (no badge, no console noise).
// The proxy never returns coordinates: strikes are miles east/north (dx, dy) of home, ageMin is minutes old.
var ENV = (typeof import.meta !== 'undefined' && import.meta.env) || {};
export var DEFAULTS = { pollMs: 120000, cooldownMs: 30 * 60e3, autoCloseMs: 5 * 60e3, timeoutMs: 10000, maxStrikes: 150 };
export var CENTER = { lat: 40.71, lon: -74.01 }; // public map centre (New York, NY), never the home. Keep in sync with MAP_CENTER in lightning-proxy/api/lightning.js (test checks it)
export var VIEW_Z = 10; // base map zoom: ~11.8 px/mile, so the 10 mi ring is ~235 px across and the view spans ~54 x 108 mi
export var RADAR_Z = 7; // RainViewer (alternate provider) tiles stop at z7; drawn upscaled
export var MESONET_Z = VIEW_Z - 1; // Iowa Mesonet NEXRAD N0Q (default provider): native tiles at z9 shown 2x, sharper than the radar's 0.5 km data
// API URL: build-time VITE_LIGHTNING_API_URL (put it in .env.local, not committed) or config.lightning.apiUrl. '' = feature off.
export function apiUrl(cfg) { var u = ENV.VITE_LIGHTNING_API_URL || (cfg && cfg.apiUrl) || ''; return /^https:\/\//.test(u) || /^http:\/\/(localhost|127\.0\.0\.1)[:/]/.test(u) ? u : ''; }

function num(v) { return typeof v === 'number' && isFinite(v); }
// Validate/sanitise the proxy JSON. Returns null for anything unusable (=> stay silent).
export function parseResponse(j, maxStrikes) {
  if (!j || typeof j !== 'object' || typeof j.alert !== 'boolean') return null;
  var strikes = [], src = Array.isArray(j.strikes) ? j.strikes : [], cap = maxStrikes || DEFAULTS.maxStrikes;
  for (var i = 0; i < src.length && strikes.length < cap; i++) { var s = src[i]; if (s && num(s.dx) && num(s.dy) && num(s.ageMin)) strikes.push({ dx: s.dx, dy: s.dy, ageMin: Math.max(0, s.ageMin) }); }
  return {
    alert: j.alert, miles: num(j.nearestMiles) ? j.nearestMiles : null, ageSeconds: num(j.ageSeconds) ? j.ageSeconds : null,
    threshold: num(j.threshold) && j.threshold > 0 ? j.threshold : 10, radius: num(j.radius) && j.radius > 0 ? j.radius : 40,
    windowMin: num(j.windowMin) && j.windowMin > 0 ? j.windowMin : 30, strikes: strikes,
    home: j.home && num(j.home.dx) && num(j.home.dy) ? { dx: j.home.dx, dy: j.home.dy } : null, // only present when the owner opted in (HOME_MARKER=1)
    asOf: typeof j.asOf === 'string' ? j.asOf : '',
  };
}
export function titleText(miles) { return miles == null ? 'Lightning nearby' : miles < 1 ? 'Lightning less than 1 mi away' : 'Lightning ' + Math.round(miles) + ' mi away'; }

// Monitor: opts { url, fetchFn, now(), isActive(), onOpen(info), onUpdate(info), onClose(), load(), save(ts), setT, clearT, cooldownMs, autoCloseMs, timeoutMs }
export function createMonitor(opts) {
  var o = opts, cooldown = o.cooldownMs != null ? o.cooldownMs : DEFAULTS.cooldownMs, autoClose = o.autoCloseMs != null ? o.autoCloseMs : DEFAULTS.autoCloseMs;
  var now = o.now || Date.now, setT = o.setT || setTimeout, clearT = o.clearT || clearTimeout, fetchFn = o.fetchFn || (typeof fetch !== 'undefined' ? fetch : null);
  var open = false, closeTimer = null, lastDismiss = (o.load && o.load()) || 0, busy = false, closeAt = 0;
  function dismiss() {
    if (!open) return false;
    open = false; clearT(closeTimer); closeTimer = null; lastDismiss = now(); if (o.save) o.save(lastDismiss);
    if (o.onClose) o.onClose(); return true;
  }
  function show(info) {
    open = true; closeAt = now() + autoClose; clearT(closeTimer); closeTimer = setT(dismiss, autoClose);
    if (o.onOpen) o.onOpen(info, closeAt);
  }
  async function fetchInfo() {
    var ctl = typeof AbortController !== 'undefined' ? new AbortController() : null, t = setT(function () { if (ctl) ctl.abort(); }, o.timeoutMs || DEFAULTS.timeoutMs);
    try {
      var r = await fetchFn(o.url, { cache: 'no-store', signal: ctl && ctl.signal }); if (!r || !r.ok) return null;
      return parseResponse(await r.json());
    } catch (e) { return null; } finally { clearT(t); }
  }
  // One poll. Returns a short status string (handy for tests): inactive | off | busy | error | clear | cooldown | shown | updated
  async function poll() {
    if (!o.url || !fetchFn) return 'off';
    if (o.isActive && !o.isActive()) return 'inactive';
    if (busy) return 'busy'; busy = true;
    try {
      var info = await fetchInfo(); if (!info) return 'error'; // offline/proxy down: stay completely silent
      if (open) { if (o.onUpdate) o.onUpdate(info); return 'updated'; }
      if (!info.alert) return 'clear';
      if (now() - lastDismiss < cooldown) return 'cooldown';
      show(info); return 'shown';
    } finally { busy = false; }
  }
  return {
    poll: poll, dismiss: dismiss, isOpen: function () { return open; }, closeAt: function () { return closeAt; },
    lastDismiss: function () { return lastDismiss; },
    force: function (info) { if (open) dismiss(); show(info); }, // demo/test trigger: bypasses cooldown
  };
}

// ---- pure map math (Web Mercator) ----
export function worldPx(lat, lon, z) {
  var n = 256 * Math.pow(2, z), s = Math.sin(lat * Math.PI / 180);
  return { x: (lon + 180) / 360 * n, y: (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n };
}
export function pxPerMile(lat, z) { return 256 * Math.pow(2, z) / (40075016.686 * Math.cos(lat * Math.PI / 180)) * 1609.344; }
// Tiles of tileZ covering a vw x vh view centred on `center` drawn at viewZ. Each: { x, y, left, top, size } (left/top in view px).
export function tileGrid(center, viewZ, tileZ, vw, vh) {
  var c = worldPx(center.lat, center.lon, viewZ), size = 256 * Math.pow(2, viewZ - tileZ), n = Math.pow(2, tileZ), out = [];
  var x0 = c.x - vw / 2, y0 = c.y - vh / 2;
  for (var ty = Math.floor(y0 / size); ty <= Math.floor((y0 + vh - 1) / size); ty++) {
    if (ty < 0 || ty >= n) continue;
    for (var tx = Math.floor(x0 / size); tx <= Math.floor((x0 + vw - 1) / size); tx++) out.push({ x: ((tx % n) + n) % n, y: ty, left: Math.round(tx * size - x0), top: Math.round(ty * size - y0), size: size });
  }
  return out;
}
// Where the alert centre (home) sits in the view: map centre unless the proxy supplied the opt-in home offset.
export function homePx(info, vw, vh, z) {
  var ppm = pxPerMile(CENTER.lat, z), h = info.home;
  return { x: vw / 2 + (h ? h.dx * ppm : 0), y: vh / 2 - (h ? h.dy * ppm : 0), ppm: ppm };
}
export function strikePx(s, hp) { return { x: hp.x + s.dx * hp.ppm, y: hp.y - s.dy * hp.ppm }; }
export function ageBucket(ageMin) { return ageMin < 5 ? 0 : ageMin < 15 ? 1 : 2; }
export function radarUrls(maps, count) { // RainViewer weather-maps.json -> [{time, path}] newest last, host included
  var past = maps && maps.radar && Array.isArray(maps.radar.past) ? maps.radar.past : [], host = maps && typeof maps.host === 'string' && /^https:\/\/[a-z0-9.-]+$/.test(maps.host) ? maps.host : '';
  if (!host) return [];
  return past.slice(-(count || 6)).filter(function (f) { return f && typeof f.path === 'string' && /^\/v2\/radar\/[a-z0-9]+$/i.test(f.path) && num(f.time); }).map(function (f) { return { time: f.time, path: host + f.path }; });
}
export function radarTile(frame, x, y) { return frame.path + '/512/' + RADAR_Z + '/' + x + '/' + y + '/2/1_1.png'; }
// Iowa Mesonet NEXRAD N0Q composite (default radar). Time-shifted layers -mNNm give the loop: 50, 40 ... 10 min ago, then now. No JSON/API call needed.
export function mesonetFrames(count, stepMin) {
  var n = count || 6, st = stepMin || 10, out = [];
  for (var i = n - 1; i >= 0; i--) { var m = i * st; out.push({ minutesAgo: m, layer: 'nexrad-n0q-900913' + (m ? '-m' + (m < 10 ? '0' : '') + m + 'm' : '') }); }
  return out;
}
export function mesonetTile(frame, x, y, z) { return 'https://mesonet.agron.iastate.edu/cache/tile.py/1.0.0/' + frame.layer + '/' + (z == null ? MESONET_Z : z) + '/' + x + '/' + y + '.png'; }
export function radarLabel(minutesAgo) { return minutesAgo ? 'Radar · ' + minutesAgo + ' min ago' : 'Radar · latest'; }
// Esri World Light/Dark Gray Canvas: keyless raster tiles (CARTO basemaps now demand an API key, OSM has no dark style). Note {y}/{x} order.
export function baseTile(dark, x, y, z) { return 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_' + (dark ? 'Dark' : 'Light') + '_Gray_Base/MapServer/tile/' + z + '/' + y + '/' + x; }
// Demo/test data: deterministic ring of strikes (no randomness, no real place).
export function demoInfo(withHome) {
  var strikes = []; for (var i = 0; i < 90; i++) { var a = i * 2.399963, r = 3 + (i * 7 % 37), age = (i * 13 % 300) / 10; strikes.push({ dx: Math.round(Math.cos(a) * r * 0.9 * 10 + 80) / 10, dy: Math.round(Math.sin(a) * r * 0.7 * 10 - 40) / 10, ageMin: age }); }
  strikes = strikes.filter(function (s) { return Math.sqrt(s.dx * s.dx + s.dy * s.dy) <= 40; });
  return { alert: true, miles: 6.2, ageSeconds: 45, threshold: 10, radius: 40, windowMin: 30, strikes: strikes, home: withHome ? { dx: 2.5, dy: -1.5 } : null, asOf: '' };
}
