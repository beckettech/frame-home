// v10 maximized views (calendar month / day, settings, front door): a lazy chunk, loaded right after
// the first paint so the cold start only parses page 1. ES5-style source, Chrome 106 target build. Shared helpers + state: ui.js.
import config from '../config.js';
import { DEMO } from '../lib/demo.js';
import { get as fsGet } from '../lib/frame-settings.js';
import * as PH from '../lib/photo.js';
import { manualLevel, autoDimOn } from '../lib/ambient.js';
import { getPref } from '../lib/theme.js';
import { getWifi } from '../lib/wifi.js';
import { who, WHO, chipTime, byDay, compass, nearest, esc, ymd, MONTHS } from './model.js';
import { health, oldData, countdownList } from './feed.js';
import { nextHoliday } from '../lib/holidays.js';
import { getAll } from '../lib/countdowns.js';
import { S, DAYS, DAYL, ic, tog, isl, segc, LEGEND, addDays, day0, hm, mdy, maxp, events, wxData, oldPill, dkey, chip, spItems, fitChips, FIT, titleHtml, monthGrid, calNote, wxIc, wxNight, wxText, place, holidays, wxSunrise, wxSunset, hoursToday, wxArt, wxScene, STARS, layout, dailyOf } from './ui.js';
import { barTheme } from './season.js';
import { spanRow } from './span.js';
import { inSeason, snowPref } from './snow.js';
import { ki } from './kubai.js';
import * as FX from './fixture.js';

