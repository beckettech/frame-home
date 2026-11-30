// v11-calfix #1: today.json (cgi-bin/data?f=today, written by frame-home-sync.sh) carries the calendar when Frame Home syncs; a LIVE month/week/day must fall back to the
// frame's ICS bridge (cache 'ics.N', same format v8 left in localStorage). Regression for v11 e8352c4 showing no event chips.
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
const ls = {}; globalThis.localStorage = { getItem: k => ls[k] ?? null, setItem: (k, v) => { ls[k] = String(v); }, removeItem: k => { delete ls[k]; } };
const src = f => readFileSync(new URL('../src/' + f, import.meta.url), 'utf8');
const { parseICS } = await import('../src/lib/ics.js');
const CD = await import('../src/lib/calendar-data.js');
const { S, events } = await import('../src/v10/ui.js');

const ICS = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', 'UID:a@t', 'DTSTART:20261029T090000', 'DTEND:20261029T100000', 'SUMMARY:Alex gym', 'END:VEVENT',
  'BEGIN:VEVENT', 'UID:b@t', 'DTSTART:20261029T180000', 'DTEND:20261029T190000', 'SUMMARY:Sam book club', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
const from = new Date(2026, 9, 1), to = new Date(2026, 10, 1);
let need = []; S.need = w => need.push(w);

// no today.json: asks for the ICS chunk (was: silently returned [] forever)
S.feed = null; S.cal = null;
assert.deepEqual(events(from, to), [], 'nothing yet'); assert.deepEqual(need, ['cal'], 'no feed -> loads the ICS fallback');

// a v8-format cache (cache.v1.ics.0 = parsed ICS) renders chips with no network
localStorage.setItem('cache.v1.ics.0', JSON.stringify({ t: Date.now(), d: parseICS(ICS) }));
S.cal = CD; S.calRes = null;
const ev = events(from, to);
assert.deepEqual(ev.map(e => e.title), ['Alex gym', 'Sam book club'], 'cached ICS events come back');

// today.json covering the range still wins, and Frame Home local events survive the fallback
S.feed = { calendar: { from: +new Date(2026, 9, 29), to: +new Date(2026, 9, 30), events: [{ uid: 'l', title: 'Note to self', start: +new Date(2026, 9, 29, 12), end: +new Date(2026, 9, 29, 13), local: true }] } };
assert.deepEqual(events(new Date(2026, 9, 29), new Date(2026, 9, 30)).map(e => e.title), ['Note to self'], 'covered -> today.json only');
assert.deepEqual(events(from, to).map(e => e.title), ['Alex gym', 'Note to self', 'Sam book club'], 'not covered -> ICS + local events');

// a pulled today.json whose calendar is off (or empty) must not hide the frame's own ICS
{
  const { parseToday } = await import('../src/v10/feed.js');
  const at = Math.floor(Date.now() / 1000);
  const span = { from: '2026-10-01', to: '2026-10-31', t: at };
  S.feed = parseToday({ calendar: { ok: true, feed: 'off', events: [], ...span } }, null, Date.now());
  assert.equal(S.feed.meta.calendar.off, true);
  assert.deepEqual(events(from, to).map(e => e.title), ['Alex gym', 'Sam book club'], 'calendar off, 0 events -> local ICS');
  S.feed = parseToday({ calendar: { ok: true, feed: 'icloud', events: [{ id: 'd', title: 'Dinner out', s: '2026-10-17T19:00', e: '2026-10-17T21:00' }], ...span } }, null, Date.now());
  assert.equal(S.feed.meta.calendar.off, false);
  assert.deepEqual(events(from, to).map(e => e.title), ['Dinner out'], 'calendar ok with events -> today.json');
  S.feed = parseToday({ calendar: { ok: false, feed: 'error', events: [], ...span } }, null, Date.now());
  assert.equal(S.feed.meta.calendar.err, true);
  assert.deepEqual(events(from, to).map(e => e.title), ['Alex gym', 'Sam book club'], 'calendar error, 0 events -> ICS, as before');
  S.feed = parseToday({ calendar: { ok: false, feed: 'error', events: [{ id: 'd', title: 'Dinner out', s: '2026-10-17T19:00', e: '2026-10-17T21:00' }], ...span } }, null, Date.now());
  assert.deepEqual(events(from, to).map(e => e.title), ['Dinner out'], 'calendar error with events -> today.json, as before');
  const note = { id: 'l', title: 'Note', s: '2026-10-20T12:00', e: '2026-10-20T13:00', local: true };
  S.feed = parseToday({ calendar: { ok: true, feed: 'off', events: [note], ...span } }, null, Date.now());
  assert.deepEqual(events(from, to).map(e => e.title), ['Note', 'Alex gym', 'Sam book club'], 'calendar off, local-only -> ICS plus the note');
  S.feed = parseToday({ calendar: { ok: false, feed: 'error', events: [note], ...span } }, null, Date.now());
  assert.deepEqual(events(from, to).map(e => e.title), ['Note', 'Alex gym', 'Sam book club'], 'calendar error, local-only -> ICS plus the note');
  S.feed = parseToday({ calendar: { ok: true, feed: 'off', events: [{ id: 'd', title: 'Dinner out', s: '2026-10-17T19:00', e: '2026-10-17T21:00' }], ...span } }, null, Date.now());
  assert.deepEqual(events(from, to).map(e => e.title), ['Dinner out'], 'a non-local event stays on today.json');
  S.feed = { calendar: { from: +from, to: +to, events: [{ uid: 'm', title: 'Manual', start: +new Date(2026, 9, 17, 19), end: +new Date(2026, 9, 17, 21) }] } };
  assert.deepEqual(events(from, to).map(e => e.title), ['Manual'], 'missing meta does not throw');
}

