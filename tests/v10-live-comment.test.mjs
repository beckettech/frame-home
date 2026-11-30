// Item e (comment hygiene): the downscale comment in src/v10/live.js must say WebView 106+, not Chrome 36+.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const text = readFileSync(new URL('../src/v10/live.js', import.meta.url), 'utf8');
assert(text.includes('WebView 106+: canvas path works; decode() is optional.'));
assert(!text.includes('Chrome 36+'));
