// Frame Home lane B (FRAME-HOME-API-v10.md §3): door snapshots + the events long-poll, page -> Frame Home directly.
// Dormant unless config.frameHome.live is set. The key comes from the loopback bridge (cgi-bin/data?f=live), lives in memory
// only and goes in the X-Live-Key header: never in a URL (WebView logs failed URLs to logcat), never logged, never in source.
import config from '../config.js';
import { markFailed } from '../lib/offline.js';
var key = null, keyP = null;
function base() { var f = config.frameHome; return f && f.live ? String(f.live).replace(/\/$/, '') : ''; }
export function liveOn() { return !!base(); }
// a camera is configured when it has a snapshot URL, or (v11) Frame Home's door.json says configured (setCamera); else the
// empty state, no polling, no requests
var cam = false;
export function setCamera(v) { cam = !!v; }
export function hasCamera() { return !!(config.door && config.door.snapshot) || cam; }
function getKey() {
  if (key) return Promise.resolve(key); if (keyP) return keyP;
  keyP = fetch(config.dataBridge + '?f=live', { cache: 'no-store' }).then(function (r) { return r.ok ? r.json() : null; })
    .then(function (j) { keyP = null; key = j && j.k || null; return key; }, function () { keyP = null; return null; });
  return keyP;
}
function get(path, opt) {
  return getKey().then(function (k) {
    if (!k) { var e = new Error('no key'); e.nokey = true; throw e; }
    return fetch(base() + path, { method: opt && opt.method || 'GET', headers: { 'X-Live-Key': k }, cache: 'no-store', signal: opt && opt.signal });
  }).then(function (r) { if (r.status === 401) key = null; if (!r.ok) { var x = new Error('http ' + r.status); x.status = r.status; throw x; } if (!r.ok) { var y = new Error('http ' + r.status); y.status = r.status; markFailed('fh', true); throw y; } markFailed('fh', false); return r; }).then(null, function (e) { if (!(e && e.status === 401) && !(e && e.message && e.message.indexOf('no key') === 0)) markFailed('fh', true); throw e; });
}

