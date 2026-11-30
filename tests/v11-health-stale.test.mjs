// v11-health-stale (backlog C10): the bridge answers (fh ok) but today.json is hours old -> "Not updating · 3 h", not "Not reachable".
import assert from 'node:assert/strict';
const ls = {}; globalThis.localStorage = { getItem: k => ls[k] ?? null, setItem: (k, v) => { ls[k] = String(v); }, removeItem: k => { delete ls[k]; } };
const { health, healthBad, agoShort } = await import('../src/v10/feed.js');
const N = +new Date(2026, 10, 12, 12), f = { now: N - 3 * 3600e3, meta: {} };
const fh = rows => rows.filter(r => r[0] === 'Frame Home')[0];
assert.deepEqual(fh(health(f, true, N, { fh: 'ok' })), ['Frame Home', 'Not updating · 3 h', true]);
assert.equal(healthBad(health(f, true, N, { fh: 'ok' })), 'Frame Home not updating');
assert.deepEqual(fh(health(f, true, N, { fh: 'down' })), ['Frame Home', "Can't reach the frame bridge · data from 9:00 AM", true]);
assert.equal(healthBad(health(f, true, N, { fh: 'down' })), 'Frame Home not reachable');
assert.deepEqual(fh(health({ now: N - 60e3, meta: {} }, true, N, { fh: 'ok' })), ['Frame Home', 'Up to date', false]);
assert.equal(agoShort(45 * 60e3), '45 min'); assert.equal(agoShort(2 * 86400e3 + 1), '2 days');
console.log('v11-health-stale ok');
