// Lightning popup: fullscreen overlay with NEXRAD radar (Iowa Mesonet, animated last 50 min; RainViewer optional) over an Esri gray base map, a canvas strike layer
// (dots fade by age), the alert ring and a legend. Text header is always shown; tiles that fail to load (offline) just stay blank.
// Wiring: initLightning() is called from main.js. Inert until a proxy URL is configured (see lightning-proxy/).
import config from '../config.js';
import './LightningRadar.css';
import { h, fmtTime } from '../lib/util.js';
import { DEMO, HOOKS } from '../lib/demo.js';
import { wakeNight } from '../lib/night.js';
import { CENTER, RADAR_Z, VIEW_Z, MESONET_Z, mesonetFrames, mesonetTile, radarLabel, DEFAULTS, apiUrl, createMonitor, parseResponse, titleText, tileGrid, homePx, strikePx, ageBucket, radarUrls, radarTile, baseTile, demoInfo } from '../lib/lightning.js';
var W = 1280, H = 640, COLORS = ['#ffd400', '#ff8a00', '#b3261e'], RADII = [8, 7, 6];
var el, anim, tick, view = null;

function isDark() { return document.documentElement.getAttribute('data-theme') === 'dark'; }
function drawDots(canvas, info) {
  var dark = isDark();
  var g = canvas.getContext('2d'), hp = homePx(info, W, H, VIEW_Z), r = info.threshold * hp.ppm;
  g.clearRect(0, 0, W, H);
  g.lineWidth = 2; g.setLineDash([8, 8]); g.strokeStyle = dark ? 'rgba(255,255,255,.6)' : 'rgba(80,80,80,.75)'; g.beginPath(); g.arc(hp.x, hp.y, info.radius * hp.ppm, 0, 6.2832); g.stroke(); // outer = how far strikes are listed
  g.setLineDash([]); g.lineWidth = 5; g.strokeStyle = '#fff'; g.beginPath(); g.arc(hp.x, hp.y, r, 0, 6.2832); g.stroke();                      // alert ring: white casing + accent
  g.lineWidth = 3; g.strokeStyle = '#c2506c'; g.beginPath(); g.arc(hp.x, hp.y, r, 0, 6.2832); g.stroke();
  var list = info.strikes.slice().sort(function (a, b) { return b.ageMin - a.ageMin; }); // oldest first so fresh strikes sit on top
  list.forEach(function (s) {
    var p = strikePx(s, hp), b = ageBucket(s.ageMin); if (p.x < -10 || p.y < -10 || p.x > W + 10 || p.y > H + 10) return;
    g.globalAlpha = 1 - 0.55 * Math.min(1, s.ageMin / info.windowMin);
    g.fillStyle = COLORS[b]; g.strokeStyle = '#000'; g.lineWidth = 2; g.beginPath(); g.arc(p.x, p.y, RADII[b], 0, 6.2832); g.fill(); g.stroke();
  });
  g.globalAlpha = 1;
  if (info.home) { // opt-in HOME_MARKER=1 only: house marker
    g.fillStyle = '#fff'; g.strokeStyle = '#000'; g.lineWidth = 3; g.beginPath(); g.moveTo(hp.x - 13, hp.y + 11); g.lineTo(hp.x - 13, hp.y - 2); g.lineTo(hp.x, hp.y - 14); g.lineTo(hp.x + 13, hp.y - 2); g.lineTo(hp.x + 13, hp.y + 11); g.closePath(); g.fill(); g.stroke();
    g.font = 'bold 18px sans-serif'; g.textAlign = 'center'; g.lineWidth = 4; g.strokeStyle = '#fff'; g.strokeText('Home', hp.x, hp.y + 34); g.fillStyle = '#000'; g.fillText('Home', hp.x, hp.y + 34);
  }
}
function legend() {
  function key(c, t) { return h('span', { class: 'lt-key' }, [h('span', { class: 'lt-dot', style: 'background:' + c }), t]); }
  return [key(COLORS[0], 'under 5 min'), key(COLORS[1], '5–15 min'), key(COLORS[2], '15–30 min'), h('span', { class: 'lt-key' }, [h('span', { class: 'lt-ringkey' }), view ? Math.round(view.threshold) + ' mi ring' : '10 mi ring'])];
}
function addTiles(layer, tiles, url) {
  var loaded = 0;
  tiles.forEach(function (t) {
    var img = new Image(); img.alt = ''; img.width = t.size; img.height = t.size; img.style.left = t.left + 'px'; img.style.top = t.top + 'px';
    img.onload = function () { loaded++; view && view.loaded++; }; img.onerror = function () { img.style.display = 'none'; };
    img.src = url(t); layer.appendChild(img);
  });
}
function loopFrames(layer, label, frames, grid, urlOf, labelOf) { // stacked tile frames; one visible at a time (opacity toggle), last frame is the latest
  var nodes = frames.map(function (f) {
    var box = h('div', { class: 'lt-frame' }); addTiles(box, grid, function (tl) { return urlOf(f, tl); }); layer.appendChild(box); return box;
  }), i = nodes.length - 1;
  function show(k) { nodes.forEach(function (n, j) { n.className = 'lt-frame' + (j === k ? ' on' : ''); }); label.textContent = labelOf(frames[k]); }
  show(i); if (nodes.length < 2) return;
  anim = setInterval(function () { i = (i + 1) % nodes.length; show(i); }, 700);
}
function startRadar(layer, label, fetchFn, provider) {
  if (provider !== 'rainviewer') { // default: Iowa Mesonet NEXRAD tiles (keyless, registered to the map, native z9)
    loopFrames(layer, label, mesonetFrames(6, 10), tileGrid(CENTER, VIEW_Z, MESONET_Z, W, H), function (f, t) { return mesonetTile(f, t.x, t.y); }, function (f) { return radarLabel(f.minutesAgo); });
    return;
  }
  var ctl = typeof AbortController !== 'undefined' ? new AbortController() : null, t = setTimeout(function () { ctl && ctl.abort(); }, 10000);
  fetchFn('https://api.rainviewer.com/public/weather-maps.json', { signal: ctl && ctl.signal, cache: 'no-store' }).then(function (r) { return r.ok ? r.json() : null; }).then(function (maps) {
    clearTimeout(t); var frames = radarUrls(maps, 6); if (!frames.length || !el || el.className === 'lt-hidden') return;
    loopFrames(layer, label, frames, tileGrid(CENTER, VIEW_Z, RADAR_Z, W, H), function (f, t) { return radarTile(f, t.x, t.y); }, function (f) { return 'Radar ' + fmtTime(new Date(f.time * 1000)); });
  }).catch(function () { clearTimeout(t); }); // no radar: strikes + text still show
}
export function showRadar(info, opts) {
  var o = opts || {}, fetchFn = o.fetchFn || fetch;
  closeRadar(); view = { threshold: info.threshold, loaded: 0 };
  if (!el) el = document.getElementById('lightning');
  if (!el) { el = h('div', { id: 'lightning', class: 'lt-hidden' }); document.body.appendChild(el); }
  // v11: an inline SVG bolt (fill = the CSS colour); the U+26A1 glyph rendered as a colour emoji and ignored it
  var bolt = h('span', { class: 'lt-bolt' }); bolt.innerHTML = '<svg viewBox="0 0 24 24" width="0.9em" height="0.9em" aria-hidden="true"><path fill="currentColor" d="M13.5 1 4 13.5h6.5L9 23l11-13.5h-6.8z"/></svg>';
  var dark = isDark(), title = h('h1', null, [bolt, info.title || titleText(info.miles)]);
  var sub = h('span', { class: 'lt-sub' }, info.ageSeconds != null ? 'Last strike ' + (info.ageSeconds < 90 ? 'just now' : Math.round(info.ageSeconds / 60) + ' min ago') : '');
  var map = h('div', { class: 'lt-map' }), baseL = h('div', { class: 'lt-layer' }), radarL = h('div', { class: 'lt-layer lt-radar' }), canvas = h('canvas', { class: 'lt-dots', width: W, height: H });
  var tlabel = h('div', { class: 'lt-time' }, 'Radar loading…'), attr = h('div', { class: 'lt-attr' }, 'Map: Esri, HERE, Garmin, © OpenStreetMap · Radar: NOAA NEXRAD via Iowa Environmental Mesonet');
  [baseL, radarL, canvas, tlabel, attr].forEach(function (n) { map.appendChild(n); });
  var note = h('span', { class: 'lt-note' }), count = h('span', { class: 'lt-count' });
  var btn = h('button', { class: 'lt-dismiss', onclick: function (e) { e.stopPropagation(); if (o.onDismiss) o.onDismiss(); } }, 'Dismiss');
  var bot = h('div', { class: 'lt-bot' }, [h('div', { class: 'lt-legend' }, legend().concat([note])), count, btn]);
  el.innerHTML = ''; [h('div', { class: 'lt-top' }, [title, sub]), map, bot].forEach(function (n) { el.appendChild(n); });
  el.onclick = function () { if (o.onDismiss) o.onDismiss(); }; // touch anywhere dismisses
  el.className = '';
  addTiles(baseL, tileGrid(CENTER, VIEW_Z, VIEW_Z, W, H), function (t) { return baseTile(dark, t.x, t.y, VIEW_Z); });
  drawDots(canvas, info); view.canvas = canvas; view.note = note; view.sub = sub; view.title = title;
  startRadar(radarL, tlabel, fetchFn, o.provider);
  setTimeout(function () { if (view && !view.loaded && note) note.textContent = 'Map unavailable offline: showing strikes only'; }, 8000);
  var closeAt = o.closeAt || (Date.now() + DEFAULTS.autoCloseMs);
  function paint() { var s = Math.max(0, Math.round((closeAt - Date.now()) / 1000)); count.textContent = 'Closing in ' + Math.floor(s / 60) + ':' + (s % 60 < 10 ? '0' : '') + (s % 60); } paint(); tick = setInterval(paint, 1000);
  wakeNight();
}
export function updateRadar(info) { if (view && view.canvas) { view.title.lastChild.textContent = titleText(info.miles); drawDots(view.canvas, info); } }
export function closeRadar() { clearInterval(anim); clearInterval(tick); anim = tick = null; if (el) { el.className = 'lt-hidden'; el.innerHTML = ''; el.onclick = null; } view = null; }

