// The dock takes the month's theme (Alex 11/11): November / December get dth + th-<m>, their colours and a light string; other months none.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dockTheme, THEMES } from '../src/v10/season.js';
const nov = dockTheme(new Date(2026, 10, 10)), dec = dockTheme(new Date(2026, 11, 10)), mar = dockTheme(new Date(2027, 2, 10));
assert.equal(nov.c, ' dth th-11'); assert.equal(dec.c, ' dth th-12'); assert.deepEqual(mar, { c: '', s: '', a: '' });
for (const t of [nov, dec]) { assert.match(t.s, /--l-dbg:#[0-9a-f]{6};--d-dbg:#[0-9a-f]{6};/); assert.match(t.a, /^<span class="dtha" aria-hidden="true"><svg viewBox="0 0 1000 12"/); assert.doesNotMatch(t.a, /<text/); }
assert.match(nov.s, /--l-dbg:#f8e3cf/, 'November dock = the Stars Hollow banner cream'); assert.equal(THEMES[11].dk.l.bg, THEMES[11].l.bar); assert.equal(THEMES[11].dk.d.bg, THEMES[11].d.bar);
assert.equal(THEMES[12].dk.l.bg, THEMES[12].l.bar); assert.equal(THEMES[12].dk.d.bg, THEMES[12].d.bar);
const dash = readFileSync(new URL('../src/v10/dash.js', import.meta.url), 'utf8'), css = readFileSync(new URL('../src/v10/pastel.css', import.meta.url), 'utf8');
assert.match(dash, /tile\(dk\.x, dk\.y, dk\.w, dk\.h, dock\(dth\), 'dk nopad' \+ dth\.c, '', dth\.s\)/);
assert.match(css, /\.hy\.light #stage \.tile\.dk\.dth\{--pt:var\(--l-dbg\)/); assert.match(css, /\.hy\.dark #stage \.tile\.dk\.dth\{--pt:var\(--d-dbg\)/);
console.log('v11 dock month theme ok');
