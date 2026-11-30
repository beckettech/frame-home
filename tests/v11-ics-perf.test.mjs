// v11 (device: the frame's 8765 bridge serves a ~157 KB iCloud feed): expanding it must stay cheap, since every page render asks.
// offsetAt is memoized per 15-min UTC slot and one-offs far outside the range skip the zone math; results must not change.
process.env.TZ = 'America/New_York';
import assert from 'node:assert/strict';
const { parseICS, expand } = await import('../src/lib/ics.js');
const L = ['BEGIN:VCALENDAR', 'VERSION:2.0'], p2 = n => String(n).padStart(2, '0');
const T = ['Gym', 'Dentist', 'Brunch', 'Alex golf', 'Sam pilates', 'Date night'];
for (let k = 0; k < 420; k++) { const d = new Date(2025, 0, 1 + (k * 37) % 730), s = d.getFullYear() + p2(d.getMonth() + 1) + p2(d.getDate());
  L.push('BEGIN:VEVENT', 'UID:' + k + '@t', 'DTSTART;TZID=America/New_York:' + s + 'T' + p2(7 + k % 12) + '0000', 'DTEND;TZID=America/New_York:' + s + 'T' + p2(8 + k % 12) + '0000',
    'SUMMARY:' + T[k % T.length], 'DESCRIPTION:' + 'Alex and Sam '.repeat(12), ...(k % 12 === 0 ? ['RRULE:FREQ=WEEKLY'] : []), 'END:VEVENT'); }
L.push('BEGIN:VEVENT', 'UID:dst@t', 'DTSTART;TZID=America/New_York:20261026T090000', 'DTEND;TZID=America/New_York:20261026T100000', 'SUMMARY:Standup', 'RRULE:FREQ=WEEKLY', 'END:VEVENT', 'END:VCALENDAR');
const txt = L.join('\r\n'); assert(txt.length > 100000, 'feed size ' + txt.length);
const p = parseICS(txt), from = +new Date(2026, 9, 1), to = +new Date(2026, 10, 8);
expand(p, from, to); // warm
let t0 = performance.now(); for (let i = 0; i < 5; i++) expand(p, from, to); const ms = (performance.now() - t0) / 5;
assert(ms < 15, 'expand month ' + ms.toFixed(1) + ' ms (was ~40 ms before the memo)');
const su = expand(p, +new Date(2026, 9, 26), +new Date(2026, 10, 10)).filter(e => e.title === 'Standup').map(e => new Date(e.start).getHours());
assert.deepEqual(su, [9, 9, 9], 'weekly 9:00 stays 9:00 across the Nov 1 DST change');
console.log('v11-ics-perf ok', ms.toFixed(1) + ' ms/expand');
