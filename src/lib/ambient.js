import { clockNow, HOOKS } from './demo.js';
import { store, save } from './util.js';
// Ambient light: auto brightness (software dim overlay), night dim/ink with hysteresis, and wake on
// sudden light change. Auto theme itself follows sunset (theme.js scheduleDark), not the sensor.
// Lux comes from (in order): ?lux=N test flag, window.__setLux(n), the on-device bridge
// (config.ambient.bridgeUrl), a Home Assistant sensor (config.ambient.haEntity).
// With no fresh reading it falls back to a time-of-day estimate (config.ambient.fallback).
import config from '../config.js';
import { boost } from './frame-settings.js';
import { onStateChange, haStates } from './ha.js';
import { wakeScreen } from './wake.js';
import { setAmbientDark, scheduleDark } from './theme.js';
var A, S = { lux: null, at: 0, smooth: null, slow: null, source: 'fallback', dark: false, since: 0, cand: null, level: 1, lastWake: 0, wakes: 0 };
var forced = HOOKS && typeof location !== 'undefined' && (/[?&]lux=([\d.]+)/.exec(location.search) || [])[1];
function clamp(x, a, b) { return Math.max(a, Math.min(b, x)); }
// Pure helpers (also exercised by tests/ambient.test.mjs)
export function fallbackLux(d, table) {
  var h = d.getHours() + d.getMinutes() / 60, t = table;
  for (var i = 1; i < t.length; i++) if (h <= t[i][0]) {
    var a = t[i - 1], b = t[i], f = (h - a[0]) / (b[0] - a[0] || 1);
    return Math.pow(10, Math.log(a[1]) / Math.LN10 * (1 - f) + Math.log(b[1]) / Math.LN10 * f); // log interpolation
  }
  return t[t.length - 1][1];
}
export function levelFor(lux, c) { // 0..1 screen level on a log curve: minLevel at 0 lux, 1.0 at fullLux
  var f = clamp(Math.log(lux + 1) / Math.log(c.fullLux + 1), 0, 1);
  return c.minLevel + (1 - c.minLevel) * f;
}
export function nightFlip(was, op) { return was ? op >= 0.25 : op > 0.45; } // sticky night ink: on above 0.45, off below 0.25
export var NIGHT_DWELL = 600000; // 10 min before night ink turns on or off
// Daytime (after sunrise, before sunset) the black overlay stops at 0.15 above the manual level, so a dim room
// can't grey the frame but the user's own dim is always honoured. manual == null keeps the old 0.15 cap.
export var MANUAL_MIN = 0.3;
export function manualLevel() { var m = +store('bright.manual', 1); return m >= MANUAL_MIN && m <= 1 ? m : 1; }
export function setManualLevel(m) { m = Math.max(MANUAL_MIN, Math.min(1, Math.round(m * 100) / 100)); save('bright.manual', m); apply(); return m; }
export function autoDimOn() { var v = store('bright.auto', null); return v === null ? config.ambient.autoBrightness !== false : v !== false; }
export function setAutoDim(on) { save('bright.auto', !!on); apply(); }
export function capDim(op, nightOk, manual) { var floor = 1 - (manual == null ? 1 : manual), cap = floor + 0.15 * (1 - floor); return nightOk || op <= cap ? op : cap; }
// Night overlay. A black scrim past ~0.34 cannot hold 4.5:1 on the date and the chips,
// so the dimmer manual (0.3) stops at NIGHT_OP_MAX and full manual (1) stays lighter.
export var NIGHT_OP_MAX = 0.32;
export var NIGHT_OP_BRIGHT = 0.18;
export function nightCap(manual) {
  var t = ((manual == null ? 1 : manual) - MANUAL_MIN) / (1 - MANUAL_MIN);
  if (t < 0) t = 0;
  if (t > 1) t = 1;
  return NIGHT_OP_MAX + (NIGHT_OP_BRIGHT - NIGHT_OP_MAX) * t;
}
export function dimFor(manual, auto, darkF, nightOk) {
  var op = capDim(1 - manual * auto * darkF, nightOk, manual), cap = nightCap(manual);
  return nightOk && op > cap ? cap : op;
}
// Night ink only while nightOk (scheduleDark: sunset until sunrise). A flip either way waits NIGHT_DWELL.
export function nightGate(st, op, now, nightOk) {
  if (!nightOk) { st.ncand = null; return st.night = false; }
  var want = nightFlip(st.night, op);
  if (want === !!st.night) { st.ncand = null; return !!st.night; }
  if (st.ncand !== want) { st.ncand = want; st.nsince = now; }
  if (now - st.nsince >= NIGHT_DWELL) { st.ncand = null; return st.night = want; }
  return !!st.night;
}
export function hysteresis(st, lux, now, c) { // returns new dark boolean; flips only after c.dwellSeconds beyond a threshold
  var cand = lux < c.darkBelow ? true : lux > c.lightAbove ? false : st.dark;
  if (cand === st.dark) { st.cand = null; return st.dark; }
  if (st.cand !== cand) { st.cand = cand; st.since = now; }
  if (now - st.since >= c.dwellSeconds * 1000) { st.cand = null; return cand; }
  return st.dark;
}
export function suddenChange(base, lux, c) {
  if (base == null || lux == null) return false;
  var d = Math.abs(lux - base);
  return d >= c.changeMinLux && (lux >= base * c.changeRatio || lux <= base / c.changeRatio);
}
function sample(lux, src) {
  var c = config.ambient, now = Date.now();
  if (!(lux >= 0)) return;
  S.lux = lux; S.at = now; S.source = src;
  if (c.wakeOnChange && suddenChange(S.slow, lux, c) && now - S.lastWake > c.cooldownSeconds * 1000) {
    S.lastWake = now; S.wakes++; S.slow = lux; wakeScreen('light');
  }
  S.slow = S.slow == null ? lux : S.slow + (lux - S.slow) * 0.1;
}
export function apply() {
  var c = config.ambient, now = Date.now(), live = S.lux != null && now - S.at < c.staleSeconds * 1000;
  var raw = live ? S.lux : fallbackLux(clockNow(), c.fallback);
  if (!live) { S.source = 'fallback'; S.slow = null; }
  S.smooth = S.smooth == null || S.live !== live ? raw : S.smooth + (raw - S.smooth) * 0.35; // EMA; snap when source switches
  S.live = live;
  if (c.autoNight) {
    // M-B: the first decision waits for a real reading (or the first poll to fail / no sensor), so a fallback guess at boot
    // can't hold the wrong theme for the dwell; it then decides immediately, no dwell
    if (!S.init && (live || S.polled || !c.bridgeUrl)) { S.init = true; S.dark = S.smooth < c.darkBelow; S.cand = null; }
    if (S.init) S.dark = hysteresis(S, S.smooth, now, c);
  } else S.dark = false;
  setAmbientDark(c.autoNight ? S.dark : null); // theme.js Auto follows sunset only; this still re-applies the theme each sample
  var auto = autoDimOn() ? Math.min(1, levelFor(S.smooth, c) * (1 + boost() / 100)) : 1, man = manualLevel(); // Frame Home boost lifts auto only; bright.auto can override the config flag
  S.level = man * auto;
  var nightOk = scheduleDark(clockNow()), op = dimFor(man, auto, S.dark ? c.darkLevelFactor : 1, nightOk); A.style.opacity = op.toFixed(3); A.style.display = op < 0.01 ? 'none' : '';
  S.night = nightGate(S, op, now, nightOk);
}
function poll() {
  var c = config.ambient; if (!c.bridgeUrl) return;
  var ctl = typeof AbortController === 'function' ? new AbortController() : null, t = ctl && setTimeout(function () { ctl.abort(); }, 3000);
  fetch(c.bridgeUrl, { cache: 'no-store', signal: ctl ? ctl.signal : undefined }).then(function (r) { return r.text(); }).then(function (txt) {
    var v; try { var j = JSON.parse(txt); v = typeof j === 'number' ? j : j.lux; if (j && j.ts) { var ts = j.ts < 1e12 ? j.ts * 1000 : j.ts; if (Date.now() - ts > c.staleSeconds * 1000) return; } } catch (e) { v = parseFloat(txt); }
    sample(+v, 'bridge');
  }).catch(function () {}).then(function () { clearTimeout(t); if (!S.polled) { S.polled = true; apply(); } });
}
export function initAmbient() {
  var c = config.ambient; A = document.getElementById('dim');
  document.documentElement.className += (config.ui && config.ui.blur === false ? '' : ' blur');
  window.__setLux = function (n) { sample(+n, 'manual'); apply(); return S; };
  window.__ambient = function () { return JSON.parse(JSON.stringify(S)); };
  if (!c.enabled) return;
  if (forced) { S.lux = +forced; S.at = Infinity; S.slow = +forced; sample = function () {}; }
  if (c.haEntity) {
    var cur = haStates()[c.haEntity]; if (cur) sample(parseFloat(cur.state), 'ha');
    onStateChange(function (e, ns) { if (e === c.haEntity && ns) sample(parseFloat(ns.state), 'ha'); });
  }
  poll(); setInterval(poll, (c.pollSeconds || 5) * 1000);
  apply(); setInterval(apply, 2000);
}
