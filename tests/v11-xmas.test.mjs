// Christmas is a yearly countdown (Dec 25, local calendar day). It shows as soon as it is the soonest.
// A nearer countdown still wins, and a pinned Frame Home item still wins. New car is not a shipped countdown.
import assert from 'node:assert/strict';
import fs from 'node:fs';
globalThis.window = globalThis;
const ls = {};
globalThis.localStorage = { getItem: k => ls[k] ?? null, setItem: (k, v) => { ls[k] = String(v); }, removeItem: k => { delete ls[k]; }, key: () => null, length: 0 };
const C = await import('../src/lib/countdowns.js');
const { countdownList } = await import('../src/v10/feed.js');
const config = (await import('../src/config.js')).default;

assert.equal(config.countdowns.some(c => /new car/i.test(c.title)), false, 'New car is not in config');
const xmas = config.countdowns.find(c => c.title === 'Christmas');
assert.equal(xmas.date, '2026-12-25');
assert.equal(xmas.yearly, true);
assert.equal(xmas.image, 'img/countdowns/christmas.png');

const nov4 = new Date(2026, 10, 4, 21, 0);
const soon = C.soonest(nov4);
assert.equal(soon.title, 'Christmas');
assert.equal(soon.days, 51, 'Nov 4 to Dec 25 is 51 local days');
assert.equal(C.getAll(nov4).some(c => /new car/i.test(c.title)), false);

assert.equal(C.soonest(new Date(2026, 11, 25, 8)).days, 0, 'Dec 25 is today');
const dec26 = new Date(2026, 11, 26, 8);
const rolled = C.getAll(dec26).find(c => c.title === 'Christmas');
assert.equal(rolled.days, 364, 'Dec 26 rolls to next Dec 25');
assert.equal(C.soonest(dec26).title, 'Anniversary', 'the nearer countdown still leads after Christmas');

assert.equal(C.soonest(new Date(2026, 9, 17)).title, 'Anniversary', 'a nearer countdown still wins');

const pinned = countdownList(
  [{ title: 'Trip', date: '2026-12-01', pin: true }, { title: 'Christmas', date: '2026-12-25', yearly: true }],
  C.getAll(nov4), nov4);
assert.equal(pinned[0].title, 'Trip', 'a pinned Frame Home item still leads');
assert.equal(pinned.find(c => c.title === 'Christmas').image, 'img/countdowns/christmas.png', 'yearly month/day still borrows the local picture');

const fhCar = countdownList([{ title: 'New Car', date: '2026-11-19' }], C.getAll(nov4), nov4);
assert.equal(fhCar[0].title, 'Christmas', 'an old Frame Home New car item gives way to Christmas');
assert.equal(fhCar.some(c => /new car/i.test(c.title)), false);

const dash = fs.readFileSync(new URL('../src/v10/dash.js', import.meta.url), 'utf8');
const tile = dash.slice(dash.indexOf('function countdownTile'), dash.indexOf('function page1'));
assert(/ki\('star'/.test(tile) && !/I\.CAR/.test(tile) && !/cdcap/.test(tile), 'empty countdown uses a neutral star and no caption');
const more = fs.readFileSync(new URL('../src/v10/more.js', import.meta.url), 'utf8');
const cards = more.slice(more.indexOf('function maxCountdowns'), more.indexOf('function maxSettings'));
assert(!/I\.CAR/.test(cards), 'countdown cards do not use the car icon');

console.log('v11 christmas countdown ok');
