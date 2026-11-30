// 11/9 leftovers: the +N chip never sits on a note, no past dates in demo data.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loveChip, overlap } from '../src/v10/noteplace.js';
import { PACKAGES } from '../src/v10/fixture.js';

const rd = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const dash = rd('src/v10/dash.js'), css = rd('src/v10/v10.css');

// chip: the dock lane with 5 notes leaves ~112px at the right end; a 96px chip fits there, 120 did not
const board = { x: 0, y: 476, w: 1024, h: 100 }, notes = [0, 1, 2, 3, 4].map(i => ({ x: 12 + i * 180, y: 493, w: 168, h: 80 }));
assert.ok(loveChip(120, 24, board, notes).more, 'old 120px chip had no clear spot');
const c = loveChip(96, 24, board, notes);
assert.ok(!c.more && notes.every(n => overlap({ x: c.x, y: c.y, w: 96, h: 24 }, n) === 0), '96px chip sits clear of all five notes');
assert.match(dash, /CHIP_W = 96, CHIP_H = 24/);
assert.match(css, /\.notemore\{[^}]*width:96px;height:24px/);
assert.match(dash, /while \(more0 && noteBoxes\.length && loveChip\(CHIP_W, CHIP_H, loveBoard\(\), obs0\.concat\(noteBoxes\)\)\.more\)/, 'no clear spot: the right-most note joins the +N list until the chip fits');
assert.match(dash, /paintChip\(host, extra, obs0\.concat\(noteBoxes\)\)/, 'the chip avoids the notes actually shown');

// demo packages: statuses, never a calendar date that can pass
const MON = /\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b|\d{4}-\d\d-\d\d/;
PACKAGES.forEach(p => assert.doesNotMatch(p.text, MON, p.label));
console.log('v11 leftovers ok');
