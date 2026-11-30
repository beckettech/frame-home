// v10 shared markup helpers + data getters, used by dash.js (page 1, core) and more.js (pages 2/3, max views; lazy chunk).
// ES5-style source, Chrome 106 target build. S = shared state that dash.js fills: the today.json feed, the lazy fallback calendar/weather libs, strikes, door.
import config from '../config.js';
import { DEMO, clockNow } from '../lib/demo.js';
import { sunTimes, fmtSun } from '../lib/sun.js';
import { nextHoliday } from '../lib/holidays.js';
import { monthTitle, monthCells, who, shortTitle, chipTime, esc, ymd, MONTHS } from './model.js';
import { spanRow } from './span.js';
import { eventsIn, covers, oldData } from './feed.js';
import { ki, wxName } from './kubai.js';
import * as FX from './fixture.js';
import * as PH from '../lib/photo.js';
import { ltBadge } from '../lib/ltnear.js';
import { store, save } from '../lib/util.js';
import { decoDefs, cellDeco } from './season.js';

export var W = 1024, H = 640, M = 12, G = 10, BOT = H - 26;
export var DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], DAYL = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export var S = { feed: null, cal: null, calRes: null, notes: [], wx: null, strikes: null, monthOff: 0, weekOff: 0, dayAt: null, door: null, cams: null, camI: 0, camSnap: {}, camNet: '', setTab: 'display', need: function () {} };

