// Light or motion wake must not open a full-screen photo view (there isn't one anymore).
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
const wake = readFileSync(new URL('../src/lib/wake.js', import.meta.url), 'utf8');
const idle = readFileSync(new URL('../src/lib/idle.js', import.meta.url), 'utf8');
assert(!/showIdle|openPhotoView|hideIdle|initIdle/.test(wake), 'wake.js does not touch a photo view');
assert(!/showIdle|openPhotoView|hideIdle|initIdle/.test(idle), 'idle.js has no photo view');
console.log('v11-photo-light: ok');
