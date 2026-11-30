import { safeImage } from '../lib/countdowns.js';
// Frame Home lane A: today.json (weather + calendar + countdowns, each with its own t / stale / rev) -> the page models.
// Pure (no DOM, no fetch); ES5-style source, Chrome 106 target build. Spec: v10-build/FRAME-HOME-API-v10.md §2. A section that is not ok keeps the last good one.
// Local wall time "YYYY-MM-DD[THH:MM]" parsed by hand (never Date.parse: a WebView quirk could read it as UTC).
export function wall(s) { var p = String(s || '').split(/[-T:]/); return p.length < 3 ? NaN : +new Date(+p[0], p[1] - 1, +p[2], +(p[3] || 0), +(p[4] || 0)); }
function key(d) { return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }
function good(s) { return !!s && s.ok !== false; }
function sec(s, has) { return { t: s && s.t ? s.t * 1000 : 0, stale: !s || s.ok === false || !!s.stale, rev: s && s.rev || '', has: has }; }
function hmOk(s) { return typeof s === 'string' && /^([01]?\d|2[0-3]):[0-5]\d$/.test(s); }
function weather(s) {
  if (!s || !s.now || !s.days) return null;
  return { unit: s.unit === 'C' ? 'celsius' : 'fahrenheit', cur: { temp: s.now.temp, code: s.now.code }, place: typeof s.place === 'string' ? s.place.slice(0, 40) : '', // optional: Frame Home has no place name yet
    daily: s.days.map(function (x) { var o = { date: x.d, hi: x.hi, lo: x.lo, code: x.code, pop: x.pop }; if (hmOk(x.rise)) o.rise = x.rise; if (hmOk(x.set)) o.set = x.set; return o; }),
    hours: (s.hours || []).map(function (x) { return { at: wall(x.h), temp: x.temp, code: x.code, pop: x.pop }; }) };
}
var CAP_EV = 200, CAP_NOTES = 20, CAP_TEXT = 120; // Lead caps; the server enforces them, the frame truncates defensively
function cut(t, n) { t = String(t == null ? '' : t); if (t.length <= n) return t; t = t.slice(0, n); var c = t.charCodeAt(n - 1); return c >= 0xd800 && c < 0xdc00 ? t.slice(0, -1) : t; } // never split a surrogate pair
function calendar(s) {
  if (!s || !s.events) return null; var nl = 0; // v11: rendered even from an ok:false section (feed down / not set up still carries the local events)
  return { from: wall(s.from), to: wall(s.to) + 864e5, events: s.events.filter(function (e) { return !(e && e.local) || ++nl <= CAP_EV; })
    .map(function (e) { return { uid: e.id, title: e.local ? cut(e.title, 60) : e.title, start: wall(e.s), end: wall(e.e), allDay: !!e.all, who: e.who, local: !!e.local }; })
    .filter(function (e) { return e.start === e.start; }).sort(function (a, b) { return a.start - b.start || (b.allDay - a.allDay); }) };
}
// sticky notes (v11): Alex/Sam only, text <= 120, unexpired (server sets `expires`, Unix s), newest first, <= 20
export function note(n) {
  if (!n || (n.from !== 'Alex' && n.from !== 'Sam') || !n.id) return null; var t = cut(n.text, CAP_TEXT).replace(/^\s+|\s+$/g, '');
  return t ? { id: String(n.id), from: n.from, text: t, created: +n.created || 0, expires: +n.expires || 0 } : null;
}
export function liveNotes(list, now) { return (list || []).filter(function (n) { return n.expires * 1000 > +now; }); }
export function notesOf(items, now) {
  var o = [], seen = {}; (items || []).forEach(function (x) { var n = note(x); if (n && !seen[n.id]) { seen[n.id] = 1; o.push(n); } });
  return liveNotes(o, now).sort(function (a, b) { return b.created - a.created; }).slice(0, CAP_NOTES);
}
// -> { weather, calendar, countdowns, notes, now, meta:{weather|calendar|countdowns:{t,stale,rev,has,off}, notes:{rev,has}} }; `last` = the previous result.
// notes: null when the section is missing or failed (the page keeps what it shows). now: server time (top-level `now`, else `gen`) for the health dot.
export function parseToday(j, last, now) {
  last = last || {}; var out = { meta: {} }, lm = last.meta || {}; now = now == null ? Date.now() : +now;
  [['weather', weather], ['calendar', calendar], ['countdowns', function (s) { return s && s.items ? s.items : null; }]].forEach(function (p) {
    var s = j && j[p[0]], v = s ? p[1](s) : null; // a failed section may still carry last-good data from the server
    if (v) { out[p[0]] = v; out.meta[p[0]] = sec(s, true); out.meta[p[0]].stale = !good(s) || !!s.stale; }
    else { out[p[0]] = last[p[0]] || null; out.meta[p[0]] = lm[p[0]] ? { t: lm[p[0]].t, stale: true, rev: lm[p[0]].rev, has: lm[p[0]].has } : sec(s, false); }
  });
  var c = j && j.calendar; out.meta.calendar.off = !!c && (c.feed === 'off' || (!c.feed && c.err === 'not_configured')); // iCloud not set up: no badge
  out.meta.calendar.err = !!c && c.ok === false && !out.meta.calendar.off; // feed down / error (L-A)
  var n = j && j.notes, ok = !!n && n.ok !== false && !!n.items;
  out.notes = ok ? notesOf(n.items, now) : null; out.meta.notes = { rev: ok ? String(n.rev || '') : '', has: ok, t: 0, stale: !ok };
  out.hellofresh = hfList(j && j.hellofresh); // optional; absent is an empty week, never a fetch
  var g = groceryOf(j && j.grocery); out.grocery = g; out.meta.grocery = { rev: g ? groceryRev(g) : 'none', has: !!g, t: 0, stale: false };
  out.now = j && j.now && Date.parse(j.now) || (j && j.gen ? j.gen * 1000 : 0);
  return out;
}
// This week's HelloFresh meals, if today.json carried a hellofresh section. Titles only. No login, no scrape.
export function hfList(s) {
  var list = s && (s.meals || s.items) || [], o = [], i, m, t;
  for (i = 0; i < list.length && o.length < 6; i++) {
    m = list[i]; t = m && String(m.title || m.name || '').replace(/^\s+|\s+$/g, '');
    if (!t) continue;
    o.push({ day: m.day ? String(m.day).slice(0, 12) : '', title: t.slice(0, 60) });
  }
  return o;
}
export function hfSig(list) { return (list || []).map(function (m) { return (m.day || '') + '\n' + m.title; }).join('\n'); }
// Frame Home grocery list, read-only. Titles stay raw (the tile paints them with textContent).
// Shape: { updated:<ISO with offset>, title, items:[{ text, done }] }. No ok key. At most 60, done rows kept.
// The section is omitted when nothing has been pushed. ok:false is treated as missing. `t` is accepted if `text` is absent.
// Done items are sorted last for display; order within each group stays the arrival order.
var CAP_GROC = 60;
function groceryRev(g) { var h = g.updated + '|' + g.title; g.items.forEach(function (it) { h += '\n' + (it.done ? '1' : '0') + it.text; }); return h; }
export function groceryOf(s) {
  if (!s || s.ok === false || !s.items) return null;
  var title = s.title == null || s.title === '' ? 'Groceries' : String(s.title), open = [], done = [], n = 0;
  s.items.forEach(function (it) {
    if (!it || n >= CAP_GROC) return;
    var text = it.text != null ? it.text : it.t;
    if (text == null) return;
    n++; (it.done ? done : open).push({ text: String(text), done: !!it.done });
  });
  return { title: title, updated: typeof s.updated === 'string' ? s.updated : '', items: open.concat(done) };
}
// which sections changed (rev differs, or no rev): the page re-renders only what they feed
export function changed(a, b) { var o = {}; ['weather', 'calendar', 'countdowns', 'notes', 'grocery'].forEach(function (k) { var x = a && a.meta[k], y = b && b.meta[k]; o[k] = !x || !y || !y.rev || x.rev !== y.rev || x.has !== y.has; }); return o; }
export function eventsIn(cal, from, to) { return cal ? cal.events.filter(function (e) { return e.end > +from && e.start < +to; }) : []; }
// Oldest timestamp among the sections the page is showing. The badge uses this, not the cache-write clock.
export function oldestShown(f) {
  if (!f || !f.meta) return 0;
  var ts = [], keys = ['weather', 'calendar', 'countdowns'], i, m;
  for (i = 0; i < keys.length; i++) { m = f.meta[keys[i]]; if (f[keys[i]] && m && m.t) ts.push(m.t); }
  if (!ts.length) return f.now || 0;
  var o = ts[0]; for (i = 1; i < ts.length; i++) if (ts[i] < o) o = ts[i];
  return o;
}
// does the cached window cover [from, to)? otherwise the month view falls back to the old calendar path
export function covers(cal, from, to) { return !!cal && cal.from <= +from && cal.to >= +to; }
// next 4 hours from now (the weather tile strip)
export function nextHours(wx, now) { var h = wx && wx.hours || [], t = +now - 30 * 60e3, f = h.filter(function (x) { return x.at >= t; }); return (f.length ? f : h).slice(0, 4); }
// countdown tile: a pinned one first, else the soonest; days recomputed from the date (yearly -> the next occurrence)
export function daysTo(c, now) {
  var p = String(c.date).split('-'), t = new Date(now.getFullYear(), now.getMonth(), now.getDate()), d = new Date(+p[0], p[1] - 1, +p[2]);
  if (c.yearly) { d = new Date(t.getFullYear(), p[1] - 1, +p[2]); if (d < t) d = new Date(t.getFullYear() + 1, p[1] - 1, +p[2]); }
  return Math.round((d - t) / 864e5);
}
// every upcoming countdown, pinned then soonest. today.json wins while it still has an upcoming item; `local` (config + countdowns.json, which
// carry pictures) fills a missing image for the same title + date (the backend drops `image`), and is the list when the feed is missing or every pulled one is past.
export function countdownList(items, local, now) {
  local = local || []; var seen = {};
  function img(c) { for (var i = 0; i < local.length; i++) if (local[i].image && local[i].title.toLowerCase() === String(c.title || c.name || '').toLowerCase() && (!c.date || local[i].date === c.date || ((local[i].yearly || c.yearly) && md(local[i].date) === md(c.date)))) return local[i].image; return ''; }
  function md(d) { return String(d || '').slice(5, 10); } // M-C: a yearly one matches on month + day (the feed sends this year's date)
  function list(src) { return src.map(function (c) { return { title: c.title || c.name, date: c.date, emoji: c.emoji, image: safeImage(c.image) || img(c), pin: !!c.pin, days: daysTo(c, now) }; }).filter(function (c) { return c.title && c.days >= 0; }); }
  var up = items && items.length ? list(items).filter(function (c) { return !/^new car$/i.test(c.title); }) : []; if (!up.length) up = list(local); // Alex: Christmas, not the old Frame Home "New car" item
  up.sort(function (a, b) { return (b.pin - a.pin) || (a.days - b.days) || (!a.image - !b.image); });
  return up.filter(function (c) { var k = c.title.toLowerCase() + '|' + c.days; if (seen[k]) return false; seen[k] = 1; return true; });
}
export function pickCountdown(items, now) {
  var up = (items || []).map(function (c) { return { title: c.title || c.name, emoji: c.emoji, image: safeImage(c.image), pin: !!c.pin, days: daysTo(c, now) }; }).filter(function (c) { return c.days >= 0; });
  up.sort(function (a, b) { return (b.pin - a.pin) || (a.days - b.days); });
  return up[0] || null;
}
export { key as dayKey };
// "Old data" badge (API doc §5): a section that is not live (stale / not ok) or older than its limit, while it still shows data
var OLD = { weather: 3 * 3600e3, calendar: 6 * 3600e3 };
export function oldData(f, k, now) { var m = f && f.meta && f.meta[k]; return !!m && !!f[k] && !m.off && (m.stale || !m.t || +now - m.t > OLD[k]) ? m.t || -1 : 0; }
// health dot (v11, page 2 Settings): rows [label, value, bad]; amber when any row is bad. Wi-Fi off, Frame Home's today.json
// older than 20 min (its own `now`), or weather / calendar stale or past their limit (calendar `feed:'off'` / not_configured, or the local-file fallback = amber)
export var FEED_OLD = 20 * 60e3;
export function ago(ms) { var m = Math.round(ms / 60e3); return m < 1 ? 'just now' : m < 60 ? m + ' min ago' : m < 2880 ? Math.round(m / 60) + ' h ago' : Math.round(m / 1440) + ' days ago'; }
function hmShort(ms) { var d = new Date(ms), h = d.getHours(), m = d.getMinutes(); return (h % 12 || 12) + ':' + (m < 10 ? '0' : '') + m + (h < 12 ? ' AM' : ' PM'); }
export function agoShort(ms) { var m = Math.round(ms / 60e3); return m < 1 ? 'just now' : m < 60 ? m + ' min' : m < 2880 ? Math.round(m / 60) + ' h' : Math.round(m / 1440) + ' days'; }
// `o` (v11 H9, optional): what this frame fetched itself, used when today.json lacks a section or is missing:
//   o.fh  = syncData('today') result ('ok'|'none'|'error'|'down'|'off', undefined while pending)
//   o.wx  = { t, failed } of the weather fetch (cache time; failed = its last refresh failed)
//   o.cal = { n: calendars configured, res: loadAll() results or null while pending }
// "Not set up" (nothing configured, never amber) is kept apart from "Not reachable" (configured but failing).
export function health(f, wifiOk, now, o) {
  now = +now; o = o || {}; var rows = [['Wi-Fi', wifiOk ? 'Connected' : 'Off', !wifiOk]], age = f && f.now ? now - f.now : 0, down = !f || age > FEED_OLD;
  if (f) rows.push(o.fh === 'down' || o.fh === 'error' ? ['Frame Home', "Can't reach the frame bridge · data from " + hmShort(f.now), true] // C11: the last poll failed; we still show the cached data
    : ['Frame Home', down && o.fh === 'ok' ? 'Not updating · ' + agoShort(age) : down ? 'Not reachable · ' + ago(age) : 'Up to date', down]); // C10: the bridge answers but its data is old
  else if (o.fh === 'off' || o.fh === 'none') rows.push(['Frame Home', 'Not set up', false]);
  else if (o.fh === 'down' || o.fh === 'error' || (o.fh === undefined && !('fh' in o))) rows.push(['Frame Home', o.fh ? 'Not reachable' : 'No data yet', true]);
  else rows.push(['Frame Home', 'Checking…', false]);
  [['weather', 'Weather'], ['calendar', 'Calendar']].forEach(function (p) {
    var m = f && f.meta[p[0]], own = p[0] === 'weather' ? ownWx(o.wx, now) : ownCal(o.cal, now);
    // calendar from the frame's own local file (Frame Home calendar off, or today.json too old): amber, with the age when the page has one
    var loc = p[0] === 'calendar' && f && own ? 'Local file' + (/^Updated/.test(own[1]) ? ' · ' + own[1].toLowerCase() : ' only') : '';
    if (m && m.off && p[0] === 'calendar') return rows.push([p[1], loc || 'Not set up in Frame Home', true]);
    if (m && m.off && !own) return rows.push([p[1], 'Not set up', false]);
    // section age on the server's clock (f.now - t, both from today.json) plus how old the feed is here: a skewed or
    // ?at-shifted device clock can't make a stale section read "just now"
    var sa = m && m.t ? (f.now ? f.now - m.t + Math.max(0, age) : now - m.t) : 0, bad = !m || m.stale || !m.t || sa > OLD[p[0]];
    if (m && m.t && !bad) return rows.push([p[1], 'Up to date', false]);
    // the frame's own fetch when it is what the tile shows; the calendar tile keeps old today.json data (with its pill) unless the ICS is live (L-B)
    if (own && (p[0] === 'weather' || own[1] === 'Up to date' || !m || !m.t)) return rows.push(loc ? [p[1], loc, true] : own);
    rows.push([p[1], !m || !m.t ? 'No data yet' : sa < 60e3 ? 'Not updating' : 'Updated ' + ago(sa), true]);
  });
  return rows;
}
function ownWx(w, now) {
  if (!w || !w.t) return w && w.failed ? ['Weather', 'Not reachable', true] : null;
  var a = now - w.t, bad = a > OLD.weather;
  return ['Weather', !bad && !w.failed ? 'Up to date' : 'Updated ' + ago(Math.max(0, a)), bad];
}
function ownCal(c, now) {
  if (!c) return null;
  if (!c.n) return ['Calendar', 'Not set up', false];
  var r = c.res; if (!r) return ['Calendar', 'Checking…', false];
  var live = r.filter(function (x) { return x.parsed && !x.cached; }).length, t = 0;
  r.forEach(function (x) { if (x.parsed && x.t > t) t = x.t; });
  if (live === r.length) return ['Calendar', 'Up to date', false];
  if (r.every(function (x) { return x.status === 'nocfg'; })) return ['Calendar', 'Not set up', false];
  if (t) { var a = now - t, bad = a > OLD.calendar; return ['Calendar', live ? 'Up to date' : 'Updated ' + ago(Math.max(0, a)), bad && !live]; }
  return ['Calendar', 'Not reachable', true];
}
export function healthBad(rows) { for (var i = 0; i < rows.length; i++) if (rows[i][2]) return rows[i][0] === 'Wi-Fi' ? 'Wi-Fi off' : rows[i][0] === 'Frame Home' ? (/^Not updating/.test(rows[i][1]) ? 'Frame Home not updating' : 'Frame Home not reachable') : rows[i][0] + ' not updating'; return ''; }
