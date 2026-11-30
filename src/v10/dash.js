// v10 dashboard core (iOS 6 look, approved v3 mockups): the 1024x640 stage scaled to the screen, the home page (the only page;
// no page 2/3, Alex 11/9), the render scheduler, routing + the maximized-view shell, the lightning alert card, Frame Home data
// (lane A today.json, lane B door camera). The max views are a lazy chunk (more.js); legacy v9 app screens another (apps-chunk.js).
// ES5-style source, Chrome 106 target build (Android WebView 106 on a weak CPU/GPU): motion is transform/opacity only, nothing re-renders mid-gesture.
import config from '../config.js';
import { DEMO, HOOKS, clockNow } from '../lib/demo.js';
import { nextHoliday } from '../lib/holidays.js';
import { getAll } from '../lib/countdowns.js';
import { syncData } from '../lib/data-bridge.js';
import { onRetry, onOfflineChange, cacheGet, cachePut, setDataAsOf, isOffline, offlineLine, asOf } from '../lib/offline.js';
import * as N from '../lib/notes.js';
import * as PH from '../lib/photo.js';
import { setPref, onTheme } from '../lib/theme.js';
import { onWifi } from '../lib/wifi.js';
import { wakeScreen } from '../lib/wake.js';
import { titleText, demoInfo } from '../lib/lightning.js';
import { nearestMiles, nearbyDots, ltStep, ltBadge, LT_FEED, LT_POLL_MS } from '../lib/ltnear.js';
import { showRadar, closeRadar } from '../components/LightningRadar.js';
import { openUrl } from '../lib/settings.js';
import { compass, nearest, agoText, esc, MONTHS, SNAP_EASE } from './model.js';
import { parseToday, changed, countdownList, oldData, notesOf, liveNotes, oldestShown } from './feed.js';
import { URL as HF_URL, start as hfStart } from '../lib/hellofresh.js';
import { fillGrocery } from './grocery.js';
import { liveOn, hasCamera, setCamera, doorSnap, doorQ, doorInfo, liveUrl, liveToday, watchEvents, bellStream, bellSnap, bellStatus, camList, camSnap, camWake, thumbUrl, tileThumbMax, packagesLive } from './live.js';
import * as Pkg from '../lib/packages.js';
import { isRing, isMotion, popDoor, doorEvent, snapGap, snapView, viewer, popup, POP_MAX } from './doorbell.js';
import { S, W, H, M, G, BOT, DAYS, DAYL, tile, hd, ic, addDays, day0, mdy, hm, wxData, dkey, titleHtml, LEGEND, monthGrid, oldPill, calOld, homeTiles, photosTile, wxIc, DCAM, DOCK_Y, MAXH, homeWeek, weatherCard, camSq, camSet, doorSqCap, setLayout, tog } from './ui.js';
import { pincher } from './pinch.js';
import { watchSpans } from './spbar.js';
import { barTheme, dockTheme } from './season.js';
import { snowPref, setSnow } from './snow.js';
import { zoomer } from './zoom.js';
import * as I from './icons.js';
import { ki } from './kubai.js';
import { playChime, unlockAudio, prepAudio, watchMedia } from './chime.js';
import { plan, BANNER_MS } from './events.js';
import { quietNow, setChimeVolume } from '../lib/frame-settings.js';
import { store, save } from '../lib/util.js';
import { noteKey, localDay, clampPos, snapClear, loveRow, loveChip, loadSpot, putPlace, pickRow, overlap, PLACE_KEY, moreLabel, pileSpot } from './noteplace.js';
import { setManualLevel } from '../lib/ambient.js';

