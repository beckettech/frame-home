import { clockNow, HOOKS } from './demo.js';
// Timed screen sleep: in-page black overlay between sleep.start and sleep.end (default 23:00-05:00).
// A touch wakes the page for sleep.touchWakeSeconds (default 120 s, NOT extended by further touches),
// then it returns to sleep. The first touch is swallowed. Optional screenHook URLs let an on-device
// helper physically blank/restore the backlight; the page never needs it.
import config from '../config.js';
import { wakeTap, eatGuarded, quietGuard } from './idle.js';
var el, awakeUntil = 0, last = null, qs = typeof location === 'undefined' ? '' : location.search, DAY = HOOKS && /force=day/.test(qs), FORCE = HOOKS && /force=sleep/.test(qs);
function mins(s) { var p = String(s).split(':'); return (+p[0]) * 60 + (+p[1] || 0); }
export function isSleepTime(d) {
  var c = config.sleep, now = d.getHours() * 60 + d.getMinutes(), s = mins(c.start), e = mins(c.end);
  if (s === e) return false;
  return s < e ? now >= s && now < e : now >= s || now < e; // crosses midnight when start > end
}
function hook(kind) {
  var u = config.sleep.screenHook && config.sleep.screenHook[kind]; if (!u) return;
  try { fetch(u, { mode: 'no-cors', cache: 'no-store' }).catch(function () {}); } catch (e) {}
}
export function sleepState(d) { // pure helper, also used by tests
  var on = !DAY && (FORCE || (config.sleep.enabled && isSleepTime(d || clockNow())));
  return on && Date.now() >= awakeUntil ? 'asleep' : on ? 'awake-temp' : 'day';
}
function tick() {
  var st = sleepState();
  if (st === 'day') awakeUntil = 0;
  el.className = st === 'asleep' ? '' : 'hidden';
  window.__sleepShowing = st === 'asleep';
  window.__sleepAwake = st === 'awake-temp';
  if (st !== last) { // physical screen hooks only on transitions: asleep -> off, anything else -> on
    if (st === 'asleep') hook('off'); else if (last === 'asleep' || last === null) hook('on');
    last = st;
  }
}
export function wakeSleep() { if (window.__sleepShowing) { quietGuard(); awakeUntil = Date.now() + (config.sleep.touchWakeSeconds || 120) * 1000; tick(); } }
export function initSleep() {
  el = document.getElementById('sleep');
  function act(e) {
    if (window.__sleepShowing) { wakeSleep(); wakeTap(e); e.stopImmediatePropagation(); } else eatGuarded(e); // same as idle: whole tap swallowed (guard in idle.js), back to Today
  }
  // Registered first (capture) so night/idle handlers never see the wake touch.
  ['pointerdown', 'touchstart', 'mousedown', 'pointerup', 'touchend', 'mouseup', 'click', 'keydown'].forEach(function (t) { document.addEventListener(t, act, { capture: true, passive: false }); });
  tick(); setInterval(tick, 1000);
  window.__sleepTest = function (state) { // console: __sleepTest('wake') etc.
    if (state === 'wake') wakeSleep(); return sleepState();
  };
}
