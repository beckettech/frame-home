import assert from 'node:assert';
import { day0, firstDay, lastDay, isMulti, covers, spanRow, barLines } from '../src/v10/span.js';

// 2026 local dates (Nov = month index 10)
var D = function (d) { return new Date(2026, 10, d); }; // Nov d at midnight
var T = function (d, h, m) { var t = new Date(2026, 10, d, h || 0, m || 0).getTime(); return t; };

// --- 1. isMulti -----------------------------------------------------------
assert.strictEqual(isMulti({ start: D(10), end: D(13), allDay: true }), true);   // Nov 10 -> 13 (exclusive) = multi
assert.strictEqual(isMulti({ start: D(11), end: D(12), allDay: true }), false);  // single day
var timedA = { start: T(13, 15), end: T(16, 11) };                              // Fri 15:00 -> Mon 11:00
assert.strictEqual(isMulti(timedA), true);
var timedB = { start: T(12, 18), end: D(13).getTime() };                       // Thu 18:00 -> Fri 00:00 exactly
assert.strictEqual(isMulti(timedB), false);
var timedC = { start: T(12, 22), end: T(13, 1) };                              // Thu 22:00 -> Fri 01:00
assert.strictEqual(isMulti(timedC), true);

// firstDay / lastDay sanity on the same events
assert.ok(+firstDay(timedA) === +D(13));
assert.ok(+lastDay(timedA) === +D(16));
assert.ok(covers({ start: D(10), end: D(13) }, D(12)));
assert.ok(!covers({ start: D(10), end: D(13) }, D(9)));

// --- 2. Conference bar + single event -------------------------------------
var conf = { uid: 'c', title: 'Sam work conference', start: D(10).getTime(), end: D(13).getTime(), allDay: true, who: 'e' };
var gym = { uid: 'g', title: 'Alex gym', start: T(10, 7), end: T(10, 8), allDay: false, who: 'b' };
var daysWk = [D(8), D(9), D(10), D(11), D(12), D(13), D(14)]; // Sun Nov 8 .. Sat Nov 14

function barAt(row, i) { return row[i].filter(function (it) { return it.sp; }); }
var row = spanRow([conf, gym], daysWk);
assert.strictEqual(barAt(row, 0).length, 0); // Mon: no bar
assert.strictEqual(barAt(row, 1).length, 0); // Tue? wait — Nov 8 is Sunday. Indexes: 0=Sun..6=Sat

// Row indexes: 0 Sun 8, 1 Mon 9, 2 Tue 10, 3 Wed 11, 4 Thu 12, 5 Fri 13, 6 Sat 14
assert.strictEqual(barAt(row, 0).length, 0); // Sun Nov 8: no bar
assert.strictEqual(barAt(row, 1).length, 0); // Mon Nov 9: no bar (conference starts Tue)
var tue = row[2];
assert.ok(tue.length >= 1 && tue[0].sp === true, 'Tue must start with the conference bar');
assert.strictEqual(tue[0].lane, 0);
assert.strictEqual(tue[0].lab, true);   // first visible day of this event in row
assert.strictEqual(tue[0].l, false);    // Mon not covered -> no left continuation
assert.strictEqual(tue[0].r, true);     // Wed covered -> continues right
var wed = barAt(row, 3)[0];
assert.ok(wed && wed.lab === false && wed.l === true && wed.r === true);
var thu = barAt(row, 4)[0];
assert.ok(thu && thu.lab === false && thu.l === true && thu.r === false); // Thu is last covered day (end Nov 13 exclusive)
// "Alex gym" comes after the bar on Tue
var tueSingle = row[2].filter(function (it) { return !it.sp; });
assert.strictEqual(tueSingle.length, 1);
assert.strictEqual(tueSingle[0].e.uid, 'g');

// --- 3. Week boundary: trip Fri Nov 13 -> Mon Nov 16 -----------------------
var trip = { uid: 't', title: 'Alex fishing trip', start: T(13, 15), end: T(16, 11), allDay: false, who: 'b' };
row = spanRow([trip], daysWk); // Nov 8 .. 14 row
var friBar = barAt(row, 5)[0];
assert.ok(friBar && friBar.lab === true && friBar.l === false && friBar.r === true);
var satBar = barAt(row, 6)[0];
assert.ok(satBar && satBar.lab === false && satBar.l === true && satBar.r === false);