// Downscale a JPEG/PNG blob to a tile-sized object URL (SQ=275). createImageBitmap(+resize) when available,
// else Image+canvas. Falls back to the original blob URL. WebView 106+: canvas path works; decode() is optional.
// F2: thumb short side >= tile CSS size (SQ=275) × devicePixelRatio; never upscale past the source (thumbUrl clamps s<=1).
export function tileThumbMax() {
  var dpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
  if (!(dpr > 0)) dpr = 1;
  return Math.max(1, Math.round(275 * dpr));
}
export var TILE_MAX = 275; // CSS tile size (SQ); runtime pulls use tileThumbMax()
export function thumbUrl(blob, max) {
  max = max || tileThumbMax();
  function raw() { return URL.createObjectURL(blob); }
  // node tests / no DOM: keep the original blob URL
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') return Promise.resolve(raw());
  function fromCanvas(c) {
    return new Promise(function (resolve) {
      if (c.toBlob) {
        c.toBlob(function (b) { resolve(b ? URL.createObjectURL(b) : raw()); }, 'image/jpeg', 0.85);
      } else {
        try {
          var u = c.toDataURL('image/jpeg', 0.85), bin = atob(u.split(',')[1]), arr = new Uint8Array(bin.length);
          for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
          resolve(URL.createObjectURL(new Blob([arr], { type: 'image/jpeg' })));
        } catch (e) { resolve(raw()); }
      }
    });
  }
  function toThumb(bm) {
    var w = bm.width || 1, h = bm.height || 1, s = Math.min(1, max / Math.min(w, h)); // short side >= max (never upscale)
    if (!(s < 1)) { if (bm.close) try { bm.close(); } catch (e) {} return Promise.resolve(raw()); }
    var c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w * s)); c.height = Math.max(1, Math.round(h * s));
    try { var ctx = c.getContext('2d'); if (ctx.imageSmoothingQuality) ctx.imageSmoothingQuality = 'high'; ctx.drawImage(bm, 0, 0, c.width, c.height); } catch (e) { if (bm.close) try { bm.close(); } catch (x) {} return Promise.resolve(raw()); }
    if (bm.close) try { bm.close(); } catch (e) {}
    return fromCanvas(c);
  }
  if (typeof createImageBitmap === 'function') {
    return createImageBitmap(blob).then(toThumb, function () { return raw(); });
  }
  return new Promise(function (resolve) {
    var url = raw(), img = new Image();
    img.onload = function () {
      var s = Math.min(1, max / Math.min(img.width, img.height || 1)); // short side >= max
      if (!(s < 1)) { resolve(url); return; }
      var c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(img.width * s)); c.height = Math.max(1, Math.round(img.height * s));
      try { var ctx = c.getContext('2d'); if (ctx.imageSmoothingQuality) ctx.imageSmoothingQuality = 'high'; ctx.drawImage(img, 0, 0, c.width, c.height); } catch (e) { resolve(url); return; }
      URL.revokeObjectURL(url);
      fromCanvas(c).then(resolve);
    };
    img.onerror = function () { resolve(url); };
    img.src = url;
  });
}
function asUrl(r, max) { return Promise.resolve(r.blob()).then(function (b) { return max ? thumbUrl(b, max) : URL.createObjectURL(b); }); }
// door snapshot -> object URL (w: 320 for the tile, 0 = full; rev: a ring's snap rev -> ?snap=<rev>). The caller revokes the previous URL.
// v11 §13: q = doorQ(rev, n) for the ring still; otherwise ?w=<w> for the tile
export function doorQ(rev, n) { return rev ? '?snap=' + encodeURIComponent(rev) : '?live=1&n=' + n; }
export function doorSnap(w, q) { return (liveOn() ? get('/live/door.jpg' + (q || (w ? '?w=' + w : ''))) : fetch(config.door.snapshot, { cache: 'no-store' }).then(function (r) { if (!r.ok) throw new Error('http ' + r.status); return r; })).then(function (r) { return asUrl(r, w || 0).then(function (u) { markFailed('door', false); return u; }); }, function (e) { markFailed('door', true); throw e; }); }
// v11 `cal` hint: a fresh today.json over lane B (same body as lane A's today.json)
export function liveToday() { return get('/live/today.json').then(function (r) { return r.json(); }); }
export function doorInfo() { return get('/live/door.json').then(function (r) { return r.json(); }); }
// one-time 60 s ticket for the MJPEG <img> (an <img> can't send headers)
export function liveUrl() { return get('/live/ticket', {}).then(function (r) { return r.json(); }).then(function (j) { return base() + '/live/door.mjpeg?t=' + encodeURIComponent(j.t); }); }
// Frame Home 0.4.0 doorbell (Home Assistant): same key path as every /live/* request (X-Live-Key header via get(), never a key query parameter).
// bellStream: the MJPEG response itself (read with fetch, so the header works and abort() frees the server's viewer slot).
// hd: ?hd=1, the sharper zoom profile on Frame Home 0.5.12+
export function bellStream(signal, hd) { return get('/doorbell/live' + (hd ? '?hd=1' : ''), { signal: signal }); }
export function bellSnap(max) { return get('/doorbell/snapshot.jpg').then(function (r) { return asUrl(r, max == null ? tileThumbMax() : max).then(function (u) { markFailed('door', false); return u; }); }, function (e) { markFailed('door', true); throw e; }); }
// Cameras (Frame Home, 5:24 PM contract): the list, and one camera's latest still -> blob URL. Header key only (get()).
export function camList() { return get('/cameras.json').then(function (r) { return r.json(); }); }
// Frame Home 0.4.4: a battery Blink wakes only on this (a tap): 202 {wait: 60}, or 429 {wait: n} inside the server's 60 s gap
export function camWake(id) { return get('/camera/' + encodeURIComponent(id) + '/wake', { method: 'POST' }).then(function (r) { return r.json(); }, function (x) { if (x && x.status === 429) return { busy: true }; throw x; }); }
export function camSnap(id, max) { return get('/camera/' + encodeURIComponent(id) + '/snapshot.jpg').then(function (r) { return asUrl(r, max == null ? tileThumbMax() : max); }); }
export function bellStatus() { return get('/doorbell/status.json').then(function (r) { return r.json(); }); }
// long-poll loop (API doc §3): fn(event) per new event. `last` survives reloads (localStorage); events already seen
// (id <= last) or past their ttl are dropped, so no stale chime after a Wi-Fi drop. Ids rise across server restarts
// (`last` is seeded from boot time, never 0). Backoff: retryIn(). Returns stop().
var BACK = [5e3, 10e3, 30e3];
export function fresh(j, last) {
  return (j && j.events || []).filter(function (e) { return e.id > last && !(e.ttl && j.now && j.now - e.at > e.ttl); });
}
// Server plan §3: back off 5 -> 10 -> 30 s, then (3+ failures in a row) fast-poll every 10 s so a restarted Frame Home is seen soon
export function retryIn(n) { return n < 3 ? BACK[n] : 10e3; }
export var AUTH_WAIT = 10 * 60e3; // 401: the key is wrong/rotated - stop hammering; one slow retry (fresh key from the bridge) per 10 min
export function watchEvents(fn) {
  var since = +(localStorage.getItem('pf.live.last') || 0), stop = false, fails = 0;
  function loop() {
    if (stop) return;
    var ac = typeof AbortController !== 'undefined' ? new AbortController() : null, to = ac ? setTimeout(function () { ac.abort(); }, 30e3) : 0;
    // server holds 25 s (no wait param; the hold is server-side); 401 drops the key and waits AUTH_WAIT, 503 {"err":"busy"} and errors back off
    get('/live/events?since=' + since, { signal: ac && ac.signal }).then(function (r) { return r.json(); }).then(function (j) {
      clearTimeout(to); fails = 0; var ev = fresh(j, since); // since=0: the server sends only in-ttl events, so the first one is kept
      since = Math.max(since, +j.last || 0); try { localStorage.setItem('pf.live.last', String(since)); } catch (x) {}
      ev.forEach(function (e) { try { fn(e); } catch (x) {} });
      loop();
    }, function (x) { clearTimeout(to); setTimeout(loop, x && x.status === 401 ? AUTH_WAIT : retryIn(fails++)); });
  }
  if (liveOn()) loop();
  return function () { stop = true; };
}

