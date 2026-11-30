// Monthly themes + snow (Alex 11/10, 9:13 + 9:20 AM). Unit: the month-theme lookup and its fallback, the empty-day doodles, the
// snow date gate, the toggle saving like homeLayout, the pause rules. Browser (built demo dist, headless Chrome, touch; skipped,
// loudly, without puppeteer-core / Chrome like v11-layouts): snow runs, taps pass through it, it stops when hidden / dimmed /
// asleep / toggled off, the Settings row saves, and no doodle overlaps a day number or an event box in A, B or the full calendar.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, extname, normalize } from 'node:path';

const mem = {}; globalThis.localStorage = { getItem: k => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: k => { delete mem[k]; } };
const SE = await import('../src/v10/season.js');
const SN = await import('../src/v10/snow.js');

test('month theme lookup: Nov and Dec themed, other months fall back to the pastel bar', () => {
  assert.equal(SE.monthTheme(new Date(2026, 10, 1)), SE.THEMES[11]); assert.equal(SE.monthTheme(new Date(2026, 11, 25)), SE.THEMES[12]);
  for (const m of [0, 5, 9]) { assert.equal(SE.monthTheme(new Date(2026, m, 15)), null); assert.deepEqual(SE.barTheme(new Date(2026, m, 15)), { c: '', s: '', a: '' }, 'no theme: the plain bar'); assert.equal(SE.decoDefs(2026, m), ''); assert.equal(SE.cellDeco(2026, m, 3), ''); }
  for (const k of [11, 12]) { const t = SE.THEMES[k]; for (const f of ['bar', 'ink', 'sub', 'pill', 'on']) { assert.match(t.l[f], /^#[0-9a-f]{6}$/); assert.match(t.d[f], /^#[0-9a-f]{6}$/); } assert.ok(t.font && t.size && t.art && t.deco.length); }
  const b = SE.barTheme(new Date(2026, 10, 10));
  assert.match(b.c, /\bth-11\b/); assert.match(b.s, /--l-bar:#[0-9a-f]{6};--d-bar:/); assert.match(b.a, /class="tha"/); assert.doesNotMatch(b.a, /thq/, 'November has no quote (Alex 9:52)');
  assert.doesNotMatch(SE.barTheme(new Date(2026, 11, 1)).a, /thq/, 'December has no quotes');
  assert.match(SE.cellDeco(2026, 10, 3), /<use href="#dz11-\d"\/>/); assert.equal((SE.decoDefs(2026, 11).match(/<symbol /g) || []).length, SE.THEMES[12].deco.length);
});

test('Christmas theme starts the day after Thanksgiving and ends on Dec 25, every year', () => {
  // 2026 TG Nov 26; 2027 Nov 25; 2029 Nov 22; 2030 Nov 28
  const years = { 2026: 26, 2027: 25, 2029: 22, 2030: 28 };
  for (const [y, tg] of Object.entries(years)) {
    const Y = +y;
    assert.equal(SE.themeKey(new Date(Y, 10, tg)), 11, Y + ' Thanksgiving still fall');
    assert.equal(SE.themeKey(new Date(Y, 10, tg + 1)), 12, Y + ' day after Thanksgiving is Christmas');
    assert.equal(SE.themeKey(new Date(Y, 11, 25)), 12, Y + ' Christmas Day');
    assert.equal(SE.themeKey(new Date(Y, 11, 26)), 0, Y + ' Dec 26 is unthemed');
    assert.equal(SE.monthTheme(new Date(Y, 11, 26)), null);
    assert.equal(SE.dockTheme(new Date(Y, 11, 26)).c, '');
  }
  // Nov 28 2026 (the day Alex asked): Christmas tile theme + dock, mixed November doodles
  const now = new Date(2026, 10, 28);
  assert.equal(SE.themeKey(now), 12);
  assert.match(SE.barTheme(now).c, /\bth-12\b/);
  assert.match(SE.dockTheme(now).c, /\bth-12\b/);
  assert.match(SE.cellDeco(2026, 10, 26), /#dz11-/);
  assert.match(SE.cellDeco(2026, 10, 27), /#dz12-/);
  const defs = SE.decoDefs(2026, 10);
  assert.match(defs, /id="dz11-/);
  assert.match(defs, /id="dz12-/);
  // other holidays have no month-locked theme that would overstay (only Nov/Dec are themed)
  assert.equal(SE.themeKey(new Date(2026, 9, 31)), 0, 'Halloween has no October theme');
  assert.equal(SE.themeKey(new Date(2026, 6, 4)), 0, 'July 4 has no July theme');
  assert.equal(SE.themeKey(new Date(2027, 0, 1)), 0, 'New Year has no January theme');
});

test('monthGrid: doodles only on in-month days with no events, one symbol set per grid', async () => {
  const { monthGrid } = await import('../src/v10/ui.js');
  const html = monthGrid(2026, 10, false, new Date(2026, 10, 10), 300);
  assert.equal((html.match(/class="dzdefs"/g) || []).length, 1);
  const cells = html.split('<div class="cell').slice(1);
  let n = 0; for (const c of cells) { if (/cdeco/.test(c)) { n++; assert.doesNotMatch(c, /class="chip|class="more/, 'never with events'); assert.doesNotMatch(c, /^[^"]*\bout\b/, 'never on another month\'s day'); } }
  assert.ok(n > 0);
});

test('snow flakes: six-arm crystals pre-drawn into a few sprites, drawImage per flake, 36 or fewer', () => {
  const src = readFileSync(new URL('../src/v10/snow.js', import.meta.url), 'utf8');
  assert.ok(SN.N <= 36); assert.match(src, /spr = SIZES\.map\(crystal\)/); assert.match(src, /for \(i = 0; i < 6; i\+\+\)/); assert.match(src, /cx\.drawImage\(g, -h, -h\)/);
  assert.doesNotMatch(src.slice(src.indexOf('function frame')), /arc\(|stroke\(/, 'no path drawing per frame');
});

test('snow: on through Dec 31 2026 (local), off after; the toggle saves like homeLayout', () => {
  assert.ok(SN.inSeason(new Date(2026, 10, 10, 9))); assert.ok(SN.inSeason(new Date(2026, 11, 31, 23, 59, 59)));
  assert.ok(!SN.inSeason(new Date(2027, 0, 1, 0, 0))); assert.ok(!SN.inSeason(new Date(2027, 10, 10)));
  assert.equal(SN.snowPref(), true, 'on by default'); assert.ok(SN.snowOn(new Date(2026, 11, 31)));
  globalThis.document = { hidden: true, getElementById: () => null, addEventListener() {} }; globalThis.window = globalThis; // hidden: no canvas under node
  SN.setSnow(false); assert.equal(mem.snow, 'false', 'JSON in localStorage, like homeLayout'); assert.equal(SN.snowPref(), false); assert.ok(!SN.snowOn(new Date(2026, 10, 10)));
  SN.setSnow(true); assert.equal(mem.snow, 'true'); assert.ok(SN.snowOn(new Date(2026, 10, 10))); assert.ok(!SN.snowOn(new Date(2027, 0, 1)), 'auto-off after Dec 31 even when on');
});

test('snow pauses when hidden, dimmed or asleep', () => {
  const dim = { style: { display: '', opacity: '0' } };
  globalThis.document = { hidden: false, getElementById: id => (id === 'dim' ? dim : null), addEventListener() {} }; globalThis.window = globalThis; window.__sleepShowing = false;
  assert.equal(SN.paused(), false);
  document.hidden = true; assert.equal(SN.paused(), true, 'hidden'); document.hidden = false;
  dim.style.opacity = '0.6'; assert.equal(SN.paused(), true, 'dimmed'); dim.style.opacity = '0.2'; assert.equal(SN.paused(), false, 'a light dim keeps it');
  window.__sleepShowing = true; assert.equal(SN.paused(), true, 'asleep'); window.__sleepShowing = false;
  delete globalThis.document;
});

test('snowflake sprites bake a faint shadow once; the frame loop never uses shadowBlur', () => {
  const src = readFileSync(new URL('../src/v10/snow.js', import.meta.url), 'utf8');
  const crystal = src.slice(src.indexOf('function crystal'), src.indexOf('function mount'));
  const frame = src.slice(src.indexOf('function frame'), src.indexOf('function tick'));
  assert.match(crystal, /shadowBlur/);
  assert.match(crystal, /pad = 6/);
  assert.doesNotMatch(frame, /shadowBlur/);
});

test('one dock theme: dockTheme(), cream December matches the banner, November Stars Hollow unchanged', () => {
  const dash = readFileSync(new URL('../src/v10/dash.js', import.meta.url), 'utf8');
  const css = readFileSync(new URL('../src/v10/pastel.css', import.meta.url), 'utf8');
  assert.match(dash, /dockTheme\(now\)/);
  assert.match(dash, /dock\(dth\)/);
  assert.doesNotMatch(dash, /class="dkth/);
  assert.doesNotMatch(css, /\.dkth/);
  assert.doesNotMatch(dash, /\[.app\/recipes./);
  assert.equal(SE.THEMES[12].dk.l.bg, SE.THEMES[12].l.bar);
  assert.equal(SE.THEMES[12].l.bar, '#f3efe4');
  assert.equal(SE.THEMES[11].dk.l.bg, '#f8e3cf', 'November dock cream unchanged');
  assert.equal(SE.THEMES[11].l.bar, '#f8e3cf');
  const dec = SE.dockTheme(new Date(2026, 11, 10));
  assert.match(dec.c, /\bdth\b/);
  assert.match(dec.c, /\bth-12\b/);
  assert.match(dec.a, /class="dtha"/);
});

test('December doodles only on empty in-month days; a busy day shows +N and no doodle', async () => {
  const { parseToday } = await import('../src/v10/feed.js');
  const { monthGrid, S } = await import('../src/v10/ui.js');
  const today = JSON.parse(readFileSync(new URL('../src/v10/fixtures/today.json', import.meta.url)));
  S.feed = parseToday(today);
  const html = monthGrid(2026, 11, false, new Date(2026, 11, 10), 300);
  const cells = html.split('<div class="cell').slice(1);
  let deco = 0, ev = 0;
  for (const c of cells) {
    const out = /^[^"]*\bout\b/.test(c);
    const hasEv = /class="chip|class="more/.test(c);
    const hasDeco = /cdeco/.test(c);
    if (hasDeco) { deco++; assert.ok(!hasEv, 'doodle never with events'); assert.ok(!out, 'doodle never on another month\'s day'); }
    if (hasEv) { ev++; assert.ok(!hasDeco, 'an event day has no doodle'); }
  }
  assert.ok(deco > 0, 'empty December days still get doodles');
  assert.ok(ev > 0, 'December demo events are on the grid');
  const busy = cells.find(c => /data-day="2026-12-16"/.test(c));
  assert.ok(busy, 'Dec 16 is on the grid');
  assert.match(busy, /class="more/, 'busy day shows +N');
  assert.doesNotMatch(busy, /cdeco/, 'busy day has no doodle');
  const lunch = cells.find(c => /data-day="2026-12-10"/.test(c));
  assert.match(lunch, /Lunch/);
  assert.doesNotMatch(lunch, /cdeco/);
  const empty = cells.find(c => /data-day="2026-12-9"/.test(c));
  assert.match(empty, /cdeco/, 'an empty in-month day gets a doodle');
});

const root = new URL('..', import.meta.url).pathname;
function pptr() { for (const from of [process.env.PUPPETEER_FROM, root, '/tmp/fl/pp/'].filter(Boolean)) { try { return createRequire(join(from, 'x.js'))('puppeteer-core'); } catch (e) {} } return null; }
const chrome = [process.env.CHROME, '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && existsSync(p));
const P = pptr();

test('in the browser: snow runs, taps pass through, it pauses and toggles; doodles never overlap text', { skip: !P || !chrome ? 'SKIPPED: no puppeteer-core / Chrome (set PUPPETEER_FROM, CHROME)' : false, timeout: 180e3 }, async () => {
  const out = mkdtempSync(join(tmpdir(), 'v11sea-'));
  execFileSync(join(root, 'node_modules/.bin/vite'), ['build', '--outDir', out, '--emptyOutDir', '--logLevel', 'error'], { cwd: root, stdio: 'pipe', env: { ...process.env, VITE_DEMO: '1' } }); // demo build: ?at= fixes the date
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.woff': 'font/woff' };
  const srv = createServer((q, r) => { const f = join(out, normalize(decodeURIComponent(q.url.split('?')[0])).replace(/^\/+/, '') || 'index.html');
    if (!f.startsWith(out) || !existsSync(f) || f === out) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'content-type': types[extname(f)] || 'application/octet-stream' }); r.end(readFileSync(f)); });
  await new Promise(ok => srv.listen(0, '127.0.0.1', ok));
  const b = await P.launch({ executablePath: chrome, headless: 'new', args: ['--no-sandbox'] });
  const errs = [], sl = ms => new Promise(r => setTimeout(r, ms)), base = 'http://127.0.0.1:' + srv.address().port + '/index.html';
  async function page(q, pre) {
    const p = await b.newPage(); await p.setViewport({ width: 1280, height: 800, hasTouch: true }); p.on('pageerror', e => errs.push(e.message));
    await p.setRequestInterception(true); p.on('request', r => r.url().startsWith(base.slice(0, base.lastIndexOf('/') + 1)) ? r.continue() : r.respond({ status: 503, body: '' }));
    if (pre) await p.evaluateOnNewDocument(pre);
    await p.goto(base + q, { waitUntil: 'load' }); await sl(2500); return p;
  }
  const tap = async (p, sel) => { const el = await p.$(sel); assert.ok(el, 'on screen: ' + sel); const bb = await el.boundingBox(); await p.touchscreen.tap(bb.x + bb.width / 2, bb.y + bb.height / 2); await sl(700); return bb; };
  const st = p => p.evaluate(() => window.__snow());
  // doodles vs day numbers and event boxes
  const overlaps = p => p.evaluate(() => { const bad = [], R = e => e.getBoundingClientRect(), hit = (a, c) => a.left < c.right && c.left < a.right && a.top < c.bottom && c.top < a.bottom;
    // one visible grid only: the full calendar leaves the home month in the DOM, and #max.pre may hold an off-stage week view
    const max = document.getElementById('max');
    const maxOpen = max && max.style.display !== 'none' && !max.classList.contains('pre') && max.querySelector('.bigcal, .wkv');
    const root = maxOpen || document.querySelector('#stage .tile.cal') || document;
    const ds = [...root.querySelectorAll('.cdeco')], txt = [...root.querySelectorAll('.cell .dn > *, .cell .chip, .cell .more')];
    for (const d of ds) { const r = R(d); if (getComputedStyle(d).pointerEvents !== 'none') bad.push('tappable'); for (const t of txt) if (hit(r, R(t))) bad.push(d.parentNode.getAttribute('data-day') + ' ' + t.className); if (!hit(r, R(d.parentNode))) bad.push('outside its cell'); }
    return { n: ds.length, bad }; });
  try {
    for (const [q, lay] of [['?at=2026-11-10T09:41', 'a'], ['?at=2026-12-14T09:41', 'a'], ['?at=2026-11-10T09:41', 'b'], ['?at=2026-12-14T20:41&theme=dark#calendar', 'a']]) {
      const p = await page(q); await p.evaluate(l => { localStorage.setItem('homeLayout', JSON.stringify(l)); }, lay);
      await p.reload({ waitUntil: 'load' }); await sl(2500);
      const o = await overlaps(p); assert.ok(o.n > 0, 'doodles drawn: ' + q + ' ' + lay); assert.deepEqual(o.bad, [], 'no doodle overlaps a day number or event: ' + q + ' ' + lay);
      await p.close();
    }
    // snow on (default) in season: running, over the screen, taps pass through to the dock, the Month/Week toggle and Cameras
    let p = await page('?at=2026-11-10T09:41');
    let s0 = await st(p); assert.equal(s0.running, true, 'snow runs by default'); await sl(1000); const s1 = await st(p);
    assert.ok(s1.frames - s0.frames >= 15 && s1.frames - s0.frames <= 31, 'capped near 24 fps: ' + (s1.frames - s0.frames));
    assert.equal(await p.$eval('#snow', e => getComputedStyle(e).pointerEvents), 'none');
    const dk = await p.evaluate(() => [document.getElementById('snow').getBoundingClientRect().bottom, Math.min.apply(null, [].map.call(document.querySelectorAll('#stage .dkb, #stage .dkg'), e => e.getBoundingClientRect().top))]);
    assert.ok(dk[0] <= dk[1], 'the snow stops above the dock: ' + dk); // Alex 10:57: never over the dock
    const bb = await (await p.$('#stage .calhd .cvt')).boundingBox();
    assert.notEqual(await p.evaluate((x, y) => document.elementFromPoint(x, y).id, bb.x + 5, bb.y + 5), 'snow', 'the canvas is not the hit target');
    const m0 = await p.$eval('#stage .tile.cal', e => e.className); await tap(p, '#stage .calhd .cvt');
    await p.waitForFunction(m => document.querySelector('#stage .tile.cal').className !== m, { timeout: 8000 }, m0); assert.notEqual(await p.$eval('#stage .tile.cal', e => e.className), m0, 'Month/Week tap through the snow');
    await tap(p, '#stage .dkb[data-go="#weather"]'); assert.equal(await p.evaluate(() => location.hash), '#weather', 'dock tap through the snow');
    await p.evaluate(() => { location.hash = '#today'; }); await sl(900);
    // hidden
    await p.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange')); });
    await sl(300); s0 = await st(p); assert.equal(s0.running, false, 'stops when hidden'); await sl(600); assert.equal((await st(p)).frames, s0.frames, 'no frames while hidden');
    await p.evaluate(() => { delete document.hidden; document.dispatchEvent(new Event('visibilitychange')); }); await sl(300); assert.equal((await st(p)).running, true, 'back when visible');
    // dimmed (#dim at 0.5+), then asleep
    await p.evaluate(() => { const d = document.getElementById('dim'); for (const [k, v] of [['opacity', '0.7'], ['display', '']]) Object.defineProperty(d.style, k, { configurable: true, get: () => v, set() {} }); /* ambient re-applies every 2 s: hold it at 0.7 */ });
    await sl(1300); assert.equal((await st(p)).running, false, 'stops when dimmed'); assert.equal(await p.$eval('#snow', e => e.style.display), 'none');
    await p.close();
    p = await page('?at=2026-11-10T23:30&force=sleep'); assert.equal((await st(p)).running, false, 'never runs asleep'); assert.equal((await st(p)).frames, 0); await p.close();
    // Settings > Display > Snow: off saves and stops, survives a reload; on again
    p = await page('?at=2026-11-10T09:41');
    await tap(p, '#stage .dkg'); await p.waitForSelector('[data-act="snow"]', { timeout: 8000 });
    assert.equal(await p.$eval('[data-act="snow"]', e => e.getAttribute('aria-checked')), 'true');
    await tap(p, '[data-act="snow"]'); assert.equal(await p.evaluate(() => localStorage.getItem('snow')), 'false', 'saved like homeLayout');
    assert.equal(await p.$eval('[data-act="snow"]', e => e.getAttribute('aria-checked')), 'false'); assert.equal((await st(p)).running, false, 'off stops it live');
    await p.reload({ waitUntil: 'load' }); await sl(2000); assert.equal((await st(p)).running, false, 'still off after a reload');
    await tap(p, '#stage .dkg'); await p.waitForSelector('[data-act="snow"]'); await tap(p, '[data-act="snow"]'); assert.equal((await st(p)).running, true, 'on again'); await p.close();
    // after Dec 31: no snow and no Settings row
    p = await page('?at=2027-01-02T09:41'); assert.equal((await st(p)).running, false, 'off after Dec 31'); assert.equal(await p.$('#snow'), null);
    await tap(p, '#stage .dkg'); await sl(800); assert.equal(await p.$('[data-act="snow"]'), null, 'no Snow row after the season'); await p.close();
    assert.deepEqual(errs, [], 'no uncaught errors');
  } finally { await b.close(); srv.close(); rmSync(out, { recursive: true, force: true }); }
});