// the bridge base is overridable for staging; the frame keeps config.calendarBridge
assert.equal(CD.bridgeBase(), 'http://127.0.0.1:8765/cgi-bin/ics');
globalThis.window = { __FRAME_BRIDGE: 'http://127.0.0.1:9000' }; assert.equal(CD.bridgeBase(), (await import('../src/config.js')).default.calendarBridge, '__FRAME_BRIDGE is ignored outside VITE_STAGING builds'); delete globalThis.window;
assert(/what === 'cal'\) import\('\.\/cal-chunk\.js'\)/.test(src('v10/dash.js')), 'dash loads the ICS chunk on demand');
console.log('v11-calfix calendar ok');

// v11-calfix #2: the New car countdown keeps its picture (v10 decision: countdown tiles show the per-event picture)
{
  const C = await import('../src/lib/countdowns.js'); const config = (await import('../src/config.js')).default;
  const now = new Date(2026, 9, 29, 15, 26);
  assert.equal(C.soonest(now).title, 'Christmas'); assert.equal(C.soonest(now).image, 'img/countdowns/christmas.png', 'config entry carries the bundled picture');
  assert(readFileSync(new URL('../public/img/countdowns/christmas.png', import.meta.url)).length > 1000, 'picture is in the bundle');
  const keep = config.countdowns; config.countdowns = [{ title: 'New car', date: '2026-11-19' }];
  localStorage.setItem('cache.v1.data.countdowns', JSON.stringify({ t: Date.now(), d: [{ title: 'New car', date: '2026-11-19', image: 'img/countdowns/new-car.svg' }] }));
  const all = C.getAll(now).filter(c => c.title === 'New car');
  assert.equal(all.length, 1, 'duplicate from countdowns.json merged'); assert.equal(all[0].image, 'img/countdowns/new-car.svg', 'the copy with a picture wins');
  config.countdowns = keep; localStorage.removeItem('cache.v1.data.countdowns');
  const { countdownList } = await import('../src/v10/feed.js');
  const nov = new Date(2026, 10, 1), car = [{ title: 'Car', date: '2026-12-01', image: 'img/countdowns/new-car.jpg' }];
  let up = countdownList([{ title: 'Trip', date: '2026-10-01' }], car, nov);
  assert.deepEqual(up.map(c => c.title), ['Car'], 'every pulled countdown past -> local');
  assert.equal(up[0].image, 'img/countdowns/new-car.jpg', 'local picture kept on the fallback');
  assert.deepEqual(countdownList([{ title: 'Trip', date: '2026-12-01' }], car, nov).map(c => c.title), ['Trip'], 'a future pulled countdown wins');
  assert.deepEqual(countdownList([], [], nov), [], 'both empty');
  console.log('v11-calfix countdown ok');
}
