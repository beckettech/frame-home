// QA aba205a (blocker): a tap anywhere in #stage threw (`swiped` undeclared) and no test noticed. This builds the real dist
// (live build, to a temp dir), loads it in headless Chrome at 1280x800 with touch, taps the dock, the gear, the Cameras tile and
// Month/Week, and fails on any uncaught error. Needs puppeteer-core + Chrome (PUPPETEER_FROM / CHROME); skipped, loudly, without.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, extname, normalize } from 'node:path';

const root = new URL('..', import.meta.url).pathname;
function pptr() {
  for (const from of [process.env.PUPPETEER_FROM, root, '/tmp/fl/pp/'].filter(Boolean)) { try { return createRequire(join(from, 'x.js'))('puppeteer-core'); } catch (e) {} }
  return null;
}
const chrome = [process.env.CHROME, '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && existsSync(p));
const P = pptr();

test('every #stage tap on the built dist runs without an uncaught error', { skip: !P || !chrome ? 'SKIPPED: no puppeteer-core / Chrome (set PUPPETEER_FROM, CHROME)' : false, timeout: 120e3 }, async () => {
  const out = mkdtempSync(join(tmpdir(), 'v11taps-'));
  execFileSync(join(root, 'node_modules/.bin/vite'), ['build', '--outDir', out, '--emptyOutDir', '--logLevel', 'error'], { cwd: root, stdio: 'pipe' });
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
  const srv = createServer((q, r) => { const f = join(out, normalize(decodeURIComponent(q.url.split('?')[0])).replace(/^\/+/, '') || 'index.html');
    if (!f.startsWith(out) || !existsSync(f) || f === out) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'content-type': types[extname(f)] || 'application/octet-stream' }); r.end(readFileSync(f)); });
  await new Promise(ok => srv.listen(0, '127.0.0.1', ok));
  const b = await P.launch({ executablePath: chrome, headless: 'new', args: ['--no-sandbox'] });
  const errs = [], sl = ms => new Promise(r => setTimeout(r, ms));
  try {
    const p = await b.newPage(); await p.setViewport({ width: 1280, height: 800, hasTouch: true });
    p.on('pageerror', e => errs.push(e.message));
    await p.setRequestInterception(true); // nothing leaves the box: only the local dist answers
    p.on('request', r => r.url().startsWith('http://127.0.0.1:' + srv.address().port + '/') ? r.continue() : r.respond({ status: 503, body: '' }));
    const base = 'http://127.0.0.1:' + srv.address().port + '/index.html';
    await p.goto(base, { waitUntil: 'load' }); await sl(1500);
    const tap = async sel => { const el = await p.$(sel); assert.ok(el, 'on screen: ' + sel); const bb = await el.boundingBox(); assert.ok(bb, 'visible: ' + sel); await p.touchscreen.tap(bb.x + bb.width / 2, bb.y + bb.height / 2); await sl(700); };
    const home = async () => { await p.evaluate(() => { location.hash = '#today'; }); await sl(700); };
    await tap('#stage'); // a plain tap on the stage
    const dock = await p.$$eval('#stage .dkb', a => a.map(x => x.getAttribute('data-go')));
    assert.ok(dock.length >= 8, 'the dock has its buttons');
    for (const g of dock.concat('#settings')) {
      await home(); await tap(g === '#settings' ? '#stage .dkg' : '#stage .dkb[data-go="' + g + '"]');
      assert.equal(await p.evaluate(() => location.hash || '#today'), g, 'the dock tap opens ' + g);
    }
    await home(); await tap('#stage .doorsq [data-act]'); // the Cameras tile (no key in a test: the calm "not set up" card)
    await home(); const m0 = await p.$eval('#stage .tile.cal', e => e.className); await tap('#stage .calhd .cvt');
    await p.waitForFunction(m => document.querySelector('#stage .tile.cal').className !== m, { timeout: 8000 }, m0).catch(() => {}); // the first render after a view closes can wait a beat
    assert.notEqual(await p.$eval('#stage .tile.cal', e => e.className), m0, 'Month/Week toggles in place');
    await tap('#stage .calhd .cvt');
    assert.deepEqual(errs, [], 'no uncaught errors');
  } finally { await b.close(); srv.close(); rmSync(out, { recursive: true, force: true }); }
});
