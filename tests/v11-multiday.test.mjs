// v11-multiday (Alex 11/12 7:50 PM: "Multi day events need to extend past the first day, but not repeat the text"):
// one bar across every day an event covers in the home week, the full week and the month; the title once per row.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const ls = {}; globalThis.localStorage = { getItem: k => ls[k] ?? null, setItem: (k, v) => { ls[k] = String(v); }, removeItem: k => { delete ls[k]; } };
const { S, homeWeek, monthGrid } = await import('../src/v10/ui.js');
const MO = await import('../src/v10/more.js');
const now = new Date(2026, 10, 12, 12), d = (m, day, h = 0) => +new Date(2026, m, day, h);
S.need = () => {};
S.feed = { now: +now, calendar: { from: d(9, 25), to: d(11, 6), events: [
  { uid: 'c', title: 'Sam work conference', start: d(10, 10), end: d(10, 13), allDay: true, who: 'e' },   // Tue 10 .. Thu 12
  { uid: 'g', title: 'Alex gym', start: d(10, 10, 7), end: d(10, 10, 8), who: 'b' },
  { uid: 't', title: 'Alex fishing trip', start: d(10, 13, 15), end: d(10, 16, 11), who: 'b' }] } };    // Fri 13 3 PM .. Mon 16 11 AM

const day = (h, k) => { const i = h.indexOf('data-day="' + k + '"'); assert.ok(i > 0, 'day ' + k); const j = h.indexOf('data-day="', i + 12); return h.slice(i, j < 0 ? undefined : j); };
const shown = (h, t) => (h.match(new RegExp('<div [^>]*class="chip sp (?!spx)[^"]*"[^>]*>' + t + '<', 'g')) || []).length; // visible bar titles
const bars = (h, t) => (h.match(new RegExp('<div [^>]*class="chip sp [^"]*"[^>]*>' + t + '<', 'g')) || []).length;     // every bar segment
const C = 'Sam work conference', F = 'Alex fishing trip';
function check(h, name, ks, trips = 1) {
  assert.equal(shown(h, C), 1, name + ': conference title once');
  ['10', '11', '12'].forEach(n => assert.equal(bars(day(h, ks(n)), C), 1, name + ': conference bar on Nov ' + n));
  assert.equal(shown(day(h, ks('10')), C), 1, name + ': title on its first day');
  assert.equal(shown(day(h, ks('11')), C) + shown(day(h, ks('12')), C), 0, name + ': no repeated text');
  assert.match(day(h, ks('10')), /chip sp c-e sp-r"/, name + ': first day continues right only');
  assert.match(day(h, ks('11')), /chip sp spx c-e sp-l sp-r"/, name + ': middle day continues both ways');
  assert.match(day(h, ks('12')), /chip sp spx c-e sp-l"/, name + ': last day continues left only');
  assert.equal(bars(day(h, ks('09')), C) + bars(day(h, ks('13')), C), 0, name + ': nothing outside the event');
  assert.equal(shown(h, F), trips, name + ': trip title once per row');
  assert.equal(shown(day(h, ks('13')), F), 1); assert.equal(bars(day(h, ks('14')), F), 1); assert.equal(shown(day(h, ks('14')), F), 0, name + ': Sat bar, no text');
}
const hk = n => '2026-11-' + +n, mk = n => '2026-11-' + +n;   // ymd() keys are unpadded

// home tile week (Sun Nov 8)
check(homeWeek(new Date(2026, 10, 8), now, 300), 'home week', hk);
assert.ok(homeWeek(new Date(2026, 10, 8), now, 300).indexOf('Alex gym') > homeWeek(new Date(2026, 10, 8), now, 300).indexOf(C), 'bars sit above that day\'s single events');

// full week view: timed multi-day lives in the top strip, never in the hourly grid
S.weekOff = 0; let h = MO.maxWeek(now);
check(h, 'full week', hk);
assert.ok(!/class="blk[^"]*"[^>]*><b>Alex fishing trip/.test(h), 'trip is not an hourly card');
assert.match(day(h, hk('13')), /class="wadc"><div class="chip sp c-b sp-r"[^>]*>Alex fishing trip/, 'trip bar in the top strip');
S.weekOff = 1; h = MO.maxWeek(now);
assert.equal(shown(h, F), 1, 'next week: one title');
assert.equal(shown(day(h, hk('15')), F), 1, 'next week: title again at the start of the row (Sun 15)');
assert.match(day(h, hk('15')), /chip sp c-b sp-r"/, 'Sun 15 starts the row, continues right');
assert.match(day(h, hk('16')), /chip sp spx c-b sp-l"/, 'Mon 16 bar, no text');
S.weekOff = 0;

// month view: the trip wraps into the next row and gets one title there too
h = monthGrid(2026, 10, true, now, 600);
check(h, 'month', mk, 2);
assert.equal(shown(h, F), 2, 'month: trip title once per row (Fri 13, Sun 15)');
assert.equal(shown(day(h, mk('15')), F), 1);
assert.equal(bars(day(h, mk('16')), F), 1); assert.equal(shown(day(h, mk('16')), F), 0);
assert.match(day(h, mk('14')), /chip sp spx c-b sp-l"/, 'Sat 14 ends the row: no sp-r into the next week');

// CSS stays Chrome 106-safe: no nesting / :has() / container queries in the new block
const css = readFileSync(new URL('../src/v10/v10.css', import.meta.url), 'utf8'), blk = css.slice(css.indexOf('/* multi-day bars'));
assert.ok(blk.length > 0 && !/:has\(|@container|&/.test(blk), 'plain CSS');

// D: seamless keys — every segment of a run carries the same data-sp; gaps carry none. Lane consistency across views.
const sps = (h, k) => { const segs = []; let m; const re = /<div [^>]*class="chip sp(?:-gap)?[^"]*"[^>]*>[^<]*/g; while ((m = re.exec(day(h, k)))) segs.push(m[0]); return segs; }; // home week cards put style= before class=; gaps kept so the index is the lane
const laneOf = (segs, t) => { for (let i = 0; i < segs.length; i++) if (!/sp-gap/.test(segs[i]) && new RegExp('>' + t + '$').test(segs[i])) return i; throw new Error(t + ' not found'); };
const spKey = s => { const m = /data-sp="([^"]*)"/.exec(s); return m ? m[1] : null; };

let hw = homeWeek(new Date(2026, 10, 8), now, 300);
['10', '11', '12'].forEach(n => { const s = sps(hw, hk(n)).filter(x => /data-sp=/.test(x)); assert.ok(s.length >= 1 && s.every(x => spKey(x) === 'c' || spKey(x) === 't'), 'keys on Nov ' + n); assert.ok(s.some(x => spKey(x) === 'c'), 'conference key on Nov ' + n); });
['13', '14'].forEach(n => assert.ok(sps(hw, hk(n)).some(x => spKey(x) === 't'), 'trip key on Nov ' + n));
assert.ok(!/class="chip sp-gap"[^>]*data-sp=/.test(hw + MO.maxWeek(now) + monthGrid(2026, 10, true, now, 520)), 'gaps carry no data-sp');

let fw = MO.maxWeek(now); let mg = monthGrid(2026, 10, true, now, 520);
[hw, fw, mg].forEach(h => ['10', '11', '12'].forEach(n => assert.equal(laneOf(sps(h, hk(n)), C), 0, 'lane 0 on Nov ' + n)));
[hw, fw, mg].forEach(h => assert.equal(laneOf(sps(h, hk('14')), F), laneOf(sps(h, hk('13')), F), 'trip keeps its lane Fri 13 -> Sat 14'));

console.log('v11 multiday ok');
