// Build-time demo flag. VITE_DEMO=1 builds the preview (samples + fixed demo date); the default LIVE build has none of it.
// Under node (tests) there is no import.meta.env, so VITE_DEMO=1 in the environment turns the demo on there.
export var DEMO = typeof import.meta.env !== 'undefined' ? import.meta.env.VITE_DEMO === '1' : (typeof process !== 'undefined' && process.env.VITE_DEMO === '1');
// Test hooks (?force=..., ?lux=): on under node; builds replace this module (vite.config.js), LIVE builds get HOOKS = false.
export var HOOKS = true;
// Demo-only fixed "today": Sunday 2026-10-18 (time of day stays real). Live always uses the real clock.
export function clockNow() {
  var r = new Date();
  return DEMO ? new Date(2026, 9, 18, r.getHours(), r.getMinutes(), r.getSeconds()) : r;
}
