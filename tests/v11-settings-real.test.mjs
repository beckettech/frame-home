// v11: Settings shows the build hash in the footer and Photo of the day as a switch; never an album link.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const more = readFileSync(new URL('../src/v10/more.js', import.meta.url), 'utf8');
const vite = readFileSync(new URL('../vite.config.js', import.meta.url), 'utf8');
assert.ok(!more.includes('Shared iCloud'), 'no hard-coded album');
assert.ok(more.includes("class=\"stver\">v11 · ' + (typeof __BUILD__ !== 'undefined' ? __BUILD__ : 'dev')"), 'version footer shows v11 + hash');
assert.ok(vite.includes('__BUILD__: JSON.stringify(BUILD)'), 'hash injected at build time');
assert.ok(more.includes('Photo of the day'), 'photo switch is on Status');
assert.ok(!/icloud\.com|href=.*album/i.test(more), 'photos row has no album link');
console.log('v11-settings-real ok');
