import config from '../config.js';
// Wake-tap helpers, shared with sleep.js: swallow the waking event and go Home.
var guard = 0, quiet = false;
function eat(e) { e.preventDefault(); e.stopPropagation(); }
function home() {
  var h = '#' + config.defaultApp;
  if (location.hash !== h) location.hash = h; else window.dispatchEvent(new Event('hashchange'));
  var v = document.getElementById('view'); if (v) v.scrollTop = 0;
}
export function wakeTap(e) { eat(e); guard = Date.now() + 400; quiet = false; home(); }
export function quietGuard() { guard = Date.now() + 3000; quiet = true; }
// ...except on the UI the wake source itself put up (overlay, event banner, the lightning popup's Dismiss): that tap is meant for it.
function own(e) { var t = e.target; return quiet && !!(t && t.closest && t.closest('#overlay,#evb,#lightning .lt-dismiss')); }
export function inGuard(e) { return Date.now() < guard && !(e && own(e)); }
export function eatGuarded(e) { if (e.type !== 'keydown' && inGuard(e)) { eat(e); e.stopImmediatePropagation(); return true; } return false; }
