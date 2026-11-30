import { clockNow } from './demo.js';
// Theme: Light / Dark / Auto, persisted in localStorage ('theme.pref'). Auto is dark from local sunset
// until sunrise at config.weather.lat/lon (sun.js), the same rule as wxNight in ui.js. Polar night stays
// dark, polar day stays light. The light sensor is not used for Auto (it still drives brightness, the
// dim overlay and wake-on-change in ambient.js).
import { store, save } from './util.js';
import config from '../config.js';
import { sunTimes } from './sun.js';
export var KEY = 'theme.pref', MODES = ['light', 'dark', 'auto'];
var ambientDark = null, listeners = [], shown = null;
export function scheduleDark(d) {
  d = d || clockNow();
  var s = sunTimes(d, config.weather.lat, config.weather.lon);
  if (s && s.polar === 'night') return true;
  if (s && s.polar === 'day') return false;
  return !!(s && s.sunrise && s.sunset && (d < s.sunrise || d >= s.sunset));
}
// Pure: which theme is shown for a preference and a date. ambDark is ignored: Auto follows the sun only.
export function resolveTheme(pref, ambDark, d) {
  if (pref === 'light' || pref === 'dark') return pref;
  return scheduleDark(d || clockNow()) ? 'dark' : 'light';
}
export function getPref() { var p = store(KEY, 'auto'); return MODES.indexOf(p) >= 0 ? p : 'auto'; }
export function applyTheme() {
  var t = resolveTheme(getPref(), ambientDark, clockNow());
  if (t === shown) return t; shown = t; // ambient.js re-reports every sample: only a real change re-renders (v10 re-rendered all 3 pages every 2 s)
  if (typeof document !== 'undefined') document.documentElement.setAttribute('data-theme', t);
  listeners.forEach(function (f) { f(t); });
  return t;
}
export function setPref(p) { if (MODES.indexOf(p) < 0) return; save(KEY, p); applyTheme(); }
export function setAmbientDark(b) { ambientDark = typeof b === 'boolean' ? b : null; applyTheme(); }
export function onTheme(f) { listeners.push(f); }
export function initTheme() { applyTheme(); setInterval(applyTheme, 60e3); }
