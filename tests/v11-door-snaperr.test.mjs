// v11 snap-lane errors (backend 9f3a924: door.json ok:false err 'snap', door.jpg keeps serving the last frame, rings arrive without `snap`)
// Browser run against the real backend: tests/integration/door-snaperr.mjs (npm run test:door-int)
import assert from 'node:assert';
import fs from 'node:fs';
const dash = fs.readFileSync(new URL('../src/v10/dash.js', import.meta.url), 'utf8');
const { doorCap } = await import('../src/v10/more.js'), NOW = Date.parse('2026-10-28T16:04:00-04:00');
const fetchDoor = dash.slice(dash.indexOf('function fetchDoor('), dash.indexOf('function setLive('));
// 1. tile: every tile (and door view) pull reads door.json first, so the snap err reaches the caption in small mode too
assert(/doorSnap\(big \? 0 : 320\)[^]*?return liveOn\(\) \? doorInfo\(\)\.then\(function \(x\) \{ j = x; doorFlags\(x\); \}, function \(\) \{\}\) : null;/.test(fetchDoor), 'tile pull: the jpg (backend tries the camera), then door.json');
assert(/S\.door\.err = !got \|\| doorDown; showDoor\(old\);/.test(fetchDoor), 'the caption follows that door.json: err shows and ok clears on the same pull');
assert(/if \(got && doorDown && j && j\.age != null\) S\.door\.at = \+clockNow\(\) - j\.age \* 1e3;/.test(fetchDoor), 'down: "Updated" is the last good frame, not the fetch time');
assert.equal(doorCap({ url: 'x', at: NOW - 6 * 60e3, err: true }, NOW).indexOf('<span class="old">No live image · Updated '), 0, 'tile caption while the snap lane is down');
// no extra polling: only while the home door square or the door view is on screen and awake, 45 s tile / 3 s view
assert(/gap = snapGap\(big, !S\.cams && !isMax\(route\), awake\(\)\);\n  if \(!gap\) return;/.test(dash), 'no pulls on the screensaver / asleep / hidden / under other views');
assert.equal((dash.match(/doorInfo\(\)/g) || []).length, 3, 'door.json callers: fetchDoor, checkCam (10 min), ringStart');
// 2. ring without `snap`: last frame if any (else empty) + "No live image", no pull loop
assert(/var down = !snap && e\.type === 'door' && e\.kind === 'ring' && !!S\.door;/.test(dash), 'snapless ring with a camera -> down banner');
assert(/down \? '<span class="evp" id="evp" data-down>' \+ \(S\.door\.url \? '<img id="evimg" src="' \+ S\.door\.url \+ '" alt="Front door">' : ''\) \+ '<\/span>'/.test(dash), 'last frame (or nothing) under the No live image caption');
assert(/\(snap \|\| down \? ' evsnap' : ''\)/.test(dash) && /if \(snap\) ringStart\(snap\); \/\/ after display/.test(dash), 'picture layout, but no ringStart without a rev');
// 3. recovery: door.json ok -> doorDown false before the next jpg -> err cleared on that pull (<= 60 s)
assert(/function doorFlags\(j\) \{ if \(!j\) return; doorDown = j\.ok === false;/.test(dash), 'ok:true clears doorDown');
assert(/^<span class="">Updated /.test(doorCap({ url: 'x', at: NOW - 5e3, err: false }, NOW)), 'recovered tile: plain Updated caption');
console.log('v11 snap-lane errors: tile, snapless ring, recovery ok');
