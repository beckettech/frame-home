// v10 frame side of the Frame Home server reconcile (Oct 28) + the Lead defaults: events banner plan (quiet hint, lightning
// dedupe, no auto-jump), long-poll bootstrap / 401 / 503, calendar only from today.json, stale "old data" badge, countdown pin.
import assert from 'node:assert';
import fs from 'node:fs';
globalThis.window = globalThis; const ls = {}; globalThis.localStorage = { getItem: k => ls[k] ?? null, setItem: (k, v) => { ls[k] = String(v); }, removeItem: k => { delete ls[k]; }, key: () => null, length: 0 };
globalThis.document = { getElementById: () => null, addEventListener() {}, createElement: () => ({ style: {} }) }; globalThis.location = { search: '', hash: '' };
const src = n => fs.readFileSync(new URL('../src/' + n, import.meta.url), 'utf8');
const fx = n => JSON.parse(fs.readFileSync(new URL('../src/v10/fixtures/' + n, import.meta.url)));
const { plan, sound, BANNER_MS } = await import('../src/v10/events.js');
const { fresh, retryIn } = await import('../src/v10/live.js');
assert.deepEqual([0, 1, 2, 3, 9].map(retryIn), [5e3, 10e3, 30e3, 10e3, 10e3], '503 busy / errors: 5, 10, 30 s then 10 s');
const { parseToday, pickCountdown, oldData } = await import('../src/v10/feed.js');
const { normalize } = await import('../src/lib/countdowns.js');
const T = +new Date(2026, 9, 28, 19, 0);

// ---- sound: bek-frame-home live.py sounds() field names - `chime` plays normally, `quiet` inside quiet hours
assert.deepEqual(sound({ type: 'door', kind: 'ring', chime: 'door', quiet: 'soft' }), { chime: 'door' }, 'door: door chime');
assert.deepEqual(sound({ type: 'door', kind: 'ring', chime: 'door', quiet: 'soft' }, true), { chime: 'soft' }, 'door in quiet hours: soft');
assert.deepEqual(sound({ type: 'lightning', kind: 'near', mi: 6, chime: 'lightning', quiet: 'none' }), { chime: 'lightning' });
assert.equal(sound({ type: 'lightning', kind: 'near', mi: 6, chime: 'lightning', quiet: 'none' }, true), null, 'far lightning silent in quiet hours');
assert.deepEqual(sound({ type: 'lightning', kind: 'near', mi: 2.5 }, true), { chime: 'lightning' }, 'no fields: <= 3 mi stays loud (server default)');
assert.equal(sound({ type: 'door', kind: 'package' }, true), null, 'no fields: package silent in quiet hours');
assert.deepEqual(sound({ type: 'door', kind: 'package' }), { chime: 'soft' }, 'no fields: package soft');
assert.equal(sound({ type: 'lightning', kind: 'clear' }), null, 'clear never chimes');
assert.equal(sound({ type: 'door', kind: 'ring', chime: 'none', quiet: 'none' }), null, 'chime none stays silent');
const fsSrc = src('lib/frame-settings.js'); assert(/quiet = \{ start: q\.start, end: q\.end \}/.test(fsSrc), 'settings quiet {start,end} as in app.py DEFAULTS');

// ---- banner plan: door, package, lightning and test all get a banner; tap targets; no auto-jump
let st = { near: 0 };
const door = plan(fx('events.json').events[0], st, T);
assert.equal(door.go, 'door'); assert.equal(door.title, 'Someone is at the door'); assert(door.wake, 'door (soft chime) wakes the screen');
assert.equal(plan({ type: 'door', kind: 'package' }, st, T).go, 'app/packages', 'package -> the Packages app (no page 3)');
const tst = plan({ type: 'info', kind: 'test', title: 'Chime check', chime: 'soft', quiet: 'none' }, st, T); assert(/^Test/.test(tst.title) && tst.go === '' && tst.wake, 'test says Test, soft chime, wakes');
assert(!plan({ type: 'info', kind: 'test', chime: 'soft', quiet: 'none' }, st, T, true).wake, 'test in quiet hours: silent, no wake');
const n1 = plan({ type: 'lightning', kind: 'near', mi: 6.2, dir: 'SW', title: 'Lightning 6 mi SW' }, st, T);
assert.equal(n1.go, 'radar'); assert.equal(n1.sub, '6 mi SW');
assert.equal(plan({ type: 'lightning', kind: 'near', mi: 5 }, st, T + 60e3), null, "a restart mid-storm repeating 'near' is deduped");
assert(plan({ type: 'lightning', kind: 'clear' }, st, T + 120e3), 'clear shows "all clear"');
assert(plan({ type: 'lightning', kind: 'near', mi: 5 }, st, T + 180e3), 'after clear a new storm alerts again');
for (const k of ['close', 'quiet', 'home']) assert.equal(plan({ type: 'lightning', kind: k }, { near: 0 }, T), null, 'no lightning kind ' + k);
assert.equal(BANNER_MS, 30e3, 'auto-dismiss ~30 s');
const dash = src('v10/dash.js');
assert(!/location\.hash = 'door'/.test(dash.slice(dash.indexOf('function initDoor'), dash.indexOf('function initDoor') + 800)), 'events never auto-jump to the door view');
assert(/evT = setTimeout\(hideBanner, BANNER_MS\)/.test(dash) && /p\[0\] === 'evb'\) openBanner\(\)/.test(dash), 'banner auto-dismisses and opens on tap');

