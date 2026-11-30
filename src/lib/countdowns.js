import { clockNow } from './demo.js';
// Countdowns: user-defined events (trip, anniversary, birthday...) shown on Home with days remaining. Real entries only.
// Sources: config.countdowns + the bridge feed data/countdowns.json ( [..] or {"countdowns":[..]} ), cached offline under data.countdowns.
import config from '../config.js';
import { countdowns as fhCountdowns } from './frame-settings.js';
import { cacheGet } from './offline.js';
var DAY = 86400000;
export function parseDate(s) { var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || '').trim()); if (!m) return null; var y = +m[1], mo = +m[2], d = +m[3], t = new Date(Date.UTC(y, mo - 1, d)); return t.getUTCMonth() === mo - 1 && t.getUTCDate() === d ? { y: y, m: mo, d: d } : null; }
// optional picture: a relative path (e.g. img/countdowns/trip.png), /absolute path, or http(s) URL; anything with quotes/parens/backslashes is dropped
export function safeImage(p) { p = typeof p === 'string' ? p.trim() : ''; return p && p.length < 200 && /^[A-Za-z0-9_\-./:%?=&~+]+$/.test(p) && !/^(javascript|data|file):/i.test(p) && p.indexOf('..') < 0 ? p : ''; }
export function normalize(o) {
  if (!o || typeof o !== 'object') return null; var dt = parseDate(o.date), title = String(o.title || o.name || '').trim().slice(0, 60);
  if (!dt || !title) return null;
  return { title: title, date: o.date.trim(), yearly: !!o.yearly, emoji: o.emoji ? String(o.emoji).slice(0, 4) : '', anniversary: !!o.anniversary, image: safeImage(o.image) };
}
export function parseImport(j) { var a = Array.isArray(j) ? j : j && Array.isArray(j.countdowns) ? j.countdowns : []; return a.map(normalize).filter(Boolean); }
function utcDay(d) { return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()); }
// whole calendar days from `now`'s local date to the event (0 = today, negative = passed). Yearly events roll to the next occurrence (Feb 29 -> Feb 28 in non-leap years).
export function daysUntil(c, now) {
  var dt = parseDate(c.date), today = utcDay(now);
  function at(y) { var d = dt.d, last = new Date(Date.UTC(y, dt.m, 0)).getUTCDate(); return Date.UTC(y, dt.m - 1, Math.min(d, last)); }
  if (!c.yearly) return Math.round((Date.UTC(dt.y, dt.m - 1, dt.d) - today) / DAY);
  var y = now.getFullYear(), t = at(y); if (t < today) t = at(y + 1);
  return Math.round((t - today) / DAY);
}
export function years(c, now) { // age / years-together for yearly events: how many years this next occurrence marks
  var dt = parseDate(c.date); if (!c.yearly) return 0; var n = daysUntil(c, now), t = new Date(utcDay(now) + n * DAY); return t.getUTCFullYear() - dt.y;
}
export function ordinal(n) { var v = n % 100, s = ['th', 'st', 'nd', 'rd']; return n + (s[(v - 20) % 10] || s[v] || s[0]); }
// What the card shows. anniversary entries (date = wedding date, yearly) read "1st Anniversary" and "Today! Happy 1st Anniversary" on the day.
export function display(c, now) {
  now = now || clockNow(); var n = c.days != null ? c.days : daysUntil(c, now), y = years(c, now);
  if (c.anniversary && c.yearly && y > 0) { var t = ordinal(y) + ' Anniversary'; return { title: t, label: n === 0 ? 'Today! Happy ' + t : label(n) }; }
  return { title: c.title + (c.yearly && y > 0 ? ' (' + y + ')' : ''), label: label(n) };
}
export function label(n) { return n === 0 ? 'Today!' : n === 1 ? 'Tomorrow' : n < 0 ? Math.abs(n) + ' days ago' : n + ' days'; }
export function loadImported() { var e = cacheGet('data.countdowns'); return e && e.d ? parseImport(e.d) : []; }
export function getAll(now) { // upcoming first; passed one-off events drop off after a day
  now = now || clockNow();
  return (config.countdowns || []).concat(fhCountdowns()).map(normalize).filter(Boolean).concat(loadImported()).map(function (c) { c.days = daysUntil(c, now); return c; })
    .filter(function (c) { return c.days >= -1 || c.yearly; }).sort(function (a, b) { return a.days - b.days || !a.image - !b.image; })
    .filter(function (c, i, a) { for (var j = 0; j < i; j++) if (a[j].date === c.date && a[j].title.toLowerCase() === c.title.toLowerCase()) return false; return true; }); // same event from config + countdowns.json: the one with a picture
}
// Layout: exactly one visible countdown fills the whole widget (big picture, big number, title); two or more keep the compact list.
export function layoutFor(list) { return !list || !list.length ? 'empty' : list.length === 1 ? 'solo' : 'list'; }
export function bigParts(c, now) { var n = c.days != null ? c.days : daysUntil(c, now || clockNow()); return n === 0 ? { num: 'Today!', unit: '' } : n === 1 ? { num: 'Tomorrow', unit: '' } : n < 0 ? { num: String(Math.abs(n)), unit: 'days ago' } : { num: String(n), unit: 'days' }; }
// v10 single countdown tile: the soonest upcoming entry (today counts), else null
export function soonest(now) { return getAll(now).filter(function (c) { return c.days >= 0; })[0] || null; }
