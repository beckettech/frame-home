// v11-calfix: a later iCloud feed replaces the local set (RRULE change, deletes, EXDATE, moved occurrences).
// Sample titles use only Alex and Sam.
import assert from 'node:assert';
import { parseICS, expand } from '../src/lib/ics.js';
import { parseToday } from '../src/v10/feed.js';

const U = (y, m, d, h = 0, i = 0) => Date.UTC(y, m - 1, d, h, i);
const days = (evs) => evs.map(e => new Date(e.start).toISOString().slice(0, 10));
const ics = (vevents) => 'BEGIN:VCALENDAR\nVERSION:2.0\n' + vevents + 'END:VCALENDAR\n';
const ev = (uid, start, end, extra, title) =>
  'BEGIN:VEVENT\nUID:' + uid + '\nDTSTART:' + start + '\nDTEND:' + end + '\n' + (extra ? extra + '\n' : '') + 'SUMMARY:' + title + '\nEND:VEVENT\n';

const WIN = [U(2026, 10, 1), U(2027, 2, 1)];
function inst(text, title) {
  return expand(parseICS(text), WIN[0], WIN[1]).filter(e => !title || e.title === title);
}

// BYSETPOS: iOS often writes "3rd Sunday of the month" as MONTHLY;BYDAY=SU;BYSETPOS=3 (not BYDAY=3SU)
{
  const t = ics(ev('brunch@t', '20261018T150000Z', '20261018T160000Z', 'RRULE:FREQ=MONTHLY;BYDAY=SU;BYSETPOS=3', 'Alex and Sam brunch'));
  assert.deepEqual(days(inst(t, 'Alex and Sam brunch')), ['2026-10-18', '2026-11-15', '2026-12-20', '2027-01-17'], '3rd Sunday of each month via BYSETPOS');
  const t2 = ics(ev('brunch@t', '20261018T150000Z', '20261018T160000Z', 'RRULE:FREQ=MONTHLY;BYDAY=3SU', 'Alex and Sam brunch'));
  assert.deepEqual(days(inst(t2, 'Alex and Sam brunch')), days(inst(t, 'Alex and Sam brunch')), 'BYDAY=3SU matches BYSETPOS=3');
}

// RRULE change: weekly Sunday becomes monthly 3rd Sunday. Re-expand from the new feed; old Sundays are gone.
{
  const weekly = ics(ev('sun@t', '20261004T150000Z', '20261004T160000Z', 'RRULE:FREQ=WEEKLY;BYDAY=SU', 'Alex and Sam Sunday'));
  const monthly = ics(ev('sun@t', '20261018T150000Z', '20261018T160000Z', 'RRULE:FREQ=MONTHLY;BYDAY=SU;BYSETPOS=3', 'Alex and Sam Sunday'));
  const w = inst(weekly, 'Alex and Sam Sunday');
  const m = inst(monthly, 'Alex and Sam Sunday');
  assert.ok(w.length > m.length, 'weekly had more Sundays than the monthly 3rd-Sunday rule');
  assert.ok(w.some(e => days([e])[0] === '2026-11-08'), 'weekly included Nov 8 (not a 3rd Sunday)');
  assert.deepEqual(days(m), ['2026-10-18', '2026-11-15', '2026-12-20', '2027-01-17']);
  assert.ok(!m.some(e => e.start === U(2026, 11, 8, 15)), 'Nov 8 dropped after the RRULE change');
}

// Deleted event: a VEVENT that left the feed is gone (replace, do not merge with the previous parse).
{
  const a = ics(ev('keep@t', '20261110T180000Z', '20261110T190000Z', '', 'Sam book club') + ev('gone@t', '20261111T180000Z', '20261111T190000Z', '', 'Alex gym'));
  const b = ics(ev('keep@t', '20261110T180000Z', '20261110T190000Z', '', 'Sam book club'));
  assert.deepEqual(inst(a).map(e => e.uid).sort(), ['gone@t', 'keep@t']);
  assert.deepEqual(inst(b).map(e => e.uid), ['keep@t']);
}

// EXDATE: a single occurrence is removed, the rest of the series stays.
{
  const t = ics(ev('yoga@t', '20261101T150000Z', '20261101T160000Z', 'RRULE:FREQ=WEEKLY;BYDAY=SU;COUNT=4\nEXDATE:20261115T150000Z', 'Sam yoga'));
  assert.deepEqual(days(inst(t, 'Sam yoga')), ['2026-11-01', '2026-11-08', '2026-11-22']);
}

// RECURRENCE-ID: a moved occurrence leaves its original slot and appears at the new time.
{
  const t = ics(
    ev('dinner@t', '20261104T230000Z', '20261105T000000Z', 'RRULE:FREQ=WEEKLY;BYDAY=WE;COUNT=3', 'Alex and Sam dinner') +
    ev('dinner@t', '20261112T000000Z', '20261112T010000Z', 'RECURRENCE-ID:20261111T230000Z', 'Alex and Sam dinner (moved)')
  );
  const e = inst(t).filter(x => x.uid === 'dinner@t');
  assert.deepEqual(e.map(x => x.title + '@' + new Date(x.start).toISOString().slice(0, 13)), [
    'Alex and Sam dinner@2026-11-04T23',
    'Alex and Sam dinner (moved)@2026-11-12T00',
    'Alex and Sam dinner@2026-11-18T23'
  ]);
}

// today.json: a later payload replaces the event list (the frame must not union with the last feed).
{
  const span = { ok: true, feed: 'icloud', from: '2026-10-01', to: '2026-12-31' };
  const first = parseToday({ calendar: { ...span, events: [
    { id: 'a', title: 'Alex and Sam Sunday', s: '2026-11-08T10:00', e: '2026-11-08T11:00' },
    { id: 'b', title: 'Alex and Sam Sunday', s: '2026-11-15T10:00', e: '2026-11-15T11:00' }
  ] } }, null, Date.now());
  const second = parseToday({ calendar: { ...span, events: [
    { id: 'b', title: 'Alex and Sam Sunday', s: '2026-11-15T10:00', e: '2026-11-15T11:00' }
  ] } }, first, Date.now());
  assert.equal(first.calendar.events.length, 2);
  assert.deepEqual(second.calendar.events.map(e => e.uid), ['b'], 'parseToday replaces, it does not keep dropped instances');
}

console.log('v11-calsync ok');