// ---- long-poll: since=0 bootstrap keeps the first (in-ttl) event; ids from boot time; 401 drops the key; no wait=; 30 s abort
const j = fx('events.json');
assert.equal(fresh(j, 0).length, 1, 'since=0 does not drop the first event');
assert.equal(fresh(j, j.last).length, 0, 'seen ids dropped');
assert.equal(fresh({ now: j.now + 500, events: j.events }, 0).length, 0, 'past ttl dropped');
const live = src('v10/live.js');
assert(!/[?&]wait=/.test(live), 'wait= is ignored by the server, not sent');
assert(/r\.status === 401\) key = null/.test(live) && /ac\.abort\(\); \}, 30e3\)/.test(live), '401 -> re-read key; 30 s client abort');

// ---- calendar: today.json first; v11-calfix restored the frame ICS fallback (tests/v11-calfix.test.mjs); last good survives a failed or missing section
assert(fs.existsSync(new URL('../src/v10/cal-chunk.js', import.meta.url)), 'calendar fallback chunk is back (the frame has no today.json)');
const bx = fx('today-stale.json'); delete bx.calendar.events; bx.calendar.feed = 'error'; // v11: an ok:false section *with* events renders them (tests/v11-*.test.mjs)
const good = parseToday(fx('today.json')), bad = parseToday(bx, good);
assert.equal(bad.calendar, good.calendar, 'failed calendar keeps the last good events');
assert(/if \(r\.status === 404\) \{ if \(!valid\) cacheDel/.test(src('lib/data-bridge.js')), 'a 404 does not wipe the last good today.json');
assert(/function isToday\(j\) \{ return !!j && j\.v === 1; \}/.test(dash), 'only a {"v":1} body replaces the feed (401 text is ignored)');
// `to` is inclusive: the window ends at the end of that day
assert.equal(good.calendar.to, +new Date(2027, 0, 3), 'to=2027-01-02 covers all of Jan 2');

// ---- "old data" badge: stale/failed sections, or weather > 3 h / calendar > 6 h; fresh -> none; no data -> none
const now = (fx('today.json').gen + 900) * 1000;
assert.equal(oldData(good, 'weather', now), 0); assert.equal(oldData(good, 'calendar', now), 0, 'fresh: no badge');
assert(oldData(bad, 'calendar', now) > 0 && oldData(bad, 'weather', now) > 0, 'stale sections get the badge with their last good time');
assert(oldData(good, 'weather', now + 3.1 * 3600e3) > 0 && !oldData(good, 'calendar', now + 3.1 * 3600e3), 'weather old after 3 h, calendar not yet');
assert(oldData(good, 'calendar', now + 6.1 * 3600e3) > 0, 'calendar old after 6 h');
assert.equal(oldData(parseToday(fx('today-stale.json')), 'weather', now), 0, 'nothing shown -> no badge');

// ---- countdown: soonest by default, a pin wins; Frame Home settings {name,date} accepted
const d = new Date(2026, 9, 28);
assert.equal(pickCountdown([{ title: 'A', date: '2026-12-01' }, { title: 'B', date: '2026-11-02' }], d).title, 'B', 'soonest');
assert.equal(pickCountdown([{ title: 'A', date: '2026-12-01', pin: true }, { title: 'B', date: '2026-11-02' }], d).title, 'A', 'pin honored');
assert.equal(pickCountdown([{ name: 'Trip', date: '2026-11-02' }], d).title, 'Trip', 'settings shape {name,date}');
assert.equal(normalize({ name: 'Trip', date: '2026-11-02' }).title, 'Trip');
console.log('v10-reconcile ok');