export function tile(x, y, w, h, body, cls, go, st) { return '<div class="tile ' + (cls || '') + '"' + (go ? ' data-go="' + go + '"' : '') + ' style="left:' + x + 'px;top:' + y + 'px;width:' + w + 'px;height:' + h + 'px' + (st ? ';' + st : '') + '">' + body + '</div>'; }
// Page 1: the calendar, four tiles (weather, holiday, photo with today's love notes stuck on it, SLOT4) and the dock (clock,
// apps, Settings) on the bottom edge; homeTiles() has the layout. SQ (275) is the thumbnail size for tile pictures.
export var TOP = 12, DOCK_H = 54, DOCK_Y = H - 6 - DOCK_H, SQ = (DOCK_Y - 8 - TOP - G) >> 1;
export var MAXH = DOCK_Y - 8 - TOP; // max views end 8px above the dock (it stays visible and tappable)
// the 4th square (Alex 11/9, 4:47 + 5:23 PM): Cameras. The list comes from Frame Home /cameras.json ([{id, name, kind:
// 'doorbell'|'blink', live}]), never hardcoded; the first doorbell is primary (shown first). An older server (no
// /cameras.json): the Front door alone, through the 0.4.0 doorbell / door snapshot paths (S.door).
export var SLOT4 = { id: 'cams', title: 'Cameras', act: 'camopen' };
export function camSet(list) {
  if (!Array.isArray(list)) return null;
  var out = list.filter(function (c) { return c && typeof c.id === 'string' && c.id && (c.kind === 'doorbell' || c.kind === 'blink'); })
    .map(function (c) { return { id: c.id, name: String(c.name || c.id).slice(0, 24), kind: c.kind, live: c.live === true, wake: c.wake === true }; });
  var p = out.findIndex(function (c) { return c.kind === 'doorbell'; }); if (p > 0) out.unshift(out.splice(p, 1)[0]);
  return out;
}
// the square: the shown camera's latest snapshot cover-fit (dash.js pulls it every 45 s while on screen) and only its name
// ("Front door" for the doorbell); the pop-up keeps "Updated / last seen h:mm". No camera or no frame yet -> a calm card.
// No switcher dots (Alex 12:36 PM): the tile is the front door only (camSet puts it first; S.camI stays 0). Ids: camsq / camsqc (camera list) or doorsq / doorsqc (older server).
export var DCAM = ki('camera', 40, 'dcam');
export var DOOR_STALE = 120e3;
export function doorSqCap(d, now) { return d && d.at ? (d.err || +now - d.at > DOOR_STALE ? 'last seen ' : 'Updated ') + hm(new Date(d.at)) : ''; }
export function camSq(cams, i, snaps, door, now, net) { // net: '' (no key / fine) | 'wait' (key, first reply pending) | 'down' (Frame Home or HA unreachable)
  var c = cams ? cams[i] : { name: 'Front door' }, d = cams ? c && snaps[c.id] : door, k = cams ? 'camsq' : 'doorsq';
  var lab = !c ? SLOT4.title : c.kind === 'doorbell' ? 'Front door' : esc(c.name); // Alex 12:23 PM: the tile says only the camera, no "Cameras ·", no time
  if (!c || !d || !d.url) return '<div class="dsq0" data-act="' + SLOT4.act + '">' + DCAM + '<b>' + lab + '</b><span>' + (net === 'down' || (d && d.err) ? 'Offline' : net !== 'wait' && (!c || (!cams && !d)) ? 'not set up' : 'Connecting…') + '</span></div>';
  return '<div class="dsqb" data-act="' + SLOT4.act + '"><img id="' + k + '" src="' + d.url + '" alt="' + esc(c.name) + ' snapshot" width="' + SQ + '" height="' + SQ + '" decoding="async"><div class="dsqo">' + DCAM + '<b>' + lab + '</b><span>Camera offline</span></div><div class="dsqc"><b>' + lab + '</b></div></div>';
}
// Home layout (Alex 11/10, 8:55 AM): A is the default, B is picked in Settings > Display > Layout (localStorage 'homeLayout').
// A: the calendar full width on top, the four tiles in one row under it (weather, holiday, photo with today's love notes,
// SLOT4); ROW_H leaves the 150px Post-it pile room inside the photo. B: the calendar wider on the left, a COL_W column of the
// four tiles on its right; the photo is the tall one (PHOTO_H) and holds the pile. The dock is on the bottom edge in both.
export var ROW_H = 190, COL_W = 250, COL_H = 110, PHOTO_H = 200;
export function layout() { return store('homeLayout', 'a') === 'b' ? 'b' : 'a'; }
export function setLayout(l) { // l: 'a' | 'b' saves it; no l just applies the stored one (boot). Body class + calendar chip widths.
  if (l === 'a' || l === 'b') save('homeLayout', l);
  l = layout(); FIT.mo.cpl = l === 'b' ? 12 : 17; FIT.wk.cpl = l === 'b' ? 9 : 14;
  if (typeof document !== 'undefined' && document.body) { document.body.classList.toggle('layout-a', l === 'a'); document.body.classList.toggle('layout-b', l === 'b'); }
  return l;
}
export function homeTiles() {
  var dock = { id: 'dock', x: M, y: DOCK_Y, w: W - 2 * M, h: DOCK_H };
  if (layout() === 'b') {
    var bx = W - M - COL_W, by = function (i) { return TOP + i * (COL_H + G); };
    return [
      { id: 'cal', x: M, y: TOP, w: bx - G - M, h: DOCK_Y - 8 - TOP },
      { id: 'weather', x: bx, y: by(0), w: COL_W, h: COL_H },
      { id: 'holiday', x: bx, y: by(1), w: COL_W, h: COL_H },
      { id: 'photo', x: bx, y: by(2), w: COL_W, h: PHOTO_H },
      { id: SLOT4.id, x: bx, y: by(2) + PHOTO_H + G, w: COL_W, h: DOCK_Y - 8 - (by(2) + PHOTO_H + G) },
      dock
    ];
  }
  var cw = W - 2 * M, tw = Math.floor((cw - 3 * G) / 4), y = DOCK_Y - 8 - ROW_H, x = function (i) { return M + i * (tw + G); };
  return [
    { id: 'cal', x: M, y: TOP, w: cw, h: y - G - TOP },
    { id: 'weather', x: x(0), y: y, w: tw, h: ROW_H },
    { id: 'holiday', x: x(1), y: y, w: tw, h: ROW_H },
    { id: 'photo', x: x(2), y: y, w: tw, h: ROW_H },
    { id: SLOT4.id, x: x(3), y: y, w: M + cw - x(3), h: ROW_H },
    dock
  ];
}
function photoInfo(now) { var p = PH.isEnabled() ? PH.todayPhoto(now) : null; return p ? { url: p.url, n: PH.widgetList().length } : DEMO ? { url: FX.PHOTO, n: FX.PHOTO_COUNT } : null; }
export function photosTile(now, bare) { // bare (home): just the photo, no caption
  var p = photoInfo(now);
  if (!p) return hd('Photos') + '<div class="tile0">' + ic(ki('images', 56), '#ff2d55', 56) + '<b>No photos yet</b><span>' + (PH.isEnabled() ? 'Add photos to the shared iCloud album and they show up here' : 'Link a shared iCloud album in Frame Home') + '</span></div>';
  if (bare) return '<div class="pbig solo bare"><img class="pcov" alt="Photo of the day" src="' + p.url + '" width="' + SQ + '" height="' + SQ + '" decoding="async"></div>';
  return hd('Photos') + '<div class="pbig solo"><img class="pcov" alt="" src="' + p.url + '" width="' + SQ + '" height="' + SQ + '" decoding="async"></div><div class="sm">' + ki('images', 22, 'phalb') + ' Shared iCloud album · ' + p.n + (p.n === 1 ? ' photo' : ' photos') + '</div>'; // v11e: one photo of the day; tap opens the album (#app/photo)
}
export function hd(t, tag) { tag = tag || 'div'; return '<' + tag + ' class="hd">' + t + ' <b>&#8250;</b></' + tag + '>'; }
export function ic(svg, bg, size, cls) { return '<span class="ic' + (cls ? ' ' + cls : '') + '" style="background-color:' + bg + ';width:' + size + 'px;height:' + size + 'px">' + svg + '</span>'; }
export function tog(on) { return '<span class="tog' + (on ? '' : ' off') + '"><b>' + (on ? 'ON' : 'OFF') + '</b><i></i></span>'; }
export function isl(p, key) { return '<div class="isl"' + (key ? ' data-sl="' + key + '"' : '') + '><div class="f" style="width:' + p + '%"></div><div class="k" style="left:' + p + '%"></div></div>'; }
export function segc(opts, on, act) { return '<div class="seg6">' + opts.map(function (o) { return '<span class="' + (o === on ? 'on' : '') + '"' + (o === on ? ' aria-current="true"' : '') + (act ? ' data-act="' + act + ':' + o.toLowerCase() + '"' : '') + '>' + o + '</span>'; }).join('') + '</div>'; }
export var LEGEND = '<div class="legend"><span class="lg c-b">A</span><span class="lg c-e">S</span><span class="lg c-be">A+S</span></div>';
export function addDays(d, n) { return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n); }
export function day0(d) { return new Date(d.getFullYear(), d.getMonth(), d.getDate()); }
export function hm(d) { var h = d.getHours(), m = d.getMinutes(); return (h % 12 || 12) + ':' + (m < 10 ? '0' : '') + m + ' ' + (h < 12 ? 'AM' : 'PM'); }
export function mdy(d) { return DAYS[d.getDay()] + ' ' + MONTHS[d.getMonth()].slice(0, 3) + ' ' + d.getDate(); }
export function maxp(title, inner, seg, extra) { return '<div class="maxp"><div class="mxh"><div class="bbk" data-act="back" role="button" aria-label="Back to Home"><span class="bbtn">Home</span></div>' + (extra || '') + '<h1 class="mxt">' + title + '</h1>' + (seg || '') + '</div><div class="mxb">' + inner + '</div></div>'; }

