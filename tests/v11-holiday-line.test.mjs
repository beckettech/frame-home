// The holiday tile's second line is one short nowrap line. "Then Thanksgiving · 29 days" wrapped in the ~190px tile.
import assert from 'node:assert/strict';
import fs from 'node:fs';

const dash = fs.readFileSync(new URL('../src/v10/dash.js', import.meta.url), 'utf8');
const css = fs.readFileSync(new URL('../src/v10/v10.css', import.meta.url), 'utf8');
const tile = dash.slice(dash.indexOf('function holidayTile'), dash.indexOf('function countdownTile'));
// 11/9 (Alex, "too much info"): the home holiday tile is the name and the day count only; no date, no second holiday line
assert(/class="hdw">' \+ esc\(h\.name\)/.test(tile) && /daysTxt\(h\.days\)/.test(tile), 'name + days');
assert(!/hs2|class="hs"|mdy\(/.test(tile), 'no date line and no second holiday on the home tile');
assert(!/Then /.test(tile), 'the wrapping Then sentence is gone');
void css;
