// Home weather square (the sky: gradient + SVG art + big temp) and the Weather view (now, hours today, 7 days, sunrise/sunset).
// A feed sunset ("HH:MM") wins; otherwise the time is the local sun at config lat/lon.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseToday } from '../src/v10/feed.js';
import { homeWx, wxSunset, wxSunrise, wxNight, wxIc, weatherCard, wxSky, hoursToday, wxArt } from '../src/v10/ui.js';
import { sunTimes, fmtSun } from '../src/lib/sun.js';
import config from '../src/config.js';

const fx = JSON.parse(readFileSync(new URL('../src/v10/fixtures/today.json', import.meta.url)));
const feed = parseToday(fx);
const oct28 = new Date(2026, 9, 28, 18, 30);
assert.equal(feed.weather.daily.find(d => d.date === '2026-10-28').set, '18:48');
assert.equal(feed.weather.daily.find(d => d.date === '2026-10-28').rise, '07:32');
const nightWx = { cur: { temp: 70, code: 0 }, daily: [{ date: '2026-10-28', hi: 87, lo: 68, code: 0, rise: '07:32', set: '18:48' }] };
const mostly = { cur: { temp: 71, code: 1 }, daily: nightWx.daily };
const partly = { cur: { temp: 72, code: 2 }, daily: nightWx.daily };
const after = new Date(2026, 9, 28, 21, 0), before = new Date(2026, 9, 28, 6, 0), day = new Date(2026, 9, 28, 15, 0);
assert.equal(wxNight(nightWx, after), true, 'after the feed sunset');
assert.equal(wxNight(nightWx, before), true, 'before the feed sunrise');
assert.equal(wxNight(nightWx, day), false, 'between sunrise and sunset');
assert.equal(wxNight(nightWx, new Date(2026, 9, 28, 18, 48)), true, 'sunset itself is night');
assert.match(wxIc(0, 56, true), /data-ki="moon"/);
assert.match(wxIc(1, 56, true), /data-ki="moon"/);
assert.match(wxIc(2, 56, true), /data-ki="cloud-moon"/, 'partly cloudy at night uses cloud-moon');
assert.match(wxIc(0, 56, false), /data-ki="sun"/);
assert.match(wxIc(2, 56, false), /data-ki="cloud-sun"/, 'partly cloudy by day uses cloud-sun');
assert.doesNotMatch(homeWx(nightWx, after), /Clear/, 'home weather: no sky text');
assert.match(homeWx(nightWx, after), /data-ki="moon"/, 'a clear night uses the moon');
assert.match(homeWx(mostly, before), /data-ki="moon"/, 'mostly clear before sunrise uses the moon');
assert.match(homeWx(partly, after), /data-ki="cloud-moon"/, 'partly cloudy at night uses cloud-moon');
assert.match(homeWx(nightWx, day), /data-ki="sun"/, 'a clear day keeps the sun');
assert.equal(wxSunset(feed.weather, oct28), '6:48 PM', 'feed sunset is local 12-hour time');
assert.equal(wxSunset(feed.weather, new Date(2026, 9, 18, 16)), '6:51 PM');

const bare = { cur: { temp: 84, code: 2 }, daily: [{ date: '2026-10-18', hi: 86, lo: 70, code: 2 }] };
const oct18 = new Date(2026, 9, 18, 15, 0);
const sun = sunTimes(oct18, config.weather.lat, config.weather.lon);
assert.equal(wxSunset(bare, oct18), fmtSun(sun.sunset), 'no set field: computed from lat/lon');

