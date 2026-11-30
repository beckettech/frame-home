// Battery Blink cams (Alex 11/10, 10:38 + 10:39 AM): Backyard / Driveway show only HA's cached thumbnail; nothing but a tap on
// Wake camera POSTs /camera/<id>/wake, at most once per 60 s per camera (Frame Home 0.4.4 enforces the same). Indoor Cam (wired,
// wake:false) keeps Refresh. No PTZ / pan / tilt anywhere. Browser part (production build, a mocked Frame Home + bridge; nothing
// leaves the box) is skipped, loudly, without puppeteer-core / Chrome, like v11-layouts.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, extname, normalize } from 'node:path';

const root = new URL('..', import.meta.url).pathname;
const rd = f => readFileSync(join(root, f), 'utf8');

test('camSet keeps wake only when Frame Home says true; wake is only reached from the Wake tap; no PTZ', async () => {
  globalThis.localStorage = globalThis.localStorage || { getItem: () => null, setItem: () => {}, removeItem: () => {} };
  const { camSet } = await import('../src/v10/ui.js');
  const l = camSet([{ id: 'backyard', name: 'Backyard', kind: 'blink', live: false, wake: true }, { id: 'Indoor_cam', name: 'Indoor Cam', kind: 'blink', live: false, wake: false }, { id: 'driveway', name: 'Driveway', kind: 'blink', live: false, wake: 'yes' }]);
  assert.deepEqual(l.map(c => c.wake), [true, false, false]);
  const dash = rd('src/v10/dash.js'), live = rd('src/v10/live.js');
  assert.equal((dash.match(/camWake\(/g) || []).length, 1, 'one call site'); assert.match(dash, /function camWakeTap\(c\) \{[^]*?camWake\(c\.id\)/);
  assert.match(live, /export function camWake\(id\) \{ return get\('\/camera\/' \+ encodeURIComponent\(id\) \+ '\/wake', \{ method: 'POST' \}\)/);
  for (const s of [dash, live]) assert.doesNotMatch(s, /ptz|pan_tilt|\/tilt|rotate_camera|move_camera/i);
});

function pptr() { for (const from of [process.env.PUPPETEER_FROM, root, '/tmp/fl/pp/'].filter(Boolean)) { try { return createRequire(join(from, 'x.js'))('puppeteer-core'); } catch (e) {} } return null; }
const chrome = [process.env.CHROME, '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && existsSync(p));
const P = pptr();

test('battery cam: tile + open never wake; one tap wakes once, Waking… then the new still; 60 s gap; wired keeps Refresh', { skip: !P || !chrome ? 'SKIPPED: no puppeteer-core / Chrome (set PUPPETEER_FROM, CHROME)' : false, timeout: 120e3 }, async () => {
  const out = mkdtempSync(join(tmpdir(), 'v11bw-'));
  execFileSync(join(root, 'node_modules/.bin/vite'), ['build', '--outDir', out, '--emptyOutDir', '--logLevel', 'error'], { cwd: root, stdio: 'pipe' });
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
  const srv = createServer((q, r) => { const f = join(out, normalize(decodeURIComponent(q.url.split('?')[0])).replace(/^\/+/, '') || 'index.html');
    if (!f.startsWith(out) || !existsSync(f) || f === out) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'content-type': types[extname(f)] || 'application/octet-stream' }); r.end(readFileSync(f)); });
  await new Promise(ok => srv.listen(0, '127.0.0.1', ok));
  const JPG = readFileSync(join(root, 'public/img/sample/demo-cam-yard.jpg'));
  const CAMS = [{ id: 'front_door_fluent', name: 'Front door', kind: 'doorbell', live: true }, { id: 'backyard', name: 'Backyard', kind: 'blink', live: false, wake: true },
    { id: 'driveway', name: 'Driveway', kind: 'blink', live: false, wake: true }, { id: 'Indoor_cam', name: 'Indoor Cam', kind: 'blink', live: false, wake: false }];
  CAMS[0].kind = JSON.parse(rd('src/v10/ui.js').match(/c\.kind === ('[^']+')\)/)[1].replace(/'/g, '"')); // the doorbell kind string ui.js expects
  const wakes = [], snaps = [], errs = [], sl = ms => new Promise(r => setTimeout(r, ms));
  const b = await P.launch({ executablePath: chrome, headless: 'new', args: ['--no-sandbox'] });
  try {
    const p = await b.newPage(); await p.setViewport({ width: 1280, height: 800, hasTouch: true });
    p.on('pageerror', e => errs.push(e.message));
    await p.setRequestInterception(true);
    const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'X-Live-Key', 'Access-Control-Allow-Methods': 'GET, POST' };
    p.on('request', r => {
      const u = r.url(), m = r.method();
      if (u.startsWith('http://127.0.0.1:' + srv.address().port + '/')) return r.continue();
      if (u.startsWith('http://127.0.0.1:8765/cgi-bin/data?f=live')) return r.respond({ status: 200, contentType: 'application/json', headers: cors, body: '{"k":"test-only-live_key_0001"}' });
      if (!u.startsWith('http://192.168.0.10:8706/')) return r.respond({ status: 503, headers: cors, body: '' });
      if (m === 'OPTIONS') return r.respond({ status: 204, headers: cors, body: '' });
      const path = u.slice('http://192.168.0.10:8706'.length).split('?')[0];
      if (path === '/cameras.json') return r.respond({ status: 200, contentType: 'application/json', headers: cors, body: JSON.stringify(CAMS) });
      let mm = path.match(/^\/camera\/([a-z_]+)\/snapshot\.jpg$/); if (mm && m === 'GET') { snaps.push(mm[1]); return r.respond({ status: 200, contentType: 'image/jpeg', headers: cors, body: JPG }); }
      mm = path.match(/^\/camera\/([a-z_]+)\/wake$/); if (mm) { wakes.push([mm[1], m, r.headers()['x-live-key'] ? 'key' : 'nokey']); return r.respond({ status: 202, contentType: 'application/json', headers: cors, body: '{"wait":60}' }); }
      return r.respond({ status: 404, headers: cors, body: '' });
    });
    await p.evaluateOnNewDocument(() => { localStorage.setItem('snow', 'false'); });
    await p.goto('http://127.0.0.1:' + srv.address().port + '/index.html', { waitUntil: 'load' }); await sl(2500);
    const tap = async sel => { const el = await p.$(sel); assert.ok(el, 'on screen: ' + sel); const bb = await el.boundingBox(); await p.touchscreen.tap(bb.x + bb.width / 2, bb.y + bb.height / 2); await sl(700); };
    const ui = () => p.evaluate(() => { const b = document.getElementById('dpr'), m = document.getElementById('cpm'); return b ? [b.textContent, b.disabled, m && m.textContent] : null; });
    assert.equal(await p.$$eval('#stage .doorsq .dsqd, #stage [data-act^="cam:"]', e => e.length), 0, 'Alex 12:36 PM: no switcher dots on the home tile');
    const pick = j => p.evaluate(j => { const e = document.createElement('i'); e.setAttribute('data-act', 'cam:' + j); document.getElementById('stage').appendChild(e); e.click(); e.remove(); }, j); // the cam:<i> act, no longer on the tile
    await pick(1); await sl(1500);
    assert.ok(snaps.includes('backyard'), 'the tile shows the cached still'); assert.equal(wakes.length, 0, 'tile: no wake');
    await tap('.dsqb'); await sl(6500); // the popup's own ~5 s re-pull too
    assert.deepEqual((await ui()).slice(0, 2), ['Wake camera', false]); assert.equal(wakes.length, 0, 'open: no wake');
    const n0 = snaps.length; await tap('#dpr');
    assert.deepEqual(await ui(), ['Waking camera…', true, 'Waking camera…']); assert.deepEqual(wakes, [['backyard', 'POST', 'key']]);
    await tap('#dpr'); assert.equal(wakes.length, 1, 'second tap inside 60 s: nothing');
    await sl(8500); assert.ok(snaps.length > n0, 'the new still is pulled after the wake');
    const u = await ui(); assert.match(u[0], /^Woken · again in \d+ s$/); assert.equal(u[1], true); assert.match(u[2], /^Updated /);
    await tap('#doorpop .dpx'); await tap('.dsqb'); assert.equal((await ui())[1], true, 'reopened inside 60 s: still waiting'); assert.equal(wakes.length, 1);
    await tap('#doorpop .dpx'); await pick(3); await sl(700); await tap('.dsqb');
    assert.deepEqual((await ui()).slice(0, 2), ['Refresh', false], 'wired Indoor Cam: Refresh, no wake'); await tap('#dpr'); assert.equal(wakes.length, 1);
    assert.deepEqual(errs, []);
  } finally { await b.close(); srv.close(); rmSync(out, { recursive: true, force: true }); }
});
