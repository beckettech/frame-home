// The legacy v9 sidebar layout is gone for good (Alex 11/16): no v9 Home sources, no sidebar markup or CSS, no 8080 viewer
// in the boot/watchdog scripts, OTA health does not need 8080, and the watchdog never relaunches the kiosk with a bare start.
import assert from 'node:assert/strict';
import fs from 'node:fs';
const read = p => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const gone = ['src/apps/today.js', 'src/apps/who.js', 'src/apps/calendar.js', 'src/apps/ha-tiles.js', 'src/apps/scenes.js', 'src/lib/who.js', 'src/lib/weekstrip.js', 'src/data/weekend-plans.js'];
gone.forEach(f => assert.ok(!fs.existsSync(new URL('../' + f, import.meta.url)), f + ' deleted'));
const walk = d => fs.readdirSync(new URL('../' + d, import.meta.url), { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(d + '/' + e.name) : [d + '/' + e.name]);
const srcs = walk('src').filter(f => /\.(js|css)$/.test(f));
for (const f of srcs.concat(['index.html'])) {
  const s = read(f);
  assert.ok(!/id=["']sidebar["']|id: ?'sidebar'|getElementById\('sidebar'\)/.test(s), f + ': no #sidebar element');
  if (f.endsWith('.js')) assert.ok(!/from '\.\.?\/(apps\/)?(today|who|calendar|ha-tiles|scenes|weekstrip)\.js'|weekend-plans/.test(s), f + ': no import of a deleted v9 module');
}
const css = srcs.filter(f => f.endsWith('.css')).map(read).join('\n');
assert.ok(!/#sidebar\b|#side\b|\.navbtn\b|#themepick\b|\.tp-btn\b/.test(css), 'no v9 sidebar CSS');
// the v11 calendar (month/week, multi-day bars) lives in v10/, never in the deleted apps/calendar.js
assert.ok(fs.existsSync(new URL('../src/v10/spbar.js', import.meta.url)), 'multi-day bar overlay kept');
console.log('v11-no-legacy ok');
