// v11-calfix #6: the calendar tile opens the WEEK view (Sun..Sat, today highlighted, chips, swipe/nav for other weeks, tap a day
// for that day's view). #7: the weather tile opens a forecast view (it was a dead tap under a "Weather ›" header).
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
const ls = {}; globalThis.localStorage = { getItem: k => ls[k] ?? null, setItem: (k, v) => { ls[k] = String(v); }, removeItem: k => { delete ls[k]; } };
const src = f => readFileSync(new URL('../src/' + f, import.meta.url), 'utf8');
const { S } = await import('../src/v10/ui.js');
const MO = await import('../src/v10/more.js');
const now = new Date(2026, 9, 29, 15, 26), at = (d, h) => +new Date(2026, 9, d, h);
S.need = () => {};
S.feed = { now: +now, calendar: { from: at(18, 0), to: at(40, 0), events: [
  { uid: 1, title: 'Alex gym', start: at(29, 7), end: at(29, 8), who: 'b' }, { uid: 2, title: 'Sam book club', start: at(29, 18), end: at(29, 19), who: 'e' },
  { uid: 3, title: 'Alex & Sam dinner', start: at(29, 20), end: at(29, 21), who: 'be' }, { uid: 4, title: 'Sam yoga', start: at(26, 9), end: at(26, 10), who: 'e' },
  { uid: 5, title: 'Alex golf', start: at(36, 8), end: at(36, 9), who: 'b' }, { uid: 6, title: 'Day off', start: at(29, 0), end: at(30, 0), allDay: true, who: 'be' }] } };

