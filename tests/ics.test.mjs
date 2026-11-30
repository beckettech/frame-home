// node tests/ics.test.mjs   (run with TZ=America/New_York or any: tests are tz-independent except floating/all-day, which use device-local time)
import assert from 'node:assert';
import fs from 'node:fs';
import { parseICS, expand, parseDateValue } from '../src/lib/ics.js';
const p = parseICS(fs.readFileSync(new URL('./fixtures/sample.ics', import.meta.url), 'utf8'));
const range = (a, b, title) => expand(p, a, b).filter(e => !title || e.title === title);
const U = (y, m, d, h = 0, i = 0) => Date.UTC(y, m - 1, d, h, i);
const L = (y, m, d, h = 0, i = 0) => new Date(y, m - 1, d, h, i).getTime(); // device-local
const WIDE = [U(2026, 1, 1), U(2028, 1, 1)];

assert.equal(p.name, 'Test Cal');
// text unescape + TZID (EDT = UTC-4 on Oct 15)
let e = range(U(2026, 10, 15), U(2026, 10, 16), 'Dentist, Dr. Lee'); assert.equal(e.length, 1);
assert.equal(e[0].start, U(2026, 10, 15, 18)); assert.equal(e[0].end, U(2026, 10, 15, 19)); assert.equal(e[0].location, '123 Main St; Suite 4');
// all-day (device local midnight, end exclusive)
e = range(...WIDE, 'Trash day'); assert.equal(e.length, 1); assert(e[0].allDay); assert.equal(e[0].start, L(2026, 10, 16)); assert.equal(e[0].end, L(2026, 10, 17));
// multi-day all-day overlaps a window in the middle
e = range(L(2026, 12, 3), L(2026, 12, 4), 'Italy trip'); assert.equal(e.length, 1); assert.equal(e[0].end, L(2026, 12, 8));
assert.equal(range(L(2026, 12, 8), L(2026, 12, 9), 'Italy trip').length, 0, 'end date exclusive');
// DAILY COUNT=5 with EXDATE on 14th: Oct 12,13,15,16 (the 14th removed, count still consumed)
e = range(...WIDE, 'Standup'); assert.deepEqual(e.map(x => x.start), [12, 13, 15, 16].map(d => U(2026, 10, d, 13, 30)));
// WEEKLY INTERVAL=2 BYDAY=TH,SA UNTIL Nov 1 00:00Z: start Thu Oct 1; weeks 0 and 2 -> Oct 1,3,15,17,29,31
e = range(...WIDE, 'Pilates'); assert.deepEqual(e.map(x => new Date(x.start).toISOString().slice(0, 10)), ['2026-10-01', '2026-10-03', '2026-10-15', '2026-10-17', '2026-10-29', '2026-10-31']);
// Oct 31 18:00 EDT = 22:00Z <= UNTIL(Nov 1 00:00Z) included; Nov 12 not
assert(e.every(x => x.end - x.start === 3600e3));
// MONTHLY 2nd Tuesday: Sep 8 (start), Oct 13, Nov 10, Dec 8 2026 at 19:00Z (UTC event)
e = range(U(2026, 9, 1), U(2027, 1, 1), 'Book club'); assert.deepEqual(e.map(x => new Date(x.start).toISOString().slice(0, 10)), ['2026-09-08', '2026-10-13', '2026-11-10', '2026-12-08']);
assert.equal(e[0].end - e[0].start, 90 * 60e3);
// MONTHLY -1FR all-day: last Friday of Oct 2026 is the 30th, Nov 27, Feb 2027 26th
e = range(L(2026, 10, 1), L(2026, 12, 1), 'Payday'); assert.deepEqual(e.map(x => x.start), [L(2026, 10, 30), L(2026, 11, 27)]);
// YEARLY all-day birthday (origin 1990)
e = range(L(2026, 3, 1), L(2026, 4, 1), "Sam's birthday"); assert.equal(e.length, 1); assert.equal(e[0].start, L(2026, 3, 12));
e = range(L(2026, 1, 1), L(2029, 1, 1), "Sam's birthday"); assert.equal(e.length, 3);
// MONTHLY BYMONTHDAY=31 skips short months
e = range(L(2026, 9, 1), L(2027, 1, 1), 'Pay rent'); assert.deepEqual(e.map(x => new Date(x.start).getDate() + '/' + (new Date(x.start).getMonth() + 1)), ['31/10', '31/12']);
// RECURRENCE-ID override moves Oct 12, cancel removes Oct 19; others stay
e = expand(p, U(2026, 10, 1), U(2026, 11, 3)).filter(x => x.uid === 'ovr@t');
assert.deepEqual(e.map(x => x.title + '@' + new Date(x.start).toISOString().slice(0, 13)), ['Gym@2026-10-05T11', 'Gym (moved)@2026-10-12T16', 'Gym@2026-10-26T11', 'Gym@2026-11-02T12']);
// DST: weekly at 19:00 New York wall-clock; Oct 29 EDT (23:00Z), Nov 5 EST (00:00Z next day), Nov 12 EST
e = range(...WIDE, 'Weekly dinner (DST crossing)'); assert.deepEqual(e.map(x => new Date(x.start).toISOString()), ['2026-10-29T23:00:00.000Z', '2026-11-06T00:00:00.000Z', '2026-11-13T00:00:00.000Z']);
// VTIMEZONE fallback (unknown IANA id): summer -04:00, winter -05:00
assert.equal(range(...WIDE, 'Custom zone summer')[0].start, U(2026, 7, 15, 16)); assert.equal(range(...WIDE, 'Custom zone winter')[0].start, U(2026, 12, 15, 17));
// line folding + DURATION
e = range(...WIDE, 'A very long title that is folded across multiple lines'); assert.equal(e.length, 1, 'folded'); assert.equal(e[0].end - e[0].start, 90 * 60e3);
// range filter excludes
assert.equal(range(U(2026, 10, 15, 19, 30), U(2026, 10, 15, 20), 'Dentist, Dr. Lee').length, 0);
// date parser
assert.deepEqual(parseDateValue('20261015', {}).allDay, true); assert.equal(parseDateValue('20261015T140000Z', {}).utc, true); assert.equal(parseDateValue('garbage', {}), null);
// JSON round-trip (what localStorage caching does)
const rt = JSON.parse(JSON.stringify(p)); assert.equal(expand(rt, ...WIDE).length, expand(p, ...WIDE).length);
console.log('ics tests passed (' + expand(p, ...WIDE).length + ' instances over 2 years)');
