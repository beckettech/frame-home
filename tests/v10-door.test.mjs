// v10 door camera: "No camera yet" empty state (no button, no polling, no requests) and "Tap to go live" only when the camera is live
import assert from 'node:assert';
import fs from 'node:fs';
globalThis.window = globalThis; const ls = {}; globalThis.localStorage = { getItem: k => ls[k] ?? null, setItem: (k, v) => { ls[k] = String(v); }, removeItem: k => { delete ls[k]; }, key: () => null, length: 0 };
globalThis.document = { getElementById: () => null, addEventListener() {}, createElement: () => ({ style: {} }) }; globalThis.location = { search: '', hash: '' };
let calls = 0; globalThis.fetch = () => { calls++; return Promise.reject(new Error('no network in tests')); };
const config = (await import('../src/config.js')).default;
const { hasCamera, liveOn } = await import('../src/v10/live.js');
const { S } = await import('../src/v10/ui.js');
const more = await import('../src/v10/more.js');
const now = new Date(2026, 9, 28, 18, 30);

// 1) no camera configured (no snapshot URL) -> empty state everywhere, no button, no <img>
config.frameHome.live = ''; // this test is the no-live empty state; shipped config now points at Frame Home
assert.equal(config.door.snapshot, '', 'shipped config has no snapshot URL');
assert.equal(hasCamera(), false); assert.equal(liveOn(), false);
S.door = null;
for (const html of [more.maxDoor(now)]) {
  assert(/No camera yet/.test(html), 'empty state text');
  assert(!/dlive|Tap to go live/.test(html), 'no live button when there is no camera');
  assert(!/id="door(img|max)"/.test(html), 'no snapshot <img>');
}
// no polling / requests: the door timer bails out before any fetch when there is no camera
const dash = fs.readFileSync(new URL('../src/v10/dash.js', import.meta.url), 'utf8');
assert(/function doorKick\(\) \{\s*camKick\(\); clearTimeout\(doorT\); doorT = 0; if \(!S\.door \|\| !hasCamera\(\)\) return;/.test(dash), 'doorKick gated on hasCamera()');
assert(/var c = S\.cams && S\.cams\[S\.camI\], gap = snapGap\(false, !!c &&/.test(dash), 'camKick: nothing without a camera list from the server');
assert(/S\.door = hasCamera\(\) \?/.test(dash), 'S.door stays null (empty state) without a camera, outside the demo');
assert.equal(calls, 0, 'rendering the empty state made no requests');

// 2) camera present: "Tap to go live" only when it reports live:true
S.door = { url: 'blob:x', at: +now, live: false };
let h = more.maxDoor(now); assert(/id="doormax"/.test(h) && !/dlive/.test(h), 'live:false hides the button');
S.door.live = true; h = more.maxDoor(now); assert(/id="dlive"/.test(h) && /Tap to go live/.test(h), 'live:true shows it');
assert(/j && j\.live === true/.test(dash), 'door.json live flag drives the button (no answer -> hidden)');
config.door.snapshot = 'http://camera.invalid/snap.jpg'; assert.equal(hasCamera(), true, 'a snapshot URL turns the camera on'); config.door.snapshot = '';
console.log('v10-door ok');
