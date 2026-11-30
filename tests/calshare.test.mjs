// Display rule: every event is shared (solid purple "A+S") unless its note/DESCRIPTION names Alex and/or Sam (whole word, case-insensitive).
import assert from 'node:assert';
globalThis.window = globalThis; const ls = {}; globalThis.localStorage = { getItem: k => ls[k] ?? null, setItem: (k, v) => { ls[k] = v; } };
const { ownersFor, noteOwners, anyVisible, sharedLook } = await import('../src/lib/calshare.js');
const { default: config } = await import('../src/config.js');
const { eventsBetween } = await import('../src/lib/calendar-data.js');
const { parseICS } = await import('../src/lib/ics.js');
const { ownBg, ownBar } = await import('../src/lib/util.js').catch(() => ({}));
const cfg = config.calendarDisplay;
assert.deepEqual(config.calendars.map(c => c.name), ['Alex', 'Sam']);
assert.equal(cfg.singleOnly, undefined, 'title rule removed');
assert.deepEqual(ownersFor('', 0, cfg), [0, 1]);
assert.deepEqual(ownersFor(undefined, 0, cfg), [0, 1]);
assert.deepEqual(ownersFor('bring snacks', 0, cfg), [0, 1]);
assert.deepEqual(ownersFor('Alex', 0, cfg), [0]);
assert.deepEqual(ownersFor('this is for ALEX only', 0, cfg), [0], 'case-insensitive');
assert.deepEqual(ownersFor('Sam', 0, cfg), [1]);
assert.deepEqual(ownersFor('sam\nroom 4', 0, cfg), [1]);
assert.deepEqual(ownersFor('Alex and Sam', 0, cfg), [0, 1]);
assert.deepEqual(ownersFor('Alex, Sam.', 0, cfg), [0, 1]);
assert.deepEqual(ownersFor('(Alex)', 0, cfg), [0]);
assert.deepEqual(ownersFor('Alexy brought it', 0, cfg), [0, 1], 'whole word only');
assert.deepEqual(ownersFor('Samn', 0, cfg), [0, 1]);
assert.deepEqual(ownersFor('notAlex', 0, cfg), [0, 1]);
assert.deepEqual(noteOwners('Sam + Alex', cfg), [0, 1]);
assert.deepEqual(ownersFor('X', 0, undefined), [0], 'no rule -> unchanged');
// hide toggles
assert.equal(anyVisible([0, 1], { 0: false }), true, 'shared stays while Sam chip is on');
assert.equal(anyVisible([0, 1], { 1: false }), true);
assert.equal(anyVisible([0, 1], { 0: false, 1: false }), false);
assert.equal(anyVisible([0], { 0: false }), false);
assert.equal(anyVisible([0], { 1: false }), true);
assert.equal(anyVisible([1], { 1: false }), false);
// end to end: parse ICS (folded + escaped DESCRIPTION) -> eventsBetween
const ev = (i, t, d, desc) => ['BEGIN:VEVENT', 'UID:u' + i, 'DTSTAMP:20260101T000000Z', 'DTSTART;VALUE=DATE:' + d, 'SUMMARY:' + t].concat(desc == null ? [] : ['DESCRIPTION:' + desc]).concat(['END:VEVENT']);
const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0',
  ...ev(0, 'Anniversary Trip', '20261120'),
  ...ev(1, 'Procore Conference', '20261121', 'Alex\\nbadge pickup at 8\\, bring ID'),
  ...ev(2, 'Halloween', '20261031', 'candy\\, costumes'),
  ...ev(3, 'Book club', '20261122', 'Sam'),
  ...ev(4, 'Dinner', '20261123', 'Alex and Sa\r\n m'),   // folded line: "Alex and Sam"
  ...ev(5, 'Procore Conference dinner', '20261124'),
  'END:VCALENDAR'].join('\r\n');
const parsed = parseICS(ics);
assert.equal(parsed.events.find(e => e.title === 'Procore Conference').description, 'Alex\nbadge pickup at 8, bring ID', 'unescaped');
assert.equal(parsed.events.find(e => e.title === 'Dinner').description, 'Alex and Sam', 'unfolded');
const res = [{ parsed }, { parsed: null }];
const T = (m, d) => new Date(2026, m - 1, d).getTime();
const all = eventsBetween(res, T(10, 1), T(12, 1), {});
const by = Object.fromEntries(all.map(e => [e.title, e]));
for (const t of ['Anniversary Trip', 'Halloween', 'Dinner', 'Procore Conference dinner']) {
  assert.deepEqual(by[t].names, ['A+S'], t); assert.deepEqual(by[t].colors, [cfg.sharedColor]); assert.equal(by[t].color, cfg.sharedColor); assert.equal(by[t].calendar, 'Alex + Sam'); assert.deepEqual(by[t].owners, [0, 1]);
}
assert.deepEqual(by['Procore Conference'].names, ['Alex']); assert.deepEqual(by['Procore Conference'].colors, ['#4a90d9'], 'Alex-only from its note');
assert.deepEqual(by['Book club'].names, ['Sam']); assert.deepEqual(by['Book club'].colors, ['#d9546f']);
if (ownBg) { assert.equal(ownBg(by['Halloween']), cfg.sharedColor); assert.equal(ownBar(by['Halloween']), cfg.sharedColor); assert.ok(!/gradient/.test(ownBg(by['Halloween']))); }
assert.equal(cfg.sharedLabel, 'A+S'); assert.match(cfg.sharedColor, /^#[0-9a-f]{6}$/i);
assert.ok(!config.calendars.map(c => c.color.toLowerCase()).includes(cfg.sharedColor.toLowerCase()), 'distinct from Alex/Sam');
assert.equal(sharedLook([0], cfg), null);
assert.deepEqual(sharedLook([0, 1], cfg), { color: cfg.sharedColor, label: 'A+S' });
// hide toggles end to end
const titles = v => eventsBetween(res, T(10, 1), T(12, 1), v).map(e => e.title).sort().join();
assert.equal(titles({ 0: false }), 'Anniversary Trip,Book club,Dinner,Halloween,Procore Conference dinner', 'Alex off: Alex-only hidden, shared + Sam-only stay');
assert.equal(titles({ 1: false }), 'Anniversary Trip,Dinner,Halloween,Procore Conference,Procore Conference dinner', 'Sam off: Sam-only hidden');
assert.equal(eventsBetween(res, T(10, 1), T(12, 1), { 0: false, 1: false }).length, 0);
console.log('calshare tests passed');
