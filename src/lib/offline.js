// Offline resilience (ES5-style, localStorage only; no service worker needed).
// cached(key, fetcher, onData): renders cached data instantly, then refreshes; marks offline on failure.
import { store, save, layer } from './util.js';
var PFX = 'cache.v1.', retryFns = [], failed = {}, badge, badgeTimer, tries = 0, waited = 0; // tries/waited: retry backoff
export function cacheGet(key) { return store(PFX + key, null); }           // { t: ms, d: data } | null
export function cachePut(key, d) { var e = { t: Date.now(), d: d }; save(PFX + key, e); return e; }
export function cacheDel(key) { try { localStorage.removeItem(PFX + key); } catch (e) {} }
export function lastUpdated() {
  var t = 0; try { for (var i = 0; i < localStorage.length; i++) { var k = localStorage.key(i); if (k.indexOf(PFX) === 0) { var e = JSON.parse(localStorage.getItem(k)); if (e && e.t > t) t = e.t; } } } catch (x) {}
  return t;
}
var dataAsOf = 0, MONS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function asOf() { return dataAsOf; }
export function setDataAsOf(ms) { dataAsOf = ms || 0; if (badge) paint(); }
function fmtData(t) { var d = new Date(t), hr = d.getHours() % 12 || 12, m = d.getMinutes(); return MONS[d.getMonth()] + ' ' + d.getDate() + ', ' + hr + (m ? ':' + (m < 10 ? '0' : '') + m : '') + (d.getHours() < 12 ? ' AM' : ' PM'); }
export function offlineLine(asOf) { return 'Offline · ' + (asOf ? 'data from ' + fmtData(asOf) : 'no data yet'); }
var offListeners = [], lastOff = false;
// Offline only when the frame really has no network: at least two of calendar, door snapshots, and Frame Home have
// reported, and every one of those that has reported has failed. Weather and HA never count: weather alone (or weather
// plus a calendar, while the door tile and Frame Home still work) must not show the dock pill. navigator.onLine is ignored.
function coreOf(k) { return k === 'door' ? 'door' : (k === 'fh' || k === 'sync') ? 'fh' : (k.indexOf('cal') === 0 ? 'cal' : ''); }
export function isOffline() {
  var st = {}, k, g, n = 0, bad = 0;
  for (k in failed) { g = coreOf(k); if (!g) continue; if (!failed[k]) st[g] = false; else if (st[g] !== false) st[g] = true; }
  for (g in st) { n++; if (st[g]) bad++; }
  return n >= 2 && bad === n;
}
export function onOfflineChange(fn) { offListeners.push(fn); return function () { offListeners = offListeners.filter(function (f) { return f !== fn; }); }; }
function paint() {
  var now = isOffline(); if (now !== lastOff) setTimeout(function () { offListeners.slice().forEach(function (f) { try { f(now); } catch (e) {} }); }, 0); lastOff = now;
  if (typeof document === 'undefined') return;
  if (!badge) { badge = document.createElement('div'); badge.id = 'offline-badge'; layer().appendChild(badge); }
  if (!now) { badge.style.display = 'none'; document.body.classList.remove('is-offline'); return; }
  document.body.classList.add('is-offline');
  badge.textContent = offlineLine(dataAsOf);
  badge.style.display = 'block';
}
export function markFailed(key, bad) { if (failed[key] && !bad) tries = waited = 0; if (bad === null) delete failed[key]; else failed[key] = !!bad; paint(); } // null = not reporting (drops out of the vote)
// Register a function to re-run on network return and periodically while failing.
export function onRetry(fn) { retryFns.push(fn); return function () { retryFns = retryFns.filter(function (f) { return f !== fn; }); }; }
export function retryAll() { retryFns.slice().forEach(function (f) { try { f(); } catch (e) {} }); }
export function initOffline() {
  window.addEventListener('online', function () { tries = waited = 0; paint(); retryAll(); });
  window.addEventListener('offline', paint);
  // Offline (late Wi-Fi join may send no 'online' event): retry every 30 s. Some feeds OK but one stuck (e.g. a calendar URL
  // returning 500): 30 s for 3 tries, then 60/120/240 s, capped at 5 min. Any feed recovering or an 'online' event resets it.
  // shortcut: the stuck feed still triggers a full retryAll, just rarely.
  setInterval(function () {
    var any = false; for (var k in failed) if (failed[k]) any = true;
    if (!any) { tries = waited = 0; return; }
    if (!isOffline()) { waited += 30000; if (waited < Math.min(30000 * Math.pow(2, Math.max(0, tries - 2)), 300000)) return; tries++; }
    waited = 0; retryAll();
  }, 30000);
  paint();
}
// Cache-first load. serialize/revive handle non-JSON types (Dates).
export function cachedLoad(key, fetcher, onData, revive) {
  var c = cacheGet(key);
  if (c) onData(revive ? revive(c.d) : c.d, true);
  return fetcher().then(function (d) { cachePut(key, d); markFailed(key, false); onData(d, false); return d; })
    .catch(function () { markFailed(key, true); });
}
// ---- queued writes (checklist edits made offline) ----
var QK = 'queue.v1';
export function enqueue(op) { var q = store(QK, []); op.t = Date.now(); q.push(op); save(QK, q); flush(); }
export function pending() { return store(QK, []).length; }
export function flush(cfg) {
  var q = store(QK, []); if (!q.length) return Promise.resolve();
  var url = window.__SYNC_URL; // set from config in main.js
  if (!url) { save(QK, []); return Promise.resolve(); } // local-only: nothing to sync to
  if (flush.busy) return Promise.resolve(); flush.busy = true;
  return fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ops: q, state: store("lists.v2", null) }) })
    .then(function (r) { if (!r.ok) throw 0; var cur = store(QK, []); save(QK, cur.slice(q.length)); markFailed('sync', false); })
    .catch(function () { markFailed('sync', true); })
    .then(function () { flush.busy = false; });
}
onRetry(function () { flush(); });
