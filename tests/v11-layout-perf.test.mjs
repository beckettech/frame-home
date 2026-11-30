// Home layout perf pass: tile thumbs, serial snaps, idle off-screen pages, coalesced tick, cheap sky/Post-it paint.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { thumbUrl, TILE_MAX, tileThumbMax, camSnap, bellSnap, doorSnap } from '../src/v10/live.js';
import config from '../src/config.js';

const dash = readFileSync(new URL('../src/v10/dash.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../src/v10/hybrid.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const live = readFileSync(new URL('../src/v10/live.js', import.meta.url), 'utf8');
const ui = readFileSync(new URL('../src/v10/ui.js', import.meta.url), 'utf8');

assert.equal(TILE_MAX, 275);
assert.equal(tileThumbMax(), 275); // node: dpr defaults to 1
assert.match(live, /export function thumbUrl/);
assert.match(live, /275 \* dpr/);
assert.match(live, /max \/ Math\.min\(w, h\)/, 'F2: scale by short side');
assert.match(live, /max \/ Math\.min\(img\.width, img\.height/, 'F2: Image path short side');
assert.match(dash, /camBusy \|\| doorBusy/, 'one snapshot at a time');
assert.match(dash, /thumbUrl\(b, tileThumbMax\(\)\)/, 'demo cams downscaled');
assert.match(dash, /bellSnap\(big \? 0 : tileThumbMax\(\)\)/);
assert.match(dash, /function thumbPhoto\(/, 'photo-of-the-day downscaled to tile size');
assert.match(dash, /tickN % 15 === 0/, '15 s wake coalesced into tick');
assert.match(dash, /tickN % 30 === 0\) expireNotes/, 'expireNotes coalesced into tick');
assert.ok(!/setInterval\(expireNotes/.test(dash), 'no separate expireNotes interval');
assert.ok(!/setInterval\(function \(\) \{ if \(!doorT\) doorKick/.test(dash), 'no separate 15 s interval');
assert.ok(!/warmSwipe|dirty\[page [+-]|goTo\(/.test(dash), 'one page: no neighbour warm-up or pager left');
assert.match(ui, /decoding="async"/, 'tile imgs decode async');
assert.ok(!/radial-gradient/.test(css), 'no radial-gradient sky glow');
assert.ok(!/0 14px 14px -12px|0 16px 16px -12px/.test(css), 'no big soft Post-it blur');
assert.match(css, /box-shadow:0 1px 1px rgba\(0,0,0,\.18\),0 3px 4px/);
// thumbUrl: no DOM -> original blob URL
const blob = new Blob([new Uint8Array([0xff, 0xd8, 0xff])], { type: 'image/jpeg' });
let n = 0; URL.createObjectURL = () => 'blob:t' + (++n);
assert.equal(await thumbUrl(blob, 320), 'blob:t1');

// camSnap still uses the header key and /camera/<id>/… (regression)
config.frameHome = { live: 'http://frame-home.test:8080' }; config.dataBridge = '/cgi-bin/data';
const seen = [];
globalThis.fetch = (u, o) => { seen.push({ u: String(u), h: (o && o.headers) || {} });
  if (/\?f=live$/.test(u)) return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ k: 'k' }) });
  return Promise.resolve({ ok: true, status: 200, blob: () => Promise.resolve(blob) }); };
assert.equal(await camSnap('front'), 'blob:t2');
assert.ok(seen.some(s => /\/camera\/front\/snapshot\.jpg$/.test(s.u) && s.h['X-Live-Key'] === 'k'));
assert.ok(!seen.some(s => /[?&](k|key)=/.test(s.u)));

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const style = readFileSync(new URL('../src/style.css', import.meta.url), 'utf8');
assert.doesNotMatch(html, /id="idle"|id="ssn"|data-ss=/, 'no screensaver overlay or menu');
assert.match(dash, /\.mgrid, \.wk, \.wkv, \.wv/, 'week view body is a love-note grid (505b511 shelf)');

// Week/calendar over-notes: clear pileLove's inline zIndex so .lovenote.over (35) beats .maxp (30)
assert.match(dash, /el\.className = 'lovenote' \+ over;\s*el\.style\.zIndex = '';/);

console.log('v11-layout-perf ok');
