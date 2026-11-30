// C8: love notes only on Home, never over other views.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const dash = readFileSync(new URL('../src/v10/dash.js', import.meta.url), 'utf8');

assert.ok(dash.includes("if (!notes.length || hashMax) { host.innerHTML = ''; return; }"), 'C8: notes cleared on every full view (Home only)');
// the old calendar-only over class is gone from syncLove's guard line
assert.match(dash, /var over = '', have = \{\}, keep = \{\}/);

console.log('v11-love-home ok');
