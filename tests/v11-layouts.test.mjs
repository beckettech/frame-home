// Home layout setting (Alex 11/10, 8:55 AM): A (calendar full width, tiles in a row) is the default; Settings > Display > Layout
// switches to B (calendar wider, 250px tile column) live and it stays across reloads. Unit part always runs; the browser part
// (built dist, headless Chrome, touch) is skipped, loudly, without puppeteer-core / Chrome, like v11-taps.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, extname, normalize } from 'node:path';

const mem = {}; globalThis.localStorage = { getItem: k => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: k => { delete mem[k]; } };
const { homeTiles, layout, setLayout, FIT, W, M, G, TOP, DOCK_Y, SLOT4, ROW_H, COL_W, PHOTO_H } = await import('../src/v10/ui.js');
const { pileSpot } = await import('../src/v10/noteplace.js');

test('layout A is the default; B applies, persists and keeps the rules', () => {
  const by = id => homeTiles().find(t => t.id === id), four = () => ['weather', 'holiday', 'photo', SLOT4.id].map(by);
  assert.equal(layout(), 'a'); assert.equal(setLayout(), 'a', 'nothing stored: A');
  assert.equal(by('cal').w, W - 2 * M, 'A: the calendar spans the stage'); four().forEach(t => assert.equal(t.h, ROW_H));
  assert.deepEqual([FIT.mo.cpl, FIT.wk.cpl], [17, 14]);
  assert.equal(setLayout('b'), 'b'); assert.equal(mem.homeLayout, '"b"', 'stored like the other settings (JSON in localStorage)');
  const cal = by('cal'), sq = four();
  assert.ok(cal.w + G + COL_W === W - 2 * M && cal.h === DOCK_Y - 8 - TOP, 'B: wider calendar, full height');
  sq.forEach((t, i) => { assert.equal(t.w, COL_W); assert.equal(t.x, cal.x + cal.w + G); if (i) assert.equal(t.y, sq[i - 1].y + sq[i - 1].h + G); });
  assert.equal(Math.max(...sq.map(t => t.y + t.h)), DOCK_Y - 8, 'the dock is never covered');
  assert.deepEqual([FIT.mo.cpl, FIT.wk.cpl], [12, 9], 'B chip widths');
  const ph = by('photo'); assert.equal(ph.h, PHOTO_H);
  for (let i = 0; i < 200; i++) { const s = pileSpot('n' + i, ph, 150); assert.ok(s.x >= ph.x && s.y >= ph.y && s.x + 150 <= ph.x + ph.w && s.y + 150 <= ph.y + ph.h, 'love notes stay on Photos in B'); }
  setLayout('x'); assert.equal(layout(), 'b', 'a bad value is ignored');
  setLayout('a'); assert.equal(layout(), 'a'); assert.deepEqual([FIT.mo.cpl, FIT.wk.cpl], [17, 14]);
});