var $ = function (id) { return document.getElementById(id); };
var raf = window.requestAnimationFrame.bind(window);
var route = 'today', lastPage = '#today', scale = 1.25, offX = 0, offY = 0, cleanup = null, alertInfo = null, origin = null;
function isMax(r) { return !!r && r !== 'today'; }
var MAXK = { calendar: 1, 'calendar/day': 1, 'calendar/week': 1, weather: 1, countdowns: 1, settings: 1, door: 1, grocery: 1 };
// the app routes that still open a real screen (the rest of #app/* is dead and goes Home)
var APPS_OK = { meals: 1, checklist: 1, packages: 1, us: 1, photo: 1, recipes: 1 };
function knownMax(r) { return !!MAXK[r] || (/^app\//.test(r) && APPS_OK[(r.slice(4).split('/')[0])]); }

// ---------- page 1 ----------
// h: the month grid height (page 1)
// month or week (header tap / pinch; remembered), the Month/Week toggle and the B/E legend in the bar. h: the body height
var calMode = store('homeCal', 'month') === 'week' ? 'week' : 'month', hwkAt = null; // hwkAt: week start picked by a pinch, else this week
function calTile(now, tag, h) {
  var wk = calMode === 'week', a = hwkAt || addDays(day0(now), -now.getDay()), z = addDays(a, 6);
  var rng = wk ? '<span class="cvr">' + MONTHS[a.getMonth()].slice(0, 3) + ' ' + a.getDate() + ' – ' + (z.getMonth() !== a.getMonth() ? MONTHS[z.getMonth()].slice(0, 3) + ' ' : '') + z.getDate() + '</span>' : '';
  var th = barTheme(now); // current holiday window (season.js), none -> the plain pastel bar
  return '<div class="calhd' + th.c + '"' + th.s + ' data-act="calv" role="button" aria-label="Switch to ' + (wk ? 'month' : 'week') + ' view">' + titleHtml(wk ? a : now, tag) + rng + oldPill(calOld(now)) + th.a +
    '<span class="cvt"><span' + (wk ? '' : ' class="on"') + '>Month</span><span' + (wk ? ' class="on"' : '') + '>Week</span></span>' +
    LEGEND.replace('class="legend"', 'class="legend" data-act="legend"') + '<div class="torn"></div></div><div class="calbody' + (wk ? ' wkb' : '') + '">' +
    (wk ? homeWeek(a, now, h + 18) : monthGrid(now.getFullYear(), now.getMonth(), false, now, h)) + '</div>';
}
function setCal(m, at) { hwkAt = m === 'week' ? at || null : null; if (m === calMode && !at) return; calMode = m; save('homeCal', m); inval([0]); schedule(0); }
// the app dock (the photo's left rail, now on the bottom edge): the clock at its left end, the small Settings gear at its right end
// Home is the one home page (route #today, never shown); the Coming-soon smart-home app left the dock (Alex 11/9), and Recipes (Alex 11/10;
// its #app/recipes route stays). Always visible, never covered. The month's theme (season.js dockTheme) colours it and adds its light string.
var DOCK = [['today', 'home', 'Home'], ['calendar', 'calendar', 'Calendar'], ['app/meals', 'utensils', 'Meals'], ['app/checklist', 'list-checks', 'Lists'], ['app/packages', 'mailbox', 'Mail'],
  ['weather', 'cloud-sun', 'Weather'], ['app/us', 'heart', 'Us'], ['app/photo', 'camera', 'Photos']];
function dockHit(r, id) { r = r || 'today'; return (/^calendar/.test(r) ? 'calendar' : r) === id; }
function dockOn(r) { var b = document.querySelectorAll('#stage .dkb, #stage .dkg'), g = '#' + (/^calendar/.test(r || 'today') ? 'calendar' : (r || 'today')); for (var i = 0; i < b.length; i++) b[i].classList.toggle('on', b[i].getAttribute('data-go') === g); }
function dock(th) { // clock (time · short date, the lightning badge and an offline mark when on) | apps | Settings (theme lives there)
  var off = isOffline();
  return (th ? th.a : '') + '<div class="dkc"><div class="dkr"><div id="clock"><span id="clh"></span><span id="clm"></span><span class="ap" id="clap"></span></div>' +
    ltBadge(S.lt) + (off ? '<span class="dko" title="' + esc(offlineLine(asOf())) + '">Offline</span>' : '') + '</div><div class="dkd"><span id="cldw"></span> <span id="cldm"></span> <span id="cldn"></span></div></div>' +
    '<div class="dka">' + DOCK.map(function (a) {
      var badge = a[0] === 'app/packages' ? mailBadgeHtml() : '';
      return '<button type="button" class="dkb' + (dockHit(route, a[0]) ? ' on' : '') + '" data-go="#' + a[0] + '"><span>' + ki(a[1], 28) + badge + '</span>' + a[2] + '</button>';
    }).join('') + '</div>' +
    '<button type="button" class="dkg' + (dockHit(route, 'settings') ? ' on' : '') + '" data-go="#settings" aria-label="Settings">' + ki('settings', 28) + '</button>';
}
function mailBadgeHtml() {
  var lab = Pkg.mailBadge(Pkg.getMail(), clockNow());
  return lab ? '<i class="dkbadge" aria-label="' + lab + ' mail">' + lab + '</i>' : '';
}
function paintMailBadge() {
  var btn = document.querySelector('#stage .dkb[data-go="#app/packages"]'), lab, el, sp;
  if (!btn) return;
  lab = Pkg.mailBadge(Pkg.getMail(), clockNow());
  el = btn.querySelector('.dkbadge');
  if (!lab) { if (el && el.parentNode) el.parentNode.removeChild(el); return; }
  if (!el) {
    sp = btn.querySelector('span');
    if (!sp) return;
    el = document.createElement('i');
    el.className = 'dkbadge';
    sp.appendChild(el);
  }
  el.textContent = lab;
  el.setAttribute('aria-label', lab + ' mail');
}
function daysTxt(n) { return n === 0 ? 'Today' : '<span>' + n + '</span> day' + (n === 1 ? '' : 's'); }
function holidayTile(now) {
  var h = nextHoliday(now); if (!h) return '';
    return '<div class="hol" style="background-image:url(' + h.image + ')"></div><div class="holfade"></div><div class="holtx' + (h.key === 'halloween' ? ' hw' : '') + '"><div class="hdw">' + esc(h.name) + '</div><div class="hn">' + daysTxt(h.days) + '</div>' +
    '</div>'; // name + days only; dates and the next holiday are in the Countdowns view
}
function countdownTile(now) {
  var f = S.feed && S.feed.countdowns, c = countdownList(f, getAll(now), now)[0] || null;
  if (!c) return hd('Countdown') + '<div class="cd1">' + ic(ki('star', 56), '#8e8e93', 56) + '<div class="cdx"><div class="cdl">No countdowns yet</div></div></div>';
  var n = c.days === 0 ? 'Today' : c.days + ' <small>day' + (c.days === 1 ? '' : 's') + '</small>';
  // the event's own picture (Frame Home countdown `image`, same as bundle-8), else a heart
  return hd('Countdown') + '<div class="cd1 stack">' + (c.image ? '<div class="cdimg" style="background-image:url(\'' + c.image + '\')"></div>' : ic(ki('heart', 56), '#ff2d55', 56)) +
    '<div class="cdx"><div class="cdn">' + n + '</div><div class="cdl">' + esc(c.title) + '</div></div></div>'; // one key thing; the date is in the Countdowns view
}
var laneOn = false; // no love-note lane any more: today's notes stick to the photo square (Alex 11/9, 4:47 PM)
function page1(now, tag) {
  var t = homeTiles(), c = t[0], k = t[1], h = t[2], p = t[3], q = t[4], dk = t[5], wx = wxData(), dth = dockTheme(now);
  // no top bar: the clock, lightning badge and offline mark sit in the dock; the countdown tile is hidden for now (its code and
  // data stay). Right column (Alex 11/9, 4:46 PM): four equal squares
  return tile(c.x, c.y, c.w, c.h, calTile(now, tag, c.h - (calMode === 'week' ? 60 : 80)), 'cal' + (calMode === 'week' ? ' cwk' : '') + barTheme(now).c, '#calendar' + (calMode === 'week' ? '/week' : '')) +
    tile(k.x, k.y, k.w, k.h, weatherCard(wx, now, S.lt) + (wx && S.feed && wx === S.feed.weather ? oldPill(oldData(S.feed, 'weather', now)) : ''), 'sq wxsq nopad', '#weather') +
    tile(h.x, h.y, h.w, h.h, holidayTile(now), 'sq holt nopad', '#countdowns') +
    tile(p.x, p.y, p.w, p.h, photosTile(now, true), 'sq phst nopad', '#app/photo') +
    tile(q.x, q.y, q.w, q.h, camSq(S.cams, S.camI, S.camSnap, S.door, now, S.camNet), 'sq doorsq nopad') +
    tile(dk.x, dk.y, dk.w, dk.h, dock(dth), 'dk nopad' + dth.c, '', dth.s);
}

// ---------- lazy chunks ----------
var more = null, moreP = null, appsMod = null, appsP = null;
function loadMore() { if (!moreP) moreP = import('./more.js').then(function (m) { more = m; inval([], true); return m; }); return moreP; }
function loadApps() { if (!appsP) appsP = import('./apps-chunk.js').then(function (m) { appsMod = m; return m; }); return appsP; }
// fallback paths: weather while today.json has no weather; the calendar (frame ICS bridge) while today.json does not cover a view
var needing = {};
S.need = function (what) {
  if (needing[what]) return; needing[what] = 1;
  if (what === 'wx') import('../lib/weather.js').then(function (m) {
    S.wx = m; m.onWeather(function () { if (!(S.feed && S.feed.weather)) inval([0]); }); m.refresh();
    setInterval(m.refresh, 30 * 60e3); onRetry(m.refresh);
  });
  if (what === 'cal') import('./cal-chunk.js').then(function (m) {
    S.cal = m; function ld() { m.loadAll().then(function (r) { if (S.calRes && r.every(function (x, i) { return x.same && S.calRes[i].parsed === x.parsed; })) return; S.calRes = r; inval([0], true); }); } // unchanged feed: no re-render
    ld(); setInterval(ld, 15 * 60e3); onRetry(ld); inval([0], true);
  });
};

// ---------- render scheduler ----------
// the home page renders when dirty; never while a finger is down or a transition runs (busy)
var dirty = [true], maxDirty = false, busy = 0, flushT = 0;
function inval(pages, mx) { for (var i = 0; i < pages.length; i++) dirty[pages[i]] = true; if (mx) { maxDirty = true; preKey = ''; } schedule(150); }
function schedule(ms) { if (!flushT) flushT = setTimeout(flush, ms); }
function renderPage(now) { // the home page; under a max view it is aria-hidden instead of an h1/h2 swap
  var el = $('pages').children[0], c = $('clock'); el.innerHTML = page1(now, 'h1'); var n = $('clock'); if (c && n !== c) { n.parentNode.replaceChild(c, n); } clock(true); thumbPhoto(el); // settings.js holds #clock
  dirty[0] = false; syncLove();
}
// Photo-of-the-day is often full-res into a 275px tile: decode once at TILE_MAX and swap (http src kept; blob revoked on next swap)
var photoThumb = { src: '', url: '' };
function thumbPhoto(root) {
  var img = root && root.querySelector && root.querySelector('.phst img.pcov');
  if (!img || !img.src || img.getAttribute('data-thumb') === '1') return;
  var src = img.getAttribute('src');
  if (photoThumb.src === src && photoThumb.url) { img.src = photoThumb.url; img.setAttribute('data-thumb', '1'); return; }
  img.setAttribute('data-thumb', '1');
  fetch(src, { cache: 'force-cache' }).then(function (r) { return r.ok ? r.blob() : Promise.reject(); }).then(function (b) { return thumbUrl(b, tileThumbMax()); }).then(function (u) {
    if (photoThumb.url && photoThumb.url.indexOf('blob:') === 0) try { URL.revokeObjectURL(photoThumb.url); } catch (e) {}
    photoThumb = { src: src, url: u }; if (img.getAttribute('src') === src || img.getAttribute('data-thumb') === '1') img.src = u;
  }, function () {});
}
// Grocery titles are raw. The shell is empty markup; the words go on with textContent, never into the HTML string.
function paintGroc(root) {
  if (!root || !root.querySelectorAll) return;
  var nodes = root.querySelectorAll('[data-groc]'), g = S.feed && S.feed.grocery, now = clockNow(), i, full, h;
  for (i = 0; i < nodes.length; i++) {
    full = nodes[i].getAttribute('data-groc') === 'full';
    fillGrocery(nodes[i], g, now, full);
    if (full) { h = root.querySelector('.mxt'); if (h) h.textContent = g && g.title ? g.title : 'Groceries'; }
  }
}
function flush() {
  flushT = 0; if (busy) return; // settle() reschedules
  var now = clockNow();
  if (maxDirty && isMax(route)) { renderMax(now); maxDirty = false; }
  if (dirty[0]) renderPage(now);
  if (more && !isMax(route) && preKey !== preNow(now)) { if (Date.now() - settledAt < 1500) schedule(1500); else prebuild(now); }
}
var settledAt = 0, settleT = 0;
function settle() { busy = Math.max(0, busy - 1); settledAt = Date.now(); if (!busy) { clearTimeout(settleT); settleT = setTimeout(function () { if (!busy) { doorKick(); syncLove(); schedule(0); } }, 350); } }
// the flip clock: built once, only its text changes (and only when it differs)
var clk = {};
function txt(id, v) { if (clk[id] !== v || clk.force) { var e = $(id); if (e) e.textContent = v; clk[id] = v; } }
function clock(force) {
  var d = clockNow(), h = d.getHours(), m = d.getMinutes(); clk.force = force;
  txt('clh', String(h % 12 || 12)); txt('clm', (m < 10 ? '0' : '') + m); txt('clap', h < 12 ? 'AM' : 'PM');
  txt('cldw', DAYS[d.getDay()]); txt('cldn', String(d.getDate())); txt('cldm', MONTHS[d.getMonth()].slice(0, 3)); clk.force = false;
}
var lastMin = -1, lastHr = -1, lastDay = '';
var tickN = 0;
function tick() {
  var d = clockNow(), k = d.getHours() * 60 + d.getMinutes(), dk = dkey(d);
  clock(false);
  tickN++;
  if (tickN % 15 === 0) { if (!doorT) doorKick(); calKick(); } // coalesce the old 15 s wake interval
  if (tickN % 30 === 0) expireNotes();
  if (k === lastMin) return;
  if (lastMin >= 0) {
    if (dk !== lastDay) inval([0], true);                        // midnight: every date
    else if (d.getHours() !== lastHr) inval([0]);                 // the weather tile's hour strip
    if (route === 'calendar/day') { maxDirty = true; schedule(150); } // the "now" line
    healthCheck();
  }
  lastMin = k; lastHr = d.getHours(); lastDay = dk; syncLove();
}

// ---------- max views: open from the tapped tile (FLIP, transform + opacity), close with a short fade ----------
function maxHtml(now, r) {
  if (r === 'calendar') return more.maxMonth(now);
  if (r === 'calendar/day') return more.maxDay(now);
  if (r === 'calendar/week') return more.maxWeek(now);
  if (r === 'weather') return more.maxWeather(now);
  if (r === 'countdowns') return more.maxCountdowns(now);
  if (r === 'settings') return more.maxSettings(now);
  if (r === 'door') return more.maxDoor(now);
  if (r === 'grocery') return more.groceryMaxShell();
  return '';
}
function appFor(r) { var id = r.split('/')[1]; return appsMod ? appsMod.getApps().filter(function (a) { return a.id === id; })[0] || null : null; }
function panelHtml(now, r) {
  if (/^app\//.test(r)) { var app = appFor(r), add = r === 'app/packages' ? '<button type="button" class="dbtn mxadd" id="pkg-add">+ Add</button>' : ''; return '<div class="maxp"><div class="mxh"><div class="bbk" data-act="back" role="button" aria-label="Back to Home"><span class="bbtn">Home</span></div><h1 class="mxt">' + esc(app ? app.name : '') + '</h1>' + add + '</div><div class="mxb"></div></div>'; }
  return maxHtml(now, r);
}
// lazy: the panel goes in with its header and an empty body; the body markup is returned for after the open animation
var MXB = '<div class="mxb">';
function renderMax(now, lazy, r) {
  var mx = $('max'), h = panelHtml(now, r || route), i = lazy ? h.indexOf(MXB) : -1, body = '';
  if (i >= 0) { i += MXB.length; body = h.slice(i, h.length - 12); h = h.slice(0, i) + '</div></div>'; } // maxp() ends '</div></div>'
  mx.className = ''; live(mx); mx.innerHTML = '<div class="dim" data-act="back"></div>' + h; mx.style.display = ''; if (!lazy) paintGroc(mx); syncLove(); return body;
}
// the week view (the calendar tile, the most-opened view) is pre-built while idle: laid out but hidden (#max.pre), so its
// open is transform/opacity only. Any data/theme change (inval(.., true)) or a new day/month offset rebuilds it.
var preKey = '';
function preNow(now) { return S.weekOff + '|' + dkey(now) + '|' + document.body.className; }
function live(el) { el.removeAttribute('aria-hidden'); el.removeAttribute('inert'); }
function prebuild(now) { S.weekOff = 0; renderMax(now, false, 'calendar/week'); var px = $('max'); px.className = 'pre'; px.setAttribute('aria-hidden', 'true'); px.setAttribute('inert', ''); /* off-stage: out of the a11y tree and tab order */ preKey = preNow(now); maxDirty = false; }
function anim(el, css, ms, done) {
  var fin = false, t;
  function end() { if (fin) return; fin = true; clearTimeout(t); el.removeEventListener('transitionend', te); done(); }
  function te(e) { if (e.target === el) end(); }
  el.addEventListener('transitionend', te); t = setTimeout(end, ms + 120);
  for (var k in css) el.style[k] = css[k];
}
function openMax() {
  var now = clockNow(), mx = $('max'), body = '';
  if (route === 'calendar/week' && preKey && preKey === preNow(now)) { mx.className = ''; live(mx); } // reuse the pre-built week view
  else body = route === 'door' ? renderMax(now) : renderMax(now, true); // door: small, and doorKick() wants its <img> now
  preKey = ''; maxDirty = false;
  var d = mx.firstChild, p = mx.lastChild, o = origin; origin = null;
  var s = o ? Math.max(o.w / 1000, o.h / MAXH) : 0.94, tx = o ? o.x + o.w / 2 - 512 : 0, ty = o ? o.y + o.h / 2 - 12 - MAXH / 2 : 0;
  p.style.transform = 'translate3d(' + tx + 'px,' + ty + 'px,0) scale(' + s + ')'; p.style.opacity = '0'; p.style.willChange = 'transform,opacity';
  d.style.opacity = '0'; d.style.willChange = 'opacity';
  busy++; $('pages').setAttribute('aria-hidden', 'true'); // the max view's h1 is the page's only visible heading
  raf(function () { raf(function () {
    d.style.transition = 'opacity 260ms linear'; d.style.opacity = '';
    anim(p, { transition: 'transform 300ms ' + SNAP_EASE + ',opacity 180ms linear', transform: 'none', opacity: '' }, 300, function () {
      p.style.transition = p.style.willChange = d.style.willChange = d.style.transition = ''; p.style.transform = '';
      if (body) { var b = p.querySelector('.mxb'); if (b) b.innerHTML = body; syncLove(); } // events exist now, so the note can miss them
      paintGroc(p); mountApp(); settle();
    });
  }); });
}
function closeMax(next) {
  $('pages').removeAttribute('aria-hidden'); unmountApp(); var mx = $('max'), d = mx.firstChild, p = mx.lastChild;
  if (!p || !p.style) { mx.innerHTML = ''; mx.style.display = 'none'; if (next) next(); return; }
  busy++; p.style.willChange = 'transform,opacity'; d.style.transition = 'opacity 200ms linear'; d.style.opacity = '0';
  anim(p, { transition: 'transform 220ms ease-in,opacity 200ms linear', transform: 'scale(.94)', opacity: '0' }, 220, function () {
    mx.innerHTML = ''; mx.style.display = 'none'; doorLive = false; settle(); if (next) next();
  });
}
function unmountApp() { if (cleanup) try { cleanup(); } catch (e) {} cleanup = null; var lg = $('lgapp'); if (lg.style.display !== 'none') { lg.innerHTML = ''; lg.style.display = 'none'; } }
function mountApp() {
  if (!/^app\//.test(route)) return; var app = appFor(route), lg = $('lgapp');
  if (!app) { location.hash = lastPage; return; }
  lg.style.display = ''; placeApp();
  cleanup = app.mount(lg, { config: config, args: route.split('/').slice(2) }) || null;
}
// legacy app screens render at native pixels inside the max panel's body area (not scaled with the stage)
function placeApp() { var lg = $('lgapp'), s = lg.style; s.left = Math.round(26 * scale + offX) + 'px'; s.top = Math.round(70 * scale + offY) + 'px'; s.width = Math.round(972 * scale) + 'px'; s.height = Math.round((MAXH - 70) * scale) + 'px'; }

// HelloFresh: the bridge starts the Android app when it is installed. Otherwise this panel shows the site,
// with Exit drawn by us, above the frame, so the page can never cover the way back.
function hideHf() { var p = document.getElementById('hf'); if (p) p.style.display = 'none'; }
function closeHf() { hideHf(); if ((location.hash || '') === '#hellofresh') location.hash = '#today'; }
function showHf() {
  var p = document.getElementById('hf');
  if (!p) {
    p = document.createElement('div'); p.id = 'hf';
    p.innerHTML = '<button type="button" class="hfhome" id="hfhome">Exit</button><iframe title="HelloFresh" src="' + HF_URL + '"></iframe>';
    document.body.appendChild(p);
    document.getElementById('hfhome').onclick = closeHf;
  }
  p.style.display = 'block';
}
var hfBusy = false;
function openHf() {
  var p = document.getElementById('hf');
  if (hfBusy || (p && p.style.display === 'block')) return;
  hfBusy = true;
  hfStart(function (url) { return fetch(url, { cache: 'no-store' }).then(function (r) { return r.text(); }); }).then(function (kind) {
    hfBusy = false;
    if ((location.hash || '') !== '#hellofresh') return;
    if (kind === 'app') { location.hash = '#today'; return; }
    showHf();
  });
}
function wireHf() {
  document.addEventListener('keydown', function (e) {
    if ((location.hash || '') !== '#hellofresh') return;
    if (e.keyCode === 4 || e.keyCode === 3) { e.preventDefault(); closeHf(); } // Android Back and Home
  }, false);
}
// ---------- routing ----------
function onRoute() {
  closeLove();
  var r = (location.hash || '#today').slice(1) || 'today';
  if (r === 'radar') { openRadar(); try { history.replaceState(null, '', lastPage); } catch (e) {} return; }
  if (r === 'hellofresh') { openHf(); return; }
  hideHf();
  if (isMax(r) && !knownMax(r)) { location.hash = '#today'; return; } // unknown hash or a dead app route: Today, never a blank scrim
  var was = route; dockOn(r); if (r === 'app/packages') { paintMailBadge(); } if (r === was && !isMax(r)) return;
  if (!isMax(r)) { route = r; if (isMax(was)) closeMax(); return; }
  var wait = [loadMore()]; if (/^app\//.test(r)) wait.push(loadApps());
  Promise.all(wait).then(function () {
    if ((location.hash || '').slice(1) !== r) return; // moved on while the chunk loaded
    if (r === 'calendar' && was !== 'calendar') S.monthOff = 0;
    if (r === 'calendar/week' && was !== r) S.weekOff = 0;
    if (r === 'calendar/day' && !/^calendar/.test(was)) S.dayAt = null; // the clock tile: today
    if (r === 'weather' && was !== 'weather') { if (!S.wxHold) S.wxTab = 'forecast'; S.wxHold = false; } // a normal open shows the forecast; the lightning auto-open sets wxHold so the radar tab stays
    route = r;
    if (/^app\//.test(r) && !appFor(r)) { location.hash = '#today'; return; }
    if (isMax(was) && $('max').innerHTML) { unmountApp(); renderMax(clockNow()); mountApp(); } // max -> max: no animation
    else openMax();
    doorKick();
  });
}
function fit() {
  var vw = window.innerWidth || 1280, vh = window.innerHeight || 800; scale = Math.min(vw / W, vh / H); offX = Math.round((vw - W * scale) / 2); offY = Math.round((vh - H * scale) / 2);
  $('stage').style.transform = 'translate(' + offX + 'px,' + offY + 'px) scale(' + scale + ')'; placeApp();
  document.documentElement.style.setProperty('--dockt', Math.round(offY + DOCK_Y * scale) + 'px'); // full-window layers (photos, door, cameras) end at the dock
}
var fitRaf = 0;
function refit() { if (fitRaf) return; fitRaf = raf(function () { fitRaf = 0; fit(); }); } // rotation / resize: once per frame
// M11: a tap on the segment already showing gets a pulse (and brings Month/Week/Day back to now); M14: rows say what happened
function pulse(el) { if (!el || !el.classList) return; el.classList.remove('tap'); void el.offsetWidth; el.classList.add('tap'); }
function note(el, txt, ms) { var v = el && el.querySelector && el.querySelector('.v'); if (!v) return; var was = v.innerHTML; v.textContent = txt; if (ms) setTimeout(function () { if (v.textContent === txt) v.innerHTML = was; }, ms); }
function act(a, el) {
  var p = a.split(':');
  if (p[0] === 'back') { location.hash = lastPage; return; }
  if (p[0] === 'calv') { if (!isMax(route)) setCal(calMode === 'week' ? 'month' : 'week'); return; } // the calendar bar: Month <-> Week in place
  if (p[0] === 'legend') return; // the A/S/A+S chips are a legend: a tap on them does nothing (not the toggle, not the full calendar)
  if (p[0] === 'mon' || p[0] === 'wk') { if (p[0] === 'mon') S.monthOff = p[1] === '0' ? 0 : S.monthOff + +p[1]; else S.weekOff = p[1] === '0' ? 0 : S.weekOff + +p[1]; renderMax(clockNow()); slideIn(+p[1]); return; }
  if (p[0] === 'cal') {
    var to = p[1] === 'month' ? 'calendar' : p[1] === 'day' ? 'calendar/day' : 'calendar/week';
    if (to === route) { var off = to === 'calendar' ? S.monthOff : to === 'calendar/week' ? S.weekOff : S.dayAt ? 1 : 0; S.monthOff = S.weekOff = 0; S.dayAt = null; if (off) { renderMax(clockNow()); slideIn(off > 0 ? -1 : 1); } else pulse(el); return; }
    if (p[1] === 'day') S.dayAt = null; location.hash = p[1] === 'month' ? 'calendar' : p[1] === 'day' ? 'calendar/day' : 'calendar/week'; return; }
  if (p[0] === 'wx') { var tab = p[1] === 'radar' ? 'radar' : 'forecast'; if ((S.wxTab || 'forecast') === tab) { pulse(el); return; } S.wxTab = tab; renderMax(clockNow()); return; }
  if (p[0] === 'theme') { if (el && el.parentNode) { var sb = el.parentNode.children; for (var i = 0; i < sb.length; i++) sb[i].className = sb[i] === el ? 'on' : ''; } pulse(el); setPref(p[1]); maxDirty = true; schedule(0); return; }
  if (p[0] === 'layout') { if (el && el.parentNode) { var lb = el.parentNode.children; for (var li = 0; li < lb.length; li++) lb[li].className = lb[li] === el ? 'on' : ''; } pulse(el); setLayout(p[1] === 'split' ? 'b' : 'a'); inval([0], true); return; } // Settings > Look > Layout: live, no reload
  if (p[0] === 'snow') { var on = !snowPref(); setSnow(on); if (el) { el.setAttribute('aria-checked', on); el.querySelector('.v').innerHTML = tog(on); } pulse(el); return; } // Settings > Look > Snow: live
  if (p[0] === 'autodim') { var ad = !autoDimOn(); setAutoDim(ad); if (el) { el.setAttribute('aria-checked', ad); el.querySelector('.v').innerHTML = tog(ad); } pulse(el); return; }
  if (p[0] === 'photo') { var po = !PH.isEnabled(); PH.setEnabled(po); if (el) { el.setAttribute('aria-checked', po); el.querySelector('.v').innerHTML = tog(po); } pulse(el); inval([0], true); return; }
  if (p[0] === 'stab') { S.setTab = p[1] === 'status' ? 'status' : 'look'; renderMax(clockNow()); return; } // Settings Look | Status
  if (p[0] === 'reload') { note(el, 'Restarting…'); setTimeout(function () { location.reload(); }, 150); return; }
  if (p[0] === 'wifi') { note(el, 'Opening Android Wi-Fi…'); fetch(openUrl('wifi'), { cache: 'no-store' }).then(function (r) { if (!r.ok) throw r; note(el, 'Opened on the frame', 4000); }).catch(function () { note(el, 'Couldn’t open · frame bridge offline', 6000); }); return; } // loopback bridge opens the Android Wi-Fi screen (same as the hidden menu)
  if (p[0] === 'radar') { openRadar(); return; }
  if (p[0] === 'live') { goLive(); return; }
  if (p[0] === 'camopen') { camOpen(); return; }
  if (p[0] === 'cam') { S.camI = +p[1] || 0; camAt = 0; inval([0]); camKick(); return; } // the dots: switch camera, pull it now
  if (p[0] === 'alert') { hideAlertCard(); if (alertApi) alertApi.dismiss(); }
  if (p[0] === 'evb') openBanner();
}
var clockDown = 0, swiped = false; // swiped: a month/week swipe eats the tap it leaves behind
function wire() {
  var st = $('stage');
  st.addEventListener('click', function (e) {
    unlockAudio();
    if (swiped) { swiped = false; return; }
    if (pinch.eatsTap()) return; // the tap a pinch leaves behind
    var el = e.target;
    while (el && el !== st) {
      var a = el.getAttribute && el.getAttribute('data-act'); if (a) { act(a, el); return; }
      var g = el.getAttribute && el.getAttribute('data-go');
      if (g) {
        if (el.className.indexOf('timet') >= 0 && Date.now() - clockDown > 700 && clockDown) return;
        if (!isMax(route) || (el.closest && el.closest('.dk'))) { bell.close(); camPopClose(); var s = el.style; origin = s.left ? { x: parseInt(s.left, 10), y: parseInt(s.top, 10), w: parseInt(s.width, 10), h: parseInt(s.height, 10) } : null; location.hash = g; }
        return;
      }
      var dd = el.getAttribute && el.getAttribute('data-day'); if (dd && !isMax(route) && el.closest && el.closest('.tile.cal')) { var q0 = dd.split('-'), ct = el.closest('.tile.cal').style; S.dayAt = new Date(+q0[0], q0[1] - 1, +q0[2]); origin = { x: parseInt(ct.left, 10), y: parseInt(ct.top, 10), w: parseInt(ct.width, 10), h: parseInt(ct.height, 10) }; location.hash = 'calendar/day'; return; } // home: a day opens its Day view
      if (dd && (route === 'calendar' || route === 'calendar/week')) { var q = dd.split('-'); S.dayAt = new Date(+q[0], q[1] - 1, +q[2]); location.hash = 'calendar/day'; return; }
      el = el.parentNode;
    }
  }, false);
  st.addEventListener('pointerdown', function (e) { clockDown = e.target.closest && e.target.closest('#clock') ? Date.now() : 0; }, false);
  wireMaxSwipe(); wireSliders(); wireLove(); wirePinch();
}
// pinch on the home calendar: in = month, out = week (the week under the fingers when they started on a day)
var pinch = pincher(function (dir, mid) {
  if (isMax(route)) return;
  if (dir === 'in') { setCal('month'); return; }
  var at = null, el = mid && document.elementFromPoint ? document.elementFromPoint(mid.x, mid.y) : null, c = el && el.closest ? el.closest('[data-day]') : null;
  if (c && calMode === 'month') { var q = c.getAttribute('data-day').split('-'), d = new Date(+q[0], q[1] - 1, +q[2]); at = addDays(d, -d.getDay()); }
  setCal('week', at);
});
function wirePinch() {
  var st = $('stage');
  function onCal(e) { return !isMax(route) && e.target && e.target.closest && e.target.closest('.tile.cal'); }
  st.addEventListener('touchstart', function (e) { if (onCal(e) && pinch.start(e.touches)) e.preventDefault(); }, { passive: false });
  st.addEventListener('touchmove', function (e) { if (e.touches.length >= 2 && pinch.move(e.touches)) e.preventDefault(); }, { passive: false }); // two fingers never zoom the page
  st.addEventListener('touchend', function (e) { pinch.end(e.touches); }, false);
  st.addEventListener('touchcancel', function (e) { pinch.end(e.touches); }, false);
}
// one handler for every settings slider (.isl[data-sl]). The tile slider stays display-only.
function wireSliders() {
  var mx = $('max'), sl = null;
  function at(e) { var t = e.target; while (t && t !== mx) { if (t.getAttribute && t.getAttribute('data-sl')) return t; t = t.parentNode; } return null; }
  function frac(e, el) {
    var r = el.getBoundingClientRect(), src = e.touches && e.touches[0] || e.changedTouches && e.changedTouches[0] || e, p = (src.clientX - r.left) / (r.width || 1);
    return p < 0 ? 0 : p > 1 ? 1 : p;
  }
  function paint(el, p) { var f = el.querySelector('.f'), k = el.querySelector('.k'); if (f) f.style.width = p * 100 + '%'; if (k) k.style.left = p * 100 + '%'; }
  mx.addEventListener('touchstart', function (e) {
    if (!isMax(route)) return; var el = at(e); if (!el) return; sl = el; paint(el, frac(e, el));
  }, false);
  mx.addEventListener('touchmove', function (e) {
    if (!sl || !isMax(route)) return; e.preventDefault(); paint(sl, frac(e, sl));
  }, { passive: false });
  mx.addEventListener('touchend', function (e) {
    if (!sl) return; var el = sl, p = frac(e, el), key = el.getAttribute('data-sl'); sl = null;
    if (!isMax(route)) return; paint(el, p);
    if (key === 'bright') setManualLevel(0.3 + 0.7 * p);
    else if (key === 'chime') { setChimeVolume(p); } // slider retired; frame is muted except keyboard clicks
    maxDirty = true; schedule(0);
  }, false);
  mx.addEventListener('touchcancel', function () { sl = null; }, false);
}
// month / week views: a horizontal swipe pages back / forward; the new body slides in (transform + opacity only)
function slideIn(dir) {
  var b = $('max').querySelector('.bcb'); if (!b || !dir) return;
  b.style.transform = 'translate3d(' + dir * 60 + 'px,0,0)'; b.style.opacity = '0';
  raf(function () { raf(function () { anim(b, { transition: 'transform 220ms ' + SNAP_EASE + ',opacity 180ms linear', transform: '', opacity: '' }, 220, function () { b.style.transition = ''; }); }); });
}
function wireMaxSwipe() {
  var mx = $('max'), s0 = null;
  mx.addEventListener('touchstart', function (e) { var t = e.touches[0]; s0 = (route === 'calendar' || route === 'calendar/week') && e.touches.length === 1 ? { x: t.clientX, y: t.clientY } : null; }, { passive: true });
  mx.addEventListener('touchend', function (e) {
    if (!s0) return; var t = e.changedTouches[0], dx = (t.clientX - s0.x) / scale, dy = (t.clientY - s0.y) / scale; s0 = null;
    if (Math.abs(dx) < 60 || Math.abs(dx) < 1.5 * Math.abs(dy)) return;
    swiped = true; setTimeout(function () { swiped = false; }, 400); // no tap on the cell under the finger
    act((route === 'calendar' ? 'mon:' : 'wk:') + (dx < 0 ? 1 : -1));
  }, { passive: true });
}

// ---------- front door (lane B): home square snapshot while it is on screen; 3 s while the door view is open ----------
var doorT = 0, doorAt = 0, doorLive = false;
// the home front door square: HA doorbell -> the full-screen live viewer, no chime (a manual open: the X closes it, and that close
// starts the 2-min motion quiet like any manual close); Reolink -> the door view; no camera -> the door view's calm "No camera yet"
function doorOpen() { if (S.door && S.door.ha) bell.ring({ type: 'door', kind: 'live', title: 'Front door' }, POP_MAX); else location.hash = 'door'; }
// Cameras square: the shown camera. live:true doorbell -> the live viewer (/doorbell/*, no chime, a manual open); else
// (live:false, or a Blink: no MJPEG) a full-screen snapshot with Refresh. Older server (no /cameras.json): doorOpen().
function camOpen() { var c = S.cams && S.cams[S.camI]; if (!S.cams) return doorOpen(); if (!c) return; if (c.live && c.kind === 'doorbell') bell.ring({ type: 'door', kind: 'live', title: 'Front door' }, POP_MAX); else camPop(c); }
var camT = 0, camAt = 0, camBusy = false, doorBusy = false;
function camKick() { // the home square's camera (list mode); same rules as the door tile: 45 s, only on screen and awake
  clearTimeout(camT); camT = 0; var c = S.cams && S.cams[S.camI], gap = snapGap(false, !!c && !isMax(route), awake());
  if (!gap || camBusy || doorBusy) return; // one snapshot at a time
  camT = setTimeout(function () { camT = 0; if (awake()) pullCam(c).then(camKick, camKick); }, Math.max(0, camAt + gap - Date.now()));
}
function pullCam(c) {
  if (camBusy || doorBusy) return Promise.resolve(false);
  camBusy = true; camAt = Date.now(); var s = S.camSnap[c.id] || (S.camSnap[c.id] = { url: '', at: 0, err: false });
  return (DEMO_CAMS ? fetch(DEMO_CAMS[c.id], { cache: 'no-store' }).then(function (r) { return r.blob(); }).then(function (b) { return thumbUrl(b, tileThumbMax()); }) : camSnap(c.id)).then(function (url) {
    var img = new Image(); img.src = url;
    return (img.decode ? img.decode() : Promise.resolve()).then(function () { var old = s.url; s.url = url; s.at = +clockNow(); s.err = false; if (old) URL.revokeObjectURL(old); }, function (x) { URL.revokeObjectURL(url); throw x; });
  }).then(function () { return true; }, function (x) { s.err = true; if (x && x.status === 404 && S.cams) setCams(S.cams.filter(function (y) { return y.id !== c.id; })); return false; }).then(function (ok) { // 404: unknown id, the slot goes
    camBusy = false; var on = S.cams && S.cams[S.camI] === c, i = $('camsq'), p = $('cpimg');
    if (on && i && s.url) { i.src = s.url; if ($('camsqc')) $('camsqc').textContent = doorSqCap(s, clockNow()); } else if (on) inval([0]);
    if (p && p.getAttribute('data-id') === c.id) { if (s.url) p.src = s.url; $('cpm').textContent = doorSqCap(s, clockNow()); }
    if (!ok) throw new Error('camera snapshot');
  });
}
// no picture yet / camera down: a calm card where the <img> would be, never a broken-image icon (Tester 34c0fa0)
var DPO = '<div class="dpo">' + DCAM + '<b></b></div>';
function camPop(c) { // a snapshot camera full screen: the X / tap closes, Refresh pulls a new still
  camPopClose(); closeLove(); var s = S.camSnap[c.id] || {}, d = document.createElement('div'); d.id = 'doorpop'; d.className = 'campop'; d.setAttribute('role', 'dialog'); d.setAttribute('aria-label', c.name);
  d.innerHTML = '<div class="dph"><b>' + esc(c.name) + '</b><span class="dpm" id="cpm">' + doorSqCap(s, clockNow()) + '</span></div><button type="button" class="dpx" aria-label="Close the camera"><svg viewBox="0 0 24 24" width="30" height="30" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="3" stroke-linecap="round"/></svg></button><div class="dpv"><img id="cpimg" data-id="' + esc(c.id) + '" alt=""' + (s.url ? ' src="' + s.url + '"' : '') + '>' + DPO + '</div><div class="dpf"><button type="button" class="dpr" id="dpr"' + (c.wake && wokeLeft(c) ? ' disabled' : '') + '>' + (c.wake ? wakeLab(c) : 'Refresh') + '</button><span class="dpz">Double-tap to zoom</span></div>';
  d.addEventListener('click', function (x) { x.stopPropagation(); if (x.target.closest && x.target.closest('#dpr')) { if (c.wake) camWakeTap(c); else if (!camBusy) pullCam(c).then(null, function () {}); return; } camPopClose(); }, false);
  d.addEventListener('pointerdown', function (x) { x.stopPropagation(); }, false);
  document.body.appendChild(d); zoomer(d.querySelector('.dpv'), $('cpimg'), camPopClose); camPopT = setTimeout(camPopClose, POP_MAX);
  camStop = snapView({ show: function () {}, pull: function () { return camBusy ? Promise.resolve() : pullCam(c); } }, { setTimeout: function (f, ms) { return setTimeout(f, ms); }, clearTimeout: function (x) { clearTimeout(x); } }); // the cached still is up; a fresh one ~5 s later
}
// battery Blink (wake:true, Alex 11/10 10:38): only HA's cached thumbnail, never woken by a timer, the tile or opening it; the
// Wake button (a tap) asks Frame Home once per WAKE_MS per camera (Frame Home enforces the same 60 s), then pulls the new still
var WAKE_MS = 60e3, camWoke = {};
function wokeLeft(c) { return Math.max(0, (camWoke[c.id] || 0) + WAKE_MS - Date.now()); }
function wakeLab(c) { var l = wokeLeft(c); return l ? 'Woken · again in ' + Math.ceil(l / 1e3) + ' s' : 'Wake camera'; }
function camWakeTap(c) {
  var b = $('dpr'); if (!b || wokeLeft(c)) return;
  camWoke[c.id] = Date.now(); b.disabled = true; b.textContent = 'Waking camera…'; $('cpm').textContent = 'Waking camera…';
  (DEMO_CAMS ? new Promise(function (ok) { setTimeout(function () { ok({ wait: 60 }); }, 400); }) : camWake(c.id)).then(function (j) {
    if (j && j.busy) return 'Camera was just woken';
    return new Promise(function (ok) { setTimeout(ok, 8e3); }).then(function () { return pullCam(c); }).then(function () { return ''; }); // Blink needs a few seconds to upload the new still
  }).then(null, function () { return 'Couldn’t wake the camera'; }).then(function (m) {
    var p = $('cpm'); if (p && $('cpimg') && $('cpimg').getAttribute('data-id') === c.id && m) p.textContent = m;
    var t = setInterval(function () { var e = $('dpr'); if (!e || !$('cpimg') || $('cpimg').getAttribute('data-id') !== c.id) return clearInterval(t); e.textContent = wakeLab(c); e.disabled = !!wokeLeft(c); if (!wokeLeft(c)) clearInterval(t); }, 1e3);
  });
}
var camStop = function () {};
var camPopT = 0;
function camPopClose() { camStop(); camStop = function () {}; clearTimeout(camPopT); camPopT = 0; var d = document.querySelector('#doorpop.campop'); if (d) d.parentNode.removeChild(d); }
function setCams(list) { // /cameras.json: a camera that left the list loses its slot (and its blob)
  S.cams = list; for (var k in S.camSnap) if (!list || !list.some(function (c) { return c.id === k; })) { if (S.camSnap[k].url) URL.revokeObjectURL(S.camSnap[k].url); delete S.camSnap[k]; }
  if (!list || S.camI >= list.length) S.camI = 0; inval([0]); camKick();
}
function awake() { return !window.__sleepShowing && !document.hidden; }
function doorKick() {
  camKick(); clearTimeout(doorT); doorT = 0; if (!S.door || !hasCamera()) return; // no camera: no timer, no requests
  if (ring) return; // a ring session pulls its own stills
  var big = route === 'door', gap = snapGap(big, !S.cams && !isMax(route), awake());
  if (!gap) return; // nothing fetched under other views, hidden, or asleep
  var wait = Math.max(0, doorAt + gap - Date.now());
  doorT = setTimeout(function () { doorT = 0; if (!awake()) return; if (doorLive || doorBusy || camBusy || busy) { doorT = setTimeout(doorKick, 500); return; } fetchDoor(big); }, wait);
}
function fetchDoor(big) {
  if (camBusy || doorBusy) { doorKick(); return; }
  doorBusy = true; doorAt = Date.now(); var j = null, old = null, got = false;
  (S.door.ha ? bellSnap(big ? 0 : tileThumbMax()) : doorSnap(big ? 0 : 320)).then(function (url) { // HA doorbell: its snapshot, else the Reolink still
    var img = new Image(); img.src = url;
    return (img.decode ? img.decode() : Promise.resolve()).then(function () { old = S.door.url; S.door.url = url; S.door.at = +clockNow(); got = true; }, function (x) { URL.revokeObjectURL(url); throw x; }); // a bad jpg: no leaked blob URL
  }).then(null, function () {}).then(function () {
    // v11: then door.json, tile and view alike (only while on screen: doorKick). It already reflects this jpg's camera try, so a
    // snap-lane error (last frame still served) shows on this pull and an ok clears it on this pull
    if (S.door.ha) { j = { live: true }; return null; } // HA: no door.json; live is always offered (the viewer falls back to stills)
    return liveOn() ? doorInfo().then(function (x) { j = x; doorFlags(x); }, function () {}) : null;
  }).then(function () {
    if (got && doorDown && j && j.age != null) S.door.at = +clockNow() - j.age * 1e3; // down: "Updated" is the last good frame, not this fetch
    S.door.err = !got || doorDown; showDoor(old);
    if (big && (liveOn() || S.door.ha)) setLive(!!j && j.live === true); // door view: live:false (or no answer) hides "Tap to go live"
  }).then(function () { doorBusy = false; doorKick(); });
}
function setLive(on) { if (S.door && S.door.live !== on) { S.door.live = on; if (!doorLive) inval([], route === 'door'); } }
function showDoor(old) {
  var any = false, ids = ['doorimg', 'doormax', 'doorsq'];
  for (var i = 0; i < 3; i++) { var e = $(ids[i]); if (e) { if (!doorLive || i === 0) e.src = S.door.url; any = true; } }
  if (!any || !S.door.url) inval([0], route === 'door'); // first picture: the tile/view had no <img> yet
  var c = more && more.doorCap(S.door, clockNow()); if (c) { if ($('doorcap')) $('doorcap').innerHTML = c; if ($('doormcap')) $('doormcap').innerHTML = c; }
  if ($('doorsqc')) $('doorsqc').textContent = doorSqCap(S.door, clockNow());
  if (old && old !== S.door.url) URL.revokeObjectURL(old);
}
function goLive() {
  if (S.door && S.door.ha) { bell.ring({ type: 'door', kind: 'live', title: 'Front door' }, POP_MAX); return; } // the doorbell viewer, 60 s
  var b = $('dlive'); if (!b) return;
  if (!liveOn()) { b.textContent = 'Live view needs Frame Home live (coming soon)'; return; }
  b.textContent = 'Connecting…';
  liveUrl().then(function (u) { var m = $('doormax'); if (!m || route !== 'door') return; doorLive = true; m.src = u; b.textContent = 'Live'; },
    function () { b.textContent = 'Live view unavailable · try again'; });
}
// v11: with Frame Home live and no direct snapshot URL, door.json says whether a camera is set up (configured:false or a
// parked 404 -> "No camera yet"); ok:false -> the server serves its last good frame, captioned "No live image"
var doorDown = false;
function doorFlags(j) { if (!j) return; doorDown = j.ok === false; if (S.door && S.door.err !== doorDown && doorDown) { S.door.err = true; showDoor(null); } }
function camState(on) { if (on === !!S.door) return; setCamera(on); S.door = on ? { url: '', at: 0, live: false, err: doorDown } : null; inval([0], route === 'door'); doorKick(); }
// v11 + Frame Home 0.4.0: a camera is Reolink's door.json (configured) or the Home Assistant doorbell (status token set + a camera)
function checkCam() {
  var a = doorInfo().then(function (j) { doorFlags(j); return !!j && j.configured !== false; }, function (x) { return x && x.status === 404 ? false : null; });
  var b = bellStatus().then(function (j) { return !!j && j.token === 'set' && !!j.camera; }, function () { return false; }); // older server: 404
  camList().then(function (l) { S.camNet = ''; setCams(camSet(l)); }, function (x) { var n = x && (x.status === 404 || x.nokey) ? '' : 'down'; if (n !== S.camNet) { S.camNet = n; inval([0]); } if (x && x.status === 404) setCams(null); }); // 404: older server, the Front door alone; no key: not set up; else Offline
  Promise.all([a, b]).then(function (r) { bellOn = r[1]; if (bellOn) camState(true); else if (r[0] !== null) camState(r[0]); if (S.door) S.door.ha = bellOn; });
}
// ---------- v11 ring still (§13): first fetch after a door event /live/door.jpg?snap=<rev>, then ?live=1&n=<counter> (640x360) at 1 fps under the banner, 2 fps in
// the door view (letterboxed); decoded off-DOM, then the src swaps. Stops on dismiss, the 30 s auto-dismiss, or sleep.
var ring = null, ringT = 0;
// demo / preview only (?cams=demo): a mocked /cameras.json, a doorbell + two Blink cams with sample stills
var DEMO_CAMS = DEMO && HOOKS && /[?&]cams=demo/.test(location.search) ? { front_doorbell: 'img/sample/door-demo.jpg', blink_driveway: 'img/sample/demo-cam-drive.jpg', blink_backyard: 'img/sample/demo-cam-yard.jpg' } : null;
var DEMO_CAM = DEMO && HOOKS ? (/[?&]cam=(0|down|err)/.exec(location.search) || [])[1] || '' : '';
if (DEMO_CAM === 'err') doorDown = true; // demo: door.json says ok:false while the jpg still serves
function snapGet(r) {
  var q = doorQ(r.n ? '' : r.rev, r.n); r.n++; // only the first pull after a door event pins the event's still
  if (DEMO) return DEMO_CAM === 'down' ? Promise.reject(new Error('demo: unreachable')) : fetch('img/sample/door-demo.jpg' + q, { cache: 'no-store' }).then(function (r) { return r.blob(); }).then(function (b) { return URL.createObjectURL(b); });
  return doorSnap(0, q);
}
function ringStart(rev) {
  if (!S.door) camState(true); // a ring with a still proves there is a camera
  var had = !!ring; ring = { rev: rev, n: 0 }; clearTimeout(doorT); doorT = 0;
  if (liveOn()) doorInfo().then(doorFlags, function () {});
  if (!had) ringPull();
}
function ringPull() {
  ringT = 0; if (!ring) return;
  var big = route === 'door' || location.hash === '#door', up = $('evb').style.display !== 'none' && !!$('evp');
  if ((!big && !up) || !awake()) return ringStop();
  var t0 = Date.now();
  snapGet(ring).then(function (url) {
    var img = new Image(); img.src = url;
    return (img.decode ? img.decode() : Promise.resolve()).then(function () {
      if (!ring || !S.door) { URL.revokeObjectURL(url); return; }
      var old = S.door.url, t = $('evimg'), box = $('evp'); S.door.url = url; S.door.at = +clockNow(); S.door.err = doorDown;
      if (t) t.src = url; else if (box) box.innerHTML = '<img id="evimg" src="' + url + '" alt="Front door">';
      if (box) box.toggleAttribute('data-down', doorDown); // door.json ok:false (camera down) keeps the caption on the last served frame
      showDoor(old);
    });
  }).then(null, function () { // unreachable: keep the last frame (if any) + "No live image"
    var box = $('evp'); if (box) { if (!$('evimg')) box.innerHTML = S.door && S.door.url ? '<img id="evimg" src="' + S.door.url + '" alt="Front door">' : ''; box.setAttribute('data-down', ''); }
    if (S.door) { S.door.err = true; showDoor(null); }
  })
    .then(function () { if (ring) ringT = setTimeout(ringPull, Math.max(0, (route === 'door' ? 500 : 1000) - (Date.now() - t0))); });
}
function ringStop() { clearTimeout(ringT); ringT = 0; if (!ring) return; ring = null; doorKick(); }
function initDoor() {
  S.door = hasCamera() ? { url: '', at: 0, live: false } : DEMO && DEMO_CAM !== '0' ? { url: 'img/sample/door-demo.jpg', at: +clockNow() - (DEMO_CAM ? 6 * 60e3 : 0), live: !DEMO_CAM, err: !!DEMO_CAM } : null;
  if (S.door && DEMO_BELL) S.door.ha = bellOn = true; // demo ?bell=live|fail: the HA doorbell path
  if (liveOn() && !(config.door && config.door.snapshot)) { S.camNet = 'wait'; checkCam(); setInterval(checkCam, 10 * 60e3); }
  if (DEMO_CAMS) setCams(camSet([{ id: 'front_doorbell', name: 'Front door', kind: 'doorbell', live: true }, { id: 'blink_driveway', name: 'Driveway', kind: 'blink', live: false, wake: true }, { id: 'blink_backyard', name: 'Backyard', kind: 'blink', live: false, wake: true }]));
  watchEvents(onEvent);
  if (HOOKS) { window.__ev = function (k) { var e = DEMO_EV[k] || DEMO_EV.ring; if (e.note) { e.note.created = Math.floor(+clockNow() / 1000); e.note.expires = e.note.created + 3600; } onEvent(e); }; var q = /[?&]ev=(\w+)/.exec(location.search); if (q) setTimeout(function () { window.__ev(q[1]); }, 600); } // __ev('ring'|'near'|...) = a live event, any time
  document.addEventListener('visibilitychange', doorKick);
  // 15 s wake check lives on the shared tick (see initDash) so we do not keep a second interval
}

// ---------- doorbell pop-up (Frame Home 0.4.0): a ring with `src` -> full-screen Front door, live MJPEG (retried; stills only if the WebView cannot stream) ----------
// A ring with no `src` is the old reolink.json path: ignored, so one press never rings twice. Above everything (body-level,
// fixed). Tap or 60 s / ttl (shorter) closes it; closing aborts the stream. Repeat rings refresh the timer, one pop-up only.
var bellOn = false, DEMO_BELL = DEMO && HOOKS ? (/[?&]bell=(live|fail)/.exec(location.search) || [])[1] || '' : '', DEMO_HDFAIL = DEMO && HOOKS && /[?&]hdfail=1/.test(location.search), demoHdTries = 0;
var doorHd = false, doorHdT = 0;
function doorZoom(z) {
  clearTimeout(doorHdT);
  var want = z > 1.15;
  doorHdT = setTimeout(function () { doorHdT = 0; if (want !== doorHd) { doorHd = want; bellView.setHd(want); } }, 200);
}

function demoBlob() { return fetch('img/sample/door-demo.jpg', { cache: 'no-store' }).then(function (r) { return r.blob(); }); }
var bellView = viewer({
  stream: DEMO ? function (sig, hd) { // demo: one sample frame as an MJPEG body that then stays open (?bell=fail: the stream fails)
    if (DEMO_BELL === 'fail') return Promise.reject(new Error('demo: no stream'));
    if (DEMO_HDFAIL && hd && demoHdTries++ < 1) return Promise.resolve({ body: { getReader: function () { return { read: function () { return Promise.resolve({ done: true }); }, cancel: function () {} }; } } });
    return demoBlob().then(function (b) { return b.arrayBuffer(); }).then(function (ab) { var sent = false; return { body: { getReader: function () { return { read: function () { if (sent) return new Promise(function () {}); sent = true; return Promise.resolve({ done: false, value: new Uint8Array(ab) }); }, cancel: function () {} }; } } }; });
  } : bellStream,
  snap: DEMO ? function () { return demoBlob().then(function (b) { return URL.createObjectURL(b); }); } : bellSnap,
  show: function (u) { var i = $('dpimg'); if (!i) return; if (u) i.src = u; else i.removeAttribute('src'); },
  mode: function (m) { var p = $('doorpop'), c = $('dpm'); if (p) p.setAttribute('data-mode', m); if (c) c.textContent = m === 'live' ? 'Live' : m === 'connecting' ? 'Connecting…' : m === 'offline' ? 'Camera offline' : ''; },
  url: function (b) { return URL.createObjectURL(new Blob([b], { type: 'image/jpeg' })); },
  revoke: function (u) { try { URL.revokeObjectURL(u); } catch (x) {} },
  abort: function () { return typeof AbortController !== 'undefined' ? new AbortController() : { signal: undefined, abort: function () {} }; },
  canStream: function () { return DEMO || (typeof ReadableStream !== 'undefined' && typeof Response !== 'undefined' && 'body' in Response.prototype); }, // else: 2 s header snapshots
  setTimeout: function (f, ms) { return setTimeout(f, ms); }, clearTimeout: function (t) { clearTimeout(t); }
});
var bell = popup({
  open: function (e) {
    camPopClose(); closeLove(); var d = document.createElement('div'); d.id = 'doorpop'; d.setAttribute('role', 'dialog'); d.setAttribute('aria-label', 'Front door');
    d.innerHTML = '<div class="dph"><b>Front door</b><span class="dpt" id="dpt"></span><span class="dpm" id="dpm">Connecting…</span></div><button type="button" class="dpx" id="dpx" aria-label="Close the camera"><svg viewBox="0 0 24 24" width="30" height="30" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="3" stroke-linecap="round"/></svg></button><div class="dpv"><img id="dpimg" alt="">' + DPO + '</div><div class="dpf"><span class="dpz">Double-tap to zoom</span></div>';
    d.addEventListener('click', function (x) { x.stopPropagation(); bell.close(); }, false);
    d.addEventListener('pointerdown', function (x) { x.stopPropagation(); }, false);
    document.body.appendChild(d); zoomer(d.querySelector('.dpv'), $('dpimg'), function () { bell.close(); }, doorZoom); bellTitle(e); bellView.start();
  },
  update: bellTitle,
  close: function () { doorHd = false; clearTimeout(doorHdT); doorHdT = 0; bellView.stop(); var d = $('doorpop'); if (d && d.parentNode) d.parentNode.removeChild(d); }
}, { setTimeout: function (f, ms) { return setTimeout(f, ms); }, clearTimeout: function (t) { clearTimeout(t); }, now: function () { return Date.now(); } });
function bellTitle(e) { var t = $('dpt'); if (t) t.textContent = e && e.kind === 'ring' ? String(e.title || 'Someone is at the door').slice(0, 60) : e && e.kind === 'motion' ? String(e.title || 'Motion at the front door').slice(0, 60) : ''; }
function onBell(e) {
  if (!popDoor(e)) return; // no src: the old path (see above)
  if (isMotion(e) && bell.quiet()) return; // motion: dropped for 2 min after a manual close
  if (isMotion(e)) wakeScreen(e.type); else if (!S.door) camState(true);
  if (S.door) S.door.ha = bellOn = true; // an event from HA proves the HA doorbell is set up
  doorEvent(e, bell, function (r) { // rings only: motion is silent whatever its chime / quiet fields say
    var p = plan(r, evSt, +clockNow(), quietNow(clockNow()));
    if (p && p.wake) wakeScreen(r.type);
    if (p && p.sound) playChime(clockNow(), p.sound.chime, 1, true);
  });
}

// ---------- event banner (lane B): door / package / lightning / test; chime per `chime` / `quiet` (quiet hours); tap opens, ~30 s, no auto-jump ----------
var evSt = { near: 0 }, evGo = '', evT = 0;
var DEMO_EV = HOOKS ? { ring: { type: 'door', kind: 'ring', title: 'Someone is at the door', chime: 'door', quiet: 'soft', snap: DEMO_CAM === '0' ? '' : '1a2b3c4d' },
  bell: { type: 'door', kind: 'ring', title: 'Someone is at the door', chime: 'door', quiet: 'soft', src: 'ha', ttl: 120 },
  motion: { type: 'door', kind: 'motion', title: 'Motion at the front door', src: 'ha', ttl: 45 },
  note: { type: 'info', kind: 'note', title: '', note: { id: 'd0e1f2a3b4c5', from: 'Alex', text: 'Running 10 min late, start without me', created: 0, expires: 0 } },
  note_del: { type: 'info', kind: 'note_del', title: '', noteId: 'a1b2c3d4e5f6' }, cal: { type: 'info', kind: 'cal', title: '' }, package: { type: 'door', kind: 'package', title: 'Package delivered', chime: 'soft', quiet: 'none' },
  near: { type: 'lightning', kind: 'near', title: 'Lightning 2 mi SW', mi: 2.4, dir: 'SW', chime: 'lightning', quiet: 'lightning' }, test: { type: 'info', kind: 'test', title: 'Test chime', chime: 'soft', quiet: 'none' } } : null;
var EVIC = { bolt: I.BOLT, door: ki('bell', 28), box: ki('package', 28), info: ki('info', 28) };
function onEvent(e) {
  if (isRing(e) || isMotion(e)) return onBell(e);
  if (e && e.type === 'lightning') S.ltEv = e.kind === 'near' ? { mi: e.mi, at: e.at || +clockNow() / 1000 } : null;
  if (e && e.type === 'info' && (e.kind === 'note' || e.kind === 'note_del' || e.kind === 'cal')) return onData(e); // v11 data kinds: no banner
  var p = plan(e, evSt, +clockNow(), quietNow(clockNow())); if (!p) return;
  if (p.wake) wakeScreen(e.type);
  if (p.sound) playChime(clockNow(), p.sound.chime, 1, true);
  var b = $('evb'), was = b.style.display !== 'none'; evGo = p.go;
  var snap = p.snap && (liveOn() || DEMO) ? p.snap : '';
  var down = !snap && e.type === 'door' && e.kind === 'ring' && !!S.door; // a ring without `snap` = the snap lane failed: last frame (if any) + "No live image", no pulls
  b.className = 'evb ev-' + p.icon + (snap || down ? ' evsnap' : '');
  b.innerHTML = (snap ? '<span class="evp" id="evp"><span class="evn">Connecting…</span></span>' : down ? '<span class="evp" id="evp" data-down>' + (S.door.url ? '<img id="evimg" src="' + S.door.url + '" alt="Front door">' : '') + '</span>' : '') + '<span class="evi">' + EVIC[p.icon] + '</span><span class="evx"><b>' + esc(p.title) + '</b><i>' + (p.sub ? esc(p.sub) + ' · ' : '') + hm(clockNow()) + '</i></span>' +
    '<span class="evg">' + (p.go ? 'Open &#8250;' : 'OK') + '</span>';
  b.setAttribute('data-act', 'evb');
  clearTimeout(evT); evT = setTimeout(hideBanner, BANNER_MS);
  if (was) { if (snap) ringStart(snap); return; }
  b.style.transform = 'translate3d(0,-96px,0)'; b.style.opacity = '0'; b.style.display = ''; b.style.willChange = 'transform,opacity';
  if (snap) ringStart(snap); // after display: the pull loop runs only while the banner (or the door view) is up
  raf(function () { raf(function () { anim(b, { transition: 'transform 280ms ' + SNAP_EASE + ',opacity 200ms linear', transform: 'none', opacity: '1' }, 280, function () { b.style.willChange = ''; b.style.transition = ''; }); }); });
}
function hideBanner() {
  clearTimeout(evT); evT = 0; var b = $('evb'); if (b.style.display === 'none') return;
  b.style.willChange = 'transform,opacity';
  anim(b, { transition: 'transform 220ms ease-in,opacity 200ms linear', transform: 'translate3d(0,-96px,0)', opacity: '0' }, 220, function () { b.style.display = 'none'; b.style.willChange = ''; b.style.transition = ''; b.innerHTML = ''; });
}
function openBanner() { var g = evGo; hideBanner(); if (g === 'radar') openRadar(); else if (g) location.hash = g; }

// ---------- lightning alert card (v10) + chime ----------
var alertApi = null;
function alertHtml(info, chimed) {
  var n = nearest(info.strikes), dir = n ? compass(n.s.dx, n.s.dy) + ' · ' : '';
  return '<div class="alert"><div class="atop"><span class="aic">' + I.BOLT + '</span><span class="alab">Lightning alert</span><span class="aclk">' + hm(clockNow()) + '</span></div>' +
    '<div class="atx" data-act="alert"><b>' + esc(titleText(info.miles)) + '</b><br>' + dir + (agoText(info.ageSeconds) || 'just now') + '</div>' +
    '<div class="abot"><span class="ach">' + ki('bell', 20, 'chimeic') + (chimed ? 'Chime played' : 'Chime muted') + '</span><span class="ago" data-act="radar">Open radar &#8250;</span></div></div>';
}
var chimedLast = false;
function showAlertCard(info, chime) { alertInfo = info; S.strikes = info; if (chime) chimedLast = playChime(clockNow(), 'lightning'); var w = $('alertwrap'); w.innerHTML = alertHtml(info, chimedLast); w.style.display = ''; }
function hideAlertCard() { var w = $('alertwrap'); w.style.display = 'none'; w.innerHTML = ''; alertInfo = null; }
// radar tile / "Open radar" / lightning banner: the full v9 radar popup (live map + NEXRAD loop). A live reading with
// nothing nearby says so. No source (poll failed, or the old apiUrl alert is unset) says "Lightning data off".
function openRadar() {
  if (alertApi && alertInfo) return alertApi.radar(); if (S.strikes) return showRadar(S.strikes, { onDismiss: closeRadar }); if (DEMO && !S.ltEv && S.lt && S.lt.live) return showRadar(demoInfo(), { onDismiss: closeRadar });
  var e = S.ltEv, age = e ? Math.max(0, +clockNow() / 1000 - e.at) : 0; if (age > 1800) e = null;
  var calm = (S.lt && S.lt.live) ? 'No lightning nearby' : 'Lightning data off';
  showRadar({ alert: false, miles: e && e.mi != null ? e.mi : null, ageSeconds: e ? age : null, threshold: 10, radius: 40, windowMin: 30, strikes: [], title: e ? '' : calm, asOf: '' }, { onDismiss: closeRadar });
}
export var lightningUi = {
  open: function (info, api) { alertApi = api; showAlertCard(info, true); },
  update: function (info) { if (alertInfo) showAlertCard(info, false); S.strikes = info; },
  close: function () { hideAlertCard(); },
};

// ---------- data: today.json (lane A) first, each section on its own; the rest from the existing libs ----------
function isToday(j) { return !!j && j.v === 1; }
function applyFeed(j) {
  if (!isToday(j)) return; var f = parseToday(j, S.feed, +clockNow()), c = changed(S.feed, f); S.feed = f; setDataAsOf(oldestShown(f));
  if (c.weather) inval([0]); if (c.calendar) inval([0], true); if (c.countdowns) inval([0]); if (c.grocery) inval([], route === 'grocery');
  if (f.meta.notes && f.meta.notes.has) { var nextN = f.notes || []; if (noteSig(S.notes) !== noteSig(nextN)) { S.notes = nextN; renderNotes(); } }
  healthCheck();
}
// Settings view health rows (more.js): re-render it only when what it would say changes
var lastHealth = '';
function healthCheck() { if (!more) return; var k = more.healthKey(clockNow()); if (k !== lastHealth) { lastHealth = k; inval([], route === 'settings'); } }
// ---------- v11 sticky notes + local events: today.json `notes` / calendar `local`; pushed as info note | note_del | cal ----------
var freshNote = '', calT = 0, calWant = false;
function renderNotes() { freshNote = ''; if (!DEMO) cachePut('v11.notes', S.notes); syncLove(); } // pushed notes survive a reload/reboot
var loveDrag = null, loveOpen = false, NOTE_W = 168, NOTE_H = 72, CHIP_W = 96, CHIP_H = 24;
function noteSig(list) { return (list || []).map(function (n) { return n.id + '\n' + n.text; }).join('\n'); }
function refreshRow(now) {
  var day = localDay(now), cands = [];
  function consider(n, ms) {
    if (!n || !n.text || !ms || localDay(new Date(ms)) !== day) return;
    cands.push({ id: noteKey(n), from: n.from || '', text: n.text, at: ms, day: day });
  }
  (S.notes || []).forEach(function (n) { consider(n, (n.created || 0) * 1000); });
  if (N.enabled()) N.getNotes().forEach(function (n) { consider(n, n.t); });
  return pickRow(cands, day);
}
function stageBox(node, pad) {
  var s = $('stage').getBoundingClientRect(), r = node.getBoundingClientRect(), p = pad || 0;
  return { x: (r.left - s.left) / scale - p, y: (r.top - s.top) / scale - p, w: r.width / scale + p * 2, h: r.height / scale + p * 2 };
}
function lovePx(el) {
  var r = el.getBoundingClientRect(), ns = el._ls || 1, den = (scale || 1) * ns, w = r.width / den, h = r.height / den;
  if (w > 8 && h > 8) { el._nw = w; el._nh = h; return { w: w, h: h }; }
  return { w: el._nw || NOTE_W, h: el._nh || NOTE_H };
}
function maxShown() { var mx = $('max'); return !!(mx && mx.style.display !== 'none' && mx.className.indexOf('pre') < 0 && isMax(route)); }
function loveObs(pad) {
  var scope = maxShown() ? $('max') : $('pages'), i, obs = [], os, nav; // pages only: a pre-built week view must not shove the note onto a chip
  if (pad == null) pad = 8;
  if (!scope) return obs;
  os = scope.querySelectorAll('.chip, .more, .dn, .ue, .wev, .wnum, .wlbl, .arow, .wvd, .wvw, .wvh, .blk, .dayl .blk, .calhd, .wkd, .cdt, .wxt, .holt, .timet, .dayr, .pbig, .phst .sm, .hwh, .dk, .hl span, .nowl span, .wgl'); // .hl/.nowl: Day view hour labels; .wgl: week time-grid labels
  nav = scope.querySelectorAll('.bbk, .bbtn, .mxh, .nb, .mailnav-btn');
  for (i = 0; i < os.length; i++) obs.push(stageBox(os[i], pad));
  for (i = 0; i < nav.length; i++) obs.push(stageBox(nav[i], pad));
  return obs;
}
function loveBoard() {
  var panel, b;
  if (maxShown()) { // stay inside the panel; a note on the stage bottom sits over the clipped edge
    panel = $('max').querySelector('.maxp');
    if (panel) { b = stageBox(panel, 0); return { x: b.x + 4, y: 0, w: Math.max(CHIP_W, b.w - 8), h: Math.max(CHIP_H, b.y + b.h - 6) }; }
  }
  return { x: M, y: 0, w: W - 2 * M, h: DOCK_Y - 4 }; // home: the dock is the bottom edge
}
function loveGrids() {
  var scope = maxShown() ? $('max') : $('pages'), i, g = [], os; // calendar and photo: not a shelf once the bottom row is full
  if (!scope) return g;
  os = scope.querySelectorAll('.mgrid, .wk, .wkv, .wv, .pbig, .phst');
  for (i = 0; i < os.length; i++) g.push(stageBox(os[i], 0));
  return g;
}
function loveSpot(size, x, y, extra) {
  return snapClear(x, y, size.w, size.h, { x: 0, y: 0, w: W, h: H }, loveObs().concat(extra || []));
}
function loveSibs(host, skip) {
  var out = [], els = host.querySelectorAll('.lovenote'), i, el;
  for (i = 0; i < els.length; i++) {
    el = els[i];
    if (el === skip || el._lx == null) continue;
    out.push({ x: el._lx, y: el._ly, w: el._nw || NOTE_W, h: el._nh || NOTE_H });
  }
  return out;
}
function paintLove(el, x, y, sc) { el.style.transform = 'translate3d(' + Math.round(x) + 'px,' + Math.round(y) + 'px,0) scale(' + sc + ')'; }
function hitsNav(x, y, w, h) {
  if (!maxShown()) return false;
  var nav = $('max').querySelectorAll('.bbk, .bbtn'), box = { x: x, y: y, w: w, h: h }, i;
  for (i = 0; i < nav.length; i++) if (overlap(box, stageBox(nav[i])) > 0) return true;
  return false;
}
function syncLove() {
  var now = clockNow(), day = localDay(now), notes = refreshRow(now), host = $('lovenotes');
  if (!host) return;
  var raw = store(PLACE_KEY, null);
  if (raw && raw.day && raw.day !== day) { try { localStorage.removeItem(PLACE_KEY); } catch (e) {} raw = null; }
  var hashMax = isMax((location.hash || '').slice(1));
  if (!notes.length || hashMax) { host.innerHTML = ''; return; } // C8: Home only; full views and the dock are never covered
  var over = '', have = {}, keep = {}, i, n, el, p, b;
  var kids = host.querySelectorAll('.lovenote');
  for (i = 0; i < kids.length; i++) have[kids[i].getAttribute('data-id')] = kids[i];
  var items = [];
  for (i = 0; i < notes.length; i++) {
    n = notes[i];
    el = have[n.id];
    if (!el) {
      el = document.createElement('div');
      el.className = 'lovenote';
      el.setAttribute('data-id', n.id);
      el.innerHTML = '<p></p><b></b>';
      host.appendChild(el);
    }
    keep[n.id] = 1;
    el.className = 'lovenote' + over;
    el.style.zIndex = ''; // pileLove left 25+i; .lovenote.over (35) must sit above .maxp (30)
    el._day = day;
    p = el.querySelector('p'); b = el.querySelector('b');
    if (p.textContent !== n.text) p.textContent = n.text;
    if (b.textContent !== (n.from || '')) b.textContent = n.from || '';
    el._ls = 1; el.style.transform = 'scale(1)';
    var sz0 = lovePx(el), saved = loadSpot(raw, day, n.id), item = { id: n.id, h: sz0.h };
    if (saved) { item.x = saved.x; item.y = saved.y; }
    items.push(item);
  }
  for (i = 0; i < kids.length; i++) if (!keep[kids[i].getAttribute('data-id')]) host.removeChild(kids[i]);
  if (!maxShown()) { pileLove(host, notes); return; } // home: stuck on the photo (Alex 11/9, 4:47 PM); views keep the free row
  var w0 = (items[0] && host.querySelector('.lovenote')._nw) || NOTE_W;
  var row = loveRow(items, w0, items[0].h, loveBoard(), loveObs(), 12, loveGrids()), byId = {};
  for (i = 0; i < row.length; i++) byId[row[i].id] = row[i];
  var els = host.querySelectorAll('.lovenote'), noteBoxes = [], extra = [];
  for (i = 0; i < els.length; i++) {
    el = els[i];
    var id = el.getAttribute('data-id'), c = byId[id], sz = { w: el._nw || NOTE_W, h: el._nh || NOTE_H };
    if (!c || c.more) { el.style.display = 'none'; el._lx = null; continue; }
    el.style.display = '';
    if (hitsNav(c.x, c.y, sz.w, sz.h)) c = loveSpot(sz, W - sz.w, M, loveSibs(host, el));
    el._lx = c.x; el._ly = c.y; el._ls = 1; paintLove(el, c.x, c.y, 1);
    noteBoxes.push({ x: c.x, y: c.y, w: sz.w, h: sz.h, el: el, id: id });
  }
  // the +N chip never sits on a note (11/9): while it has no clear spot, the right-most shown note joins the +N list
  var obs0 = loveObs(0), more0 = row.some(function (r) { return r.more; });
  while (more0 && noteBoxes.length && loveChip(CHIP_W, CHIP_H, loveBoard(), obs0.concat(noteBoxes)).more) {
    var k = 0; for (i = 1; i < noteBoxes.length; i++) if (noteBoxes[i].x > noteBoxes[k].x) k = i;
    var gone = noteBoxes.splice(k, 1)[0]; gone.el.style.display = 'none'; gone.el._lx = null; byId[gone.id].more = true;
  }
  for (i = 0; i < notes.length; i++) if (byId[notes[i].id] && byId[notes[i].id].more) extra.push(notes[i]);
  paintChip(host, extra, obs0.concat(noteBoxes)); // pad 0: the chip can use the strip under a card
}
// Post-it pile (Alex 11/9, 4:47 PM): today's notes stuck on the photo square, newest on top, each with its own colour, tilt and
// offset from its id (stable across repaints). Rotated corners stay inside the square: |offset| <= (SQ - 2*8 - NOTE*1.1)/2.
// Older notes past PILE_MAX hide under the pile and are listed in the +N chip.
var PILE_MAX = 6, PILE_NOTE = 150;
function pileLove(host, notes) {
  var els = host.querySelectorAll('.lovenote'), byId = {}, i, el, box = homeTiles()[3], extra = [];
  for (i = 0; i < els.length; i++) byId[els[i].getAttribute('data-id')] = els[i];
  var under = null;
  for (i = 0; i < notes.length; i++) { // notes: oldest first (pickRow), so later ones paint on top
    el = byId[notes[i].id]; if (!el) continue;
    if (i < notes.length - PILE_MAX) { el.style.display = 'none'; el._lx = null; extra.push(notes[i]); continue; }
    var sp = pileSpot(notes[i].id, box, PILE_NOTE, under); under = sp;
    el.className = 'lovenote pile pi-' + sp.color; el.style.display = ''; el.style.zIndex = 25 + i; el._lx = sp.x; el._ly = sp.y;
    el.style.transform = 'translate3d(' + sp.x + 'px,' + sp.y + 'px,0) rotate(' + sp.deg + 'deg)';
  }
  paintChip(host, extra, [], { x: box.x + box.w - CHIP_W - 8, y: box.y + box.h - CHIP_H - 8 });
}
function paintChip(host, extra, obs, fixed) {
  var btn = host.querySelector('.notemore'), pop = host.querySelector('.notepop'), i, line, p, b, spot, px, py, ph;
  if (!extra.length) {
    loveOpen = false;
    if (btn) host.removeChild(btn);
    if (pop) host.removeChild(pop);
    return;
  }
  if (!btn) {
    btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'notemore';
    host.appendChild(btn);
  }
  btn.textContent = moreLabel(extra.length);
  var board = loveBoard();
  spot = fixed || loveChip(CHIP_W, CHIP_H, board, obs);
  if (spot.more) spot = { x: Math.max(board.x, board.x + board.w - CHIP_W - 12), y: board.y + board.h - CHIP_H };
  btn.style.transform = 'translate3d(' + Math.round(spot.x) + 'px,' + Math.round(spot.y) + 'px,0)';
  if (!pop) {
    pop = document.createElement('div');
    pop.className = 'notepop';
    host.appendChild(pop);
  }
  pop.innerHTML = '';
  for (i = 0; i < extra.length; i++) {
    line = document.createElement('div');
    line.className = 'noteline';
    p = document.createElement('p');
    p.textContent = extra[i].text;
    b = document.createElement('b');
    b.textContent = extra[i].from || '';
    line.appendChild(p);
    line.appendChild(b);
    pop.appendChild(line);
  }
  ph = extra.length * 58 + 12;
  px = Math.max(8, Math.min(spot.x, W - 220 - 8));
  py = spot.y - ph - 8;
  if (py < 8) py = Math.min(H - ph - 8, spot.y + CHIP_H + 8);
  pop.style.transform = 'translate3d(' + Math.round(px) + 'px,' + Math.round(py) + 'px,0)';
  pop.hidden = !loveOpen;
}
function noteEl(host, t) {
  while (t && t !== host) { if (t.classList && t.classList.contains('lovenote')) return t; t = t.parentNode; }
  return null;
}
function chipEl(host, t) {
  while (t && t !== host) { if (t.classList && t.classList.contains('notemore')) return t; t = t.parentNode; }
  return null;
}
function closeLove() { // C24: the +N popup closes on an outside tap and on any page/view change
  if (!loveOpen) return;
  loveOpen = false;
  var host = $('lovenotes'), pop = host && host.querySelector('.notepop');
  if (pop) pop.hidden = true;
}
function wireLove() {
  var host = $('lovenotes'); if (!host) return;
  document.addEventListener('pointerdown', function (e) { // capture: runs before any handler can stop it
    var t = e.target;
    while (t && t !== document) { if (t.classList && (t.classList.contains('notemore') || t.classList.contains('notepop'))) return; t = t.parentNode; }
    closeLove();
  }, true);
  host.addEventListener('pointerdown', function (e) {
    if (chipEl(host, e.target)) {
      loveOpen = !loveOpen;
      var pop = host.querySelector('.notepop');
      if (pop) pop.hidden = !loveOpen;
      e.preventDefault(); e.stopPropagation();
      return;
    }
    if (e.target && e.target.classList && (e.target.classList.contains('notepop') || e.target.classList.contains('noteline') || (e.target.parentNode && e.target.parentNode.classList && e.target.parentNode.classList.contains('noteline')))) {
      e.preventDefault(); e.stopPropagation();
      return;
    }
    var el = noteEl(host, e.target);
    if (!el || e.button > 0 || el.classList.contains('pile')) return; // the pile is stuck on the photo: no drag
    var s = $('stage').getBoundingClientRect();
    loveDrag = { id: e.pointerId, el: el, dx: (e.clientX - s.left) / scale - (el._lx || 0), dy: (e.clientY - s.top) / scale - (el._ly || 0) };
    if (el.setPointerCapture) try { el.setPointerCapture(e.pointerId); } catch (err) {}
    e.preventDefault(); e.stopPropagation();
  }, false);
  host.addEventListener('pointermove', function (e) {
    if (!loveDrag || e.pointerId !== loveDrag.id) return;
    var el = loveDrag.el, s = $('stage').getBoundingClientRect(), sz = lovePx(el);
    var c = clampPos((e.clientX - s.left) / scale - loveDrag.dx, (e.clientY - s.top) / scale - loveDrag.dy, sz.w, sz.h, { x: 0, y: 0, w: W, h: H });
    el._lx = c.x; el._ly = c.y; paintLove(el, c.x, c.y, 1);
  }, false);
  function up(e) {
    if (!loveDrag || (e && e.pointerId !== loveDrag.id)) return;
    var el = loveDrag.el; loveDrag = null;
    var sz = lovePx(el), c = loveSpot(sz, el._lx || 0, el._ly || 0, loveSibs(host, el));
    if (hitsNav(c.x, c.y, sz.w, sz.h)) c = loveSpot(sz, W - sz.w, M, loveSibs(host, el));
    el._lx = c.x; el._ly = c.y; el._ls = 1; paintLove(el, c.x, c.y, 1);
    save(PLACE_KEY, putPlace(store(PLACE_KEY, null), el._day || localDay(clockNow()), el.getAttribute('data-id'), c.x, c.y));
  }
  host.addEventListener('pointerup', up, false); host.addEventListener('pointercancel', up, false);
}
function expireNotes() { var l = liveNotes(S.notes, clockNow()); if (l.length !== S.notes.length) { S.notes = l; renderNotes(); } } // 30 s tick
function onData(e) {
  if (e.kind === 'note') { var l = notesOf([e.note].concat(S.notes), clockNow()); if (e.note && l.some(function (n) { return n.id === String(e.note.id); })) { S.notes = l; freshNote = String(e.note.id); renderNotes(); } }
  else if (e.kind === 'note_del') { var k = S.notes.filter(function (n) { return n.id !== String(e.noteId); }); if (k.length !== S.notes.length) { S.notes = k; renderNotes(); } }
  else { calWant = true; calKick(); }
}
// `cal`: a fresh GET /live/today.json, debounced 2 s and only while awake; heard while asleep -> on the next wake (15 s check)
function calKick() { if (calT || !calWant || !awake()) return; calT = setTimeout(function () { calT = 0; if (!awake()) return; calWant = false; fetchToday(); }, 2e3); }
function fetchToday() {
  (DEMO ? import('./fixtures/today.json').then(function (m) { return m.default; }) : liveToday()).then(function (j) { if (!isToday(j)) return; if (!DEMO) cachePut('data.today', j); applyFeed(j); }, function () {}); // 401 / offline: the 5 min lane A poll still runs
}
function loadToday() {
  if (DEMO) { if (HOOKS && /[?&]feed=(1|stale)/.test(location.search)) import('./fixtures/today.json').then(function (m) {
    function use(j) { applyFeed(j); return /feed=stale/.test(location.search) ? import('./fixtures/today-stale.json').then(function (x) { applyFeed(x.default); }) : 0; }
    if (!/[?&]groc=1/.test(location.search)) return use(m.default);
    return import('./fixture.js').then(function (fx) { return use(Object.assign({}, m.default, { grocery: fx.GROCERY })); });
  }).then(todayDone); else todayDone(); return; }
  syncData('today', isToday).then(function (r) { S.todayRes = r; var e = cacheGet('data.today'); if (r === 'ok') applyFeed(e && e.d); todayDone(); }, todayDone);
}
// today.json settled (ok or not): only now may wxData() fall back to the old weather path
function todayDone() { S.todayDone = 1; if (S.todayRes === undefined) S.todayRes = DEMO ? 'none' : 'down'; if (!(S.feed && S.feed.weather)) inval([0]); }
function loadOther() {
  syncData('countdowns').then(function () { inval([0]); }); syncData('packages');
  if (PH.isEnabled()) PH.syncList();
}
function pullMail() {
  if (!liveOn()) return;
  packagesLive().then(function (j) {
    Pkg.setLive(j);
  }, function () {});
}

// ---------- theme / init ----------
function look() { var m = HOOKS && /[?&]look=(hybrid|ios6)/.exec(location.search); return m ? m[1] : config.look; }
function applyBody(t) { var b = document.body; b.classList.remove('light'); b.classList.remove('dark'); b.classList.add(t === 'dark' ? 'dark' : 'light'); b.classList.toggle('hy', look() === 'hybrid'); }
export function initDash() {
  fit(); window.addEventListener('resize', refit); window.addEventListener('orientationchange', refit);
  watchMedia(); setTimeout(prepAudio, 1500); // prepAudio is a no-op while FRAME_MUTE; watchMedia hushes any <audio>/<video>
  applyBody(document.documentElement.getAttribute('data-theme')); setLayout(); // the stored home layout (A by default) before the first paint
  onTheme(function (t) { applyBody(t); inval([0], true); });
  if (HOOKS) { var m = /[?&]theme=(light|dark)/.exec(location.search); if (m) { var fx = function () { document.documentElement.setAttribute('data-theme', m[1]); applyBody(m[1]); }; fx(); onTheme(fx); } } // demo ?theme= forces the whole page (legacy apps too)
  var c = cacheGet('data.today'); if (c && c.d) applyFeed(c.d); // last good feed: the first paint has real data, no fetch wait
  if (!DEMO && !S.notes.length) { var cn = cacheGet('v11.notes'); if (cn && cn.d && cn.d.length) { S.notes = liveNotes(cn.d, clockNow()); renderNotes(); } }
  wire(); initDoor(); wireHf();
  var r = (location.hash || '#today').slice(1);
  // item c: a snapshot that fails to load shows "Camera offline" (tile card / pop-up caption) instead of a broken image; the next good frame restores it
  document.addEventListener('error', function (e) { var t = e.target, m; if (!t || t.tagName !== 'IMG') return; if (t.id === 'doorsq' || t.id === 'camsq') { if (t.parentNode.className.indexOf(' dsqx') < 0) t.parentNode.className += ' dsqx'; } else if (t.id === 'dpimg' || t.id === 'cpimg') { m = $('dpm') || $('cpm'); if (m) m.textContent = 'Camera offline'; t.style.visibility = 'hidden'; } }, true);
  document.addEventListener('load', function (e) { var t = e.target; if (!t || t.tagName !== 'IMG') return; if (t.id === 'doorsq' || t.id === 'camsq') t.parentNode.className = t.parentNode.className.replace(/ dsqx/g, ''); else if (t.id === 'dpimg' || t.id === 'cpimg') t.style.visibility = ''; }, true);
  watchSpans(document.body); // v11-multiday: one seamless overlay bar per multi-day run (spbar.js)
  renderPage(clockNow()); // the home page holds #clock (settings.js binds to it next)
  window.addEventListener('hashchange', onRoute); if (isMax(r)) onRoute();
  tick(); setInterval(tick, 1000); // expireNotes + the 15 s door/cal wake share this tick
  setTimeout(function () { loadMore(); loadToday(); loadOther(); pullMail(); }, 400); // after the first paint
  ltBoot();
  setInterval(loadToday, 5 * 60e3); onRetry(loadToday); setInterval(loadOther, 15 * 60e3); onRetry(loadOther);
  setInterval(pullMail, 5 * 60e3); onRetry(pullMail); Pkg.onMailChange(paintMailBadge);
  onOfflineChange(function () { inval([0]); }); onWifi(function () { inval([], route === 'settings'); }); N.onNotes(syncLove);
}
export function currentRoute() { return route ? route.split('/')[0] === 'app' ? route.split('/')[1] : route.split('/')[0] : 'today'; }

// Strike poll. Opens the weather radar once per close storm ; night dim and the brightness level stay as they are.
function ltLoad() { try { var j = JSON.parse(localStorage.getItem('lt.ep') || 'null'); if (j && typeof j.armed === 'boolean') return j; } catch (e) {} return { nearAt: null, closeAt: null, armed: true, miles: null }; }
function ltSave(s) { try { localStorage.setItem('lt.ep', JSON.stringify({ nearAt: s.nearAt, closeAt: s.closeAt, armed: s.armed, miles: s.miles })); } catch (e) {} }
function ltOpen() { S.wxTab = 'radar'; S.wxHold = true; if ((location.hash || '') !== '#weather') location.hash = '#weather'; else if (route === 'weather') renderMax(clockNow()); }
function ltPaint() { inval([0]); if (route === 'weather') renderMax(clockNow()); }
function ltUse(miles, dots) {
  var step = ltStep(S.ltEp, miles, +clockNow()); S.ltEp = step; ltSave(step); S.ltDots = dots || [];
  S.lt = { live: true, show: step.show, miles: step.miles }; if (step.open) ltOpen(); ltPaint();
}
function ltFail() { S.lt = { live: false, show: false, miles: null }; ltPaint(); }
function ltGet(url) {
  var ctl = typeof AbortController === 'function' ? new AbortController() : null, t = ctl && setTimeout(function () { ctl.abort(); }, 8000);
  return fetch(url, { cache: 'no-store', signal: ctl ? ctl.signal : undefined }).then(function (r) { clearTimeout(t); if (!r.ok) throw new Error('http'); return r.json(); });
}
function ltPull() {
  if (typeof document !== 'undefined' && document.hidden) return;
  var mock = null; if (HOOKS) { var mm = /[?&]lt=(\d+(?:\.\d+)?)/.exec(location.search || ''); if (mm) mock = +mm[1]; }
  if (mock != null) { ltUse(mock, [{ dx: mock < 17 ? mock : 16, dy: 0, ageMin: 0 }]); return; }
  var home = config.weather, direct = function () { return ltGet(LT_FEED); }, bridge = function () { return config.lightningBridge ? ltGet(config.lightningBridge) : Promise.reject(new Error('no')); };
  var local = typeof location !== 'undefined' && /^(127\.0\.0\.1|localhost)$/.test(location.hostname || '');
  (local ? bridge().catch(direct) : direct().catch(bridge)).then(function (j) { var now = +clockNow(); ltUse(nearestMiles(home, j && j.strikes, now), nearbyDots(home, j && j.strikes, now, 40)); }).catch(ltFail);
}
function ltBoot() {
  S.ltEp = ltStep(ltLoad(), null, +clockNow()); S.lt = { live: false, show: false, miles: null };
  if (HOOKS && /[?&]lt=/.test(location.search || '')) ltPull(); else setTimeout(ltPull, 1500);
  setInterval(ltPull, LT_POLL_MS);
}
