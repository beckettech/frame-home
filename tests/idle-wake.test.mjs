// Sleep-screen wake: the waking tap is swallowed whole (down, up and the click), a click within 400 ms after wake too; wake lands on a fresh Today page.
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
  if (!e.stopped && type === 'click') tileClicks++;
  return e;
}
const gesture = () => ['pointerdown', 'touchstart', 'pointerup', 'touchend', 'mousedown', 'mouseup', 'click'].map(tap);
const I = await import('../src/lib/idle.js');
const config = (await import('../src/config.js')).default;
// wakeTap itself: go Home, swallow the rest of the tap for 400 ms
els.view.scrollTop = 300;
I.wakeTap({ preventDefault() {}, stopPropagation() {} });
assert.equal(location.hash, '#' + config.defaultApp);
assert.equal(els.view.scrollTop, 0);
assert.equal(I.inGuard(), true);
now += 350; assert.equal(I.eatGuarded({ type: 'click', preventDefault() {}, stopPropagation() {}, stopImmediatePropagation() {} }), true);
now += 100; assert.equal(I.eatGuarded({ type: 'click', preventDefault() {}, stopPropagation() {}, stopImmediatePropagation() {} }), false);

// sleep screen: same wake (whole tap swallowed, same 400 ms guard, back to Today at the top)
location.search = '?force=sleep'; const S = await import('../src/lib/sleep.js'); S.initSleep();
for (const t of ['pointerdown', 'touchstart', 'mousedown', 'pointerup', 'touchend', 'mouseup', 'click', 'keydown'])
  assert.ok(dl.some(l => l.t === t && l.o && l.o.capture === true && l.o.passive === false), t + ': sleep listener');
assert.equal(window.__sleepShowing, true, 'asleep'); assert.equal(els.sleep.className, '');
location.hash = '#packages'; openTile = 'packages'; els.view.scrollTop = 200; const m0 = mounts.length, c0 = tileClicks;
now += 1000; const evs = gesture();
assert.equal(window.__sleepShowing, false, 'woken from sleep'); assert.equal(els.sleep.className, 'hidden');
assert.ok(evs.every(e => e.stopped && e.prevented), 'whole sleep wake gesture swallowed'); assert.equal(tileClicks, c0);
assert.equal(location.hash, '#' + config.defaultApp); assert.equal(openTile, null); assert.equal(els.view.scrollTop, 0); assert.equal(mounts.length, m0 + 1);
now += 350; assert.ok(tap('click').stopped); assert.equal(tileClicks, c0, 'click within 400 ms after a sleep wake is swallowed');
now += 100; const evs2 = gesture(); assert.ok(evs2.every(e => !e.stopped && !e.prevented)); assert.equal(tileClicks, c0 + 1, 'tap after the guard works');
console.log('idle-wake: ok');
process.exit(0);
