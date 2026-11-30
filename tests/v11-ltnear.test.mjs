// Radar leaves the home page. A strike under 25 mi badges the weather tile; under 10 mi opens the weather radar once per storm.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { S } from '../src/v10/ui.js';
import * as MO from '../src/v10/more.js';
import * as L from '../src/lib/ltnear.js';

const src = (p) => fs.readFileSync(new URL('../src/' + p, import.meta.url), 'utf8');
const Q = L.LT_QUIET;

// ---- weather full screen has the radar tab ----
S.wxTab = 'radar'; S.lt = { live: true, show: true, miles: 7 }; S.ltDots = [{ dx: 7, dy: 0, ageMin: 1 }];
const radar = MO.maxWeather(new Date(2026, 9, 28, 18, 0));
assert(/class="wxmap"/.test(radar) && /class="on" aria-current="true" data-act="wx:radar"/.test(radar), 'radar tab is the weather radar');
assert(/Nearest 7 mi/.test(radar), 'the radar names the nearest strike');
assert(/10 mi/.test(radar), 'a live reading still shows the 10 mi ring');
S.lt = { live: false, show: false, miles: null };
const off = MO.maxWeather(new Date(2026, 9, 28, 18, 0));
assert(/Lightning data off/.test(off) && !/No lightning nearby/.test(off), 'no source says the data is off');
assert(!/>10 mi</.test(off), 'the radius is hidden when there is no source');
const set = MO.maxSettings(new Date(2026, 9, 28, 18, 0));
assert(/Lightning alert<span class="v">Off<\/span>/.test(set), 'the old alert stays off without an apiUrl');
assert(!/Alert radius/.test(set), 'the alert radius row is hidden while the alert is off');
S.wxTab = 'forecast'; S.ltDots = null; S.lt = null;
assert(!/class="wxmap"/.test(MO.maxWeather(new Date(2026, 9, 28, 18, 0))), 'forecast tab is not the map');

// ---- thresholds: 24.9 badges, 25 does not; 9.9 opens, 10 does not ----
let s = L.ltStep(null, 24.9, 0);
assert.equal(s.show, true); assert.equal(s.open, false); assert.equal(s.miles, 24.9);
s = L.ltStep(null, 25, 0);
assert.equal(s.show, false); assert.equal(s.open, false); assert.equal(s.miles, null);
s = L.ltStep(null, 9.9, 0);
assert.equal(s.show, true); assert.equal(s.open, true); assert.equal(s.armed, false);
s = L.ltStep(null, 10, 0);
assert.equal(s.show, true); assert.equal(s.open, false); assert.equal(s.miles, 10);

// ---- once per episode, then re-arm after 30 min with nothing inside 10 mi ----
s = L.ltStep(null, 7, 0);
assert.equal(s.open, true, 'first close strike opens');
s = L.ltStep(s, 7, 60e3);
assert.equal(s.open, false, 'the next poll does not open again');
s = L.ltStep(s, 6, 20 * 60e3);
assert.equal(s.open, false, 'still the same storm');
const quiet = s.closeAt + Q;
s = L.ltStep(s, null, quiet);
assert.equal(s.armed, true); assert.equal(s.open, false, '30 min clear re-arms without opening');
s = L.ltStep(s, 7, quiet + 1000);
assert.equal(s.open, true, 'a new close strike after the quiet opens once');

// ---- the badge clears 30 min after the last strike inside 25 mi ----
s = L.ltStep(null, 18, 0);
assert.equal(s.show, true); assert.equal(s.miles, 18);
s = L.ltStep(s, null, 29 * 60e3);
assert.equal(s.show, true); assert.equal(s.miles, 18, 'still inside the half hour');
s = L.ltStep(s, 24.9, 20 * 60e3);
assert.equal(s.show, true);
s = L.ltStep(s, null, 20 * 60e3 + Q - 1);
assert.equal(s.show, true);
s = L.ltStep(s, null, 20 * 60e3 + Q);
assert.equal(s.show, false); assert.equal(s.miles, null, 'clears at 30 min');

// ---- badge text; a dead feed draws nothing ----
assert(/18 mi/.test(L.ltBadge({ live: true, show: true, miles: 18 })));
assert.equal(L.ltBadge({ live: false, show: true, miles: 18 }), '');
assert.equal(L.ltBadge({ live: true, show: false, miles: 7 }), '');

// ---- miles are from the weather location, not a new setting ----
const home = { lat: 40.7128, lon: -74.0060 };
const dlat = 10 / (3958.7613 * Math.PI / 180);
const near = L.nearestMiles(home, [{ lat: home.lat + dlat, lng: home.lon, timestamp: 5 }], 5000);
assert(Math.abs(near - 10) < 0.05, '10 mi north ' + near);
assert.equal(L.nearestMiles(home, [{ lat: home.lat, lng: home.lon, timestamp: 0 }], 5000 + Q), null, 'a strike older than 30 min is ignored');
const dots = L.nearbyDots(home, [{ lat: home.lat + dlat, lon: home.lon, time: 5000 }], 5000, 40);
assert(Math.abs(dots[0].dy - 10) < 0.2 && Math.abs(dots[0].dx) < 0.2, 'dot is north of home');

// ---- the opener only switches the weather view; it does not start the screensaver or touch brightness ----
const dash = src('v10/dash.js');
const opener = dash.slice(dash.indexOf('function ltOpen'), dash.indexOf('function ltPaint'));
assert(/S\.wxTab = 'radar'/.test(opener));
assert(!/showIdle|hideIdle|setManual|wakeScreen/.test(opener), 'auto radar does not start photos or change the dim');
assert(dash.includes('ltBadge(S.lt)'));
assert.equal(L.LT_POLL_MS, 180000);
assert.equal(L.LT_FEED, 'https://pocketworld.org/api/lightning');
assert(!/[?&]k=|api[_-]?key|LIGHTNING_TOKEN/i.test(src('lib/ltnear.js') + fs.readFileSync(new URL('../device/frame-bridge/cgi-bin/lightning', import.meta.url), 'utf8')));

console.log('v11 lightning near tests passed');
