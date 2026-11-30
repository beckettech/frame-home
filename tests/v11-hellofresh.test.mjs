// HelloFresh (its page 3 tile is gone, 11/9): the bridge launch, and Exit/Back leave the web view for Today.
import assert from 'node:assert/strict';
import fs from 'node:fs';
const ls = {};
globalThis.localStorage = { getItem: k => ls[k] ?? null, setItem: (k, v) => { ls[k] = String(v); }, removeItem: k => { delete ls[k]; }, key: () => null, length: 0 };
globalThis.window = globalThis;
const { parseToday } = await import('../src/v10/feed.js');
const HF = await import('../src/lib/hellofresh.js');

const fed = parseToday({ v: 1, hellofresh: { meals: [{ day: 'Tue', title: 'Creamy pesto pasta' }, { title: '   ' }, { name: 'Soup' }] } }, null, Date.now());
assert.deepEqual(fed.hellofresh, [{ day: 'Tue', title: 'Creamy pesto pasta' }, { day: '', title: 'Soup' }]);

assert.equal(HF.URL, 'https://www.hellofresh.com');
assert.equal(HF.PKG, 'com.hellofresh.androidapp');
assert.equal(HF.decide('app\n'), 'app');
assert.equal(HF.decide('web'), 'web');
assert.equal(HF.decide(''), 'web');
assert.equal(await HF.start(() => Promise.resolve('app')), 'app', 'bridge says the app launched');
assert.equal(await HF.start(() => Promise.resolve('web')), 'web', 'app missing: the site');
assert.equal(await HF.start(() => Promise.reject(new Error('offline'))), 'web', 'no bridge: the site');
let asked = '';
await HF.start((url) => { asked = url; return Promise.resolve('web'); });
assert(/^http:\/\/127\.0\.0\.1:8765\/cgi-bin\/beat\?open=hellofresh&t=\d+$/.test(asked), 'tap uses the beat bridge');

const dash = fs.readFileSync(new URL('../src/v10/dash.js', import.meta.url), 'utf8');
const open = dash.slice(dash.indexOf('function hideHf'), dash.indexOf('function onRoute'));
assert(/id="hfhome">Exit</.test(open), 'Exit sits over the web view');
assert(/iframe title="HelloFresh" src="' \+ HF_URL/.test(open), 'the site opens in our frame');
assert(/function closeHf\(\) \{ hideHf\(\); if \(\(location\.hash \|\| ''\) === '#hellofresh'\) location\.hash = '#today'; \}/.test(open), 'Exit returns to Today');
assert(/onclick = closeHf/.test(open), 'the button is that Home');
assert(/keyCode === 4 \|\| e\.keyCode === 3/.test(open) && /closeHf\(\)/.test(open), 'Android Back and Home close it');
assert(/kind === 'app'\) \{ location\.hash = '#today'/.test(open), 'a launched app resumes on Today');

const beat = fs.readFileSync(new URL('../device/frame-bridge/cgi-bin/beat', import.meta.url), 'utf8');
assert(beat.includes('-p com.hellofresh.androidapp'), 'the bridge starts that package');
assert(/word=app/.test(beat) && /word=web/.test(beat), 'the bridge says app or web');
