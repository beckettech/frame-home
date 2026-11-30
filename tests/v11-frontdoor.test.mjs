// The home front door square (Alex 11/9, 4:47 PM): the latest snapshot cover-fit, fetched through get() (X-Live-Key header,
// never a key in the URL) into a blob URL, every 45 s only while on screen and awake; old blob URLs revoked; calm fallbacks;
// a tap opens the live viewer as a manual open (no chime). Plus: a Post-it is never stacked right on top of the one under it.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import config from '../src/config.js';
import { camSq, camSet, doorSqCap, SLOT4, DOOR_STALE, homeTiles } from '../src/v10/ui.js';
const doorSq = (d, now) => camSq(null, 0, {}, d, now); // an older server: the Front door alone
import { snapGap, TILE_MS, snapView, REFETCH_MS } from '../src/v10/doorbell.js';
import { pileSpot, PILE_SEP } from '../src/v10/noteplace.js';
import * as live from '../src/v10/live.js';
const dash = readFileSync(new URL('../src/v10/dash.js', import.meta.url), 'utf8'), css = readFileSync(new URL('../src/v10/hybrid.css', import.meta.url), 'utf8');
const NOW = new Date(2026, 10, 9, 17, 20);

// 1. the transport: header key, blob URL, no key (or any ?k=) in a URL
const KEY = 'test-placeholder-key', seen = [];
config.frameHome = { live: 'http://frame-home.test:8080' }; config.dataBridge = '/cgi-bin/data';
globalThis.fetch = (u, o) => { seen.push({ u: String(u), h: (o && o.headers) || {} });
  if (/\?f=live$/.test(u)) return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ k: KEY }) });
  return Promise.resolve({ ok: true, status: 200, blob: () => Promise.resolve(new Blob(['jpg'])) }); };
const made = []; URL.createObjectURL = () => { const u = 'blob:door-' + made.length; made.push(u); return u; };
assert.equal(await live.bellSnap(), 'blob:door-0', 'HA doorbell snapshot -> a blob URL');
assert.equal(await live.doorSnap(320), 'blob:door-1', 'Reolink snapshot -> a blob URL');
assert.equal(await live.camSnap('front/1'), 'blob:door-2', '/camera/<id>/snapshot.jpg -> a blob URL');
const CAMS = [{ id: 'drive', name: 'Driveway', kind: 'blink', live: false }, { id: 'front', name: 'Front door', kind: 'doorbell', live: true }];
globalThis.fetch = (u, o) => { seen.push({ u: String(u), h: (o && o.headers) || {} }); return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(CAMS) }); };
assert.deepEqual(await live.camList(), CAMS, '/cameras.json (mocked)');
const snaps = seen.filter(s => !/\?f=live$/.test(s.u));
assert.deepEqual(snaps.map(s => s.u), ['http://frame-home.test:8080/doorbell/snapshot.jpg', 'http://frame-home.test:8080/live/door.jpg?w=320', 'http://frame-home.test:8080/camera/front%2F1/snapshot.jpg', 'http://frame-home.test:8080/cameras.json']);
for (const s of snaps) { assert.equal(s.h['X-Live-Key'], KEY, 'key in the header'); assert.ok(!s.u.includes(KEY) && !/[?&](k|key)=/.test(s.u), 'no key in the URL: ' + s.u); }
assert.match(dash, /\(S\.door\.ha \? bellSnap\(big \? 0 : tileThumbMax\(\)\) : doorSnap\(big \? 0 : 320\)\)/, 'the square uses the same pull as the door tile');

// 2. cadence: 45 s while a door tile is on screen, 3 s in the door view, paused when hidden / asleep / off screen
assert.equal(TILE_MS, 45e3); assert.equal(snapGap(false, true, true), 45e3); assert.equal(snapGap(true, false, true), 3e3);
assert.equal(snapGap(false, false, true), 0, 'not on screen: paused'); assert.equal(snapGap(false, true, false), 0, 'document.hidden / screensaver / asleep: paused');
assert.equal(snapGap(true, true, false), 0);
assert.match(dash, /function awake\(\) \{ return !window\.__sleepShowing && !document\.hidden; \}/, 'awake() includes document.hidden');
assert.match(dash, /document\.addEventListener\('visibilitychange', doorKick\)/, 'visible again: the pull restarts');
assert.match(dash, /gap = snapGap\(big, !S\.cams && !isMax\(route\), awake\(\)\)/, 'home on an older server (list mode: camKick); no page 3');