function radarSvg(dark, strikes, ringOn) {
  var land = dark ? '#2b3a33' : '#e6ecd9', water = dark ? '#16324a' : '#b9d7ea', road = dark ? 'rgba(255,255,255,.25)' : 'rgba(120,110,90,.45)', txt = dark ? '#cfe0ef' : '#3a4a55', ring = dark ? '#ffffff' : '#1d4f7a';
  function t(x, y, s, f, extra) { return '<text x="' + x + '" y="' + y + '" font-size="' + f + '" fill="' + (extra || txt) + '" font-family="Roboto,Arial" text-anchor="middle">' + s + '</text>'; }
  var lab = [[150, 24, 'New York'], [70, 62, 'Cape Coral'], [318, 40, 'Lehigh Acres'], [232, 104, 'RSW'], [96, 168, 'Ft Myers Beach'], [206, 186, 'Estero'], [226, 252, 'Bonita Springs'], [52, 250, 'Gulf of Mexico']].map(function (l) { return t(l[0], l[1], l[2], 12.6); }).join('');
  if (ringOn !== false) lab += '<text x="283.2" y="70.8" font-size="14" fill="' + ring + '" font-family="Roboto,Arial" font-weight="700">10 mi</text>';
  lab += '<text x="200" y="137" font-size="13.3" fill="' + txt + '" font-family="Roboto,Arial" text-anchor="middle" font-weight="700">New York</text>';
  var P = [[0, -9], [-4, 1], [-0.5, 1], [-3, 9], [5, -2], [1.5, -2], [4, -9]];
  function bolt(x, y, s) { return '<polygon points="' + P.map(function (p) { return (x + p[0] * s).toFixed(1) + ',' + (y + p[1] * s).toFixed(1); }).join(' ') + '" fill="#ffd400" stroke="#7a4b00" stroke-width="0.6"/>'; }
  // strikes: miles east/north of the public map centre, 11 px per mile (the dashed ring is 10 mi); only those inside the map
  var b = (strikes || []).filter(function (s) { return s.ageMin == null || s.ageMin <= 30; }).slice(0, 40).map(function (s) { var x = 200 + s.dx * 11, y = 150 - s.dy * 11; return x > 6 && x < 394 && y > 6 && y < 294 ? [x, y] : null; }).filter(Boolean);
  // each strike: a soft heat glow (strike density, like the mockup's storm cells - no rain data is drawn) under a bolt
  var glow = b.map(function (p) { return '<circle cx="' + p[0].toFixed(1) + '" cy="' + p[1].toFixed(1) + '" r="30" fill="url(#sg' + (+dark) + ')"/>'; }).join('');
  b = glow + b.map(function (p) { return bolt(p[0], p[1], 1.25); }).join('');
  return '<svg viewBox="0 0 400 300" preserveAspectRatio="xMidYMid slice" width="100%" height="100%" xmlns="http://www.w3.org/2000/svg"><defs><radialGradient id="sg' + (+dark) + '"><stop offset="0" stop-color="#d7263d" stop-opacity=".55"/><stop offset=".4" stop-color="#f4a100" stop-opacity=".4"/><stop offset=".75" stop-color="#3fae49" stop-opacity=".22"/><stop offset="1" stop-color="#3fae49" stop-opacity="0"/></radialGradient></defs><rect width="400" height="300" fill="' + land + '"/>' +
    '<polygon points="0,0 52,0 58,50 66,110 92,140 128,160 150,178 160,212 172,244 178,300 0,300" fill="' + water + '"/><path d="M58,118 C90,96 118,70 140,40 C150,24 160,10 172,0" stroke="' + water + '" stroke-width="14" fill="none"/>' +
    '<line x1="236" y1="0" x2="216" y2="300" stroke="' + road + '" stroke-width="4"/><line x1="168" y1="0" x2="196" y2="300" stroke="' + road + '" stroke-width="2.5"/>' +
    (ringOn === false ? '' : '<circle cx="200" cy="150" r="110" fill="none" stroke="' + ring + '" stroke-width="2" stroke-dasharray="6 5"/>') + b +
    '<g transform="translate(200,150)"><circle r="12" fill="#e8434f" stroke="#ffffff" stroke-width="2.5"/><polygon points="0,-7 -6,-1 -4,-1 -4,6 4,6 4,-1 6,-1" fill="#ffffff"/></g>' + lab + '</svg>';
}
function mapDark() { return typeof document !== 'undefined' && document.body && /(^| )dark( |$)/.test(document.body.className || ''); }
function radarPane() {
  var dots = S.ltDots || [], live = !!(S.lt && S.lt.live), n = live ? nearest(dots) : null, line = 'Lightning data off';
  if (live) line = n ? 'Nearest ' + (Math.round(n.r * 10) / 10) + ' mi ' + compass(n.s.dx, n.s.dy) : 'No lightning nearby';
  return '<div class="wxmap"><div class="map">' + radarSvg(mapDark(), live ? dots : [], live) + '</div><div class="mapleg"><span class="ld" style="background:#ffd400"></span>' + line + '</div></div>';
}
function boostPct() { var b = fsGet().boost; return b == null ? (DEMO ? 20 : 0) : b; }
function wifiNow() { var w = getWifi(); return DEMO && w.guess ? FX.WIFI : w; }
// v11 health dot: green, or amber + the first stale source (Wi-Fi off, weather/calendar stale, today.json > 20 min old by its `now`)
function healthRows(now) {
  var f = S.feed, w = S.wx && S.wx.getWeather(), o = { fh: S.todayRes, wx: S.wx ? { t: w && w.t, failed: !!(S.wx.wxOffline && S.wx.wxOffline()) } : null, cal: { n: config.calendars.length, res: S.calRes || null } };
  return health(f, wifiNow().connected, DEMO && f ? f.now : now, o);
} // shortcut: the demo fixture is always "just fetched"
export function healthKey(now) { return healthRows(now).join('|'); }
// Full list. The heading and the rows are filled with textContent after this shell is in the DOM (no item text in the markup).
export function groceryMaxShell() {
  return '<div class="maxp"><div class="mxh"><div class="bbk" data-act="back" role="button" aria-label="Exit"><span class="bbtn">Exit</span></div><h1 class="mxt">Groceries</h1></div><div class="mxb"><div class="groc full" data-groc="full"></div></div></div>';
}
var CAM = ki('camera', 30, 'doorcam');
// "Updated h:mm"; gray (class old) once the picture is over 60 s old or the camera is down
export function doorCap(d, now) { // err first: camera down with no frame yet (at:0) is 'No live image', not 'Connecting…' forever
  if (!d || (!d.at && !d.err)) return 'Connecting…';
  return '<span class="' + (d.err || +now - d.at > 60e3 ? 'old' : '') + '">' + (d.err ? 'No live image' + (d.at ? ' · ' : '') : '') + (d.at ? 'Updated ' + hm(new Date(d.at)) : '') + '</span>'; }

