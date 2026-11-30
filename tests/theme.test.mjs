import assert from 'node:assert/strict';
import { resolveTheme, scheduleDark, MODES } from '../src/lib/theme.js';
import { sunTimes } from '../src/lib/sun.js';
import config from '../src/config.js';

assert.deepEqual(MODES, ['light', 'dark', 'auto']);

const day = new Date(2026, 9, 15, 12);
const sun = sunTimes(day, config.weather.lat, config.weather.lon);
assert.ok(sun.sunrise && sun.sunset && !sun.polar);
const beforeSet = new Date(+sun.sunset - 1000);
const atSet = sun.sunset;
const afterSet = new Date(+sun.sunset + 1000);
const beforeRise = new Date(+sun.sunrise - 1000);
const atRise = sun.sunrise;
const afterRise = new Date(+sun.sunrise + 1000);

assert.equal(resolveTheme('light', true, afterSet), 'light');
assert.equal(resolveTheme('dark', false, day), 'dark');

// Auto follows sunset/sunrise only; the ambient flag is ignored
assert.equal(resolveTheme('auto', true, day), 'light');
assert.equal(resolveTheme('auto', false, day), 'light');
assert.equal(resolveTheme('auto', true, afterSet), 'dark');
assert.equal(resolveTheme('auto', false, afterSet), 'dark');
assert.equal(resolveTheme('auto', null, beforeSet), 'light');
assert.equal(resolveTheme('auto', null, atSet), 'dark', 'sunset itself is night');
assert.equal(resolveTheme('auto', null, afterSet), 'dark');
assert.equal(resolveTheme('auto', null, beforeRise), 'dark');
assert.equal(resolveTheme('auto', null, atRise), 'light', 'sunrise itself is day');
assert.equal(resolveTheme('auto', null, afterRise), 'light');
assert.equal(scheduleDark(beforeRise), true);
assert.equal(scheduleDark(afterRise), false);

// Polar day stays light, polar night stays dark (Tromso)
const lat = config.weather.lat, lon = config.weather.lon;
config.weather.lat = 69.65; config.weather.lon = 18.96;
try {
  for (const h of [0, 12, 23]) {
    assert.equal(scheduleDark(new Date(2026, 5, 21, h)), false, 'polar day at ' + h);
    assert.equal(resolveTheme('auto', true, new Date(2026, 5, 21, h)), 'light');
    assert.equal(scheduleDark(new Date(2026, 11, 21, h)), true, 'polar night at ' + h);
    assert.equal(resolveTheme('auto', false, new Date(2026, 11, 21, h)), 'dark');
  }
} finally {
  config.weather.lat = lat; config.weather.lon = lon;
}

console.log('theme ok');
