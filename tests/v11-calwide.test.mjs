// Page 1 (layout: ui.js homeTiles): the calendar, the four tiles (weather, holiday, photo, SLOT4) and the
// dock on the bottom edge, all between the top margin and the dock. Tiles stay on the stage and do not overlap.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { homeTiles, W, H, M, G, S, monthGrid, fitChips, FIT, lines, TOP, DOCK_Y, SQ, SLOT4, ROW_H } from '../src/v10/ui.js';

{ // layout A (Alex 11/10): the calendar full width on top, the four tiles in one row under it, the dock on the bottom edge
  const tiles = homeTiles(), by = id => tiles.find(t => t.id === id);
  const cal = by('cal'), dock = by('dock'), sq = ['weather', 'holiday', 'photo', SLOT4.id].map(by);
  assert.ok(!by('strip') && !by('hdr') && !by('countdown'), 'no strip, no header bar, countdown hidden');
  assert.equal(TOP, M, 'cards start at the top margin');
  assert.deepEqual([cal.x, cal.y, cal.w], [M, TOP, W - 2 * M], 'the calendar spans the stage');
  sq.forEach((t, i) => { assert.equal(t.h, ROW_H, t.id + ' row height'); assert.equal(t.y, cal.y + cal.h + G, t.id + ' under the calendar'); if (i) assert.equal(t.x, sq[i - 1].x + sq[i - 1].w + G, t.id + ' left to right'); });
  assert.equal(sq[0].x, M); assert.equal(sq[3].x + sq[3].w, W - M, 'the row spans the stage');
  assert.ok(ROW_H >= 150 * 1.1 + 16, 'the photo still holds the 150px Post-it pile');
  assert.ok(cal.w * cal.h > 2 * sq.reduce((a, t) => a + t.w * t.h, 0) / 2, 'the calendar is still the biggest card');
  assert.ok(H - (dock.y + dock.h) <= 8 && dock.w === W - 2 * M, 'dock spans the bottom edge');
  assert.equal(dock.y, DOCK_Y);
  assert.equal(Math.max(...tiles.filter(t => t.id !== 'dock').map(t => t.y + t.h)), dock.y - 8, 'cards end 8px above the dock');
  tiles.forEach(t => {
    assert.ok(t.x >= 0 && t.y >= 0 && t.w > 0 && t.h > 0, t.id);
    assert.ok(t.x + t.w <= W && t.y + t.h <= H, t.id + ' stays on the stage');
  });
  for (let i = 0; i < tiles.length; i++) for (let j = i + 1; j < tiles.length; j++) {
    const a = tiles[i], b = tiles[j];
    const x = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
    const y = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
    assert.ok(x <= 0 || y <= 0, a.id + ' overlaps ' + b.id);
  }
}
// chips per cell follow the row height; a hidden event is always counted in "+N more"
const ev = n => Array.from({ length: n }, (_, i) => ({ title: 'e' + i }));
assert.deepEqual([fitChips(ev(3), 60).chips.length, fitChips(ev(3), 60).more], [3, 0]);
assert.deepEqual([fitChips(ev(4), 60).chips.length, fitChips(ev(4), 60).more], [2, 2]);
assert.deepEqual([fitChips(ev(2), 33).chips.length, fitChips(ev(2), 33).more], [1, 1]);
assert.deepEqual([fitChips(ev(2), 31).chips.length, fitChips(ev(2), 31).more, fitChips(ev(2), 31).inline], [1, 1, true], 'no room for a +N line: 1 chip, "+N" beside the day number');
// v11 fit (Alex 11/9): a chip is as tall as its wrapped title; a title taller than the cell is clamped, never dropped
assert.equal(lines('Gym', 7), 1); assert.equal(lines('Alex gym before work', 7), 4); assert.equal(lines('Sam dentist appointment', 7), 4, 'a long word breaks');
assert.equal(lines('Alex gym before work', 16), 2);
const lng = [{ title: 'Alex gym before work' }, { title: 'Gym' }];
assert.deepEqual([fitChips(lng, 46, FIT.mo).chips.length, fitChips(lng, 46, FIT.mo).more], [1, 1], 'a two-line title + the +1 line fill a home cell (17 chars a line in layout A)');
assert.deepEqual([fitChips(lng, 40, FIT.mo).clamp, fitChips(lng, 40, FIT.mo).inline], [2, true], 'too tall: clamped to what fits, +N by the day number');
assert.deepEqual([fitChips(ev(1), 20).chips.length, fitChips(ev(1), 20).more], [1, 0]);

const more = readFileSync(new URL('../src/v10/more.js', import.meta.url), 'utf8');
const dash = readFileSync(new URL('../src/v10/dash.js', import.meta.url), 'utf8');
assert.match(dash, /querySelectorAll\('\.chip, \.more/, 'a love note still treats event chips as obstacles');
assert.match(dash, /\.phst \.sm, \.hwh, \.dk, \.hl span, \.nowl span, \.wgl'\)/, 'the dock (with the clock), week-view day heads, dock, Day view hour labels and week time-grid labels are love-note obstacles');
assert.match(dash, /if \(!maxShown\(\)\) \{ pileLove\(host, notes\); return; \}/, 'home: love notes are a Post-it pile on the photo (Alex 11/9, 4:47 PM)');
assert.ok(!dash.includes("['app/who'"), 'Who\'s home is off the dock (Alex 11/9)');
for (const r of ['today', 'calendar', 'app/meals', 'app/checklist', 'app/packages', 'weather', 'app/us', 'app/photo']) assert.ok(dash.includes("['" + r + "'"), 'dock opens ' + r);
assert.ok(!dash.includes("['app/recipes'"), 'Recipes left the dock (Alex 11/10)');
assert.ok(!dash.includes("['app/home'"), 'the Coming-soon smart-home app is off the dock'); assert.ok(dash.includes("['today', 'home', 'Home']"), 'Today is Home on the dock');
assert.match(dash, /class="dkg' \+ \(dockHit\(route, 'settings'\) \? ' on' : ''\) \+ '" data-go="#settings"/, 'the dock ends in the small Settings gear');
assert.ok(!/laneOn !== notes\.length/.test(dash), 'no love-note lane to open or close any more');

const long = 'Anniversary dinner party';
S.feed = { calendar: { from: +new Date(2026, 8, 1), to: +new Date(2026, 11, 1), events: [{ uid: 'a', title: long, start: +new Date(2026, 9, 18, 18), end: +new Date(2026, 9, 18, 20), allDay: false }] }, meta: { calendar: { t: Date.now(), stale: false, has: true } } };
const grid = monthGrid(2026, 9, false, new Date(2026, 9, 18, 12));
assert.ok(grid.includes(long), 'the home month keeps the full title; it wraps (Alex 11/9)');
assert.ok(!/<i>/.test(grid), 'month cells: no time prefix');
const ui = readFileSync(new URL('../src/v10/ui.js', import.meta.url), 'utf8');
assert.match(ui, /chip\(e, f\.big, true, f\.clamp\)/, 'calendar chips are not pre-sliced by shortTitle');

console.log('v11 calendar width ok');
