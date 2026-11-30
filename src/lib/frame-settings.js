// Frame Home settings (v10): /data/local/frame-bridge/data/settings.json, written by frame-home-sync.sh (pulled from Frame Home),
// read here via the loopback data CGI (?f=settings) and cached for offline. Every field is validated; missing/invalid -> config.js default.
// Schema v1: {v:1, rev, theme:'auto'|'light'|'dark', boost:0-50, quiet:{start,end}, alerts:{lightningMi,chime,vol}, countdowns:[], photos:{idleMin,mode,secs}}
import { cacheGet } from './offline.js';
import { syncData } from './data-bridge.js';
import { setPref } from './theme.js';
import { store, save } from './util.js';
var HM = /^([01]\d|2[0-3]):[0-5]\d$/, cur = {};
function int(v, lo, hi) { return typeof v === 'number' && Math.floor(v) === v && v >= lo && v <= hi ? v : undefined; }
function obj(v) { return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; }
// Pure: raw JSON -> only the valid fields (unknown keys dropped). Wrong/missing v -> {} (all defaults).
export function parseSettings(j) {
  var o = {}; if (!j || typeof j !== 'object' || Array.isArray(j) || j.v !== 1) return o;
  if (int(j.rev, 0, 1e12) !== undefined) o.rev = j.rev;
  if (['auto', 'light', 'dark'].indexOf(j.theme) >= 0) o.theme = j.theme;
  if (int(j.boost, 0, 50) !== undefined) o.boost = j.boost;
  var q = obj(j.quiet); if (HM.test(q.start) && HM.test(q.end) && q.start !== q.end) o.quiet = { start: q.start, end: q.end };
  var a = obj(j.alerts), al = {};
  if (int(a.lightningMi, 1, 50) !== undefined) al.lightningMi = a.lightningMi;
  if (typeof a.chime === 'boolean') al.chime = a.chime;
  if (typeof a.vol === 'number' && a.vol >= 0 && a.vol <= 1) al.vol = a.vol;
  if (Object.keys(al).length) o.alerts = al;
  if (Array.isArray(j.countdowns) && j.countdowns.length <= 50) o.countdowns = j.countdowns; // countdowns.js normalize() validates each entry
  var p = obj(j.photos);
  if (int(p.secs, 5, 120) !== undefined) o.secs = p.secs;
  if (int(p.idleMin, 1, 120) !== undefined) o.idleMin = p.idleMin;
  if (p.mode === 'hourly' || p.mode === 'slideshow') o.mode = p.mode;
  if (int(p.dim, 0, 60) !== undefined) o.ssDim = p.dim / 100; // percent; applied once per rev, like theme
  var an = typeof p.albumName === 'string' ? p.albumName.trim() : '';
  if (an && an.length <= 40 && !/[:\/.]/.test(an) && !/[\x00-\x1f]/.test(an)) o.albumName = an; // no URL-like names (:, /, .)
  return o;
}
// Pure: quiet hours (may wrap midnight) mute only the chime; banners still show.
export function inQuiet(q, d) {
  if (!q) return false; var m = d.getHours() * 60 + d.getMinutes(), s = +q.start.slice(0, 2) * 60 + +q.start.slice(3), e = +q.end.slice(0, 2) * 60 + +q.end.slice(3);
  return s < e ? m >= s && m < e : m >= s || m < e;
}
export function get() { return cur; }
export function boost() { return cur.boost || 0; }                       // % lift on the auto-dim level (ambient.js apply)
export function chimeOn() { var a = cur.alerts || {}; return a.chime !== false; }
export function chimeAllowed(d) { return chimeOn() && !inQuiet(cur.quiet, d || new Date()); }
export function quietNow(d) { return inQuiet(cur.quiet, d || new Date()); }
// the Settings Chime slider (Alex 11/9) sets this frame's own volume, like Brightness; with none set, Frame Home's alerts.vol
export function chimeVolume() { var l = store('chime.vol', null), a = cur.alerts || {}; return typeof l === 'number' && l >= 0 && l <= 1 ? l : a.vol != null ? a.vol : 1; }
export function setChimeVolume(v) { save('chime.vol', Math.max(0, Math.min(1, Math.round(v * 100) / 100))); }
export function countdowns() { return cur.countdowns || []; }
export function applySettings(j) {
  cur = parseSettings(j);
  // photos.idleMin, mode, secs and dim are accepted and ignored (the full-screen photo view is gone).
  // theme: applied once per new rev, so the on-frame picker still works until the phone changes it again
  if (cur.theme && cur.rev !== undefined && store('fh.rev', null) !== cur.rev) { save('fh.rev', cur.rev); setPref(cur.theme); }
  return cur;
}
function load() { var e = cacheGet('data.settings'); applySettings(e ? e.d : null); }
export function initFrameSettings() { load(); var go = function () { syncData('settings').then(load); }; go(); setInterval(go, 300e3); }
