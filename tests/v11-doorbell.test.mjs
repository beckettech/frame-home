// Frame Home 0.4.0 doorbell pop-up: routing (src vs none), live MJPEG retried (no snapshot fallback), close on tap / 60 s / ttl with the
// upstream released, repeat rings. Fake timers and fake streams; the key is a placeholder and never appears in a URL.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isRing, isMotion, popRing, popDoor, popMs, jpegSplitter, viewer, popup, doorEvent, POP_MAX, FIRST_MS, SNAP_MS, OFFLINE_MS, RETRY_MS, MOTION_MS, MOTION_QUIET } from '../src/v10/doorbell.js';

const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
function clock() {
  let t = 0, id = 0, q = [];
  const c = { now: () => t, setTimeout: (f, ms) => { q.push({ id: ++id, at: t + ms, f }); return id; }, clearTimeout: i => { q = q.filter(x => x.id !== i); },
    pending: () => q.length,
    async advance(ms) { const end = t + ms; for (;;) { await flush(); q.sort((a, b) => a.at - b.at); const n = q[0]; if (!n || n.at > end) break; q.shift(); t = n.at; n.f(); } t = end; await flush(); } };
  return c;
}
const JPG = (n) => new Uint8Array([0xff, 0xd8, n, n, 0xff, 0xd9]);
const cat = (...a) => { const o = new Uint8Array(a.reduce((s, x) => s + x.length, 0)); let i = 0; a.forEach(x => { o.set(x, i); i += x.length; }); return o; };
const hdr = s => new TextEncoder().encode(s);