const html = homeWx(bare, oct18);
// 11/9 (Alex): the home header weather is the icon + current temp only; details live in the Weather view
assert.match(html, /84°/);
assert.match(html, /class="ic/);
assert.doesNotMatch(html, /Partly cloudy|H 86|L 70|Sunset|class="hrs"|Fort Myers|wind|humidity/i);
assert.equal(homeWx(null, oct18).includes('--°'), true);
assert.doesNotMatch(homeWx(null, oct18), /No forecast yet/);

const dash = readFileSync(new URL('../src/v10/dash.js', import.meta.url), 'utf8');
// 11/9 4:48 PM (Alex): the weather square is the sky itself: full-bleed gradient by condition / time of day, a drawn SVG icon,
// one big white temperature, a rain chance only at 30%+, the lightning badge when near. No H/L, no sky words, no emoji.
assert.match(dash, /tile\(k\.x, k\.y, k\.w, k\.h, weatherCard\(wx, now, S\.lt\)[^\n]*'sq wxsq nopad', '#weather'\)/);
const card = weatherCard(bare, oct18);
assert.match(card, /^<div class="wsky wx-sun">/, 'partly cloudy day: blue sky');
assert.match(card, /<svg class="ki wxa" data-ki="cloud-sun"/, 'inline Kubai art');
assert.match(card, /<div class="wxtemp">84°<\/div>/, 'one big temperature');
assert.doesNotMatch(card, /Partly cloudy|Clear|Cloudy|class="hrs"|Fort Myers|wxe|wxpop/i, 'no sky words, no hours, no emoji, no rain hint under 30%');
// 11/10 11:19 AM (Alex): one small row, today's H / L and sunset; a missing field is left out, no row when nothing is known
assert.match(card, /<div class="wxrow"><span>H 86° · L 70°<\/span><span><svg[^>]*>[\s\S]*?<\/svg>\d{1,2}:\d{2} [AP]M<\/span><\/div>/, 'H/L + sunset row');
assert.match(weatherCard(nightWx, day), /<span><svg[^>]*>[\s\S]*?<\/svg>6:48 PM<\/span>/, 'feed sunset wins');
assert.doesNotMatch(weatherCard({ cur: bare.cur, daily: [{ date: '2026-10-18', hi: null, lo: 70 }] }, oct18), /H |L 70/, 'no high: no H/L');
assert.doesNotMatch(weatherCard({ cur: bare.cur }, oct18), /H \d/, 'no daily: no H/L');
assert.match(weatherCard({ cur: bare.cur }, oct18), /class="wxrow"><span><svg/, 'sunset still from lat/lon');
assert.doesNotMatch(weatherCard({ cur: bare.cur, daily: [{ date: '2026-10-18', hi: 'x', lo: 70 }] }, oct18), /NaN|H x/);
// 11:27 AM (Alex): the place above the temp; Frame Home's name when the feed has one (escaped, city only), else config's
assert.match(card, /<div class="wxloc">New York<\/div><\/div>$/, 'fallback: config place, city only');
assert.match(weatherCard({ ...bare, place: 'Estero <b>, FL' }, oct18), /<div class="wxloc">Estero &lt;b&gt;<\/div>/, 'feed place wins, escaped');
assert.equal(parseToday({ ...fx, weather: { ...fx.weather, place: 'Estero, FL' } }).weather.place, 'Estero, FL');
assert.equal(feed.weather.place, '', 'no place in the feed: empty');
const pcss = readFileSync(new URL('../src/v10/pastel.css', import.meta.url), 'utf8');
assert.match(pcss, /\.wxloc\{[^}]*text-overflow:ellipsis/); assert.doesNotMatch(pcss, /\.ltag ~ \.wxloc\{display:none\}/, 'layout B keeps the place visible under the lightning badge');
assert.match(weatherCard(nightWx, after), /^<div class="wsky wx-night"><svg class="wxstars"/, 'night: deep blue with stars');
assert.ok(weatherCard(partly, after).includes('data-ki="cloud-moon"') && !weatherCard(partly, after).includes('data-ki="sun"') && !weatherCard(partly, after).includes('data-ki="cloud-sun"'), 'cloud-moon, no sun, at night');
assert.ok(weatherCard(nightWx, day).includes('data-ki="sun"'), 'sun by day');
assert.match(weatherCard(nightWx, new Date(2026, 9, 28, 18, 0)), /wx-gold/, 'golden hour before sunset');
const wet = { cur: { temp: 75, code: 61 }, daily: [{ date: '2026-10-18', hi: 80, lo: 70, code: 61, pop: 40 }] };
assert.match(weatherCard(wet, oct18), /wx-rain[\s\S]*<span class="wxpop"><svg[^>]*>[\s\S]*?<\/svg>40%<\/span><\/div>/, 'rain: grey sky + droplet and % at 30%+, in the row');
assert.doesNotMatch(weatherCard({ ...wet, daily: [{ ...wet.daily[0], pop: 29 }] }, oct18), /wxpop/, 'under 30%: no hint');
assert.match(weatherCard(bare, oct18, { live: true, show: true, miles: 12 }), /class="ltag"/, 'lightning within 25 mi: badge on the tile');
assert.doesNotMatch(weatherCard(bare, oct18, { live: true, show: false, miles: null }), /ltag/);
assert.match(weatherCard(null, oct18), /--°/);
assert.deepEqual([wxSky(0, false), wxSky(2, false), wxSky(3, false), wxSky(61, false), wxSky(95, false), wxSky(71, false), wxSky(45, false), wxSky(3, true), wxSky(1, false, true)], ['sun', 'sun', 'cloud', 'rain', 'storm', 'snow', 'fog', 'night', 'gold']);
assert.ok(!/[\u{1F300}-\u{1FAFF}\u2600-\u26FF]/u.test(wxArt(61, false) + wxArt(95, false) + wxArt(0, true) + wxArt(71, false) + wxArt(45, false)), 'art is SVG, never emoji');
assert.match(more0(), /<div class="wxtop wsky wx-' \+ sc\.sky \+ '">'/, 'the Weather view hero uses the same sky');
function more0() { return readFileSync(new URL('../src/v10/more.js', import.meta.url), 'utf8'); }
assert.equal(wxSunrise(feed.weather, oct28), '7:32 AM', 'feed sunrise for the Weather view');
const hrs = hoursToday(feed.weather, oct28);
assert.ok(hrs.length > 0 && hrs.every(h => new Date(h.at).getDate() === 28), "hourly row: today's remaining hours only");
const more = readFileSync(new URL('../src/v10/more.js', import.meta.url), 'utf8');
assert.match(more, /function maxWeather[\s\S]*?wxds/, 'the full weather view still lists the days');
assert.match(more, /function maxWeather[\s\S]*?hoursToday\(w, now\)[\s\S]*?wxSunrise\(w, now\)|function maxWeather[\s\S]*?wxSunrise\(w, now\)[\s\S]*?hoursToday\(w, now\)/, 'the Weather view adds sunrise/sunset and the hours for today');
assert.match(more, /if \(tab === 'Radar'\) return maxp\('Weather', radarPane\(\), seg\)/, 'radar tab unchanged');


const hcss = readFileSync(new URL('../src/v10/hybrid.css', import.meta.url), 'utf8');
const vcss = readFileSync(new URL('../src/v10/v10.css', import.meta.url), 'utf8');
assert.match(hcss, /\.hy #stage \.wxstars\{position:absolute;left:0;top:0;width:100%;height:62%/, 'night stars sit behind the sky, not in the hero flex');
assert.doesNotMatch(hcss, /\.wskytars\{/, 'no typo selector that missed the stars class');
assert.match(more0(), /sc\.night \? STARS/, 'the Weather view hero keeps the same night stars');
assert.match(vcss, /\.wxsun\{[^}]*flex-shrink:0/, 'sunrise/sunset pills do not shrink');
assert.match(vcss, /\.wxsun div\{[^}]*white-space:nowrap/, 'sunrise/sunset times stay on one line');

console.log('v11 weather tile ok');
