// Friendly "Coming soon" note for features that are visible but not finished yet. Never an error.
import { h, layer } from './util.js';
var t = null, el = null;
export function comingSoon(what) {
  if (!el) { el = h('div', { id: 'soon', role: 'status' }); layer().appendChild(el); }
  el.textContent = '✨ ' + (what ? what + ' is' : 'This is') + ' coming soon. We’re still putting the finishing touches on it.';
  el.className = 'show'; clearTimeout(t); t = setTimeout(function () { el.className = ''; }, 3500);
}
