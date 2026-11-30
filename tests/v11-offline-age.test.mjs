// The offline badge names when the shown data was produced, not when the bridge last wrote the cache.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { oldestShown, parseToday } from '../src/v10/feed.js';
import { offlineLine, setDataAsOf } from '../src/lib/offline.js';

const weatherT = Date.parse('2026-11-03T12:00:00Z');
const calT = Date.parse('2026-11-03T13:00:00Z');
const f = {
  weather: { cur: { temp: 70 } },
  calendar: { events: [] },
  countdowns: [{ title: 'Christmas' }],
  now: Date.parse('2026-11-04T20:00:00Z'),
  meta: { weather: { t: weatherT, has: true }, calendar: { t: calT, has: true }, countdowns: { t: calT, has: true } }
};
assert.equal(oldestShown(f), weatherT, 'the oldest shown section, not the newest and not feed.now');
assert.equal(oldestShown({ meta: {}, now: f.now }), f.now, 'no sections: the feed clock');
assert.equal(oldestShown(null), 0);

const line = offlineLine(new Date(2026, 10, 3, 8, 0).getTime());
assert.equal(line, 'Offline · data from Nov 3, 8 AM');
assert.equal(offlineLine(0), 'Offline · no data yet');
assert.ok(!/updated /.test(line), 'not the cache-write wording');

const src = fs.readFileSync(new URL('../src/lib/offline.js', import.meta.url), 'utf8');
const paint = src.slice(src.indexOf('function paint'), src.indexOf('export function markFailed'));
assert.ok(!/lastUpdated\(/.test(paint), 'the badge does not read the cache-write clock');
assert(/setDataAsOf\(oldestShown\(f\)\)/.test(fs.readFileSync(new URL('../src/v10/dash.js', import.meta.url), 'utf8')));

const parsed = parseToday({ v: 1, now: '2026-11-03T08:00:00Z', weather: { ok: true, t: 1790000000, now: { temp: 70, code: 0 }, days: [] }, calendar: { ok: true, t: 1780000000, from: '2026-11-01', to: '2026-11-30', events: [] } }, null, Date.parse('2026-11-04T20:00:00Z'));
assert.equal(oldestShown(parsed), 1780000000 * 1000, 'section t is seconds and the older one wins');
void setDataAsOf;
