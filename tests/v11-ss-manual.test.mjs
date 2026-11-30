// The full-screen photo view is gone: nothing in production opens it.
import assert from 'node:assert';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const root = new URL('..', import.meta.url).pathname;
function walk(dir, out) {
  for (const n of readdirSync(dir)) {
    if (n === 'node_modules' || n === 'dist' || n === 'dist-pack' || n === '.git') continue;
    const p = join(dir, n); const st = statSync(p);
    if (st.isDirectory()) walk(p, out);
    else if (/\.(js|mjs|css|html)$/.test(n)) out.push(p);
  }
  return out;
}
const files = walk(join(root, 'src'), []).concat([join(root, 'index.html')]);
for (const f of files) {
  const src = readFileSync(f, 'utf8');
  assert(!/\b(?:showIdle|openPhotoView|hideIdle|initIdle|isIdleShowing)\s*\(/.test(src), relative(root, f) + ' does not open a photo view');
}
const html = readFileSync(join(root, 'index.html'), 'utf8');
assert(!/id="idle"|id="ssn"|data-ss=/.test(html), 'no screensaver markup');
console.log('v11-ss-manual: ok');
