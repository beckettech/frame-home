import assert from 'node:assert';
const H = await import('../src/lib/holidays.js');
// Western Easter (published dates)
const easter = { 2025: [4, 20], 2026: [4, 5], 2027: [3, 28], 2028: [4, 16], 2029: [4, 1], 2030: [4, 21] };
for (const [y, [m, d]] of Object.entries(easter)) assert.deepEqual(H.easter(+y), { m, d }, 'easter ' + y);
// Thanksgiving = 4th Thursday of November
const tg = { 2026: 26, 2027: 25, 2028: 23, 2029: 22, 2030: 28 };
for (const [y, d] of Object.entries(tg)) { const x = H.nthWeekday(+y, 11, 4, 4); assert.deepEqual(x, { m: 11, d }, 'thanksgiving ' + y); assert.equal(new Date(+y, 10, x.d).getDay(), 4); }
const pick = (y, m, d, only) => { const n = H.nextHoliday(new Date(y, m - 1, d, 15), only); return n.key + ' ' + n.days; };
assert.equal(pick(2026, 10, 15), 'halloween 16');            // today in the project
assert.equal(pick(2026, 10, 31), 'halloween 0');             // "Today!" on the day
assert.equal(pick(2026, 11, 1), 'thanksgiving 25');
assert.equal(pick(2026, 11, 27), 'christmas 28');
assert.equal(pick(2026, 12, 26), 'newyear 6');               // loops into next year
assert.equal(pick(2027, 1, 1), 'newyear 0');
assert.equal(pick(2027, 1, 2), 'easter 85');                 // Mar 28 2027
assert.equal(pick(2027, 3, 29), 'july4 97');
assert.equal(pick(2027, 7, 5), 'halloween 118');
assert.equal(pick(2030, 4, 22), 'july4 73');
assert.equal(pick(2026, 10, 15, ['christmas', 'newyear']), 'christmas 71');
assert.equal(H.nextHoliday(new Date(2026, 11, 31, 23, 59)).days, 1); // late evening still counts calendar days
assert.equal(H.HOLIDAYS.length, 6);
console.log('holidays tests passed');
