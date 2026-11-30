// Wake-tap repro (Alex 10/29): a NON-touch wake (sudden light change, HA motion, lightning) arms a 3 s guard so the finger already on its way does not open the tile under it.
import assert from 'node:assert';
const ls = {}; globalThis.localStorage = { getItem: k => ls[k] ?? null, setItem: (k, v) => { ls[k] = v; }, removeItem: k => { delete ls[k]; }, key: () => null, length: 0 };
const wl = {}; globalThis.window = globalThis;
globalThis.addEventListener = (t, f) => { (wl[t] = wl[t] || []).push(f); };
globalThis.dispatchEvent = e => { (wl[e.type] || []).forEach(f => f(e)); return true; };
let hash = '#calendar'; globalThis.location = { search: '', get hash() { return hash; }, set hash(v) { if (v === hash) return; hash = v; dispatchEvent(new Event('hashchange')); } };
const node = id => ({ id, className: '', style: { setProperty(k, v) { this[k] = v; } }, scrollTop: 0 });
const els = { view: node('view'), sleep: node('sleep') };
const dl = [];
globalThis.document = { getElementById: id => els[id] || null, addEventListener: (t, f, o) => dl.push({ t, f, o }) };
let now = 1e6; Date.now = () => now;
let tileClicks = 0, mounts = [], openTile = 'calendar';
addEventListener('hashchange', () => { openTile = null; mounts.push(location.hash); els.view.scrollTop = 0; });
function tap(type, target) {
  const e = { type, target, stopped: false, prevented: false, now: false, preventDefault() { this.prevented = true; }, stopPropagation() { this.stopped = true; }, stopImmediatePropagation() { this.stopped = this.now = true; } };
  for (const l of dl.filter(l => l.t === type)) { if (e.now) break; l.f(e); }
  if (!e.stopped && type === 'click') { if (target) target.clicks++; else tileClicks++; }
  return e;
}
const gesture = target => ['pointerdown', 'touchstart', 'pointerup', 'touchend', 'mousedown', 'mouseup', 'click'].map(t => tap(t, target));
const btn = sel => ({ clicks: 0, closest: q => q.split(',').includes(sel) ? {} : null });
const I = await import('../src/lib/idle.js');
// day-time guard is enforced the same way sleep.js does (eatGuarded on capture)
for (const t of ['pointerdown', 'touchstart', 'mousedown', 'pointerup', 'touchend', 'mouseup', 'click', 'keydown']) {
  document.addEventListener(t, e => { I.eatGuarded(e); }, { capture: true, passive: false });
}

I.quietGuard();
now += 300; let evs = gesture();
assert.ok(evs.every(e => e.stopped && e.prevented), 'tap right after a light wake is swallowed');
assert.equal(tileClicks, 0, 'tile under the finger did not open');
now += 2000; evs = gesture(); assert.equal(tileClicks, 0, 'still inside the 3 s window');
now += 800; evs = gesture(); assert.ok(evs.every(e => !e.stopped)); assert.equal(tileClicks, 1, 'taps work again after 3 s');

location.search = '?force=sleep'; const S = await import('../src/lib/sleep.js'); S.initSleep();
assert.equal(window.__sleepShowing, true);
now += 1000; S.wakeSleep(); assert.equal(window.__sleepShowing, false);
now += 300; evs = gesture(); assert.ok(evs.every(e => e.stopped)); assert.equal(tileClicks, 1, 'tap right after a motion wake from sleep is swallowed');
now += 3000; evs = gesture(); assert.equal(tileClicks, 2);

const dismiss = btn('#overlay'), banner = btn('#evb'), radar = btn('#lightning .lt-dismiss'), radarBody = btn('#lightning'), other = btn('#alertwrap');
now += 5000; I.quietGuard();
for (const [d, b] of [[0, dismiss], [500, banner], [2400, radar]]) { now += d; evs = gesture(b); assert.ok(evs.every(e => !e.stopped && !e.prevented), 'wake source UI gets the tap at +' + d); }
assert.deepEqual([dismiss.clicks, banner.clicks, radar.clicks], [1, 1, 1]);
evs = gesture(other); assert.ok(evs.every(e => e.stopped)); assert.equal(other.clicks, 0, 'other UI still guarded');
gesture(); assert.equal(tileClicks, 2, 'tile underneath still guarded');

now += 4000; I.quietGuard();
for (const d of [0, 500, 1900]) { now += d; evs = gesture(radarBody); assert.ok(evs.every(e => e.stopped && e.prevented), 'radar popup body tap at +' + d + ' is swallowed'); }
assert.equal(radarBody.clicks, 0, 'radar popup did not close from the wake tap');
evs = gesture(radar); assert.ok(evs.every(e => !e.stopped)); assert.equal(radar.clicks, 2, 'radar Dismiss still works inside the guard');
now += 3100; evs = gesture(radarBody); assert.ok(evs.every(e => !e.stopped)); assert.equal(radarBody.clicks, 1, 'radar popup body closes normally after 3 s');
now += 4000; window.__sleepShowing = true; S.wakeSleep();
assert.equal(window.__sleepShowing, false);
now += 500; evs = gesture(dismiss); assert.ok(evs.every(e => !e.stopped), 'Dismiss works right after a motion wake from sleep'); assert.equal(dismiss.clicks, 2);
now += 4000; I.wakeTap({ preventDefault() {}, stopPropagation() {} });
now += 100; evs = ['touchend', 'mouseup', 'click'].map(t => tap(t, dismiss)); assert.ok(evs.every(e => e.stopped)); assert.equal(dismiss.clicks, 2, 'touch-wake guard still swallows the rest of the tap');
console.log('wake-quiet: ok');
process.exit(0);