// Packages + Informed Delivery (Frame Home 0.5.6): same header key as every /live/* request.
// The GIF is fetched as a blob URL (an <img> cannot send X-Live-Key). Do not thumb it: thumbUrl flattens to JPEG and would stop the animation.
export var PACKAGES_PATH = '/live/packages.json';
export var MAIL_GIF_PATH = '/live/mail/usps.gif';
export var MAIL_DAYS_PATH = '/live/mail/days.json';
export function packagesLive() { return get(PACKAGES_PATH).then(function (r) { return r.json(); }); }
export function mailGif() { return get(MAIL_GIF_PATH).then(function (r) { return asUrl(r, 0); }); }
export function mailDays() { return get(MAIL_DAYS_PATH).then(function (r) { return r.json(); }); }
export function mailDayGif(date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) return Promise.reject(new Error('bad day'));
  return get('/live/mail/' + date + '.gif').then(function (r) { return asUrl(r, 0); });
}

// Love-note history (Frame Home 0.5.7): same header key as every /live/* request. Never put the key in the URL.
export var NOTES_PATH = '/live/notes.json';
export function notesHistory(limit, before, id) {
  var q = '?limit=' + (limit || 20);
  if (before) q += '&before=' + encodeURIComponent(before);
  if (id) q += '&id=' + encodeURIComponent(id);
  return get(NOTES_PATH + q).then(function (r) { return r.json(); });
}
