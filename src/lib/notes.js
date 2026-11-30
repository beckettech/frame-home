// Love notes: phones post to the bridge's LAN page (device/frame-bridge/notes-www, port 8766); the frame reads the result from the
// loopback bridge feed data/notes.json, caches it (offline-safe: last notes stay visible), shows a Home card and a one-time banner.
import config from '../config.js';
import { cacheGet } from './offline.js';
import { store, save } from './util.js';
import { syncData } from './data-bridge.js';
import { showAlert } from './alerts.js';
export function parse(j) {
  if (!Array.isArray(j)) return [];
  return j.map(function (n) { return n && typeof n.text === 'string' && n.text.trim() && +n.t > 0 ? { t: +n.t, from: String(n.from || '').slice(0, 20), text: n.text.trim().slice(0, 280) } : null; }).filter(Boolean).sort(function (a, b) { return b.t - a.t; }).slice(0, 20);
}
export function enabled() { return !!(config.loveNotes && config.loveNotes.enabled); }
export function getNotes() { if (!enabled()) return []; var e = cacheGet('data.notes'); return e ? parse(e.d) : []; }
export function ago(t, now) {
  var m = Math.round(((now || Date.now()) - t) / 60000);
  return m < 2 ? 'just now' : m < 60 ? m + ' min ago' : m < 60 * 24 ? Math.round(m / 60) + ' h ago' : Math.round(m / 1440) + ' d ago';
}
export function unseen(notes, seen, now) { // brand-new notes only: newer than the last one shown; on first run only notes from the last 10 minutes
  var floor = seen || (now || Date.now()) - 600e3; return notes.filter(function (n) { return n.t > floor; });
}
var listeners = [];
export function onNotes(fn) { listeners.push(fn); return function () { listeners = listeners.filter(function (f) { return f !== fn; }); }; }
export function syncNotes() {
  if (!enabled()) return Promise.resolve();
  return syncData('notes').then(function () {
    var notes = getNotes(), fresh = unseen(notes, store('notes.seen', 0));
    if (notes.length) save('notes.seen', Math.max(notes[0].t, store('notes.seen', 0)));
    if (fresh.length) showAlert({ icon: '💌', text: (fresh[0].from ? fresh[0].from + ': ' : '') + fresh[0].text, seconds: 40 });
    listeners.forEach(function (f) { f(notes); });
  });
}
export function initNotes() { syncNotes(); setInterval(syncNotes, 30e3); }
