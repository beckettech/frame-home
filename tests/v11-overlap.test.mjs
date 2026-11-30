// v11-overlap (item q): overlapping timed events stay readable: Week shows at most 2 columns plus "+N", Day packs them side by side.
import assert from 'node:assert/strict';
const ls = {}; globalThis.localStorage = { getItem: k => ls[k] ?? null, setItem: (k, v) => { ls[k] = String(v); }, removeItem: k => { delete ls[k]; } };
const { S } = await import('../src/v10/ui.js');
const MO = await import('../src/v10/more.js');
const now = new Date(2026, 10, 12, 12), d = (m, day, h = 0) => +new Date(2026, m, day, h);
S.need = () => {};
S.feed = { now: +now, calendar: { from: d(9, 25), to: d(11, 6), events: ['A', 'B', 'C', 'D'].map((t, i) => ({ uid: 'o' + i, title: 'Alex ' + t, start: d(10, 12, 15), end: d(10, 12, 17), who: 'b' })) } };
S.weekOff = 0; S.dayAt = null;
const wk = MO.maxWeek(now), cards = t => (wk.match(new RegExp('class="blk[^"]*"[^>]*><b>Alex ' + t + '<', 'g')) || []).length;
assert.equal(['A', 'B', 'C', 'D'].reduce((n, t) => n + cards(t), 0), 2, 'week: exactly 2 of the 4 overlapping cards drawn');
assert.ok(wk.includes('<em class="blkm">+2</em>'), 'week: the rest are "+2"');
const dy = MO.maxDay(now);
assert.equal((dy.match(/class="blk /g) || []).length, 4, 'day: all 4 cards');
assert.ok(dy.includes('left:75.00%'), 'day: 4th column');
assert.ok(!dy.includes('left:4px'), 'day: no full-width stacking');
console.log('v11-overlap ok');
