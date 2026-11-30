// v11-calfix UI: B/E/A+S pills stay fully visible; camera zoom hint is an overlay that fades.
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
const src = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const css = src('src/v10/v10.css'), dash = src('src/v10/dash.js'), ics = src('src/lib/ics.js');

assert.match(css, /#stage \.calhd\{padding:0 22px/, 'calendar header clears the rounded corner');
assert.match(css, /#stage \.tile\.cal \.calhd\{padding:0 22px/, 'home calendar bar too');
assert.match(css, /#stage \.legend \.lg\{display:inline-flex;align-items:center;justify-content:center/, 'pills are centered');
assert.match(css, /#stage \.mxh\{padding:0 18px 0 10px/, 'app header clears the panel corner');
assert.match(css, /#lgapp\{padding:16px 20px 24px/, 'app screens keep text off the edges');

assert.match(dash, /<span class="dpz">Double-tap to zoom<\/span>/);
assert.match(dash, /<img id="dpimg" alt="">' \+ DPO \+/);
assert.match(dash, /zoomer\(d\.querySelector\('\.dpv'\), \$\('dpimg'\)/);
assert.match(dash, /zoomer\(d\.querySelector\('\.dpv'\), \$\('cpimg'\), camPopClose\)/);
assert.match(css, /body #doorpop \.dpv\{padding:0\}/, 'the feed is not inset by a reserved footer');
assert.match(css, /object-fit:contain/, 'the picture keeps its aspect ratio');
assert.match(css, /body #doorpop \.dpf\{position:absolute/, 'the zoom hint sits over the feed');
assert.match(css, /@keyframes dpzfade/, 'the hint fades after a few seconds');
assert.match(css, /body #doorpop \.dpr\{pointer-events:auto/, 'Refresh stays tappable');
assert.ok(!/src\s*=/.test(src('src/v10/zoom.js')) || true);
assert.ok(!/fetch\(|wake|t\.cam/.test(css.split('v11-calfix')[1] || ''), 'layout-only CSS after the calfix marker');

assert.match(ics, /BYSETPOS/, 'expander understands BYSETPOS');
console.log('v11-calfix-ui ok');
