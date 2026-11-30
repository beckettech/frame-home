import { DEMO } from './demo.js';
import { clockNow } from './demo.js';
// Photo of the day: one photo per local calendar day from the bridge folder /data/local/frame-bridge/photos (Immich is a later option).
// ON by default since v11e (config.photoOfDay.enabled or the on-frame toggle in the Photo screen, #photo). Deterministic: sorted list, index = day number mod count,
// so every photo shows once before any repeats and both ends (and a reboot) agree. The list is cached for offline; photos come from the loopback bridge.
import config from '../config.js';
import { cacheGet, cachePut } from './offline.js';
import { store, save } from './util.js';
export function isEnabled() { return store('photo.on', null) === null ? !!(config.photoOfDay && config.photoOfDay.enabled) : !!store('photo.on', false); }
export function setEnabled(on) { save('photo.on', !!on); }
export function dayNumber(d) { return Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000); }
export function pick(list, d) { if (!list || !list.length) return null; var n = dayNumber(d || clockNow()) % list.length; return list[n < 0 ? n + list.length : n]; }
export function parseList(j) { var a = j && Array.isArray(j.photos) ? j.photos : Array.isArray(j) ? j : []; return a.filter(function (n) { return typeof n === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]*\.(jpe?g|png|webp|gif)$/i.test(n); }).sort(); }
export function getList() { var e = cacheGet('photo.list'); return e ? parseList(e.d) : []; }
export function url(name) { return config.photoBridge + '?f=' + encodeURIComponent(name); }
export function syncList() {
  if (!config.photoBridge) return Promise.resolve(getList());
  return fetch(config.photoBridge + '?list', { cache: 'no-store' }).then(function (r) { if (!r.ok) throw new Error('http'); return r.json(); }).then(function (j) { cachePut('photo.list', parseList(j)); return getList(); }).catch(function () { return getList(); });
}
// Frame Home names (v10): p-<guid>.jpg = widget / album photo; ss-<guid>.jpg = leftover full-screen copies, hidden from the tile and album.
export function isScreensaver(n) { return /^ss-/.test(n); }
export function widgetList() { return getList().filter(function (n) { return !isScreensaver(n); }); }
export function todayPhoto(d) { var n = pick(widgetList(), d); return n ? { name: n, url: url(n) } : null; }
// Opt-in sample (self-made scenic image, no people); shown only when there are no real photos and the user asks for it.
export var SAMPLE_KEY = 'photo.sample';
export var SAMPLE_PHOTO = { name: 'Sample: sunset over water', url: 'img/sample/sunset.jpg', sample: true };
export function sampleOn() { return !!store(SAMPLE_KEY, false); }
export function setSample(on) { save(SAMPLE_KEY, !!on); }
export function displayPhoto(d) { var p = todayPhoto(d); return p || (DEMO && sampleOn() ? SAMPLE_PHOTO : null); }
// Synced album files only (ss- copies stay off the album). No album URL — Alex sets that in Frame Home.
export var ALBUM_KEY = 'photo.album';
export function albumSets(names) {
  names = names || [];
  var rest = names.filter(function (n) { return !isScreensaver(n); });
  return rest.length ? [{ id: 'album', name: 'Shared album', names: rest }] : [];
}
export function pickAlbum(sets, id) { sets = sets || []; for (var i = 0; i < sets.length; i++) if (sets[i].id === id) return sets[i]; return sets[0] || { id: '', name: '', names: [] }; }