// ---------- data: today.json when it covers the range; otherwise the frame's own ICS bridge (cgi-bin/ics, cache 'ics.N', the v8 path).
// today.json (cgi-bin/data?f=today, written by frame-home-sync.sh) carries the calendar when Frame Home syncs; this ICS path is the fallback when it is missing or old. DEMO -> mockup fixtures, no ICS.
export function events(from, to) {
  var c = S.feed && S.feed.calendar, ev = c ? eventsIn(c, from, to) : [], fe = feedErr();
  // a feed error, or calendar off, with no events of its own (local-only still falls through), or old feed data while the frame's own ICS is live: use the ICS
  var old = c && !DEMO && oldData(S.feed, 'calendar', clockNow());
  var off = !!(S.feed && S.feed.meta && S.feed.meta.calendar && S.feed.meta.calendar.off);
  if (covers(c, from, to) && !((fe || off) && !ev.some(function (e) { return !e.local; })) && !(old && icsLive())) { if (old && !S.cal) S.need('cal'); return ev; }
  if (DEMO) return c ? ev : FX.events(from, to);
  if (!S.cal) { S.need('cal'); return ev; } // loads the ICS chunk, then re-renders
  var r = calRange(from, to);
  if (!r.length) return ev;
  return r.concat(ev.filter(function (e) { return e.local; })).sort(function (a, b) { return a.start - b.start; }); // Frame Home local events still show
}
// v11: expanded ICS ranges are memoized per results object (a 157 KB feed costs ~40 ms per expand on the frame; every page render
// asked again). cachedAll() (a 130 KB localStorage JSON.parse) is read once until the live results arrive.
var EVM = { r: null, m: {} };
function calRange(from, to) {
  var res = S.calRes || S.calCached || (S.calCached = S.cal.cachedAll()), k = +from + '|' + +to;
  if (EVM.r !== res) { EVM.r = res; EVM.m = {}; }
  return EVM.m[k] || (EVM.m[k] = S.cal.eventsBetween(res, from, to));
}
// calendar honesty: '' (events shown, or still loading) | 'none' (connected, nothing in range) | 'off' (no calendar set up) | 'err' (feed unreachable, no cache)
function icsLive() { var r = S.calRes; return !!r && r.some(function (x) { return x.parsed && !x.cached; }); }
// the calendar tile's "Old data" pill: only when it is really showing old today.json data (not the live ICS that replaced it)
export function calOld(now) { return icsLive() ? 0 : oldData(S.feed, 'calendar', now); }
function feedErr() { var m = S.feed && S.feed.meta && S.feed.meta.calendar; return !!(m && m.err); }
export function calState(n) {
  if (n || DEMO) return '';
  var fe = feedErr();
  if (S.feed && S.feed.calendar && !fe) return 'none';
  if (!config.calendars.length) return fe ? 'err' : 'off';
  var r = S.calRes; if (!r) return '';
  if (r.some(function (x) { return x.parsed; })) return 'none';
  return fe || !r.every(function (x) { return x.status === 'nocfg'; }) ? 'err' : 'off';
}
// the banner for a view: Month/Week say "No events this month/week"; Day (what = '') only shows off/err, inline
export function calNote(n, what) {
  var st = calState(n); if (!st || (st === 'none' && !what)) return '';
  return '<div class="cst cst-' + st + (what ? '' : ' inl') + '">' + (st === 'none' ? 'No events ' + what : CST[st]) + '</div>';
}
var CST = { off: 'Calendar not connected · set it up in Frame Home', err: 'Calendar unreachable · retrying' };
// small tile-header pill (0 = fresh): "Old · 2:14 PM" today, "Old · Oct 28" before, "Old data" when the time is unknown.
// Short so it clears "WEATHER ›" on the narrow weather tile.
export function oldPill(t, now) { if (!t) return ''; var d = new Date(t), c = now || clockNow(); return '<span class="oldd">' + (t > 0 ? 'Old · ' + (d.toDateString() === c.toDateString() ? ((d.getHours() % 12) || 12) + ':' + ('0' + d.getMinutes()).slice(-2) + (d.getHours() < 12 ? ' AM' : ' PM') : MONTHS[d.getMonth()].slice(0, 3) + ' ' + d.getDate()) : 'Old data') + '</span>'; }
export function wxData() {
  // fresh today.json weather: no weather chunk, bridge or Open-Meteo. The old path loads only once today.json has
  // settled without weather (S.todayDone), or when its weather is stale.
  var f = S.feed && S.feed.weather, old = f && oldData(S.feed, 'weather', clockNow()); if (f && !old) return f;
  var c = S.wx && S.wx.getWeather(); if (c && c.wx) return c.wx;
  if (old || S.todayDone) S.need('wx');
  return f || (DEMO ? FX.WEATHER : null);
}
function hmToday(now, hm) { var m = /^(\d{1,2}):(\d{2})$/.exec(hm || ''); if (!m || +m[1] > 23 || +m[2] > 59) return null; return new Date(now.getFullYear(), now.getMonth(), now.getDate(), +m[1], +m[2]); }
// After sunset and before sunrise. Feed rise/set ("HH:MM") win; otherwise the local sun at config lat/lon.
export function wxNight(w, now) {
  now = now || clockNow();
  var day = w && w.daily && w.daily.filter(function (x) { return x.date === dkey(now); })[0], rise = day && hmToday(now, day.rise), set = day && hmToday(now, day.set), s;
  if (!rise || !set) { s = sunTimes(now, config.weather.lat, config.weather.lon); if (s && s.polar === 'night') return true; if (s && s.polar === 'day') return false; if (s) { rise = rise || s.sunrise; set = set || s.sunset; } }
  return !!(rise && set && (now < rise || now >= set));
}
export function wxIc(code, size, night) { return ic(ki(wxName(code, night), size), night ? '#1c2438' : '#fff4cc', size, night ? 'ki-on-dark' : ''); }
var WXT = { 0: 'Clear', 1: 'Mostly clear', 2: 'Partly cloudy', 3: 'Cloudy', 45: 'Fog', 48: 'Fog' };
export function wxText(c) { return WXT[c] || (c < 60 ? 'Drizzle' : c < 70 ? 'Rain' : c < 80 ? 'Snow' : c < 90 ? 'Showers' : 'Thunderstorms'); }
export function dkey(d) { return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }
export function holidays(y, m) { var o = {}, d = new Date(y, m, 1); for (var i = 0; i < 3; i++) { var h = nextHoliday(d); if (!h || h.date.m - 1 !== m || h.date.y !== y) break; o[h.date.d] = h.name; d = new Date(y, m, h.date.d + 1); } return o; }
export function place() { return esc(String(config.weather.place || '').split(',')[0]); }
function hm12(h, m) { return (h % 12 || 12) + ':' + (m < 10 ? '0' : '') + m + (h < 12 ? ' AM' : ' PM'); }
// Sunset for the home tile. A feed "HH:MM" wins; otherwise the local sun time at config lat/lon (no network, no key).
export function wxSunset(w, now) { return wxSun(w, now, 'set'); }
export function wxSunrise(w, now) { return wxSun(w, now, 'rise'); }
function wxSun(w, now, k) {
  now = now || clockNow();
  var day = w && w.daily && w.daily.filter(function (x) { return x.date === dkey(now); })[0], m = day && /^(\d{1,2}):(\d{2})$/.exec(day[k] || '');
  if (m && +m[1] < 24 && +m[2] < 60) return hm12(+m[1], +m[2]);
  var s = sunTimes(now, config.weather.lat, config.weather.lon), v = s && (k === 'set' ? s.sunset : s.sunrise);
  if (!s || s.polar || !v) return '';
  return fmtSun(v);
}
// today's hours from now (the Weather view's hourly row)
export function hoursToday(w, now) { var t = +now - 30 * 60e3, e = +new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1); return (w && w.hours || []).filter(function (x) { return x.at >= t && x.at < e; }).slice(0, 12); }
// Home weather tile body: current sky, today's high/low, sunset. The full forecast stays in the Weather view.
// home weather card, styled like the countdown card: a sky panel (day/night + condition) with the icon, then the big serif temp
export function wxSky(code, night, gold) { return night ? 'night' : code <= 2 ? (gold ? 'gold' : 'sun') : code === 3 ? (gold ? 'gold' : 'cloud') : code === 45 || code === 48 ? 'fog' : code >= 95 ? 'storm' : code >= 71 && code <= 77 || code === 85 || code === 86 ? 'snow' : 'rain'; }
// the hour before sunset (golden hour) for the sky gradient
export function wxGold(w, now) {
  now = now || clockNow(); if (wxNight(w, now)) return false;
  var day = w && w.daily && w.daily.filter(function (x) { return x.date === dkey(now); })[0], set = day && hmToday(now, day.set), s;
  if (!set) { s = sunTimes(now, config.weather.lat, config.weather.lon); set = s && !s.polar && s.sunset; }
  return !!set && set - now <= 75 * 60e3 && set - now > 0;
}
// Weather art: the matching Kubai condition icon, scaled. No network, no emoji.
export function wxArt(code, night, size) {
  var sz = size || 120;
  return ki(wxName(code, night), sz, 'wxa');
}
export var STARS = '<svg class="wxstars" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">' + [[12, 14, 1.1], [30, 8, .8], [52, 18, 1], [78, 10, 1.2], [88, 30, .8], [20, 36, .7], [64, 34, .9], [8, 58, .8], [92, 54, 1]].map(function (p) { return '<circle cx="' + p[0] + '" cy="' + p[1] + '" r="' + p[2] + '" fill="#fff" opacity=".85"/>'; }).join('') + '</svg>';
export function wxScene(w, now) { var n = wxNight(w, now); return { night: n, sky: wxSky(w.cur.code, n, wxGold(w, now)) }; }
// today's rain chance: the max of the coming hours today, else the day's figure
export function rainPop(w, now) { var h = hoursToday(w, now), p = h.length ? Math.max.apply(null, h.map(function (x) { return +x.pop || 0; })) : 0, day = w && w.daily && w.daily.filter(function (x) { return x.date === dkey(now); })[0]; return Math.round(Math.max(p, day && +day.pop || 0)); }
function DROP() { return ki('droplet', 16, 'wxdrop'); }
function SUNSET() { return ki('sunset', 19, 'wxsset'); }
function deg(v) { return typeof v === 'number' && isFinite(v) ? Math.round(v) + '°' : ''; }
export function dailyOf(w, now) { // today's daily row, or the last one the feed has when today is missing (stale feed)
  var k = dkey(now), d = w && w.daily || [], t = d.filter(function (x) { return x.date === k; })[0];
  return t || d[d.length - 1] || null;
}
// the home Weather square (Alex 11/10, 11:19 AM, replaces the 11/9 temp-only rule): the sky (a soft gradient by condition and
// time of day), the art, the place (11:27 AM: Frame Home's name, else config's), the big temp, then one small row: today's H / L, sunset, a rain chance at 30%+. A missing field is left out.
export function weatherCard(w, now, lt) {
  now = now || clockNow();
  if (!w || !w.cur) return '<div class="wsky wx-cloud"><div class="wxi">' + wxArt(3, false, 132) + '</div><div class="wxtemp">--°</div></div>';
  var sc = wxScene(w, now), pop = rainPop(w, now), t = dailyOf(w, now), hi = deg(t && t.hi), lo = deg(t && t.lo), ss = wxSunset(w, now);
  var row = (hi && lo ? '<span>H ' + hi + ' · L ' + lo + '</span>' : '') + (ss ? '<span>' + SUNSET() + ss + '</span>' : '') + (pop >= 30 ? '<span class="wxpop">' + DROP() + pop + '%</span>' : '');
  return '<div class="wsky wx-' + sc.sky + '">' + (sc.night ? STARS : '') + '<div class="wxi">' + wxArt(w.cur.code, sc.night, 132) + '</div><div class="wxtemp">' + Math.round(w.cur.temp) + '°</div>' +
    (row ? '<div class="wxrow">' + row + '</div>' : '') + ltBadge(lt) + '<div class="wxloc">' + (w.place ? esc(String(w.place).split(',')[0]) : place()) + '</div></div>'; // after the badge: B hides it under one
}
export function homeWx(w, now) { // home header: icon + current temp only (Alex 11/9); the Weather view keeps H/L, sky text and sunset
  if (!w || !w.cur) return '<div class="wx">' + wxIc(0, 56) + '<div class="wt">--°</div></div>';
  return '<div class="wx">' + wxIc(w.cur.code, 56, wxNight(w, now)) + '<div class="wt">' + Math.round(w.cur.temp) + '°</div></div>';
}
// home week cards (Alex 5:08 PM): in time order, the free room spread by start hour (8a top .. 10p bottom), so evening cards sit lower
function hwFrac(e) { if (e.allDay) return 0; var d = new Date(e.start); return Math.max(0, Math.min(1, (d.getHours() + d.getMinutes() / 60 - 8) / 14)); }
function hwCards(f, room) {
  if (f.inline || f.clamp) return chips(f, false);
  var slack = room - f.chips.reduce(function (t, e) { return t + chipH(e, FIT.wk, f.big); }, 0) - (f.more ? FIT.wk.more : 0), p = 0;
  return f.chips.map(function (e) { var q = hwFrac(e), m = Math.max(0, Math.floor((q - p) * slack)), c = chip(e, f.big, true, lines(e.title, FIT.wk.cpl * (e._sp && e._sp.span ? e._sp.span : 1)) > 2 ? 2 : 0, FIT.wk.cpl); p = q; return c.indexOf('style="') > 0 ? c.replace('style="', 'style="margin-top:' + m + 'px;') : c.replace('<div ', '<div style="margin-top:' + m + 'px" '); }).join('') + (f.more ? '<div class="more">+' + f.more + ' more</div>' : '');
}
// home week view (the calendar card's Week toggle): 7 day columns, each with its chips (full titles, wrapped) and "+N more" past `fitH`
export var WK_HEAD = 68; // day head 42 + 4 margin + 3 top padding, plus the 18 px calTile adds to fitH (QA 2d7a01f: A lost its +N)
export function homeWeek(a, now, fitH) {
  var all = events(a, addDays(a, 7)), days = [], i; for (i = 0; i < 7; i++) days.push(addDays(a, i));
  var row = spanRow(all, days), t0 = +day0(now), out = '<div class="hwk">';
  for (var j = 0; j < 7; j++) {
    var d = addDays(a, j), k = ymd(d), es = spItems(row[j]), f = fitChips(es, fitH - WK_HEAD, FIT.wk);
    out += '<div class="hwd' + (+d === t0 ? ' today' : +d < t0 ? ' past' : '') + '" data-day="' + k + '"><div class="hwh"><span>' + DAYS[d.getDay()] + '</span><b>' + d.getDate() + '</b></div>' + hwCards(f, fitH - WK_HEAD) + '</div>';
  }
  return out + '</div>' + calNote(all.length, 'this week');
}

