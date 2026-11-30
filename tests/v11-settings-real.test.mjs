// v11 C12: Settings shows the build hash injected at build time and the real photo mode; never an album name or link.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const more = readFileSync(new URL('../src/v10/more.js', import.meta.url), 'utf8');
const vite = readFileSync(new URL('../vite.config.js', import.meta.url), 'utf8');
assert.ok(!more.includes('Shared iCloud'), 'no hard-coded album');
assert.ok(more.includes("row('Version', 'v11 · ' + (typeof __BUILD__ !== 'undefined' ? __BUILD__ : 'dev'))"), 'version row shows v11 + hash');
assert.ok(vite.includes('__BUILD__: JSON.stringify(BUILD)'), 'hash injected at build time');
assert.ok(more.includes("row('Photos', 'Photo of the day')"), 'photos row has no album link');
console.log('v11-settings-real ok');
