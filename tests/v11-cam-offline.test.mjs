// v11-cam-offline: a snapshot that fails to load shows "Camera offline" on the tile and pop-up, never a broken image.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const ls = {}; globalThis.localStorage = { getItem: k => ls[k] ?? null, setItem: (k, v) => { ls[k] = String(v); }, removeItem: k => { delete ls[k]; } };
const { camSq } = await import('../src/v10/ui.js');
const h = camSq(null, 0, {}, { url: 'x.jpg', at: Date.now() }, new Date(), '');
assert.ok(!h.includes('onerror='), 'no inline handler (calm markup)');
assert.ok(h.includes('Camera offline'), 'hidden offline card in the tile markup');
assert.ok(camSq(null, 0, {}, null, new Date(), 'down').includes('Offline'), 'no-URL down state says Offline');
const dash = readFileSync(new URL('../src/v10/dash.js', import.meta.url), 'utf8');
assert.ok(dash.includes("document.addEventListener('error', function (e)") && dash.includes("t.id === 'dpimg' || t.id === 'cpimg'"), 'capture listeners');
console.log('v11-cam-offline ok');
