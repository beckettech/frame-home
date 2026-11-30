// v11 mute (Alex 2026-11-19): no dashboard sound except what the Android keyboard may play.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { playChime, FRAME_MUTE, muteMedia, watchMedia, prepAudio, unlockAudio } from '../src/v10/chime.js';

const src = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8');

assert.equal(FRAME_MUTE, true);
assert.equal(playChime(new Date(), 'door', 1, true), false);
assert.equal(playChime(new Date(), 'lightning'), false);
assert.equal(typeof prepAudio, 'function');
assert.equal(typeof unlockAudio, 'function');
prepAudio(); unlockAudio(); // no-ops, must not throw without an AudioContext

const recipes = src('src/apps/recipes.js');
assert.match(recipes, /function beep\(\) \{ \/\* muted:/);
assert.ok(!/AudioContext|createOscillator|o\.start\(/.test(recipes), 'recipes timer must not synthesize a beep');

const dash = src('src/v10/dash.js');
assert.match(dash, /import \{ playChime, unlockAudio, prepAudio, watchMedia \} from '\.\/chime\.js';/);
assert.match(dash, /watchMedia\(\); setTimeout\(prepAudio, 1500\)/);
assert.doesNotMatch(dash, /playChime\(clockNow\(\), 'door', 1, true\)/);

const more = src('src/v10/more.js');
assert.match(more, /row\('Sounds', 'Muted · keyboard clicks only'\)/);
assert.doesNotMatch(more, /sl\('Chime volume'/);

// muteMedia hushes audio and video nodes, including ones added later via watchMedia
function el(tag) {
  return { tagName: tag, muted: false, defaultMuted: false, volume: 1, attrs: {}, setAttribute(k, v) { this.attrs[k] = v; } };
}
const audio = el('AUDIO'), video = el('VIDEO'), img = el('IMG');
const kids = [audio, video, img];
const root = { tagName: 'DIV', querySelectorAll(sel) { return sel === 'audio,video' ? kids.filter(n => n.tagName === 'AUDIO' || n.tagName === 'VIDEO') : []; } };
muteMedia(root);
assert.equal(audio.muted, true); assert.equal(audio.volume, 0); assert.equal(audio.attrs.muted, '');
assert.equal(video.muted, true); assert.equal(video.volume, 0);
assert.equal(img.muted, false); assert.equal(img.volume, 1);

let observed = false, playHandler = null;
const doc = {
  documentElement: {},
  tagName: 'HTML',
  querySelectorAll() { return []; },
  addEventListener(type, fn) { if (type === 'play') playHandler = fn; }
};
const origMO = globalThis.MutationObserver;
globalThis.MutationObserver = function (cb) { this.cb = cb; this.observe = () => { observed = true; }; };
try {
  watchMedia(doc);
  assert.equal(observed, true);
  assert.equal(typeof playHandler, 'function');
  const late = el('VIDEO');
  playHandler({ target: late });
  assert.equal(late.muted, true); assert.equal(late.volume, 0);
} finally {
  if (origMO) globalThis.MutationObserver = origMO; else delete globalThis.MutationObserver;
}

console.log('v11 mute ok');
