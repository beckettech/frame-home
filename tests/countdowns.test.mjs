import assert from 'node:assert';
globalThis.window = globalThis; const ls = {}; globalThis.localStorage = { getItem: k => ls[k] ?? null, setItem: (k, v) => { ls[k] = v; }, key: () => null, length: 0 };
const C = await import('../src/lib/countdowns.js');
const now = new Date(2026, 9, 15, 23, 59); // Oct 15 2026 late evening (local)
assert.equal(C.daysUntil({ date: '2026-10-15' }, now), 0); assert.equal(C.daysUntil({ date: '2026-10-16' }, now), 1);
assert.equal(C.daysUntil({ date: '2026-12-25' }, now), 71); assert.equal(C.daysUntil({ date: '2026-10-10' }, now), -5);
assert.equal(C.daysUntil({ date: '2027-03-14' }, new Date(2027, 2, 1)), 13); // across DST in US zones: calendar days, not 24h blocks
// yearly: rolls to next occurrence
assert.equal(C.daysUntil({ date: '2019-06-20', yearly: true }, now), 248); assert.equal(C.years({ date: '2019-06-20', yearly: true }, now), 8);
assert.equal(C.daysUntil({ date: '2015-10-15', yearly: true }, now), 0); assert.equal(C.years({ date: '2015-10-15', yearly: true }, now), 11);
assert.equal(C.daysUntil({ date: '2020-02-29', yearly: true }, new Date(2027, 0, 1)), 58); // Feb 28 in non-leap years
// validation
assert.equal(C.normalize({ title: 'x', date: '2026-02-30' }), null); assert.equal(C.normalize({ title: '', date: '2026-01-01' }), null); assert.equal(C.normalize(null), null);
assert.equal(C.parseImport({ countdowns: [{ title: 'Trip', date: '2026-11-01' }, { bad: 1 }] }).length, 1); assert.equal(C.parseImport([{ title: 'A', date: '2026-11-01', yearly: 1 }])[0].yearly, true); assert.equal(C.parseImport('x').length, 0);
// merge + order from the offline cache; old one-offs vanish, yearly stay
ls['cache.v1.data.countdowns'] = JSON.stringify({ t: 1, d: [{ title: 'Later', date: '2026-12-01' }, { title: 'Soon', date: '2026-10-20' }, { title: 'Done', date: '2026-01-01' }, { title: 'Anniv', date: '2020-10-17', yearly: true }] });
assert.deepEqual(C.getAll(now).map(c => c.title), ['Anniv', 'Anniversary', 'Soon', 'Later', 'Christmas']); // config: anniversary (Oct 18) + Christmas (Dec 25)
assert.equal(C.label(0), 'Today!'); assert.equal(C.label(1), 'Tomorrow'); assert.equal(C.label(9), '9 days');
const an = { title: 'Anniversary', date: '2025-10-18', yearly: true, anniversary: true };
const on = (y, m, d) => C.display({ ...an, days: C.daysUntil(an, new Date(y, m, d)) }, new Date(y, m, d));
assert.deepEqual(on(2026, 9, 15), { title: '1st Anniversary', label: '3 days' }); assert.deepEqual(on(2026, 9, 18), { title: '1st Anniversary', label: 'Today! Happy 1st Anniversary' });
assert.equal(on(2026, 9, 19).title, '2nd Anniversary'); assert.equal(on(2027, 9, 18).label, 'Today! Happy 2nd Anniversary'); assert.equal(on(2028, 9, 18).title, '3rd Anniversary');
assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 101].map(C.ordinal), ['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '23rd', '101st']);
assert.equal(C.safeImage('img/countdowns/trip.png'), 'img/countdowns/trip.png'); assert.equal(C.safeImage("x');alert(1);('"), ''); assert.equal(C.safeImage('javascript:1'), ''); assert.equal(C.safeImage('../secret.png'), ''); assert.equal(C.safeImage(5), '');
assert.equal(C.normalize({ title: 'Trip', date: '2026-12-01', image: '/img/x.png' }).image, '/img/x.png');
console.log('countdowns tests passed');
// one countdown fills the widget; two or more keep the list
assert.equal(C.layoutFor([]), 'empty'); assert.equal(C.layoutFor([{}]), 'solo'); assert.equal(C.layoutFor([{}, {}]), 'list'); assert.equal(C.layoutFor([{}, {}, {}]), 'list');
assert.deepEqual(C.bigParts({ days: 3 }), { num: '3', unit: 'days' }); assert.deepEqual(C.bigParts({ days: 0 }), { num: 'Today!', unit: '' }); assert.deepEqual(C.bigParts({ days: 1 }), { num: 'Tomorrow', unit: '' });
// v10 single countdown tile: soonest upcoming entry (today counts, passed ones never)
delete ls['cache.v1.data.countdowns'];
assert.equal(C.soonest(new Date(2026, 9, 28, 14, 8)).title, 'Christmas'); assert.equal(C.soonest(new Date(2026, 9, 28)).days, 58);
assert.equal(C.soonest(new Date(2026, 11, 25, 9)).title, 'Christmas'); assert.equal(C.soonest(new Date(2026, 11, 25, 9)).days, 0, 'Christmas day: Today');
assert.equal(C.daysUntil({ date: '2026-12-25', yearly: true }, new Date(2026, 11, 26)), 364, 'Dec 26 rolls to next Dec 25');
assert.equal(C.soonest(new Date(2026, 11, 26)).title, 'Anniversary', 'after Christmas the nearer anniversary leads');
assert.equal(C.soonest(new Date(2026, 9, 17)).title, 'Anniversary', 'Oct 17: anniversary tomorrow still beats Christmas');
console.log('countdowns soonest ok');
