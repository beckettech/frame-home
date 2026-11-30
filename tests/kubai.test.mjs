// Kubai 0.13.1 subset: CSS variables, no baked brand blue, no remote URLs, expected names only.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ki } from '../src/v10/kubai.js';
const src = readFileSync(new URL('../src/v10/kubai.js', import.meta.url), 'utf8');
const names = ['home','calendar','utensils','list-checks','frying-pan','package','cloud-sun','mail','mailbox','camera','settings','sun','moon','cloud','cloud-moon','cloud-fog','cloud-drizzle','cloud-rain','cloud-snow','cloud-lightning','cloud-hail','sunrise','sunset','droplet','heart','star','images','bell','play','info','film','triangle-alert','shopping-cart','timer','circle-alert'];
assert.equal(names.length, 35);
assert.match(src, /kubai-icons-static 0\.13\.1/);
assert.doesNotMatch(src, /#5393FF|#5393ff|https?:\/\//);
assert.ok(src.includes('var(--k)'), 'icons use --k');
assert.ok(src.includes('Do not add the drawing skill'));
for (const n of names) {
  const svg = ki(n, 28);
  assert.ok(svg && svg.indexOf('<svg') === 0, n + ' renders');
  assert.ok(svg.indexOf('var(--k') !== -1, n + ' uses --k tokens');
  assert.doesNotMatch(svg, /#5393FF|#5393ff|https?:\/\//);
}
assert.equal(ki('not-an-icon', 28), '', 'unknown name is empty');
const a = ki('home', 28, 'a'), b = ki('home', 28, 'b');
assert.notEqual(a, b, 'ids are unique per call');
console.log('kubai ok');