// Row Nov 15 .. Nov 21: the trip's first visible day is Sun (Nov 15) -> lab TRUE there.
var daysWk2 = [D(15), D(16), D(17), D(18), D(19), D(20), D(21)];
row = spanRow([trip], daysWk2);
var sunBar = barAt(row, 0)[0];
assert.ok(sunBar && sunBar.lab === true && sunBar.l === false && sunBar.r === true);
var monBar = barAt(row, 1)[0];
assert.ok(monBar && monBar.lab === false && monBar.l === true && monBar.r === false);

// --- 4. Lanes line up ------------------------------------------------------
var trip2 = { uid: 't2', title: 'Alex and Sam trip', start: D(11).getTime(), end: D(15).getTime(), allDay: true, who: 'be' }; // Wed..Sat (Nov 15 exclusive)
row = spanRow([conf, trip2], daysWk);
var wedBars = barAt(row, 3);
assert.strictEqual(wedBars.length, 2);
// conference keeps lane 0 everywhere it appears; trip is lane 1 everywhere.
for (var i = 2; i <= 4; i++) { // Tue..Thu both bars present
  var b = row[i].filter(function (it) { return it.sp && it.e.uid === 'c'; })[0];
  assert.ok(b, 'conference bar on day index ' + i);
  assert.strictEqual(b.lane, 0);
}
for (i = 3; i <= 5; i++) { // Wed..Fri trip present
  var b2 = row[i].filter(function (it) { return it.sp && it.e.uid === 't2'; })[0];
  assert.ok(b2, 'trip bar on day index ' + i);
  assert.strictEqual(b2.lane, 1);
}
// Fri and Sat: conference over -> lane 0 is a gap, trip still lane 1.
var fri = row[5].filter(function (it) { return it.sp || it.gap; });
assert.ok(fri.some(function (it) { return it.gap === true && it.lane === 0; }), 'Fri lane 0 must be a gap');
assert.ok(fri.some(function (it) { return !it.gap && it.e.uid === 't2' && it.lane === 1; }));
var sat = row[6].filter(function (it) { return it.sp || it.gap; });
assert.ok(sat.some(function (it) { return it.gap === true && it.lane === 0; }));
assert.ok(sat.some(function (it) { return !it.gap && it.e.uid === 't2' && it.lane === 1; }));

// --- 5. Hidden days --------------------------------------------------------
var hiddenDays = [null, null, D(10), D(11), D(12), null, null]; // Tue..Thu visible only
row = spanRow([conf], hiddenDays);
assert.deepStrictEqual(row[0], []);
assert.deepStrictEqual(row[1], []);
var hidTue = row[2].filter(function (it) { return it.sp; })[0];
assert.ok(hidTue && hidTue.lab === true, 'lab must be on the first non-null covered day');
assert.strictEqual(hidTue.l, false); // previous cell is null -> no left continuation even though Nov 9 not covered anyway
var hidWed = row[3].filter(function (it) { return it.sp; })[0];
assert.ok(hidWed && hidWed.lab === false && hidWed.l === true && hidWed.r === true);

// --- 6. barLines -----------------------------------------------------------
function linesFn(t, cpl) { return Math.ceil(t.length / cpl); }
var longTitle = 'Sam work conference and more'; // >20 chars -> ceil(31/10)=4 -> capped at 2
row = spanRow([{ uid: 'x', title: longTitle, start: D(8).getTime(), end: D(10).getTime(), allDay: true }], daysWk);
assert.strictEqual(barLines(row, 10, linesFn), 2);

var shortRow = spanRow([{ uid: 'y', title: 'Alex', start: T(8, 7), end: T(8, 8) }], daysWk); // single-day event only
assert.strictEqual(barLines(shortRow, 10, linesFn), 0);

var oneLine = spanRow([{ uid: 'z', title: 'Alex trip', start: D(9).getTime(), end: D(12).getTime(), allDay: true }], daysWk);
assert.strictEqual(barLines(oneLine, 10, linesFn), 1); // ceil(9/10)=1

console.log('multiday span ok');