// ---- routing
const HA = { type: 'door', kind: 'ring', title: 'Someone is at the door', src: 'ha', ttl: 120 };
assert.ok(popRing(HA), 'a ring with src opens the pop-up');
assert.ok(isRing({ type: 'door', kind: 'ring' }) && !popRing({ type: 'door', kind: 'ring', snap: '1a2b3c4d' }), 'a ring with no src (old reolink.json path) is ignored');
assert.ok(!popRing({ type: 'door', kind: 'package', src: 'ha' }) && !popRing({ type: 'lightning', kind: 'near', src: 'ha' }) && !popRing(null), 'only rings');
assert.equal(popMs(HA), POP_MAX, 'ttl 120 s: 60 s cap');
assert.equal(popMs({ ttl: 20 }), 20e3, 'shorter ttl wins');
assert.equal(popMs({}), POP_MAX); assert.equal(popMs({ ttl: 'x' }), POP_MAX); assert.equal(popMs({ ttl: -5 }), POP_MAX);
const dash = readFileSync(new URL('../src/v10/dash.js', import.meta.url), 'utf8');
assert.match(dash, /function onEvent\(e\) \{\n  if \(isRing\(e\) \|\| isMotion\(e\)\) return onBell\(e\);/, 'every ring / motion goes through onBell first (no banner double-ring)');
assert.match(dash, /function onBell\(e\) \{\n  if \(!popDoor\(e\)\) return;/, 'no src: ignored');
// motion (Alex 11/9, 4:50 PM) and the missing-kind back-compat
const MO = { type: 'door', kind: 'motion', title: 'Motion at the front door', src: 'ha', ttl: 45 };
assert.ok(isRing({ type: 'door', src: 'ha' }) && popDoor({ type: 'door', src: 'ha' }), 'a door event with no kind is a ring');
assert.ok(isMotion(MO) && !isRing(MO) && popDoor(MO) && !popDoor({ ...MO, src: '' }), 'motion with src opens; without src ignored');
assert.equal(popMs(MO), 45e3); assert.equal(popMs({ ...MO, ttl: undefined }), MOTION_MS); assert.equal(MOTION_MS, 45e3); assert.equal(popMs({ ...MO, ttl: 300 }), POP_MAX);
assert.match(dash, /if \(isMotion\(e\) && bell\.quiet\(\)\) return;/, 'motion: quiet after a manual close');
assert.match(dash, /doorEvent\(e, bell, function \(r\) \{[^}]*playChime/, 'onBell: the chime goes through doorEvent (rings only)');
{ // Frame Home 69b55f8 motion carries chime/quiet/id/at: still silent; rings chime; an upgrade chimes once
  let now = 0, chimes = 0, opened = 0, ups = 0; const tm = [];
  const pop = popup({ open: () => opened++, update: () => ups++, close: () => {} }, { setTimeout: (f, ms) => (tm.push([f, now + ms]), tm.length), clearTimeout: () => {}, now: () => now });
  const snd = () => chimes++;
  const mo = { type: 'door', kind: 'motion', title: 'Motion at the front door', src: 'ha', ttl: 45, id: 'm1', at: 1, chime: 'door', quiet: 'soft' };
  assert.equal(doorEvent(mo, pop, snd), 'motion'); assert.equal(chimes, 0, 'motion plays no chime (even with chime:door)'); assert.equal(opened, 1);
  now = 5e3; doorEvent({ ...mo, id: 'm2', at: 2 }, pop, snd); assert.equal(chimes, 0, 'repeat motion stays silent'); assert.equal(opened, 1);
  now = 9e3; assert.equal(doorEvent({ type: 'door', kind: 'ring', title: 'Someone is at the door', src: 'ha', chime: 'door', quiet: 'soft', id: 'r1' }, pop, snd), 'ring');
  assert.equal(chimes, 1, 'a ring upgrading the motion view chimes once'); assert.equal(pop.kind(), 'ring'); assert.equal(opened, 1, 'no second viewer');
  now = 12e3; doorEvent(mo, pop, snd); assert.equal(chimes, 1, 'motion after the upgrade: still silent');
  pop.close(); now = 20e3; assert.equal(doorEvent(mo, pop, snd), '', 'motion dropped in the 2-min quiet');
  doorEvent({ type: 'door', src: 'ha' }, pop, snd); assert.equal(chimes, 2, 'a ring (missing kind) chimes during the quiet'); assert.equal(opened, 2);
}

// ---- MJPEG splitter: multipart headers skipped, frames split across chunks
let sp = jpegSplitter(), b = cat(hdr('--frame\r\nContent-Type: image/jpeg\r\n\r\n'), JPG(1), hdr('\r\n--frame\r\n\r\n'), JPG(2));
assert.deepEqual(sp(b.slice(0, 40)).map(f => f[2]), []);
assert.deepEqual(sp(b.slice(40, 50)).map(f => f[2]), [1]);
assert.deepEqual(sp(b.slice(50)).map(f => f[2]), [2], 'a frame split across chunks');
sp = jpegSplitter(); assert.deepEqual(sp(cat(JPG(3), JPG(4))).map(f => f[2]), [3, 4]);

// ---- viewer harness
function harness(streamImpl, opt = {}) {
  const c = clock(), log = { shown: [], modes: [], revoked: [], aborted: 0, cancelled: 0, snaps: 0, urls: 0 };
  let n = 0;
  const v = viewer({
    stream: sig => streamImpl(sig, log), snap: () => { log.snaps++; return Promise.resolve('blob:snap' + (++n)); },
    show: u => log.shown.push(u), mode: m => log.modes.push(m), url: f => 'blob:live' + f[2] + '-' + (++log.urls), revoke: u => log.revoked.push(u),
    abort: opt.noAbort ? () => ({ signal: undefined, abort() {} }) : () => { const a = { signal: { aborted: false }, abort() { a.signal.aborted = true; log.aborted++; } }; return a; },
    canStream: opt.canStream, setTimeout: c.setTimeout, clearTimeout: c.clearTimeout });
  return { c, log, v };
}
// a stream whose frames we push by hand; reading blocks until a chunk arrives
function manualStream() {
  let wake = null; const chunks = []; let sig = null;
  const s = { push(x) { chunks.push(x); if (wake) { const w = wake; wake = null; w(); } }, end() { chunks.push(null); if (wake) { const w = wake; wake = null; w(); } }, get signal() { return sig; } };
  s.impl = (signal, log) => { sig = signal; return Promise.resolve({ body: { getReader: () => ({ read: () => new Promise(r => { const go = () => { const x = chunks.shift(); r(x === null ? { done: true } : { done: false, value: x }); }; if (chunks.length) go(); else wake = go; }), cancel: () => { log.cancelled++; } }) } }); };
  return s;
}

// live works: frames shown, newest only, old object URLs revoked
{ const ms = manualStream(), { c, log, v } = harness(ms.impl);
  v.start(); await flush(); assert.equal(v.mode(), 'connecting'); assert.deepEqual(log.modes, ['connecting']);
  ms.push(cat(JPG(1), JPG(2))); await flush(); assert.equal(v.mode(), 'live'); assert.equal(log.shown.at(-1), 'blob:live2-1', 'newest frame of a chunk');
  ms.push(JPG(3)); await flush(); assert.deepEqual(log.revoked, ['blob:live2-1'], 'the previous frame URL is revoked');
  await c.advance(FIRST_MS + 1000); assert.equal(v.mode(), 'live', 'frames arrived: no fallback'); assert.equal(log.snaps, 0);
  v.stop(); assert.equal(log.aborted, 1, 'close aborts the fetch (server viewer slot freed)'); assert.equal(log.cancelled, 1, 'reader cancelled');
  assert.equal(log.shown.at(-1), '', 'img src cleared'); assert.ok(log.revoked.includes('blob:live3-2')); assert.equal(c.pending(), 0, 'no timers left');
  ms.push(JPG(9)); await flush(); assert.notEqual(log.shown.at(-1), 'blob:live9-3', 'nothing shown after close'); }

// MJPEG fails (error) -> retry live; Camera offline only after OFFLINE_MS; no snapshot loop
{ let n = 0; const { c, log, v } = harness(() => { n++; return Promise.reject(Object.assign(new Error('http 503'), { status: 503 })); });
  v.start(); await flush(); assert.equal(v.mode(), 'connecting', 'error stays Connecting…'); assert.equal(log.snaps, 0, 'no snapshot fallback');
  assert.equal(n, 1); await c.advance(RETRY_MS); await flush(); assert.ok(n >= 2, 'live is retried');
  await c.advance(OFFLINE_MS); assert.equal(v.mode(), 'offline', 'Camera offline after 15 s with no frame'); assert.equal(log.snaps, 0);
  v.stop(); await flush(); assert.equal(c.pending(), 0, 'retry timer stopped'); await c.advance(10e3); assert.equal(log.shown.at(-1), ''); }

// MJPEG connects but no frame within FIRST_MS: keep waiting (do not abort the stream)
{ const ms = manualStream(), { c, log, v } = harness(ms.impl);
  v.start(); await flush(); await c.advance(FIRST_MS - 1); assert.equal(v.mode(), 'connecting');
  await c.advance(1); assert.equal(v.mode(), 'connecting', 'still waiting; stream not aborted'); assert.equal(log.aborted, 0); assert.equal(log.cancelled, 0);
  ms.push(JPG(5)); await flush(); assert.equal(v.mode(), 'live'); assert.ok(log.shown.some(u => /^blob:live/.test(u)), 'a late first frame is shown');
  await c.advance(OFFLINE_MS); assert.equal(v.mode(), 'live', 'offline timer cancelled once a frame arrives');
  v.stop(); }

// stream ends mid-way -> retry live, keep the last frame
{ const ms = manualStream(), { c, log, v } = harness(ms.impl);
  v.start(); await flush(); ms.push(JPG(1)); await flush(); assert.equal(v.mode(), 'live');
  ms.end(); await flush(); assert.equal(v.mode(), 'live', 'stream ended: last frame stays, no snapshot'); assert.equal(log.snaps, 0);
  assert.equal(log.shown.at(-1), 'blob:live1-1'); await c.advance(500); v.stop(); assert.equal(log.shown.at(-1), ''); }

// ---- transport (11/9): multipart/x-mixed-replace parsed from a synthetic stream, cut at awkward places
{ const ms = manualStream(), { log, v } = harness(ms.impl);
  const part = n => cat(hdr('--myboundary\r\nContent-Type: image/jpeg\r\nContent-Length: 6\r\n\r\n'), JPG(n), hdr('\r\n'));
  const body = cat(part(1), part(2), part(3));
  v.start(); await flush();
  const P = part(0).length; // cut inside the header, between FF and D9, and mid-boundary; one frame completes per chunk
  for (const [a, z] of [[0, 30], [30, P - 3], [P - 3, P + 30], [P + 30, 2 * P - 4], [2 * P - 4, 2 * P + 2], [2 * P + 2, body.length]]) { ms.push(body.slice(a, z)); await flush(); }
  const frames = log.shown.filter(u => /^blob:live/.test(u)).map(u => +u.split('-')[0].slice(9));
  assert.deepEqual(frames, [1, 2, 3], 'every JPEG of the multipart body is shown in order, headers and boundaries skipped');
  v.stop(); }
// no getReader on the response (old WebView): the body is released and stills take over (no snapshot badge)
{ const { c, log, v } = harness((sig, log) => Promise.resolve({ ok: true, body: { cancel() { log.cancelled++; } } }));
  v.start(); await flush(); assert.equal(v.mode(), 'stills', 'no getReader -> stills'); assert.equal(log.cancelled, 1, 'unreadable body cancelled'); assert.equal(log.aborted, 1, 'and the fetch aborted');
  await c.advance(SNAP_MS); assert.equal(log.snaps, 2); assert.ok(!log.modes.includes('snap')); v.stop(); assert.equal(c.pending(), 0); }
// no fetch streams at all (feature detect): the MJPEG request is never made
{ let asked = 0; const { c, log, v } = harness(() => { asked++; return new Promise(() => {}); }, { canStream: () => false });
  v.start(); await flush(); assert.equal(asked, 0, 'no MJPEG request without ReadableStream'); assert.equal(v.mode(), 'stills'); assert.ok(log.modes.includes('connecting')); assert.ok(!log.modes.includes('snap'));
  await c.advance(SNAP_MS); assert.equal(log.snaps, 2, 'stills every 2 s'); v.stop(); assert.equal(c.pending(), 0); }
// closed while the MJPEG request is still pending: the late response is released, nothing shown
{ let bodyCancelled = 0; const late = { body: { getReader() { throw new Error('must not read'); }, cancel() { bodyCancelled++; } } };
  const { log, v } = harness(() => Promise.resolve(late)); v.start(); v.stop(); assert.equal(log.aborted, 1, 'close aborts the pending fetch'); await flush();
  assert.equal(bodyCancelled, 1, 'a response that lands after close is cancelled (viewer slot freed)'); assert.ok(!log.shown.some(Boolean), 'nothing shown'); }
// no AbortController: close still frees the slot through reader.cancel()
{ const ms = manualStream(), { log, v } = harness(ms.impl, { noAbort: true });
  v.start(); await flush(); ms.push(JPG(1)); await flush(); v.stop(); assert.equal(log.cancelled, 1, 'reader.cancel() on close without AbortController'); }
assert.match(dash, /canStream: function \(\) \{ return DEMO \|\| \(typeof ReadableStream !== 'undefined' && typeof Response !== 'undefined' && 'body' in Response\.prototype\); \}/, 'feature detect wired');


// setHd: keep default frames until the first HD JPEG, then release default; late default frames are ignored
{ const def = manualStream(), hi = manualStream();
  let n = 0;
  const { c, log, v } = harness((sig, log) => (++n === 1 || n === 3 ? def : hi).impl(sig, log));
  v.start(); await flush(); def.push(JPG(1)); await flush();
  assert.equal(log.shown.at(-1), 'blob:live1-1'); assert.equal(v.hd(), false);
  v.setHd(true); await flush();
  assert.equal(v.mode(), 'live'); assert.equal(v.hd(), true); assert.equal(log.shown.at(-1), 'blob:live1-1', 'last frame stays until HD arrives');
  assert.equal(log.aborted, 0, 'the default fetch stays until HD arrives');
  def.push(JPG(9)); await flush();
  assert.equal(log.shown.at(-1), 'blob:live9-2', 'default frames keep showing until HD arrives');
  hi.push(JPG(5)); await flush();
  assert.equal(log.shown.at(-1), 'blob:live5-3', 'first HD frame is shown');
  assert.ok(log.aborted >= 1, 'the default fetch is released once HD has a frame');
  def.push(JPG(8)); await flush();
  assert.notEqual(log.shown.at(-1), 'blob:live8-4', 'a late default frame is ignored');
  v.setHd(false); await flush();
  assert.equal(v.hd(), false);
  def.push(JPG(7)); await flush();
  assert.equal(log.shown.at(-1), 'blob:live7-4');
  v.stop(); assert.equal(c.pending(), 0); assert.equal(v.hd(), false); }

// setHd while live but HD is silent for FIRST_MS: keep default frames, do not snap, and do not give up on the first wait
{ const def = manualStream(), hi = manualStream();
  let n = 0;
  const { c, log, v } = harness((sig, log) => (n++, n === 1 || n === 3 ? def : hi).impl(sig, log));
  v.start(); await flush(); def.push(JPG(1)); await flush();
  v.setHd(true); await flush();
  await c.advance(FIRST_MS); await flush();
  assert.equal(v.hd(), true, 'silent HD is retried, not dropped after the first wait'); assert.equal(v.mode(), 'live');
  def.push(JPG(2)); await flush();
  assert.equal(log.shown.at(-1), 'blob:live2-2', 'default frames still shown during HD retries');
  assert.ok(!log.modes.includes('snap'), 'no snapshot fallback when a live frame is already up');
  v.stop(); }

// ---- pop-up lifetime: tap, 60 s, ttl, repeat rings
function pop() { const c = clock(), ui = { opens: 0, updates: 0, closes: 0 }; const p = popup({ open: () => ui.opens++, update: () => ui.updates++, close: () => ui.closes++ }, c); return { c, ui, p }; }
{ const { c, ui, p } = pop(); assert.equal(p.ring(HA), true); assert.equal(ui.opens, 1);
  await c.advance(POP_MAX - 1); assert.ok(p.isOpen()); await c.advance(1); assert.ok(!p.isOpen(), 'closes after 60 s'); assert.equal(ui.closes, 1); assert.equal(c.pending(), 0); }
{ const { c, ui, p } = pop(); p.ring({ ...HA, ttl: 15 }); await c.advance(15e3); assert.equal(ui.closes, 1, 'closes at a shorter ttl'); }
{ const { c, ui, p } = pop(); p.ring(HA); await c.advance(5e3); p.close(); assert.equal(ui.closes, 1, 'tap closes'); assert.equal(c.pending(), 0, 'timer cleared'); p.close(); assert.equal(ui.closes, 1, 'close is idempotent'); }
{ const { c, ui, p } = pop(); p.ring(HA); await c.advance(50e3); assert.equal(p.ring(HA), false, 'repeat ring: no second pop-up'); assert.equal(ui.opens, 1); assert.equal(ui.updates, 1);
  await c.advance(15e3); assert.ok(p.isOpen(), 'repeat ring extends the 60 s'); await c.advance(45e3); assert.ok(!p.isOpen()); assert.equal(ui.closes, 1);
  p.ring(HA); assert.equal(ui.opens, 2, 'a ring after close opens again'); }
{ const { c, ui, p } = pop(); p.ring(HA); await c.advance(10e3); p.ring({ ...HA, ttl: 5 }); await c.advance(10e3); assert.ok(p.isOpen(), 'a shorter repeat never cuts the open pop-up short'); assert.equal(ui.updates, 1); }

// ---- motion pop-up: open + ttl close, ring upgrades, motion extends, manual close starts 2 min quiet, ring never suppressed
{ const { c, ui, p } = pop(); assert.equal(p.ring(MO), true); assert.equal(p.kind(), 'motion'); await c.advance(45e3 - 1); assert.ok(p.isOpen()); await c.advance(1);
  assert.ok(!p.isOpen(), 'motion closes at its ttl'); assert.equal(ui.closes, 1); assert.ok(!p.quiet(), 'a timeout close does not start the quiet'); assert.equal(p.ring(MO), true, 'next motion opens again'); }
{ const { c, ui, p } = pop(); p.ring(MO); await c.advance(30e3); assert.equal(p.ring(HA), false, 'ring while motion is open: no second pop-up'); assert.equal(p.kind(), 'ring'); assert.equal(ui.updates, 1, 'ring title shown');
  await c.advance(59e3); assert.ok(p.isOpen(), 'the ring gets its own 60 s'); await c.advance(1e3); assert.ok(!p.isOpen()); }
{ const { c, ui, p } = pop(); p.ring(MO); await c.advance(40e3); p.ring(MO); assert.equal(ui.opens, 1, 'repeat motion: no re-open (no new stream)');
  await c.advance(40e3); assert.ok(p.isOpen(), 'repeat motion extends the timer'); await c.advance(5e3); assert.ok(!p.isOpen()); }
{ const { c, ui, p } = pop(); p.ring(HA); p.ring(MO); assert.equal(p.kind(), 'ring', 'motion never downgrades a ring'); assert.equal(ui.updates, 0, 'nor retitles it'); p.close(); }
{ const { c, ui, p } = pop(); p.ring(MO); await c.advance(5e3); p.close(); assert.ok(p.quiet(), 'manual close: motion quiet');
  assert.equal(p.ring(MO), false, 'motion ignored right after a manual close'); assert.equal(ui.opens, 1);
  await c.advance(MOTION_QUIET - 1); assert.equal(p.ring(MO), false, 'still ignored just before 2 min'); assert.equal(MOTION_QUIET, 120e3);
  assert.equal(p.ring(HA), true, 'a ring is never suppressed'); p.close(); await c.advance(MOTION_QUIET + 1); assert.equal(p.ring(MO), true, 'motion shows again after 2 min'); }
// the X: a big target at the top right; it (and tap anywhere) closes the pop-up, which stops the viewer (stream released)
assert.match(dash, /<button type="button" class="dpx" id="dpx" aria-label="Close the camera">/);
const v10css = readFileSync(new URL('../src/v10/v10.css', import.meta.url), 'utf8');
const dpx = /body #doorpop \.dpx\{([^}]*)\}/.exec(v10css)[1]; assert.ok(+/width:(\d+)px/.exec(dpx)[1] >= 64 && +/height:(\d+)px/.exec(dpx)[1] >= 64 && /right:/.test(dpx) && /top:/.test(dpx), 'X is >= 64px, top right');
assert.match(dash, /d\.addEventListener\('click', function \(x\) \{ x\.stopPropagation\(\); bell\.close\(\); \}, false\);/, 'X and tap anywhere: the manual close');
{ const ms = manualStream(), { log, v } = harness(ms.impl); const { p } = (() => { const c = clock(); return { p: popup({ open: () => v.start(), update() {}, close: () => v.stop() }, c) }; })();
  p.ring(MO); await flush(); ms.push(JPG(1)); await flush(); p.close(); assert.equal(log.aborted, 1, 'X close aborts the fetch'); assert.equal(log.cancelled, 1, 'and cancels the reader');
  assert.ok(log.revoked.includes('blob:live1-1'), 'blob URL revoked'); assert.equal(log.shown.at(-1), '', 'img cleared'); }

// ---- wiring + security
assert.match(dash, /doorEvent\(e, bell, /); assert.match(dash, /close: function \(\) \{ doorHd = false; clearTimeout\(doorHdT\); doorHdT = 0; bellView\.stop\(\);/, 'closing the pop-up stops the viewer and drops HD');
assert.match(dash, /document\.body\.appendChild\(d\)/, 'body-level, above #stage, love notes and views');
assert.match(readFileSync(new URL('../src/v10/v10.css', import.meta.url), 'utf8'), /body #doorpop\{position:fixed;[^}]*z-index:2147483000/, 'top of every layer');
const live = readFileSync(new URL('../src/v10/live.js', import.meta.url), 'utf8');
assert.match(live, /export function bellStream\(signal, hd\) \{ return get\('\/doorbell\/live' \+ \(hd \? '\?hd=1' : ''\), \{ signal: signal \}\); \}/, 'MJPEG through get(): the X-Live-Key header path');
assert.match(live, /export function bellSnap\(max\) \{ return get\('\/doorbell\/snapshot\.jpg'\)/);
assert.ok(!/[?&]k=/.test(live + dash + readFileSync(new URL('../src/v10/doorbell.js', import.meta.url), 'utf8')), 'no ?k= anywhere: the key never goes in a URL');

// ---- the real get(): header, no key in the URL, abort signal passed through (placeholder key)
const calls = [];
globalThis.localStorage = { getItem: () => null, setItem() {} };
globalThis.fetch = (url, opt) => { calls.push({ url, opt }); if (/f=live/.test(url)) return Promise.resolve({ ok: true, json: () => Promise.resolve({ k: 'TEST-PLACEHOLDER-KEY-0000' }) }); return Promise.resolve({ ok: true, status: 200, body: {} }); };
const cfg = (await import('../src/config.js')).default; cfg.frameHome = { ...(cfg.frameHome || {}), live: 'http://fh.test:8099' };
const L = await import('../src/v10/live.js');
const sig = { aborted: false }; await L.bellStream(sig);
const c1 = calls.at(-1);
assert.equal(c1.url, 'http://fh.test:8099/doorbell/live'); assert.equal(c1.opt.headers['X-Live-Key'], 'TEST-PLACEHOLDER-KEY-0000'); assert.equal(c1.opt.signal, sig, 'abortable');
await L.bellStream(sig, true);
const cHd = calls.at(-1);
assert.ok(cHd.url.endsWith('?hd=1'), 'hd live uses ?hd=1');
assert.equal(cHd.opt.headers['X-Live-Key'], 'TEST-PLACEHOLDER-KEY-0000');
assert.ok(!/PLACEHOLDER|[?&]k=/.test(cHd.url.split('?')[0]), 'key still not in the URL path');

globalThis.URL.createObjectURL = b => 'blob:test/' + b.size; const made = [];
globalThis.fetch = (url, opt) => { calls.push({ url, opt }); return Promise.resolve({ ok: true, status: 200, blob: () => { const b = { size: 42 }; made.push(b); return Promise.resolve(b); } }); };
const u = await L.bellSnap(); const c2 = calls.at(-1);
assert.equal(c2.url, 'http://fh.test:8099/doorbell/snapshot.jpg'); assert.equal(c2.opt.headers['X-Live-Key'], 'TEST-PLACEHOLDER-KEY-0000', 'snapshot: header too');
assert.equal(u, 'blob:test/42', 'snapshot shown as a blob: URL');
assert.ok(!calls.some(c => /PLACEHOLDER|[?&]k=/.test(c.url)), 'key never in a URL');
console.log('v11 doorbell ok');