// ---------- maximized views ----------
function edgeNav(act, prevLabel, nextLabel) {
  return '<button type="button" class="mailnav-btn prev" data-act="' + act + ':-1" aria-label="' + prevLabel + '">&#8249;</button>' +
    '<button type="button" class="mailnav-btn next" data-act="' + act + ':1" aria-label="' + nextLabel + '">&#8250;</button>';
}
export function maxMonth(now) {
  var d = new Date(now.getFullYear(), now.getMonth() + S.monthOff, 1);
  var th = barTheme(S.monthOff === 0 ? now : d), hdr = '<div class="calhd' + th.c + '"' + th.s + '>' + titleHtml(d, 'h2') + th.a + LEGEND + '<div class="torn"></div></div>';
  var reset = S.monthOff ? '<span class="nb mxreset" data-act="mon:0">This month</span>' : '';
  return maxp('Calendar', '<div class="bigcal">' + hdr + '<div class="bcb">' + edgeNav('mon', 'Previous month', 'Next month') + monthGrid(d.getFullYear(), d.getMonth(), true, now, BIG_MO_H) + '</div></div>', segc(['Month', 'Week', 'Day'], 'Month', 'cal'), reset);
}
var HR = 27; // day view: px an hour (7 AM - 11 PM in the panel that now ends above the dock)
export function maxDay(now) {
  var td = S.dayAt && dkey(S.dayAt) !== dkey(now) ? S.dayAt : null, d0 = td || now, a = day0(d0), tl = '', h, ad = [], nd = 0;
  for (h = 7; h < 23; h++) tl += '<div class="hl" style="top:' + (h - 7) * HR + 'px"><span>' + ((h - 1) % 12 + 1) + ' ' + (h < 12 ? 'AM' : 'PM') + '</span></div>';
  var ditems = [];
  events(a, addDays(a, 1)).filter(function (e) { nd++; if (e.allDay) ad.push(e); return !e.allDay; }).forEach(function (e) {
    var s = new Date(e.start), en = new Date(e.end);
    if (s.getHours() >= 23) return;
    ditems.push({ e: e, s: s, en: en, w: who(e), top: Math.max(0, (s.getHours() - 7) * HR + s.getMinutes() * HR / 60), ht: Math.max(14, Math.min(16 * HR - Math.max(0, (s.getHours() - 7) * HR + s.getMinutes() * HR / 60), (en - s) * HR / 3600000)), col: 0, cols: 1 });
  });
  weekPack(ditems);
  ditems.forEach(function (it) {
    var e = it.e, w = it.w;
    tl += '<div class="blk c-' + w + (it.cols > 1 ? ' nar' : '') + '" style="top:' + it.top + 'px;height:' + it.ht + 'px;left:' + (it.col / it.cols * 100).toFixed(2) + '%;width:calc(' + (100 / it.cols).toFixed(2) + '% - 4px);right:auto"><b>' + esc(e.title) + '</b> <span>' + (it.cols > 1 ? hm(it.s).replace(/ (AM|PM)$/, '') + (it.s.getHours() < 12 ? 'a' : 'p') : WHO[w] + ' · ' + hm(it.s).replace(/ (AM|PM)$/, '') + '–' + hm(it.en)) + '</span></div>';
  });
  var nh = now.getHours() + now.getMinutes() / 60;
  if (!td && nh >= 7 && nh < 23) tl += '<div class="nowl" style="top:' + Math.round((nh - 7) * HR) + 'px"><span>' + hm(now).replace(/ (AM|PM)$/, '') + '</span></div>';
  var ev = byDay(events(addDays(a, 1), addDays(a, 31))), ul = '', shown = 0;
  for (var i = 1; i <= 30 && shown < 9; i++) {
    var d = addDays(a, i), es = ev[ymd(d)]; if (!es) continue;
    ul += '<div class="ud">' + mdy(d) + '</div>' + es.slice(0, 9 - shown).map(function (e) { var w = who(e); return '<div class="ue"><span class="udot c-' + w + '"></span><span class="ut">' + (e.allDay ? 'All day' : chipTime(e)) + '</span>' + esc(e.title) + '<span class="uw">' + WHO[w] + '</span></div>'; }).join('');
    shown += es.length;
  }
  var cn = calNote(nd + shown, '');
  var inner = '<div class="dayl"><div class="dayh">' + DAYL[d0.getDay()] + ', ' + MONTHS[d0.getMonth()].slice(0, 3) + ' ' + d0.getDate() + (td ? '' : ' <span class="tdy">Today</span>') + ' ' + LEGEND + '</div>' + cn + (ad.length ? '<div class="dad">' + ad.map(function (e) { return chip(e, true); }).join('') + '</div>' : '') + '<div class="tl">' + tl + '</div></div>' +
    '<div class="dayr"><div class="dayh">Coming up</div>' + (ul || '<div class="ue">Nothing planned yet</div>') + '</div>';
  return maxp('Calendar', inner, segc(['Month', 'Week', 'Day'], 'Day', 'cal'));
}
// week view (the calendar tile): Sun..Sat of the current week + S.weekOff; tap a day for its day view, swipe for other weeks
export function weekStart(now, off) { var a = day0(now); return addDays(a, 7 * (off || 0) - a.getDay()); }
// month / week body heights inside the panel (it ends above the dock): the grid rows and the day columns fit their chips to these
var BIG_MO_H = 396;
var WK_H0 = 8, WK_H1 = 22, WK_HRS = 14, WK_MIN = 2; // 8 AM – 10 PM; cards at least 2 hours tall
function ht12(d) { var h = d.getHours(), m = d.getMinutes(); return (h % 12 || 12) + (m ? ':' + (m < 10 ? '0' : '') + m : ''); }
function hh(s, en) { return ht12(s) + ((s.getHours() < 12) === (en.getHours() < 12) ? '' : s.getHours() < 12 ? 'a' : 'p') + '–' + ht12(en) + (en.getHours() < 12 ? 'a' : 'p'); } // week cards: 7–9p, 11a–1p
function evHour(d) { return d.getHours() + d.getMinutes() / 60; }
function overlaps(a, b) { return a.top < b.top + b.ht - 0.05 && b.top < a.top + a.ht - 0.05; }
function weekPlace(e) {
  var s = new Date(e.start), en = new Date(e.end), a = evHour(s), b = evHour(en), w = who(e), start, top, ht;
  if (!(b > a)) b = a + 1;
  start = a < WK_H0 ? WK_H0 : a > WK_H1 - WK_MIN ? Math.max(WK_H0, WK_H1 - WK_MIN) : a;
  top = (start - WK_H0) / WK_HRS * 100;
  ht = Math.max(WK_MIN, b - a) / WK_HRS * 100;
  if (top + ht > 100) ht = 100 - top;
  return { e: e, s: s, en: en, w: w, top: top, ht: ht, col: 0, cols: 1 };
}
function weekPack(items) {
  var i, j, it, used, c, n, seen, stack, g, maxc;
  items.sort(function (x, y) { return x.top - y.top || x.ht - y.ht; });
  for (i = 0; i < items.length; i++) {
    it = items[i]; used = {};
    for (j = 0; j < i; j++) if (overlaps(it, items[j])) used[items[j].col] = 1;
    c = 0; while (used[c]) c++;
    it.col = c;
  }
  seen = [];
  for (i = 0; i < items.length; i++) {
    if (seen[i]) continue;
    stack = [i]; g = []; maxc = 0; seen[i] = 1;
    while (stack.length) {
      j = stack.pop(); g.push(items[j]); if (items[j].col > maxc) maxc = items[j].col;
      for (n = 0; n < items.length; n++) if (!seen[n] && overlaps(items[j], items[n])) { seen[n] = 1; stack.push(n); }
    }
    maxc += 1;
    for (n = 0; n < g.length; n++) g[n].cols = maxc;
  }
}
function weekBlks(evs) {
  var items = evs.map(weekPlace);
  weekPack(items);
  items.forEach(function (it) { it.more = 0; });
  items.forEach(function (it) { if (it.col < 2) return; for (var i = 0; i < items.length; i++) { var o = items[i]; if (o.col === 1 && overlaps(o, it)) { o.more++; return; } } }); // q: at most 2 columns, the rest become "+N"
  return items.filter(function (it) { return it.col < 2; }).map(function (it) {
    var cols = Math.min(it.cols, 2), left = it.col / cols * 100, wid = 100 / cols, when = cols > 1 ? ht12(it.s) + (it.s.getHours() < 12 ? 'a' : 'p') : WHO[it.w] + ' · ' + hh(it.s, it.en); // compact 7–9p, one line
    return '<div class="blk c-' + it.w + (cols > 1 ? ' nar' : '') + '" style="top:' + it.top.toFixed(2) + '%;height:' + it.ht.toFixed(2) + '%;left:' + left.toFixed(2) + '%;width:' + wid.toFixed(2) + '%"><b>' + esc(it.e.title) + '</b>' + (it.more ? '<em class="blkm">+' + it.more + '</em>' : '') + '<span>' + when + '</span></div>';
  }).join('');
}
export function maxWeek(now) {
  var a = weekStart(now, S.weekOff), z = addDays(a, 6), all = events(a, addDays(a, 7)), w = wxData(), k0 = dkey(now), cols = '', i, hasAd = false, hasHol = false, hours = '', h;
  var row = spanRow(all, [0, 1, 2, 3, 4, 5, 6].map(function (n) { return addDays(a, n); }));
  for (h = WK_H0; h <= WK_H1; h += 2) hours += '<div class="wgl' + (h === WK_H1 ? ' end' : '') + '" style="top:' + ((h - WK_H0) / WK_HRS * 100).toFixed(2) + '%">' + ((h % 12) || 12) + (h < 12 ? 'a' : 'p') + '</div>';
  var days = [];
  for (i = 0; i < 7; i++) {
    var d = addDays(a, i), k = dkey(d), es = spItems(row[i]), f = w && w.daily.filter(function (x) { return x.date === k; })[0], hol = holidays(d.getFullYear(), d.getMonth())[d.getDate()];
    var ad = [], tm = [];
    es.forEach(function (e) { (e.allDay ? ad : tm).push(e); });
    if (ad.length) hasAd = true;
    if (hol) hasHol = true;
    days.push({ d: d, k: k, f: f, hol: hol, ad: ad, tm: tm });
  }
  var holRow = hasHol ? '<div class="wvh"></div>' : '';
  var gut = '<div class="wkgut"><div class="wvd">' + holRow + '</div>' + (hasAd ? '<div class="wadc"></div>' : '') + '<div class="wtl">' + hours + '</div></div>';
  for (i = 0; i < 7; i++) {
    var x = days[i];
    cols += '<div class="wv' + (x.k === k0 ? ' today' : x.k < k0 ? ' past' : '') + '" data-day="' + ymd(x.d) + '"><div class="wvd"><span>' + DAYS[x.d.getDay()] + '</span><b>' + x.d.getDate() + '</b>' + (x.f ? '<i class="wvw">' + Math.round(x.f.hi) + '° / ' + Math.round(x.f.lo) + '°</i>' : '') + (hasHol ? '<div class="wvh">' + (x.hol ? esc(x.hol) : '') + '</div>' : '') + '</div>';
    if (hasAd) cols += '<div class="wadc">' + x.ad.map(function (e) { return chip(e, true, true); }).join('') + '</div>';
    cols += '<div class="wtl">' + weekBlks(x.tm) + '</div></div>';
  }
  var rng = MONTHS[a.getMonth()].slice(0, 3) + ' ' + a.getDate() + ' – ' + (z.getMonth() !== a.getMonth() ? MONTHS[z.getMonth()].slice(0, 3) + ' ' : '') + z.getDate();
  var th = barTheme(S.weekOff === 0 ? now : a), hdr = '<div class="calhd' + th.c + '"' + th.s + '>' + titleHtml(a, 'h2') + '<span class="wvt">' + rng + '</span>' + th.a + LEGEND + '<div class="torn"></div></div>';
  var reset = S.weekOff ? '<span class="nb mxreset" data-act="wk:0">This week</span>' : '';
  return maxp('Calendar', '<div class="bigcal">' + hdr + '<div class="bcb">' + edgeNav('wk', 'Previous week', 'Next week') + calNote(all.length, 'this week') + '<div class="wkv">' + gut + cols + '</div></div></div>', segc(['Month', 'Week', 'Day'], 'Week', 'cal'), reset);
}
// weather view (the weather tile): now + the coming days, or a plain empty state
export function maxWeather(now) {
  var tab = S.wxTab === 'radar' ? 'Radar' : 'Forecast', seg = segc(['Forecast', 'Radar'], tab, 'wx');
  if (tab === 'Radar') return maxp('Weather', radarPane(), seg);
  var w = wxData(), k = dkey(now);
  if (!w) return maxp('Weather', '<div class="wxv0">' + ic(ki('sun', 64), '#fff4cc', 64) + '<p>No forecast yet</p><p class="sm">It shows here once the frame has loaded the weather for ' + place() + '.</p></div>', seg);
  var old = S.feed && w === S.feed.weather ? oldData(S.feed, 'weather', now) : 0;
  var t = dailyOf(w, now), days = w.daily.filter(function (x) { return x.date >= k; }).slice(0, 7).map(function (x) {
    var p = x.date.split('-'), d = new Date(+p[0], p[1] - 1, +p[2]);
    return '<div class="wxd' + (x.date === k ? ' today' : '') + '"><div class="wvd"><span>' + (x.date === k ? 'Today' : DAYS[d.getDay()]) + '</span></div>' + wxArt(x.code, false, 56) + '<div class="wxh">' + Math.round(x.hi) + '°</div><div class="wxl">' + Math.round(x.lo) + '°</div><div class="wxp">' + (x.pop ? Math.round(x.pop) + '% rain' : '&nbsp;') + '</div></div>';
  }).join(''), stale = '', staleDays = !days && w.daily.length;
  if (staleDays) { // feed is old: every daily entry predates today, so show the last up to 7 days it has and say through when
    var tail = w.daily.slice(-7);
    days = tail.map(function (x) {
      var p = x.date.split('-'), d = new Date(+p[0], p[1] - 1, +p[2]);
      return '<div class="wxd stale"><div class="wvd"><span>' + DAYS[d.getDay()] + '</span></div>' + wxArt(x.code, false, 56) + '<div class="wxh">' + Math.round(x.hi) + '°</div><div class="wxl">' + Math.round(x.lo) + '°</div><div class="wxp">' + (x.pop ? Math.round(x.pop) + '% rain' : '&nbsp;') + '</div></div>';
    }).join('');
    var lp = tail[tail.length - 1].date.split('-'), ld = new Date(+lp[0], lp[1] - 1, +lp[2]);
    stale = '<div class="wxna">Last forecast through ' + MONTHS[ld.getMonth()].slice(0, 3) + ' ' + ld.getDate() + '</div>';
  }
  // 11/9: the home weather card opens this; now + sunrise/sunset, today's hours, the 7 days (the old strip's data). Radar tab unchanged.
  var sc = wxScene(w, now), rise = wxSunrise(w, now), set = wxSunset(w, now), hrs = hoursToday(w, now).map(function (x) {
    var d = new Date(x.at); return '<div class="wxhr"><span>' + ((d.getHours() % 12) || 12) + (d.getHours() < 12 ? 'a' : 'p') + '</span>' + wxArt(x.code, wxNight(w, d), 40) + '<b>' + Math.round(x.temp) + '°</b>' + (x.pop >= 20 ? '<i>' + Math.round(x.pop) + '%</i>' : '<i>&nbsp;</i>') + '</div>';
  }).join('');
  return maxp('Weather', '<div class="wxv"><div class="wxtop wsky wx-' + sc.sky + '">' + (sc.night ? STARS : '') + '<div class="wxn">' + wxArt(w.cur.code, sc.night, 104) + '<div><div class="wxbig">' + Math.round(w.cur.temp) + '°</div><div class="wxs">' + wxText(w.cur.code) + '</div><div class="wxs sm">' + place() + (t ? ' · H ' + Math.round(t.hi) + '° L ' + Math.round(t.lo) + '°' : '') + oldPill(old, now) + '</div></div></div>' +
    '<div class="wxsun">' + (rise ? '<div><span>Sunrise</span><b>' + rise + '</b></div>' : '') + (set ? '<div><span>Sunset</span><b>' + set + '</b></div>' : '') + '</div></div>' +
    (hrs ? '<div class="wxhrs">' + hrs + '</div>' : '') + '<div class="wxds">' + days + '</div>' + stale + '</div>', seg);
}
// holiday + countdown tiles: every upcoming countdown and the next holidays, as picture cards (was the legacy #app/today)
function cdCard(t, d, n, img, icon) {
  return '<div class="cdc">' + (img ? '<div class="cdci" style="background-image:url(\'' + img + '\')"></div>' : '<div class="cdci cdc0">' + icon + '</div>') +
    '<div class="cdct">' + esc(t) + '</div><div class="cdcd">' + mdy(d) + '</div><div class="cdcn">' + (n === 0 ? 'Today' : n + ' <small>day' + (n === 1 ? '' : 's') + '</small>') + '</div></div>';
}
export function maxCountdowns(now) {
  var t0 = day0(now), hs = [], h = nextHoliday(now);
  while (h && hs.length < 4) { hs.push(h); h = nextHoliday(addDays(new Date(h.date.y, h.date.m - 1, h.date.d), 1)); }
  var cs = countdownList(S.feed && S.feed.countdowns, getAll(now), now).slice(0, 8);
  var cards = cs.map(function (c) { return cdCard(c.title, addDays(t0, c.days), c.days, c.image, ic(ki('heart', 56), '#ff2d55', 56)); }).join('');
  var hol = hs.map(function (x) { var d = new Date(x.date.y, x.date.m - 1, x.date.d); return cdCard(x.name, d, Math.round((d - t0) / 864e5), x.image, ''); }).join(''); // days from today, not from the chained lookup
  return maxp('Countdowns', '<div class="cdv"><div class="cdg">Countdowns</div>' + (cards ? '<div class="cdgrid">' + cards + '</div>' : '<div class="cdnone">No countdowns yet · add one in Frame Home</div>') +
    '<div class="cdg">Holidays</div><div class="cdgrid">' + hol + '</div></div>');
}
// Settings: two groups in the header (Look | Status). Rows stay above the dock.
function t12(x) { var h = +x.slice(0, 2), m = x.slice(3); return (h % 12 || 12) + (m === '00' ? '' : ':' + m) + ' ' + (h < 12 ? 'AM' : 'PM'); }
function tick() { return '<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true" class="wifitk"><path d="M2.5 8.5l3.5 3.5 7.5-8" stroke="currentColor" stroke-width="2.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>'; }
function feedWhen(t, now) {
  if (!t) return '';
  var d = new Date(t), c = now;
  if (d.toDateString() === c.toDateString()) return 'Today, ' + ((d.getHours() % 12) || 12) + ':' + ('0' + d.getMinutes()).slice(-2) + (d.getHours() < 12 ? ' AM' : ' PM');
  return MONTHS[d.getMonth()].slice(0, 3) + ' ' + d.getDate();
}
export function maxSettings(now) {
  function row(l, v, act) { return '<div class="row"' + (act ? ' data-act="' + act + '" role="button"' : '') + '>' + l + '<span class="v">' + (v || '') + '</span>' + (act ? '<span class="ch">&#8250;</span>' : '') + '</div>'; }
  function sl(l, v, p, key, lo, hi) { return '<div class="row slrow">' + l + '<span class="v">' + v + '</span><div class="slw"><span class="lo">' + lo + '</span>' + isl(p, key) + '<span class="hi">' + hi + '</span></div></div>'; }
  var s = fsGet(), a = s.alerts || {}, w = wifiNow(), b = boostPct(), pref = getPref(), hs = {}, tab = S.setTab === 'status' ? 'status' : 'look';
  healthRows(now).forEach(function (r) { hs[r[0]] = '<span class="hst' + (r[2] ? ' bad' : '') + '"><span class="hdot' + (r[2] ? ' warn' : '') + '"><i></i></span>' + esc(r[1]) + '</span>'; });
  var ltOn = !!(config.lightning && config.lightning.apiUrl), man = manualLevel(), slp = config.sleep || {};
  var ad = autoDimOn();
  var look = row('Theme', segc(['Auto', 'Light', 'Dark'], pref.charAt(0).toUpperCase() + pref.slice(1), 'theme')) +
    '<div class="row has-sub">Layout<span class="v">' + segc(['Wide', 'Split'], layout() === 'b' ? 'Split' : 'Wide', 'layout') + '</span><span class="sub">Wide = full calendar. Split = calendar plus side tiles.</span></div>' +
    sl('Brightness', Math.round(man * 100) + '%', Math.round((man - 0.3) / 0.7 * 100), 'bright', 'Dim', 'Bright') +
    '<div class="row" data-act="autodim" role="switch" aria-checked="' + ad + '">Auto-dim<span class="v">' + (b ? '<span class="boost">+' + b + '%</span>' : '') + tog(ad) + '</span></div>' +
    (inSeason(now) ? '<div class="row" data-act="snow" role="switch" aria-checked="' + snowPref() + '">Snow<span class="v">' + tog(snowPref()) + '</span></div>' : '') +
    row('Screen off', (slp.start && slp.end) ? t12(slp.start) + ' – ' + t12(slp.end) : '') +
    row('Night dim', 'After sunset');
  var n = PH.widgetList().length, name = s.albumName, sub = name ? esc(name) + ' · ' + n + (n === 1 ? ' photo' : ' photos') : (n ? 'Shared album · ' + n + (n === 1 ? ' photo' : ' photos') : 'No photos yet');
  var fh = hs['Frame Home'] || '', when = S.feed && S.feed.now ? feedWhen(S.feed.now, now) : '';
  if (when && fh && fh.indexOf(when) < 0) fh += '<span class="fhwhen"> · ' + when + '</span>';
  var lt = 'Lightning', ltv = ltOn ? ('On · ' + (a.lightningMi || (config.lightning && config.lightning.thresholdMiles) || 10) + ' mi') : 'Off';
  var status = '<div class="row has-sub" data-act="photo" role="switch" aria-checked="' + PH.isEnabled() + '">Photo of the day<span class="v">' + tog(PH.isEnabled()) + '</span><span class="sub">' + sub + '</span></div>' +
    row('Sounds', 'Muted · keyboard clicks only') +
    row('Wi-Fi', w.connected ? tick() + esc(w.ssid || 'Connected') : '<span class="off">Not connected</span>', 'wifi') +
    row('Frame Home', fh) +
    row('Calendar', hs.Calendar) +
    row('Weather', (place() ? place() + ' · ' : '') + (hs.Weather || '')) +
    row(lt, ltv) +
    row('Restart dashboard', '', 'reload') +
    '<div class="stver">v11 · ' + (typeof __BUILD__ !== 'undefined' ? __BUILD__ : 'dev') + '</div>';
  var panes = '<div class="spn' + (tab === 'look' ? ' on' : '') + '" data-tab="look"><div class="grp look">' + look + '</div></div>' +
    '<div class="spn' + (tab === 'status' ? ' on' : '') + '" data-tab="status"><div class="grp status">' + status + '</div></div>';
  return maxp('Settings', '<div class="stg">' + panes + '</div>', segc(['Look', 'Status'], tab === 'status' ? 'Status' : 'Look', 'stab'));
}
// front door, big: a fresh snapshot every 3 s while open (dash.js); "Tap to go live" swaps in the MJPEG stream for 60 s
export function maxDoor(now) {
  var d = S.door;
  if (!d) return maxp('Front door', '<div class="dmax"><div class="door0 big">' + ic(CAM, '#8e8e93', 72) + '<b>No camera yet</b></div></div>');
  return maxp('Front door', '<div class="dmax"><div class="dmimg"' + (d.ha ? ' data-act="live" role="button" aria-label="Go live"' : '') + '>' + (d.url ? '<img id="doormax" src="' + d.url + '" alt="Front door camera">' : '') + '</div>' +
    '<div class="dmbar"><span id="doormcap">' + doorCap(d, now) + '</span>' + (d.live ? '<span class="dlive" data-act="live" id="dlive">' + ki('play', 16, 'liveic') + ' Tap to go live</span>' : '') + '</div></div>'); // live:false -> no button
}
