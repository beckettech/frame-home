// QA 615fdb4 #2 radar fallback, #3 open jank (theme churn, pre-built month view), #6 no cold-start weather fetch with fresh today.json
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
const ls = {}; globalThis.localStorage = { getItem: k => ls[k] ?? null, setItem: (k, v) => { ls[k] = String(v); }, removeItem: k => { delete ls[k]; } };
const src = f => readFileSync(new URL('../src/' + f, import.meta.url), 'utf8');

// #3: ambient.js re-reports every sample; listeners (v10 re-renders all 3 pages) only hear real theme changes
const T = await import('../src/lib/theme.js'); let n = 0; T.onTheme(() => n++);
T.setPref('light'); T.setAmbientDark(false); T.setAmbientDark(false); T.applyTheme();
assert.equal(n, 1, 'same theme re-applied: no listener call'); T.setPref('dark'); assert.equal(n, 2, 'a change still notifies');

// #6: wxData() with fresh today.json weather never asks for the weather chunk; missing -> only after today.json settled; stale -> yes
const { S, wxData } = await import('../src/v10/ui.js'); const { clockNow } = await import('../src/lib/demo.js');
let need = 0; S.need = () => need++; const now = +clockNow();
const wx = { cur: { temp: 50, code: 0 }, daily: [] };
S.feed = { weather: wx, meta: { weather: { t: now - 60e3 } } }; S.todayDone = 0;
const fresh = wxData(); assert.equal(need, 0, 'fresh feed weather: no fallback load');
S.feed = null; wxData(); assert.equal(need, 0, 'cold start, today.json not settled yet: wait');
S.todayDone = 1; wxData(); assert.equal(need, 1, 'today.json settled without weather: fall back');
S.todayDone = 0; S.feed = { weather: wx, meta: { weather: { t: now - 4 * 3600e3 } } }; assert.equal(wxData(), wx, 'stale: still shows the feed copy'); assert.equal(need, 2, 'stale feed weather: fall back');
const dash = src('v10/dash.js');
assert(/function todayDone\(\) \{ S\.todayDone = 1;/.test(dash) && /todayDone\(\); \}, todayDone\)/.test(dash), 'todayDone on ok and on failure');
void fresh;

// #2: radar tile / banner open the radar view even with no strike feed (live build: lightning apiUrl is '')
const open = dash.slice(dash.indexOf('function openRadar()'), dash.indexOf('function openRadar()') + 900);
assert(/showRadar\(\{ alert: false, miles: e && e\.mi != null \? e\.mi : null/.test(open), 'fallback view from the last Frame Home lightning event');
assert(/'Lightning data off'/.test(open) && /'No lightning nearby'/.test(open), 'no source says data is off; a live empty reading is all clear');
assert(/if \(g === 'radar'\) openRadar\(\)/.test(dash) && /S\.ltEv = e\.kind === 'near'/.test(dash), 'banner tap -> same view; lane-B lightning remembered');
assert(/info\.title \|\| titleText\(info\.miles\)/.test(src('components/LightningRadar.js')), 'popup honours the calm title');

// #3: month view pre-built off-stage (2D transform, no visibility toggle = no subtree restyle); open reuses it, others fill after the animation
assert(/#max\.pre\{transform:translate\(-3000px,0\)\}/.test(src('v10/v10.css')));
assert(/function prebuild\(now\)/.test(dash) && /preKey === preNow\(now\)\) \{ mx\.className = ''; live\(mx\); \}/.test(dash), 'open reuses the pre-built DOM');
assert(/className = 'pre'; px\.setAttribute\('aria-hidden', 'true'\); px\.setAttribute\('inert', ''\)/.test(dash), 'off-stage month view is aria-hidden + inert');
assert(/if \(body\) \{ var b = p\.querySelector\('\.mxb'\)/.test(dash), 'heavy body after the open animation');
assert(!/busy\+\+; retag\(\)/.test(dash), 'no h1/h2 swap at open');
assert(/export function prepAudio/.test(src('v10/chime.js')) && /setTimeout\(prepAudio, 1500\)/.test(dash), 'prepAudio still scheduled (no-op while FRAME_MUTE)');
assert(/watchMedia\(\)/.test(dash) && /export function watchMedia/.test(src('v10/chime.js')), 'watchMedia hushes audio/video at boot');
console.log('v10-qa ok');