assert.equal(+MO.weekStart(now, 0), +new Date(2026, 9, 25), 'week starts Sunday Oct 25');
assert.equal(+MO.weekStart(now, -1), +new Date(2026, 9, 18)); assert.equal(+MO.weekStart(now, 1), +new Date(2026, 10, 1));
S.weekOff = 0; let h = MO.maxWeek(now);
assert.equal((h.match(/class="wv[ "]/g) || []).length, 7, '7 day columns');
assert.equal((h.match(/class="wv today"/g) || []).length, 1, 'one today column');
assert(/class="wv today" data-day="2026-10-29"/.test(h), 'today is Thu 29');
assert(/<span class="wvt">Oct 25 – 31<\/span>/.test(h), 'week range title');
const thu = h.slice(h.indexOf('data-day="2026-10-29"'), h.indexOf('data-day="2026-10-30"'));
assert.equal((thu.match(/class="blk /g) || []).length, 3, '3 timed events on Thursday, all shown as time-block cards');
assert(/Alex gym/.test(thu) && /Sam book club/.test(thu) && /Alex &amp; Sam dinner/.test(thu));
assert(/class="wadc"/.test(thu) && /Day off/.test(thu) && !/class="blk[^"]*">[^<]*Day off/.test(h), 'all-day events sit in the top strip, not the time grid');
assert(!/<span>All day<\/span>/.test(h) && !/>All day</.test(h.replace(/Day off/g, '')), 'no All day gutter label');
const sat = h.slice(h.indexOf('data-day="2026-10-31"'));
assert(/class="wvd"[\s\S]*<div class="wvh">Halloween<\/div>/.test(sat), 'holiday label sits under the date in the day header');
assert(!/<div class="wadc"><div class="wvh">/.test(h), 'holiday label is not in the all-day lane');
function blk(html, title) { const m = html.match(new RegExp('class="blk c-[^"]+" style="top:([0-9.]+)%;height:([0-9.]+)%;left:([0-9.]+)%;width:([0-9.]+)%"[^>]*>\\s*<b>' + title + '</b><span>([^<]+)</span>')); assert.ok(m, title + ' is a card with time and who'); return { top: +m[1], ht: +m[2], left: +m[3], wid: +m[4], when: m[5] }; }
const g = blk(thu, 'Alex gym'), b = blk(thu, 'Sam book club'), dn = blk(thu, 'Alex &amp; Sam dinner');
assert.ok(g.top <= 1, 'a 7 AM event is clamped to the top of the 8a–10p grid: ' + g.top);
assert.ok(b.top > 50 && dn.top > b.top, '6 PM and 8 PM sit later in the day: ' + [b.top, dn.top]);
assert.ok(g.ht >= 14 && b.ht >= 14 && dn.ht >= 14, 'cards are at least ~2 hours tall');
assert.match(g.when, /A · /); assert.match(b.when, /S · /); assert.match(dn.when, /A\+S · /);
assert(/class="wgl"/.test(h) && />8a</.test(h) && />10p</.test(h) && />12p</.test(h) && !/>7 AM</.test(h) && !/>9a</.test(h), 'even-hour compact labels only');
// two close evening events sit side by side, not stacked
S.feed.calendar.events.push({ uid: 7, title: 'Alex dinner', start: at(29, 19), end: at(29, 20), who: 'b' });
h = MO.maxWeek(now);
const thu2 = h.slice(h.indexOf('data-day="2026-10-29"'), h.indexOf('data-day="2026-10-30"'));
const d2 = blk(thu2, 'Alex dinner'), c2 = blk(thu2, 'Sam book club');
assert.ok(d2.wid < 60 && c2.wid < 60 && Math.abs(d2.left - c2.left) > 5, 'tight evening cards sit side by side: ' + [d2.left, d2.wid, c2.left, c2.wid]);
S.feed.calendar.events.pop();
assert(/data-act="wk:-1"/.test(h) && /data-act="wk:1"/.test(h) && !/wk:0/.test(h), 'prev / next; no "This week" on this week');
assert(!/class="mnav"/.test(h) && /mailnav-btn prev/.test(h) && /mailnav-btn next/.test(h), 'edge buttons, no header mnav');
assert(/<span class="on" aria-current="true" data-act="cal:week">Week<\/span>/.test(h) && /data-act="cal:month"/.test(h), 'Week segment on, Month reachable');
S.weekOff = 1; h = MO.maxWeek(now);
assert(/Nov 1 – 7/.test(h) && /data-act="wk:0"/.test(h) && !/wv today/.test(h) && /Alex golf/.test(h), 'next week');
assert(/class="nb mxreset" data-act="wk:0">This week/.test(h) && !/calhd[\s\S]*This week/.test(h), 'This week lives in mxh, not calhd');
S.weekOff = 0;

// day view shows the tapped day (no Today pill / now line), else today
S.dayAt = new Date(2026, 9, 26); h = MO.maxDay(now);
assert(/Monday, Oct 26/.test(h) && !/class="tdy"/.test(h) && !/class="nowl"/.test(h) && /Sam yoga/.test(h), 'tapped day');
S.dayAt = null; h = MO.maxDay(now);
assert(/Thursday, Oct 29 <span class="tdy">Today/.test(h) && /class="nowl"/.test(h), 'today by default');

// weather view: empty state, then the forecast
S.feed.weather = null; assert(/No forecast yet/.test(MO.maxWeather(now)));
S.feed.weather = { cur: { temp: 84, code: 2 }, daily: [{ date: '2026-10-29', hi: 86, lo: 72, code: 2, pop: 10 }, { date: '2026-10-30', hi: 84, lo: 70, code: 61, pop: 60 }] };
h = MO.maxWeather(now); assert((h.match(/class="wxd[ "]/g) || []).length === 2 && /60% rain/.test(h) && /84°/.test(h), 'forecast');

// wiring: tile targets, routes, prebuild of the week view, day taps from month + week, swipe on the max view
const d = src('v10/dash.js'), m = src('v10/more.js');
assert(/'#calendar' \+ \(calMode === 'week' \? '\/week' : ''\)\)/.test(d) && /'sq wxsq nopad', '#weather'\)/.test(d) && !/'wks'|weekStrip/.test(d) && !/'wkt'/.test(m), 'tile targets (no page 2 week tile)');
assert(/r === 'calendar\/week'\) return more\.maxWeek/.test(d) && /r === 'weather'\) return more\.maxWeather/.test(d));
assert(/renderMax\(now, false, 'calendar\/week'\)/.test(d) && /route === 'calendar\/week' && preKey/.test(d), 'week view is pre-built + reused');
assert(/route === 'calendar' \|\| route === 'calendar\/week'\)\) \{ var q = dd\.split/.test(d), 'day tap from month and week');
assert(/function wireMaxSwipe/.test(d) && !/app\/calendar/.test(d + m), 'no dead #app/calendar targets');
console.log('v11 week + weather views ok');