// ---------- sticky notes (v11, screensaver): the 3 newest + "+N more"; `fresh` = id of a note that just arrived (fades in once) ----------
export function stickies(ns, fresh) {
  ns = ns || []; var more = ns.length - 3;
  return (more > 0 ? '<div class="stkm">+' + more + ' more</div>' : '') + ns.slice(0, 3).map(function (n, i) {
    return '<div class="stk ' + (n.from === 'Sam' ? 'e' : 'b') + ' s' + (i + 1) + (n.id === fresh ? ' new' : '') + '"><p>' + esc(n.text) + '</p><div class="by"><b>' + esc(n.from) + '</b><i>' + (n.created ? hm(new Date(n.created * 1000)) : '') + '</i></div></div>';
  }).join('');
}
// ---------- calendar ----------
export function spItems(dayItems) {
  var out = [];
  for (var i = 0; i < dayItems.length; i++) {
    var it = dayItems[i];
    if (!it.e && !it.gap) continue;
    if (it.gap) { out.push({ title: '', allDay: true, _sp: it }); continue; }
    if (it.sp) {
      var o = {};
      for (var f in it.e) { if (f === 'uid' || f === 'title' || f === 'start' || f === 'end' || f === 'who' || f === 'local' || f === 'owners' || f === 'ci') o[f] = it.e[f]; }
      o.allDay = true; o._sp = it; out.push(o); continue;
    }
    out.push(it.e);
  }
  return out;
}