// 3. blob URLs: the previous frame is revoked once the new one shows; a jpg that fails to decode is revoked at once
const show = /function showDoor\(old\) \{[\s\S]*?\n\}/.exec(dash)[0];
assert.match(show, /ids = \['doorimg', 'doormax', 'doorsq'\]/, 'the home square gets each new frame');
assert.match(show, /if \(old && old !== S\.door\.url\) URL\.revokeObjectURL\(old\);/, 'old blob revoked');
assert.match(dash, /function \(x\) \{ URL\.revokeObjectURL\(url\); throw x; \}/, 'bad jpg: its blob revoked');
assert.match(show, /\$\('doorsqc'\)\.textContent = doorSqCap\(S\.door, clockNow\(\)\)/, 'the time updates with the frame');

// 4. the states: calm, never an error look
const calm = h => { assert.ok(!/err|fail|warn|red|No live image|unavailable/i.test(h), 'calm: ' + h); return h; };
let h = calm(doorSq(null, NOW)); assert.match(h, /class="dsq0"[^>]*><svg[\s\S]*<b>Front door<\/b><span>not set up<\/span>/); assert.ok(!/<img/.test(h));
h = calm(doorSq({ url: '', at: 0, err: true }, NOW)); assert.match(h, /<span>Offline<\/span>/, 'a camera that fails with no frame yet: Offline (Tester 34c0fa0), not "not set up"');
assert.match(calm(camSq(null, 0, {}, null, NOW, 'down')), /<span>Offline<\/span>/, 'key present, Frame Home / HA down: Offline');
assert.match(calm(camSq(null, 0, {}, null, NOW, 'wait')), /<span>Connecting…<\/span>/, 'key present, first reply pending (slow): Connecting…');
assert.match(calm(camSq(null, 0, {}, null, NOW, '')), /<span>not set up<\/span>/, 'no key: not set up');
assert.match(calm(camSq([{ id: 'x', name: 'Yard' }], 0, { x: { url: '', at: 0, err: true } }, null, NOW, '')), /<span>Offline<\/span>/, 'HA down (snapshots fail): Offline');
h = calm(doorSq({ url: '', at: 0, err: false }, NOW)); assert.match(h, /Connecting…/);
const at = +NOW - 30e3;
h = calm(doorSq({ url: 'blob:x', at, err: false }, NOW)); assert.match(h, /<img id="doorsq" src="blob:x"/); assert.match(h, /<div class="dsqc"><b>Front door<\/b><\/div>/); assert.doesNotMatch(h, /Cameras|Updated|last seen/, 'Alex 12:23 PM: the tile is the name only');
assert.equal(doorSqCap({ url: 'blob:x', at, err: true }, NOW), 'last seen 5:19 PM', 'snapshot failed: last seen over the last good frame');
assert.equal(doorSqCap({ url: 'blob:x', at: +NOW - DOOR_STALE - 1, err: false }, NOW), 'last seen 5:17 PM', 'stale: last seen');
assert.match(doorSq({ url: 'blob:x', at, err: true }, NOW), /<img id="doorsq"/, 'the last good frame stays');
assert.match(css, /\.hy #stage \.dsqb img\{display:block;width:100%;height:100%;object-fit:cover\}/, 'cover-fit');
assert.ok(!/:has\(/.test(css), 'no :has() (old WebView)');
const sq = homeTiles().find(t => t.id === SLOT4.id); assert.equal(sq.h, homeTiles()[1].h, 'the same height as the other tiles');

// 5. Cameras: the list from /cameras.json (no hardcoded ids), the first doorbell primary, bad / unknown entries dropped
const set = camSet([...CAMS, { id: 'yard', name: 'Backyard', kind: 'blink' }, { id: '', kind: 'blink' }, { id: 'x', kind: 'nest' }, null]);
assert.deepEqual(set.map(c => c.id), ['front', 'drive', 'yard'], 'doorbell first, then the list order; bad entries dropped');
assert.equal(set[2].live, false, 'live is only ever true when the server says so');
assert.equal(camSet(undefined), null, 'no list: the older-server path'); assert.deepEqual(camSet([]), []);
assert.ok(!/['"](blink\d|driveway|backyard)['"]/i.test(dash.replace(/var DEMO_CAMS[^\n]*\n/, '').replace(/if \(DEMO_CAMS\) setCams[^\n]*\n/, '')), 'no camera ids in the code (demo mock only)');
const snapsOf = { front: { url: 'blob:f', at, err: false }, drive: { url: 'blob:d', at, err: true } };
h = calm(camSq(set, 0, snapsOf, null, NOW)); assert.match(h, /<img id="camsq" src="blob:f"/); assert.match(h, /<div class="dsqc"><b>Front door<\/b><\/div>/); assert.doesNotMatch(h, /Cameras|Updated/);
assert.match(calm(camSq([{ ...set[0], name: 'Front door Fluent' }], 0, snapsOf, null, NOW)), /<b>Front door<\/b><\/div>/, 'the doorbell is "Front door" whatever HA calls it');
assert.doesNotMatch(h, /dsqd|data-act="cam:/, 'three cameras: no dots, the front door only (Alex 12:36 PM)');
h = calm(camSq(set, 1, snapsOf, null, NOW)); assert.match(h, /<b>Driveway<\/b><\/div>/); assert.doesNotMatch(h, /last seen/, 'a failed Blink: its last frame, name only (the pop-up says last seen)');
h = calm(camSq(set, 2, snapsOf, null, NOW)); assert.match(h, /<b>Backyard<\/b><span>Connecting…/);
assert.ok(!/data-act="cam:/.test(camSq(set.slice(0, 1), 0, snapsOf, null, NOW)), 'one camera: no dots');
assert.match(calm(camSq([], 0, {}, null, NOW)), /<b>Cameras<\/b><span>not set up/, 'an empty list: calm');
assert.match(dash, /camList\(\)\.then\(function \(l\) \{ S\.camNet = ''; setCams\(camSet\(l\)\); \}, function \(x\) \{ var n = x && \(x\.status === 404 \|\| x\.nokey\) \? '' : 'down';[^\n]*if \(x && x\.status === 404\) setCams\(null\); \}\);/, '404 (Frame Home 0.4.0): the [REDACTED] paths alone; other failures: Offline');
const sc = /function setCams\(list\) \{[\s\S]*?\n\}/.exec(dash)[0];
assert.match(sc, /URL\.revokeObjectURL\(S\.camSnap\[k\]\.url\); delete S\.camSnap\[k\];/, 'a camera that left the list: its slot and blob go');
assert.match(sc, /if \(!list \|\| S\.camI >= list\.length\) S\.camI = 0;/);
const pc = /function pullCam\(c\) \{[\s\S]*?\n\}/.exec(dash)[0];
assert.match(pc, /camSnap\(c\.id\)/); assert.match(pc, /if \(old\) URL\.revokeObjectURL\(old\);/, 'old blob revoked'); assert.match(pc, /function \(x\) \{ URL\.revokeObjectURL\(url\); throw x; \}/);
assert.match(dash, /gap = snapGap\(false, !!c && !isMax\(route\), awake\(\)\)/, 'list mode: 45 s on screen, paused when hidden');
assert.match(dash, /function doorKick\(\) \{\n  camKick\(\);/, 'every door wake-up (view change, visibility, 15 s check) re-arms the camera timer');

// 6. tap: live:true doorbell -> the live viewer, no chime, a manual open; else a snapshot viewer with Refresh
assert.match(dash, /if \(p\[0\] === 'camopen'\) \{ camOpen\(\); return; \}/);
const open = /function camOpen\(\) \{[^\n]*\}/.exec(dash)[0];
assert.match(open, /if \(!S\.cams\) return doorOpen\(\);/, 'older server: the doorbell viewer / door view');
assert.match(open, /if \(c\.live && c\.kind === 'doorbell'\) bell\.ring\(\{ type: 'door', kind: 'live', title: 'Front door' \}, POP_MAX\); else camPop\(c\);/);
assert.ok(!/playChime|plan\(/.test(open + /function doorOpen\(\) \{[^\n]*\}/.exec(dash)[0]), 'no chime');
const pop = /function camPop\(c\) \{[\s\S]*?\n\}/.exec(dash)[0];
assert.match(pop, /class="dpx"/); assert.match(pop, /id="dpr"[^\n]*\(c\.wake \? wakeLab\(c\) : 'Refresh'\)/); assert.ok(!/bellStream|liveUrl/.test(pop), 'no live stream for a snapshot camera');
assert.match(dash, /open: function \(e\) \{\n    camPopClose\(\);/, 'a ring replaces a snapshot viewer (one pop-up)');

// Blink tap (Frame Home 0.4.1): the cached still at once, one refetch ~5 s later, one retry if that fails; closing cancels
{ let now = 0, q = []; const t = { setTimeout: (f, ms) => (q.push({ f, at: now + ms }), q.length), clearTimeout: id => { q[id - 1] = null; } };
  const run = async ms => { now += ms; for (let i = 0; i < q.length; i++) { const e = q[i]; if (e && e.at <= now) { q[i] = null; e.f(); await new Promise(r => setTimeout(r, 0)); } } };
  let shown = 0, pulls = 0, fail = false; const ui = { show: () => shown++, pull: () => (pulls++, fail ? Promise.reject(new Error('x')) : Promise.resolve()) };
  let stop = snapView(ui, t); assert.equal(shown, 1, 'cached still at once'); assert.equal(pulls, 0, 'no fetch on open');
  assert.equal(REFETCH_MS, 5e3); await run(4999); assert.equal(pulls, 0); await run(1); assert.equal(pulls, 1, 'refetch at 5 s');
  await run(60e3); assert.equal(pulls, 1, 'only once'); stop();
  q = []; fail = true; pulls = 0; stop = snapView(ui, t); await run(5e3); assert.equal(pulls, 1); await run(5e3); assert.equal(pulls, 2, 'a failed refetch retries once');
  await run(60e3); assert.equal(pulls, 2, 'then stops'); stop();
  q = []; pulls = 0; stop = snapView(ui, t); await run(2e3); stop(); await run(10e3); assert.equal(pulls, 0, 'closed before 5 s: no fetch'); }
assert.match(dash, /if \(x && x\.status === 404 && S\.cams\) setCams\(S\.cams\.filter\(function \(y\) \{ return y\.id !== c\.id; \}\)\)/, 'unknown id (404): that slot is disabled');
assert.match(dash, /function camPopClose\(\) \{ camStop\(\);/, 'closing stops the refetch');
assert.match(readFileSync(new URL('../src/v10/live.js', import.meta.url), 'utf8'), /get\('\/camera\/' \+ encodeURIComponent\(id\) \+ '\/snapshot\.jpg'\)/, 'opaque id, encoded');

// 7. pile: each note at least PILE_SEP (x or y) from the note under it, still stable per id
const box = homeTiles()[3]; let under = null, near = 0;
for (let i = 0; i < 600; i++) { const id = 'n' + (i * 7919).toString(36), s = pileSpot(id, box, 150, under);
  assert.deepEqual(s, pileSpot(id, box, 150, under), 'stable');
  if (under) assert.ok(Math.abs(s.x - under.x) >= PILE_SEP - 1 || Math.abs(s.y - under.y) >= PILE_SEP - 1, 'separated'); else near++;
  assert.ok(s.x >= box.x && s.y >= box.y && s.x + 150 <= box.x + box.w && s.y + 150 <= box.y + box.h, 'inside the photo'); under = s; }
assert.match(dash, /pileSpot\(notes\[i\]\.id, box, PILE_NOTE, under\); under = sp;/);
console.log('v11 frontdoor ok');
