// REMOVED: the old night-clock overlay (big dim clock) is gone by request. The screen now just follows the timed sleep (sleep.js:
// black screen 23:00-05:00 every day) and the ambient dark theme (ambient.js). These no-op exports stay so wake.js / overlay.js keep working.
export function isNightTime() { return false; }
export function wakeNight() {}
export function initNight() {}