// ui (v10): { open(info, api), update(info), close() } shows the dashboard alert card + chime first; api.radar() opens this
// full radar popup. Without ui the popup opens directly (v9 behaviour).
export function initLightning(ui) {
  var cfg = config.lightning || {}, url = apiUrl(cfg), pushed = false, lastPoll = 0;
  function active() { return document.visibilityState !== 'hidden' && navigator.onLine !== false && !window.__sleepShowing; }
  var latest = null, backWired = false; // Back-button listener is only added once a popup actually opens, so a dormant build registers nothing
  var mon = createMonitor({
    url: url, isActive: active, cooldownMs: (cfg.cooldownMinutes || 30) * 60e3, autoCloseMs: (cfg.autoCloseMinutes || 5) * 60e3,
    load: function () { try { return +localStorage.getItem('lightning.lastDismiss') || 0; } catch (e) { return 0; } },
    save: function (t) { try { localStorage.setItem('lightning.lastDismiss', String(t)); } catch (e) {} },
    onOpen: function (info, closeAt) {
      latest = info; var popup = function () { showRadar(latest, { provider: cfg.radar, closeAt: closeAt, onDismiss: function () { closeRadar(); if (!ui) mon.dismiss(); } }); };
      if (ui) ui.open(info, { dismiss: function () { mon.dismiss(); }, radar: popup }); else popup();
      try { history.pushState({ lightning: 1 }, ''); pushed = true; } catch (e) {}
      if (!backWired) { backWired = true; window.addEventListener('popstate', function () { if (pushed) { pushed = false; mon.dismiss(); } }); } // Back button dismisses
    },
    onUpdate: function (info) { latest = info; updateRadar(info); if (ui) ui.update(info); },
    onClose: function () { closeRadar(); if (ui) ui.close(); if (pushed) { pushed = false; try { history.back(); } catch (e) {} } },
  });
  if (DEMO) { // Test trigger: build-time constant (src/lib/demo.js), stripped from the live bundle
    window.__testLightning = function (withHome) {
      var done = function (info) { mon.force(info); };
      if (!url) return done(demoInfo(!!withHome));
      fetch(url, { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (j) { var i = j && j.strikes ? Object.assign({}, j, { alert: true }) : null; done(i ? parseResponse(i) || demoInfo(!!withHome) : demoInfo(!!withHome)); }).catch(function () { done(demoInfo(!!withHome)); });
    };
    if (HOOKS && /force=lightning/.test(location.search)) setTimeout(function () { window.__testLightning(/home=1/.test(location.search)); }, 1500);
  }
  if (!url) return;
  function go() { lastPoll = Date.now(); mon.poll(); }
  setTimeout(go, 8000); setInterval(go, cfg.pollSeconds ? cfg.pollSeconds * 1000 : DEFAULTS.pollMs);
  function wake() { if (Date.now() - lastPoll > 60000) go(); }
  document.addEventListener('visibilitychange', wake); window.addEventListener('online', wake);
}
