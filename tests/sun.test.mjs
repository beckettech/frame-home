// Reference values from the independent `astral` library (and match published almanac values to the minute).
// Tests build expected instants in UTC so they pass regardless of the machine's TZ, then compare with sunTimes() over the same civil date.
import assert from 'node:assert';
import { sunTimes, fmtSun } from '../src/lib/sun.js';
const cases = [ // name, lat, lon, local date, expected sunrise UTC, expected sunset UTC (from astral, seconds precision)
  ['New York 2026-10-15', 40.7128, -74.0060, [2026, 10, 15], '2026-10-15T11:07:29Z', '2026-10-15T22:15:22Z'],
  ['New York 2026-06-21', 40.7128, -74.0060, [2026, 6, 21], '2026-06-21T09:25:17Z', '2026-06-22T00:30:29Z'],
  ['New York 2026-12-21', 40.7128, -74.0060, [2026, 12, 21], '2026-12-21T12:16:51Z', '2026-12-21T21:31:33Z'],
  ['Sydney 2026-01-15', -33.8688, 151.2093, [2026, 1, 15], '2026-01-14T18:59:43Z', '2026-01-15T09:08:45Z'],
  ['London 2026-03-20', 51.5074, -0.1278, [2026, 3, 20], '2026-03-20T06:03:39Z', '2026-03-20T18:13:14Z'],
];
const TOL = 2 * 60e3; // 2 minutes
for (const [n, lat, lon, [y, m, d], rise, set] of cases) {
  // sunTimes works on the civil date of its argument in the machine's zone; pass local noon of that date
  const t = sunTimes(new Date(y, m - 1, d, 12), lat, lon);
  assert(t.sunrise && t.sunset, n);
  assert(Math.abs(t.sunrise - Date.parse(rise)) <= TOL, `${n} sunrise off by ${(t.sunrise - Date.parse(rise)) / 1000}s`);
  assert(Math.abs(t.sunset - Date.parse(set)) <= TOL, `${n} sunset off by ${(t.sunset - Date.parse(set)) / 1000}s`);
  assert(t.sunrise < t.noon && t.noon < t.sunset, n + ' order');
}
// polar day / night
assert.equal(sunTimes(new Date(2026, 5, 21, 12), 69.65, 18.96).polar, 'day');   // Tromso, June
assert.equal(sunTimes(new Date(2026, 11, 21, 12), 69.65, 18.96).polar, 'night'); // Tromso, December
// day length grows toward the summer solstice at 40N
const len = (m, d) => { const t = sunTimes(new Date(2026, m - 1, d, 12), 40.7128, -74.006); return t.sunset - t.sunrise; };
assert(len(6, 21) > len(3, 20) && len(3, 20) > len(12, 21));
assert.equal(fmtSun(new Date(2026, 0, 1, 7, 5)), '7:05 AM'); assert.equal(fmtSun(null), '--');
console.log('sun tests passed');
// ---- weather helpers (pure) ----
globalThis.window = globalThis; const ls = {}; globalThis.localStorage = { getItem: k => ls[k] ?? null, setItem: (k, v) => { ls[k] = v; }, key: () => null, length: 0 };
const Wx = await import('../src/lib/weather.js');
const w = Wx.parse({ current_weather: { temperature: 61.2, weathercode: 3 }, daily: { time: ['2026-10-15', '2026-10-16'], temperature_2m_max: [69, 70], temperature_2m_min: [55, 52], weathercode: [3, 61], precipitation_probability_max: [10, 80] } }, 'fahrenheit');
assert.equal(w.daily.length, 2); assert.equal(w.daily[1].code, 61); assert.equal(Wx.forecastFor(w, new Date(2026, 9, 16, 15)).hi, 70); assert.equal(Wx.forecastFor(w, new Date(2026, 9, 20)), null);
assert.throws(() => Wx.parse({}, 'c')); assert.equal(Wx.ageText(Date.now() - 30 * 60e3), 'Updated 30 min ago'); assert.equal(Wx.ageText(Date.now() - 5 * 3600e3), 'Offline · 5 h old'); assert.equal(Wx.icon(61), '🌧');
console.log('weather helper tests passed');
