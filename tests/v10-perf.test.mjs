// v10 perf overhaul: the slide ease, Frame Home today.json parsing (stale / last-good / pin), live event dedupe, chime patterns.
import assert from 'node:assert';
import fs from 'node:fs';
globalThis.window = globalThis; const ls = {}; globalThis.localStorage = { getItem: k => ls[k] ?? null, setItem: (k, v) => { ls[k] = String(v); }, removeItem: k => { delete ls[k]; }, key: () => null, length: 0 };
const { SNAP_EASE } = await import('../src/v10/model.js');
const { parseToday, changed, pickCountdown, covers, nextHours, wall } = await import('../src/v10/feed.js');
const { fresh, retryIn } = await import('../src/v10/live.js');
const fx = n => JSON.parse(fs.readFileSync(new URL('../src/v10/fixtures/' + n, import.meta.url)));

assert(/^cubic-bezier\(/.test(SNAP_EASE));

// ---- today.json: fixture parses; local wall times (no UTC shift)
const t = parseToday(fx('today.json'));
assert(t.weather && t.calendar && t.countdowns, 'all three sections');
assert.equal(new Date(wall('2026-10-28T18:30')).getHours(), 18, 'wall() is local time');
assert(t.calendar.events.length > 50 && t.calendar.events.every((e, i, a) => !i || a[i - 1].start <= e.start), 'events sorted');
assert(covers(t.calendar, new Date(2026, 9, 1), new Date(2026, 10, 1)), 'October covered by the window');
assert(!covers(t.calendar, new Date(2027, 0, 1), new Date(2027, 1, 1)), 'January 2027 is outside the window (no fallback: empty)');
assert(!t.meta.weather.stale && !t.meta.calendar.stale);
assert(nextHours(t.weather, new Date(2026, 9, 28, 18, 30)).length <= 4);
// stale feed: failed sections keep the last good data, flagged stale; the good one updates
const s = parseToday(fx('today-stale.json'), t);
assert.strictEqual(s.weather, t.weather, 'weather failed -> last good kept');
// v11: an ok:false calendar that still carries events (feed off/error + local events) renders them; one without events keeps the last good
assert(s.calendar !== t.calendar && s.calendar.events.length === 2 && s.calendar.events.every((e) => e.local), 'calendar ok:false with events -> rendered');
const sx = fx('today-stale.json'); delete sx.calendar.events;
assert.strictEqual(parseToday(sx, t).calendar, t.calendar, 'calendar failed, no events -> last good kept');
assert(s.meta.weather.stale && s.meta.calendar.stale && !s.meta.countdowns.stale);
const none = parseToday(fx('today-stale.json'));
assert.equal(none.weather, null, 'no last good -> null (page falls back to the old path)');
assert.equal(changed(t, t).calendar, false, 'same rev -> no re-render');
assert.equal(changed(null, t).calendar, true);
// countdown pin wins over a sooner one
const now = new Date(2026, 9, 28);
assert.equal(pickCountdown(fx('today.json').countdowns.items, now).title, 'Christmas', 'fixture soonest is Christmas');
assert.equal(pickCountdown([{ title: 'Soon', date: '2026-10-30' }, { title: 'Later', date: '2026-12-25' }], now).title, 'Soon', 'no pin -> soonest');
assert.equal(pickCountdown([{ title: 'Past', date: '2026-10-01', pin: true }, { title: 'Later', date: '2026-12-25' }], now).title, 'Later', 'a past pin is skipped');

// ---- live events: drop already-seen ids and expired events (ttl)
const ev = fx('events.json');
assert.equal(fresh(ev, 0).length, 1);
assert.equal(fresh(ev, ev.last).length, 0, 'seen id dropped');
assert.equal(fresh({ now: ev.now + 1000, events: ev.events }, 0).length, 0, 'older than ttl dropped');
assert.equal(fresh(null, 0).length, 0);
assert.deepEqual([0, 1, 2, 3, 9].map(retryIn), [5e3, 10e3, 30e3, 10e3, 10e3], 'backoff 5/10/30 s, then fast-poll 10 s');

// ---- chime: muted (Alex 2026-11-19); patterns are kept on PAT for a later unmute
const osc = []; window.AudioContext = function () { this.currentTime = 0; this.state = 'running'; this.destination = {};
  this.createOscillator = () => ({ frequency: {}, connect() {}, start() {}, stop() {}, set type(v) {} , get freq() { return this.frequency.value; } });
  this.createGain = () => ({ gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {} });
  const mk = this.createOscillator; this.createOscillator = () => { const o = mk(); osc.push(o); return o; }; };
const { playChime, FRAME_MUTE, PAT } = await import('../src/v10/chime.js');
const noon = new Date(2026, 9, 28, 12, 0);
assert.equal(FRAME_MUTE, true);
assert.equal(playChime(noon, 'door'), false);
assert.equal(playChime(noon, 'lightning'), false);
assert.equal(playChime(noon, 'none'), false);
assert.equal(playChime(noon, 'nope'), false);
assert.equal(osc.length, 0, 'FRAME_MUTE must not open an AudioContext or oscillator');
assert.equal(PAT.door.length, 2); assert.equal(PAT.lightning.length, 2); assert.equal(PAT.soft.length, 1);
// ---- static perf rules
const css = fs.readFileSync(new URL('../src/v10/v10.css', import.meta.url), 'utf8'), js = fs.readFileSync(new URL('../src/v10/dash.js', import.meta.url), 'utf8');
assert(!/(^|[;{\s])(-webkit-)?(backdrop-)?filter\s*:/.test(css.replace(/\/\*[\s\S]*?\*\//g, '')), 'no filter / backdrop-filter in v10.css');
(css.match(/transition\s*:[^;}]*/g) || []).forEach(t => assert(!/shadow|filter|width|height|top|left/.test(t), 'transition only on transform/opacity: ' + t));
assert(!/background-attachment\s*:\s*fixed/.test(css), 'no fixed backgrounds (full repaint on scroll)');
(js.match(/transition\s*=\s*[^;]*/g) || []).forEach(t => assert(!/shadow|filter|width|height/.test(t), 'dash.js transitions: ' + t));
assert(/will-change/i.test(js) || /willChange/.test(js), 'will-change set during motion');
assert(/#pages\{[^}]*will-change:transform/.test(css), 'the strip is a permanent layer');
assert(!/willChange = 'transform'/.test(js), 'will-change is not toggled on the strip');
assert(!/function (goTo|wireSwipe|dots)\(/.test(js), 'one page: no pager, no swipe strip, no page dots (Alex 11/9)');
const settleFn = js.slice(js.indexOf('function settle'), js.indexOf('// the flip clock'));
assert(/setTimeout\(function \(\) \{ if \(!busy\)/.test(settleFn) && /350/.test(settleFn), 'post-snap work waits out the last frame');
assert(/display = op < 0\.01 \? 'none'/.test(fs.readFileSync(new URL('../src/lib/ambient.js', import.meta.url), 'utf8')), 'a zero overlay is not composited');
const main = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
assert(!/import\s+'\.\/apps\/index\.js'/.test(main), 'legacy apps are a lazy chunk, not in the entry');
assert(/import\('\.\/more\.js'\)/.test(js) && /import\('\.\/apps-chunk\.js'\)/.test(js), 'max views + apps lazy');
console.log('v10-perf ok');

{ // countdown keeps its event picture (bundle-8 `image` field); unsafe values are dropped
  const now = new Date(2026, 9, 28);
  const c = pickCountdown([{ title: 'New car', date: '2026-11-19', image: 'img/countdowns/new-car.jpg', pin: true }], now);
  assert.equal(c.image, 'img/countdowns/new-car.jpg'); assert.equal(c.days, 22);
  assert.equal(pickCountdown([{ title: 'x', date: '2026-11-19', image: 'javascript:alert(1)' }], now).image, '');
  assert.equal(pickCountdown([{ title: 'x', date: '2026-11-19', image: "a.png') x" }], now).image, '');
  assert.equal(pickCountdown(fx('today.json').countdowns.items, now).image, 'img/countdowns/christmas.png');
}

// hybrid look: every rule gated by body.hy, static paint only (no transitions/animations/filters)
{
  const css = fs.readFileSync(new URL('../src/v10/hybrid.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.ok(!/transition|animation|@keyframes|filter\s*:|will-change/.test(css), 'hybrid.css must be static paint');
  css.replace(/@media[^{]*\{/g, '').split('}').map(r => r.split('{')[0].trim()).filter(Boolean).forEach(sel =>
    sel.split(',').forEach(s => assert.ok(/^(body)?\.hy\b/.test(s.trim()), 'ungated hybrid selector: ' + s)));
}