const root = new URL('..', import.meta.url).pathname;
function pptr() { for (const from of [process.env.PUPPETEER_FROM, root, '/tmp/fl/pp/'].filter(Boolean)) { try { return createRequire(join(from, 'x.js'))('puppeteer-core'); } catch (e) {} } return null; }
const chrome = [process.env.CHROME, '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && existsSync(p));
const P = pptr();

test('Settings > Layout switches live, survives a reload, taps still work', { skip: !P || !chrome ? 'SKIPPED: no puppeteer-core / Chrome (set PUPPETEER_FROM, CHROME)' : false, timeout: 120e3 }, async () => {
  const out = mkdtempSync(join(tmpdir(), 'v11lay-'));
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
    await p.setRequestInterception(true); // nothing leaves the box
    p.on('request', r => r.url().startsWith('http://127.0.0.1:' + srv.address().port + '/') ? r.continue() : r.respond({ status: 503, body: '' }));
    const base = 'http://127.0.0.1:' + srv.address().port + '/index.html';
    await p.goto(base, { waitUntil: 'load' }); await sl(1500);
    const tap = async sel => { const el = await p.$(sel); assert.ok(el, 'on screen: ' + sel); const bb = await el.boundingBox(); assert.ok(bb, 'visible: ' + sel); await p.touchscreen.tap(bb.x + bb.width / 2, bb.y + bb.height / 2); await sl(700); };
    const home = async () => { await p.evaluate(() => { location.hash = '#today'; }); await sl(900); };
    const state = () => p.evaluate(() => ({ cls: document.body.className, calW: document.querySelector('#stage .tile.cal').offsetWidth }));
    let s = await state(); assert.match(s.cls, /\blayout-a\b/, 'A by default'); assert.equal(s.calW, 1000, 'A: full-width calendar');
    const badge = async l => { const g = await p.$eval('#stage .cell.today', c => { const r = c.getBoundingClientRect(), n = c.querySelector('.dn span'), b = n.getBoundingClientRect(), ch = c.querySelector('.dn ~ *');
      return { dx: b.left - r.left, dy: b.top - r.top, fit: n.scrollHeight <= n.clientHeight + 1 && n.scrollWidth <= n.clientWidth + 1, rad: getComputedStyle(n).borderTopLeftRadius, cell: getComputedStyle(c).borderTopLeftRadius, gap: ch ? ch.getBoundingClientRect().top - b.bottom : 1 }; });
      assert.ok(Math.abs(g.dx) < 0.5 && Math.abs(g.dy) < 0.5, l + ': today badge flush in the corner ' + JSON.stringify(g)); assert.ok(g.fit, l + ': date not clipped'); assert.equal(g.rad, g.cell, l + ': follows the cell radius'); assert.ok(g.gap >= 0, l + ': clear of the first event'); };
    await badge('A');
    await tap('#stage .dkg'); await p.waitForSelector('[data-act="layout:calendar + side tiles (b)"]', { timeout: 8000 });
    const t0 = await p.evaluate(() => performance.timeOrigin);
    await tap('[data-act="layout:calendar + side tiles (b)"]');
    assert.equal(await p.$eval('[data-act="layout:calendar + side tiles (b)"]', e => e.className), 'on', 'the segment marks B');
    await home(); s = await state(); assert.match(s.cls, /\blayout-b\b/); assert.ok(!/\blayout-a\b/.test(s.cls)); assert.equal(s.calW, 740, 'B: the calendar beside the tile column');
    await badge('B');
    assert.equal(await p.evaluate(() => performance.timeOrigin), t0, 'switched live, no reload');
    assert.equal(await p.evaluate(() => localStorage.getItem('homeLayout')), '"b"', 'persisted');
    await p.reload({ waitUntil: 'load' }); await sl(1500);
    s = await state(); assert.match(s.cls, /\blayout-b\b/, 'still B after a reload'); assert.equal(s.calW, 740);
    for (const g of ['#calendar', '#weather', '#app/photo']) { await home(); await tap('#stage .dkb[data-go="' + g + '"]'); assert.equal(await p.evaluate(() => location.hash), g, 'dock tap in B: ' + g); }
    await home(); await tap('#stage .doorsq [data-act]');
    await home(); const m0 = await p.$eval('#stage .tile.cal', e => e.className); await tap('#stage .calhd .cvt');
    await p.waitForFunction(m => document.querySelector('#stage .tile.cal').className !== m, { timeout: 8000 }, m0).catch(() => {});
    assert.notEqual(await p.$eval('#stage .tile.cal', e => e.className), m0, 'Month/Week toggles in B');
    await home(); await tap('#stage .dkg'); await tap('[data-act="layout:wide calendar (a)"]'); await home();
    s = await state(); assert.match(s.cls, /\blayout-a\b/); assert.equal(s.calW, 1000, 'back to A live');
    assert.deepEqual(errs, [], 'no uncaught errors');
  } finally { await b.close(); srv.close(); rmSync(out, { recursive: true, force: true }); }
});