export function chip(e, big, full, clamp, cpl) {
  if (e._sp) return spChip(e, clamp, cpl);
  var t = big && !e.allDay ? '<i>' + chipTime(e).replace(':00', '') + '</i> ' : ''; // compact time: 7a, 6:30p
  return '<div class="chip c-' + who(e) + (e.local ? ' loc' : '') + (clamp ? ' clamp" style="-webkit-line-clamp:' + clamp : '') + '">' + t + esc(big || full ? e.title : shortTitle(e.title)) + '</div>';
}

function spChip(e, clamp, cpl) { // v11-multiday: a bar segment; the title shows once per row, later days keep it hidden so the bar stays as tall
  if (e._sp.gap) return '<div class="chip sp-gap" aria-hidden="true">&nbsp;</div>';
  var cls = 'chip sp c-' + who(e) + (e.local ? ' loc' : '') + (e._sp.l ? ' sp-l' : '') + (e._sp.r ? ' sp-r' : '') + (clamp ? ' clamp" style="-webkit-line-clamp:' + clamp : '');
  var span = (e._sp && e._sp.span) ? e._sp.span : 1; var spl = lines(e.title, (cpl || FIT.mo.cpl) * span) <= 1 ? 1 : 2;
  var key = ' data-sp="' + esc(e.uid || (e.title + '@' + e.start)) + '"';
  return e._sp.lab ? '<div class="' + cls + '" data-spl="' + spl + '"' + key + '>' + esc(e.title) + '</div>' : '<div class="' + cls.replace('chip sp ', 'chip sp spx ') + '" data-spl="' + spl + '"' + key + ' aria-hidden="true">' + esc(e.title) + '</div>'; // spx: same text, transparent, so the segment is exactly as tall
}
export function titleHtml(d, tag) { var t = monthTitle(d); return '<' + tag + ' class="mt ' + t.cls + '" data-month="' + t.m + '"><span class="mn">' + t.name + '</span><span class="yr">' + t.year + '</span></' + tag + '>'; }
// v11 calendar fit (Alex 11/9: same card sizes, every title in full). A chip wraps; its height is the lines its text takes at
// `cpl` characters a line (greedy by word, a longer word breaks; cpl is set a little under the measured width; setLayout() sets mo/wk: ~140 px cells in A, ~100 in B). Chips that fit
// whole show; the rest is "+N more". A first title taller than the whole cell shows clamped, its "+N" beside the day number.
export var FIT = { mo: { cpl: 17, lh: 14, pad: 3, more: 15 }, wk: { cpl: 14, lh: 18, pad: 14, more: 22 }, big: { cpl: 16, lh: 16, pad: 4, more: 18 } };
export function lines(t, cpl) {
  var n = 1, x = 0; String(t || '').split(/\s+/).forEach(function (w) {
    var l = w.length; if (!l) return;
    if (x && x + 1 + l <= cpl) { x += 1 + l; return; }
    if (x) n++;
    while (l > cpl) { n++; l -= cpl; }
    x = l;
  });
  return n;
}
function chipH(e, f, big) { var n = lines((big && !e.allDay ? chipTime(e).replace(':00', '') + ' ' : '') + e.title, f.cpl * (e._sp && e._sp.span ? e._sp.span : 1)); return (f === FIT.wk ? Math.min(2, n) : n) * f.lh + f.pad; } // home week cards cap at 2 lines (QA 2d7a01f)
export function fitChips(evs, room, f, big) {
  f = f || FIT.mo; var used = 0, n = 0;
  while (n < evs.length) { var h = chipH(evs[n], f, big); if (used + h + (n + 1 < evs.length ? f.more : 0) > room) break; used += h; n++; }
  if (n === evs.length) return { chips: evs.slice(), more: 0, big: big };
  var realN = function (a) { var c = 0; for (var i = 0; i < a.length; i++) if (!(a[i]._sp && a[i]._sp.gap)) c++; return c; };
  if (n) return { chips: evs.slice(0, n), more: realN(evs.slice(n)), big: big };
  return { chips: evs.slice(0, 1), more: realN(evs.slice(1)), inline: realN(evs.slice(1)) > 0, clamp: Math.max(1, Math.floor((room - f.pad) / f.lh)), big: big };
}
function chips(f, inl) { return f.chips.map(function (e) { return chip(e, f.big, true, f.clamp); }).join('') + (f.more && !(inl && f.inline) ? '<div class="more">+' + f.more + ' more</div>' : ''); }
export function monthGrid(y, m, big, now, fitH) {
  var cells = monthCells(y, m, now), all = events(cells[0].date, addDays(cells[cells.length - 1].date, 1)), hol = holidays(y, m);
  var out = '<div class="wkd">' + DAYS.map(function (d) { return '<span>' + d + '</span>'; }).join('') + '</div><div class="mgrid rows' + cells.length / 7 + '">';
  var rows = []; for (var r = 0; r < cells.length / 7; r++) { var rd = [], rr; for (rr = 0; rr < 7; rr++) rd.push(cells[r * 7 + rr].out ? null : cells[r * 7 + rr].date); rows.push(spanRow(all, rd)); }
  cells.forEach(function (c, ci) {
    var cls = 'cell' + (c.out ? ' out' : '') + (c.today ? ' today' : c.past ? ' past' : ''), evs = c.out ? [] : spItems(rows[Math.floor(ci / 7)][ci % 7]), h = c.out ? null : hol[c.day];
    if (h) cls += ' holi';
    var f = fitChips(evs, fitH / (cells.length / 7) - (big ? 30 : 17), big ? FIT.big : FIT.mo), inner = '<div class="dn"><span>' + c.day + '</span>' + (h ? '<em>' + (big ? esc(h) : ki('star', 16, 'holst')) + '</em>' : '') + (f.inline ? '<b class="more in">+' + f.more + '</b>' : '') + '</div>';
    f.big = false; // month cells: titles only, no time
    out += '<div class="' + cls + '" data-day="' + ymd(c.date) + '">' + inner + chips(f, true) + (c.out || evs.length ? '' : cellDeco(y, m, c.day)) + '</div>'; // a themed doodle on an empty day only
  });
  return out + '</div>' + decoDefs(y, m) + calNote(all.length, 'this month');
}
