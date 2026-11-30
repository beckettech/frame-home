import { clockNow, DEMO } from './demo.js';
// Calendar data: fetch public iCloud ICS feeds (read-only) via the on-device bridge, parse, cache in localStorage.
// calendars[i] in config.js corresponds to line i of /data/local/frame-bridge/calendars.conf on the frame.
// No calendar URL (a secret link) ever lives in the page unless you deliberately set calendars[i].url for direct fetch.
import config from '../config.js';
import { parseICS, expand } from './ics.js';
import { addDays } from './util.js';
import { ownersFor, anyVisible, sharedLook } from './calshare.js';
import { cacheGet, cachePut, markFailed } from './offline.js';
var KEEP_MS = 400 * 86400000;
function prune(p) { // keep cache small: drop old one-off events, keep every recurring master
  var cut = Date.now() - KEEP_MS;
  p.events = p.events.filter(function (e) { return e.rule || e.rdates.length || Date.UTC(e.start.y, e.start.m - 1, e.start.d) > cut; });
  return p;
}
function get(url) { return fetch(url, { cache: 'no-store' }).then(function (r) { return r.text().then(function (t) { return { status: r.status, text: t }; }); }); }
// -> { status: 'ok'|'nocfg'|'down'|'error', parsed, cached, t }
// staging builds only (VITE_STAGING=1): window.__FRAME_BRIDGE (e.g. 'http://127.0.0.1:9000', no trailing slash) points the ICS
// reads at another bridge. The frame bundle is built without it, so the hook folds away and config.calendarBridge is used.
var STAGING = !!import.meta.env && import.meta.env.VITE_STAGING === '1';
export function bridgeBase() { var o = STAGING && typeof window !== 'undefined' && window.__FRAME_BRIDGE; return o ? o + '/cgi-bin/ics' : config.calendarBridge; }
// v11: a refetch of the same feed (every 15 min) reuses the parsed object: no re-parse, and the same object lets ui.js keep its
// expanded ranges. sig() is a cheap FNV-1a over the text (about 1 ms for 157 KB).
var memo = {};
export function sig(t) { var h = 2166136261; for (var k = 0; k < t.length; k++) { h ^= t.charCodeAt(k); h = Math.imul(h, 16777619); } return t.length + ':' + (h >>> 0); }
// v11 (L-C): parse in a Worker when one starts; any failure (no Worker, file://, error, 10 s with no answer) parses here instead
var wk, wkN = 0, wkCb = {};
function worker() {
  if (wk !== undefined) return wk;
  try { wk = typeof Worker !== 'undefined' ? new Worker(new URL('./ics-worker.js', import.meta.url), { type: 'module' }) : null; } catch (x) { wk = null; }
  if (wk) wk.onmessage = function (e) { var f = wkCb[e.data.id]; if (f) f(e.data); };
  if (wk) wk.onerror = function () { wk = null; Object.keys(wkCb).forEach(function (k) { wkCb[k]({}); }); };
  return wk;
}
export function parseAsync(text) {
  var w = worker(); if (!w) return Promise.resolve(parseICS(text));
  return new Promise(function (res) {
    var id = ++wkN, done = false, to;
    function fin(d) { if (done) return; done = true; clearTimeout(to); delete wkCb[id]; res(d && d.p ? d.p : parseICS(text)); }
    wkCb[id] = fin; to = setTimeout(fin, 10e3, {});
    try { w.postMessage({ id: id, t: text }); } catch (x) { fin({}); }
  });
}
export function loadCalendar(i) {
  var c = config.calendars[i], key = 'ics.' + i, base = bridgeBase();
  function fromCache(status) { var e = cacheGet(key); return e ? { status: status, parsed: e.d, cached: true, t: e.t } : { status: status, parsed: null }; }
  var tries = [];
  if (base) tries.push(get(base + '?i=' + i));
  else tries.push(Promise.reject('no bridge'));
  return tries[0].catch(function () { return { status: 0, text: '' }; }).then(function (r) {
    if (r.status === 200 && /BEGIN:VCALENDAR/.test(r.text)) return r;
    if (c.url) return get(c.url.replace(/^webcal:/i, 'https:')).catch(function () { return r; }); // direct: only works if the host sends CORS (iCloud does not)
    return r;
  }).then(function (r) {
    if (r.status === 200 && /BEGIN:VCALENDAR/.test(r.text)) {
      var h = sig(r.text), m = memo[i];
      if (m && m.h === h) { markFailed('cal' + i, false); m.t = Date.now(); return { status: 'ok', parsed: m.p, cached: false, t: m.t, same: true }; } // unchanged: skip parse and the 130 KB cache write
      return parseAsync(r.text).then(function (p) {
        p = prune(p); var t = Date.now(); markFailed('cal' + i, false); memo[i] = { h: h, p: p, t: t };
        setTimeout(function () { cachePut(key, p); }, 0); // its own task: the 130 KB stringify + localStorage write stays under 50 ms on WebView 106
        return { status: 'ok', parsed: p, cached: false, t: t };
      });
    }
    if (r.status === 404) { markFailed('cal' + i, null); return fromCache('nocfg'); } // bridge is up but has no URL for this index
    markFailed('cal' + i, true);
    return fromCache(r.status === 0 ? 'down' : 'error');
  });
}
export function loadAll() { return Promise.all(config.calendars.map(function (_, i) { return loadCalendar(i); })); }
export function cachedAll() { return config.calendars.map(function (_, i) { var e = cacheGet('ics.' + i); return e ? { status: 'ok', parsed: e.d, cached: true, t: e.t } : { status: 'none', parsed: null }; }); }
// Expanded events for [from, to) across calendars (visible[i] false hides one). Adds color/calendar name.
export function eventsBetween(results, from, to, visible) {
  var out = [];
  results.forEach(function (r, i) {
    if (!r.parsed) return;
    expand(r.parsed, +from, +to).forEach(function (e) { if (decorate(e, i, visible)) out.push(e); });
  });
  return out.sort(function (a, b) { return a.start - b.start || (b.allDay - a.allDay); });
}
// adds owners/color/colors/calendar/ci per the display rule; false when every owning calendar is hidden
function decorate(e, i, visible) {
  var owners = ownersFor(e.description, i, config.calendarDisplay), cs = owners.map(function (k) { return config.calendars[k] || { color: '#c2506c', name: 'Calendar' }; });
  if (!anyVisible(owners, visible)) return false;
  e.owners = owners; e.colors = cs.map(function (c) { return c.color; }); e.names = cs.map(function (c) { return c.name; });
  e.calendar = e.names.join(' + '); // full names for tooltips
  var sh = sharedLook(owners, config.calendarDisplay); if (sh) { e.colors = [sh.color]; e.names = [sh.label]; } // shared: single solid chip
  e.color = e.colors[0]; e.ci = i; return true;
}
// ---- clearly-labelled SAMPLE data (only shown when the user taps "Show sample data") ----
// DEMO-gated: v10 loads this module with import(), which keeps every export, so the strings must fold away in live builds
var MOCK = !DEMO ? [] : [['Sample: Dinner', 19, 0, 1.5], ['Sample: Workout', 6, 30, 1], ['Sample: Appointment', 14, 0, 1], ['Sample: Movie night', 20, 0, 2]];
export function sampleResults() {
  if (!DEMO) return { sample: true, events: [] };
  var base = clockNow(); base.setHours(0, 0, 0, 0); base = addDays(base, -45); var evs = [];
  var cols = config.calendars.length || 1;
  for (var d = 0; d < 140; d++) {
    if (d % 3 === 1 || d % 5 === 0) {
      var m = MOCK[d % MOCK.length], s = addDays(base, d); s.setHours(m[1], m[2]);
      evs.push({ uid: 's' + d, title: m[0], location: '', start: +s, end: +s + m[3] * 3600e3, allDay: false, ci: 0 });
    }
    if (d % 11 === 4) evs.push({ uid: 'a' + d, title: DEMO ? 'Sample: all-day thing' : '', location: '', start: +addDays(base, d), end: +addDays(base, d + 1), allDay: true, ci: 0 });
  }
  return { sample: true, events: evs };
}
export function sampleBetween(sample, from, to, visible) {
  var out = [];
  sample.events.forEach(function (e) { if (e.end > +from && e.start < +to) { var o = { uid: e.uid, title: e.title, location: '', start: e.start, end: e.end, allDay: e.allDay }; if (decorate(o, e.ci, visible)) out.push(o); } });
  return out;
}
