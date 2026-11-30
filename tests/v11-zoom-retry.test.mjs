// HD-on-zoom: keep the current picture until the new profile has a JPEG; if HD ends with no frame, retry with backoff, then stay on default.
import assert from 'node:assert/strict';
import { viewer, FIRST_MS, HD_TRIES, HD_WAIT } from '../src/v10/doorbell.js';

const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
function clock() {
  let t = 0, id = 0, q = [];
  const c = { now: () => t, setTimeout: (f, ms) => { q.push({ id: ++id, at: t + ms, f }); return id; }, clearTimeout: i => { q = q.filter(x => x.id !== i); },
    pending: () => q.length,
    async advance(ms) { const end = t + ms; for (;;) { await flush(); q.sort((a, b) => a.at - b.at); const n = q[0]; if (!n || n.at > end) break; q.shift(); t = n.at; n.f(); } t = end; await flush(); } };
  return c;
}
const JPG = (n) => new Uint8Array([0xff, 0xd8, n, n, 0xff, 0xd9]);

function harness(streamImpl) {
  const c = clock(), log = { shown: [], modes: [], revoked: [], aborted: 0, cancelled: 0, snaps: 0, urls: 0, hd: [] };
  const v = viewer({
    stream: (sig, hd) => { log.hd.push(!!hd); return streamImpl(sig, log, hd); },
    snap: () => { log.snaps++; return Promise.resolve('blob:snap'); },
    show: u => log.shown.push(u), mode: m => log.modes.push(m),
    url: f => 'blob:live' + f[2] + '-' + (++log.urls), revoke: u => log.revoked.push(u),
    abort: () => { const a = { signal: { aborted: false }, abort() { a.signal.aborted = true; log.aborted++; } }; return a; },
    setTimeout: c.setTimeout, clearTimeout: c.clearTimeout });
  return { c, log, v };
}
function manualStream() {
  let wake = null, chunks = [];
  const s = { push(x) { chunks.push(x); if (wake) { const w = wake; wake = null; w(); } }, end() { chunks.push(null); if (wake) { const w = wake; wake = null; w(); } } };
  s.impl = (signal, log) => Promise.resolve({ body: { getReader: () => ({ read: () => new Promise(r => { const go = () => { const x = chunks.shift(); r(x === null ? { done: true } : { done: false, value: x }); }; if (chunks.length) go(); else wake = go; }), cancel: () => { log.cancelled++; } }) } });
  return s;
}
function endEmpty() {
  return (signal, log) => Promise.resolve({ body: { getReader: () => ({ read: () => Promise.resolve({ done: true }), cancel: () => { log.cancelled++; } }) } });
}

assert.equal(HD_TRIES, 3);
assert.deepEqual(HD_WAIT, [1500, 3000]);

// HD ends once with no JPEG, then a retry after 1.5 s succeeds; no blank, no Connecting… flash
{
  const def = manualStream(), hi = manualStream();
  let n = 0, hdCalls = 0;
  const { c, log, v } = harness((sig, log, hd) => {
    n++;
    if (!hd) return def.impl(sig, log);
    hdCalls++;
    return hdCalls === 1 ? endEmpty()(sig, log) : hi.impl(sig, log);
  });
  v.start(); await flush(); def.push(JPG(1)); await flush();
  const modesAtLive = log.modes.slice();
  v.setHd(true); await flush();
  assert.equal(v.mode(), 'live'); assert.equal(v.hd(), true);
  assert.equal(log.shown.at(-1), 'blob:live1-1', 'default frame stays after the empty HD close');
  assert.ok(!log.shown.includes(''), 'no blank');
  def.push(JPG(2)); await flush();
  assert.equal(log.shown.at(-1), 'blob:live2-2', 'default frames keep arriving during the backoff');
  await c.advance(1499); await flush();
  assert.equal(log.shown.at(-1), 'blob:live2-2', 'HD retry has not started yet');
  await c.advance(1); await flush();
  hi.push(JPG(5)); await flush();
  assert.match(log.shown.at(-1), /^blob:live5-/, 'second HD try is shown');
  assert.equal(v.hd(), true); assert.equal(v.mode(), 'live');
  assert.equal(hdCalls, 2);
  assert.deepEqual(log.modes, modesAtLive, 'no Connecting… or mode flash after the first frame');
  v.stop();
  assert.ok(!c.pending(), 'timers cleared');
}

// three empty HD closes: stay on default quietly after 1.5 s then 3 s
{
  const def = manualStream();
  let hdCalls = 0;
  const { c, log, v } = harness((sig, log, hd) => {
    if (!hd) return def.impl(sig, log);
    hdCalls++;
    return endEmpty()(sig, log);
  });
  v.start(); await flush(); def.push(JPG(1)); await flush();
  v.setHd(true); await flush();
  assert.equal(hdCalls, 1); assert.equal(v.hd(), true);
  await c.advance(HD_WAIT[0]); await flush();
  assert.equal(hdCalls, 2); assert.equal(v.hd(), true); assert.equal(log.shown.at(-1), 'blob:live1-1');
  await c.advance(HD_WAIT[1]); await flush();
  assert.equal(hdCalls, 3);
  assert.equal(v.hd(), false, 'after 3 empty HD tries, stay on default');
  assert.equal(v.mode(), 'live');
  def.push(JPG(3)); await flush();
  assert.match(log.shown.at(-1), /^blob:live3-/, 'default is still live');
  assert.ok(!log.shown.includes(''));
  assert.ok(!log.modes.includes('snap'));
  assert.equal(log.modes.filter((m) => m === 'connecting').length, 1, 'Connecting… only at the start');
  v.stop();
}

// zoom out: HD frames keep showing until the first default JPEG; an empty default is retried
{
  const def = manualStream(), hi = manualStream();
  let defCalls = 0, hdCalls = 0;
  const { c, log, v } = harness((sig, log, hd) => {
    if (hd) { hdCalls++; return hi.impl(sig, log); }
    defCalls++;
    if (defCalls === 2) return endEmpty()(sig, log); // first zoom-out attempt
    return def.impl(sig, log);
  });
  v.start(); await flush(); def.push(JPG(1)); await flush();
  v.setHd(true); await flush(); hi.push(JPG(5)); await flush();
  assert.match(log.shown.at(-1), /^blob:live5-/);
  v.setHd(false); await flush();
  assert.equal(v.hd(), false); assert.equal(v.mode(), 'live');
  assert.match(log.shown.at(-1), /^blob:live5-/, 'HD frame stays until default arrives');
  hi.push(JPG(6)); await flush();
  assert.match(log.shown.at(-1), /^blob:live6-/, 'HD frames keep showing during the default backoff');
  await c.advance(HD_WAIT[0]); await flush();
  def.push(JPG(7)); await flush();
  assert.match(log.shown.at(-1), /^blob:live7-/, 'retried default frame is shown');
  assert.equal(v.hd(), false); assert.equal(v.mode(), 'live');
  assert.ok(!log.shown.includes(''));
  v.stop();
}

console.log('v11-zoom-retry ok');
