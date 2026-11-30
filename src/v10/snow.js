// Snow (Alex 11/10, 9:13 AM; flakes 10:57 AM): N six-point crystals on one half-resolution canvas above the dock (never over it),
// through Dec 31 2026 (local date), then
// off for good. Settings > Display > Snow (localStorage 'snow', JSON like 'homeLayout'; on by default). Taps pass through
// (pointer-events:none); it sits under #dim and #sleep. No rAF loop while the page is hidden, asleep or dimmed
// (#dim at DIM or more); otherwise rAF throttled to ~FPS. WebView 106 / A33: the crystals are drawn once into
// SIZES sprite canvases at mount; a frame is N drawImage calls (far layer small + faint + slow, near layer bigger), each flake
// spinning slowly and swaying as it falls.
import { store, save } from '../lib/util.js';
import { clockNow } from '../lib/demo.js';
import { DOCK_Y, H } from './ui.js';
export var SNOW_END = new Date(2027, 0, 1), N = 30, FPS = 24, DIM = 0.5;
export function inSeason(now) { return now < SNOW_END; }
export function snowPref() { return store('snow', true) !== false; }
export function setSnow(on) { save('snow', !!on); tick(); }
export function snowOn(now) { return inSeason(now) && snowPref(); }
export function paused() {
  var d = document.getElementById('dim');
  return !!(document.hidden || window.__sleepShowing || (d && d.style.display !== 'none' && +d.style.opacity >= DIM));
}
var cv = null, cx = null, fl = [], spr = [], raf = 0, last = 0, frames = 0, CW = 640, CH = Math.floor(400 * DOCK_Y / H), SIZES = [10, 14, 20];
function crystal(d) { // a white six-arm flake with side branches; a faint cool shadow is baked in once so flakes read on the light theme (no per-frame shadowBlur). Padding keeps the blur from clipping.
  var pad = 6, s = d + pad * 2, c = document.createElement('canvas'), x = c.getContext('2d'), r = d / 2 - 1.5, i;
  c.width = c.height = s; x.translate(s / 2, s / 2); x.strokeStyle = '#fff'; x.lineCap = 'round'; x.lineWidth = Math.max(1, d / 11);
  x.shadowColor = 'rgba(50,70,110,.4)'; x.shadowBlur = 3.5; x.shadowOffsetY = 0.8; x.beginPath();
  for (i = 0; i < 6; i++) { x.moveTo(0, 0); x.lineTo(0, -r); x.moveTo(0, -r * 0.55); x.lineTo(-r * 0.28, -r * 0.8); x.moveTo(0, -r * 0.55); x.lineTo(r * 0.28, -r * 0.8); x.rotate(Math.PI / 3); }
  x.stroke(); return c;
}
function mount() {
  cv = document.createElement('canvas'); cv.id = 'snow'; cv.width = CW; cv.height = CH; cv.setAttribute('aria-hidden', 'true');
  cv.style.cssText = 'position:fixed;left:0;top:0;width:1280px;height:' + CH * 2 + 'px;pointer-events:none;z-index:330';
  document.body.appendChild(cv); cx = cv.getContext('2d'); spr = SIZES.map(crystal);
  for (var i = 0; i < N; i++) { var near = i % 3 === 0, s = near ? 1 + (i % 2) : 0; // 1/3 near (sprites 1-2), 2/3 far (sprite 0)
    fl.push({ x: Math.random() * CW, y: Math.random() * CH, s: s, a: near ? 0.8 + Math.random() * 0.15 : 0.45 + Math.random() * 0.2, v: near ? 18 + Math.random() * 12 : 8 + Math.random() * 8,
      p: Math.random() * 6.3, w: near ? 9 : 5, r: Math.random() * 6.3, sp: (Math.random() - 0.5) * 1.2 }); }
}
// flakes fade almost out over text (dates, chips, temps, labels). A 20 css-px grid of text boxes, padded, rebuilt once a second by tick().
var GW = 64, MASK = new Uint8Array(GW * 40), TXT = '#stage .mt, #stage .oldd, #stage .cvt, #stage .legend, #stage .dn, #stage .chip, #stage .more, #stage .wvw, #stage .wxtemp, #stage .wxrow, #stage .wxloc, #stage .wxtop, #stage .wxbig, #stage .wxs, #stage .wxhr, #stage .holtx, #stage .dsqc, #stage .lovenote, #stage .mxt, #stage .row, #stage .calhd, .notemore';
function maskText() {
  MASK.fill(0); var els = document.querySelectorAll(TXT), i, r, x, y;
  for (i = 0; i < els.length; i++) { r = els[i].getBoundingClientRect(); if (!r.width) continue;
    var pad = 12;
    for (y = Math.max(0, (r.top - pad) / 20 | 0); y <= Math.min(39, (r.bottom + pad) / 20 | 0); y++) for (x = Math.max(0, (r.left - pad) / 20 | 0); x <= Math.min(GW - 1, (r.right + pad) / 20 | 0); x++) MASK[y * GW + x] = 1; }
}
function frame(t) {
  raf = requestAnimationFrame(frame);
  if (t - last < 1000 / FPS - 4) return; // ~FPS, not the display rate
  var dt = Math.min(t - last, 120) / 1000, i, f, g, h; last = t; frames++;
  cx.setTransform(1, 0, 0, 1, 0, 0); cx.clearRect(0, 0, CW, CH);
  for (i = 0; i < N; i++) {
    f = fl[i]; g = spr[f.s]; h = g.width / 2; f.y += f.v * dt; f.p += dt * 0.9; f.r += f.sp * dt;
    if (f.y > CH + h) { f.y = -h; f.x = Math.random() * CW; }
    var fx = f.x + Math.sin(f.p) * f.w, k = (f.y / 10 | 0) * GW + (fx / 10 | 0); cx.globalAlpha = MASK[k] ? f.a * 0.08 : f.a; cx.setTransform(Math.cos(f.r), Math.sin(f.r), -Math.sin(f.r), Math.cos(f.r), f.x + Math.sin(f.p) * f.w, f.y); cx.drawImage(g, -h, -h);
  }
}
function tick() { // starts / stops the loop; on visibilitychange, a Settings tap and every second
  var go = snowOn(clockNow()) && !paused();
  if (go) maskText();
  if (go && !raf) { if (!cv) mount(); cv.style.display = ''; last = performance.now(); raf = requestAnimationFrame(frame); }
  if (!go && (raf || cv)) { cancelAnimationFrame(raf); raf = 0; if (cv) cv.style.display = 'none'; }
}
export function initSnow() {
  window.__snow = function () { return { running: !!raf, frames: frames }; }; // read-only state for the tests and perf runs
  if (!inSeason(clockNow())) return;
  document.addEventListener('visibilitychange', tick); setInterval(tick, 1000); tick();
}
