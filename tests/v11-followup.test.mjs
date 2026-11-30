// v11 follow-up (on top of the one-page home): dock, calendar fit, settings, dark, camera zoom
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const src = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8');

test('dash: swiped is declared (aba205a: every stage tap threw a ReferenceError)', () => {
  assert.match(src('src/v10/dash.js'), /^var clockDown = 0, swiped = false;/m);
});

test('dock: never covered, always tappable', () => {
  const dash = src('src/v10/dash.js'), css = src('src/v10/v10.css'), ui = src('src/v10/ui.js');
  assert.match(css, /html body #overlay,html body #hf,html body #doorpop,html body \.picker,html body #lightning\{bottom:auto;height:var\(--dockt,725px\)\}/);
  assert.match(dash, /setProperty\('--dockt', Math\.round\(offY \+ DOCK_Y \* scale\) \+ 'px'\)/, 'fit() publishes the dock top');
  assert.match(css, /\.maxp\{position:absolute;left:12px;top:12px;width:1000px;height:560px;/); assert.match(ui, /export var MAXH = DOCK_Y - 8 - TOP;/);
  assert.match(css, /\.dim\{position:absolute;left:0;top:0;width:1024px;height:576px;/, 'the scrim stops above the dock');
  assert.match(dash, /if \(!isMax\(route\) \|\| \(el\.closest && el\.closest\('\.dk'\)\)\) \{ bell\.close\(\); camPopClose\(\);/, 'dock taps work over a max view and close a camera pop-up');
  assert.match(dash, /s\.height = Math\.round\(\(MAXH - 70\) \* scale\)/, 'app screens end above the dock');
  assert.match(dash, /\['today', 'home', 'Home'\]/); assert.ok(!/'app\/home'/.test(dash.match(/var DOCK = [\s\S]*?\];/)[0]));
  assert.match(ui, /<span class="bbtn">Home<\/span>/);
});

test('calendar fit: chips wrap in full, no ellipsis, same card sizes', () => {
  const css = src('src/v10/v10.css');
  assert.match(css, /html body #stage \.mgrid \.cell \.chip,html body #stage \.hwk \.hwd \.chip,html body #stage \.wkv \.wv \.chip\{display:block;white-space:normal;height:auto;[^}]*text-overflow:clip;overflow-wrap:anywhere/);
  assert.match(css, /html body #stage \.tile\.cal \.mgrid \.cell \.chip,html body #stage \.hwk \.hwd \.chip\{font-size:13px;line-height:14px;/, 'home card: 13/14 (FIT.mo / FIT.wk lh 14)');
  assert.match(css, /html body #stage \.bigcal \.mgrid \.cell \.chip,html body #stage \.wkv \.wv \.chip\{font-size:14px;line-height:16px;/, 'views: 14/16 (FIT.big lh 16)');
  assert.match(src('src/v10/ui.js'), /FIT = \{ mo: \{ cpl: 17, lh: 14,[^}]*\}, wk: \{ cpl: 14, lh: 18,[^}]*\}, big: \{ cpl: 16, lh: 16,/);
  assert.match(src('src/v10/more.js'), /monthGrid\(d\.getFullYear\(\), d\.getMonth\(\), true, now, BIG_MO_H\)/, 'the month view fits its cells too');
});

test('camera zoom: double-tap cycles 1x/2x/3x, the point under the finger stays', async () => {
  const Z = await import('../src/v10/zoom.js');
  assert.deepEqual([Z.nextZoom(1), Z.nextZoom(2), Z.nextZoom(3), Z.nextZoom(2.2)], [2, 3, 1, 3]);
  assert.equal(Z.keep(100, 0, 1, 2), -100, 'a tap 100px right of centre: the picture moves 100px left at 2x');
  assert.equal(Z.keep(0, 40, 2, 1), 20); assert.equal(Z.ZMAX, 3);
  const dash = src('src/v10/dash.js'), z = src('src/v10/zoom.js'), css = src('src/v10/v10.css');
  assert.match(dash, /zoomer\(d\.querySelector\('\.dpv'\), \$\('cpimg'\), camPopClose\)/, 'snapshot cameras zoom; a lone tap still closes');
  assert.match(dash, /zoomer\(d\.querySelector\('\.dpv'\), \$\('dpimg'\), function \(\) \{ bell\.close\(\); \}, doorZoom\)/, 'the live door zooms; a lone tap still closes; zoom asks for HD');
  assert.match(z, /img\.style\.transform = z === 1 \? '' : 'translate\('/, 'CSS transform only: the stream is never touched');
  assert.ok(!/\.src\s*=/.test(z), 'zoom never sets src');
  assert.match(css, /body #doorpop \.dpv\{position:relative;overflow:hidden;touch-action:none\}/);
});

test('camera pop-ups: a placeholder, never a broken image', () => {
  const dash = src('src/v10/dash.js'), css = src('src/v10/v10.css');
  assert.match(dash, /<img id="dpimg" alt="">' \+ DPO \+/); assert.match(dash, /<img id="cpimg" data-id="' \+ esc\(c\.id\) \+ '" alt=""/);
  assert.match(css, /body #doorpop \.dpv img:not\(\[src\]\)\{display:none\}/); assert.match(css, /body #doorpop \.dpv img:not\(\[src\]\)\+\.dpo\{display:flex\}/);
  assert.match(css, /body #doorpop\[data-mode=offline\] \.dpo b:after\{content:'Camera offline'\}/);
  assert.match(src('src/v10/live.js'), /e\.nokey = true/, 'no key is told apart from Frame Home down');
});

test('settings: Look and Status, 48px+ targets; sounds stay muted', async () => {
  const more = src('src/v10/more.js'), css = src('src/v10/v10.css'), dash = src('src/v10/dash.js'), fs = src('src/lib/frame-settings.js');
  assert.match(more, /segc\(\['Look', 'Status'\]/);
  assert.match(more, /Wide = full calendar\. Split = calendar plus side tiles\./);
  assert.match(css, /\.stg \.grp\.look \.row\{min-height:56px;/);
  assert.match(css, /\.stg \.grp\.status \.row\{min-height:48px;/);
  assert.match(css, /\.stg \.seg6 span\{min-width:72px;height:48px;/);
  assert.match(dash, /if \(p\[0\] === 'stab'\) \{ S\.setTab = p\[1\] === 'status' \? 'status' : 'look'; renderMax\(clockNow\(\)\);/, 'Look | Status switches in place');
  assert.match(dash, /setLayout\(p\[1\] === 'split' \? 'b' : 'a'\)/);
  assert.match(more, /Muted · keyboard clicks only/);
  assert.ok(!/'chime', '0', '100'\)/.test(more), 'Chime volume slider is gone');
  assert.match(dash, /else if \(key === 'chime'\) \{ setChimeVolume\(p\); \}/);
  assert.doesNotMatch(dash, /key === 'chime'\) \{ setChimeVolume\(p\); playChime/);
  assert.match(fs, /export function setChimeVolume\(v\) \{ save\('chime\.vol',/);
  for (const gone of ["row('Photo changes'", "row('Other networks'", "'Auto-dim lift'", "grp('Status'", "Brightness is saved on this frame"]) assert.ok(!more.includes(gone), 'removed: ' + gone);
});

test('dark pass: the day view fits above the dock', () => {
  assert.match(src('src/v10/more.js'), /var HR = 27;/); assert.match(src('src/v10/v10.css'), /\.hl\{[^}]*height:27px\}/);
});
