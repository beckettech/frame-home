import { DEMO } from './demo.js';
// Who is on the way home. Real source later: Home Assistant person/ETA entities (replace realArrivals()).
// Contract: every provider returns [{ name, minutes, sample? }]; the Today card shows only when the list is non-empty.
import { store, save } from './util.js';
export var SAMPLE_KEY = 'arrivals.sample';
export function realArrivals() { return []; } // TODO: map HA travel-time / proximity sensors to { name, minutes }
export function sampleArrivals() { return [{ name: 'Alex', minutes: 20, sample: true }]; } // labeled sample data, Alex and Sam only
export function sampleOn() { return !!store(SAMPLE_KEY, false); }
export function setSample(on) { save(SAMPLE_KEY, !!on); }
function valid(a) { return a && a.name && typeof a.minutes === 'number' && a.minutes >= 0; }
export function sortArrivals(l) { return l.slice().sort(function (a, b) { return a.minutes - b.minutes; }); }
export function getArrivals() {
  var real = realArrivals().filter(valid);
  if (real.length) return sortArrivals(real);
  return DEMO && sampleOn() ? sortArrivals(sampleArrivals()) : [];
}
export function nearest(l) { return l && l.length ? sortArrivals(l)[0] : null; }
export function minutesText(m) { m = Math.round(m); return m < 60 ? m + ' min' : Math.floor(m / 60) + ' hr' + (m % 60 ? ' ' + (m % 60) + ' min' : ''); }
export function label(a) { return a.name + ' is ' + minutesText(a.minutes) + ' from home'; }
