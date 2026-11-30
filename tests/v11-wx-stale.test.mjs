// v11-wx-stale (backlog C7): a weather feed whose daily entries all predate today must not go blank —
// show the last up to 7 days it has, an "Old" pill on top, and say when the forecast stopped.
import assert from 'node:assert/strict';
const ls = {}; globalThis.localStorage = { getItem: k => ls[k] ?? null, setItem: (k, v) => { ls[k] = String(v); }, removeItem: k => { delete ls[k]; } };
const { S } = await import('../src/v10/ui.js');
const MO = await import('../src/v10/more.js');
S.need = () => {};
// now is Nov 12; the feed's daily entries stop at Nov 8 (4 days old) — every entry predates today.
var now = new Date(2026, 10, 12, 12);
function dk(m, d) { var p = String(d).length < 2 ? '0' + d : '' + d; return (m === 9 || m === 10 || m === 11 ? '2026-' : '') + ('0' + (m + 1)).slice(-2) + '-' + p; }
var daily = []; for (var i = 5; i <= 8; i++) { var mm = dk(10, i); daily.push({ date: mm, hi: 60 - i * 3, lo: 40 - i * 2, pop: 10 + i }); }
S.feed = { weather: { cur: { code: 0, temp: 50 }, daily: daily, hourly: [] }, meta: { weather: { t: +new Date(2026, 9, 8), stale: true } } };
var html = MO.maxWeather(now);
assert.ok(html.indexOf('Last forecast through') !== -1, 'stale message present');
assert.ok(html.indexOf('Nov 8') !== -1, 'last daily entry (Nov 8) named');
assert.ok(html.indexOf('wxd stale') !== -1, 'stale day cards marked');
assert.ok(html.indexOf('oldd') !== -1, 'Old pill shown for a stale feed');
var n = html.split('class="wxd').length - 1; assert.ok(n >= 4 && n <= 7, 'row built from the last daily entries: ' + n);
const { weatherCard, dailyOf } = await import('../src/v10/ui.js');
var last = dailyOf(S.feed.weather, now);
assert.equal(last && last.date, '2026-11-08', 'dailyOf falls back to the last daily row');
var card = weatherCard(S.feed.weather, now);
assert.match(card, /H 36° · L 24°/, 'home tile still shows H/L from the last daily row');
