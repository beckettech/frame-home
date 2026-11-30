// LIVE build guarantees: (1) with the demo flag OFF, sample sources return nothing even if sample switches are on;
// (2) a real live bundle contains none of the sample strings, a demo bundle still has them; the weekend plan is in both.
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execSync } from 'node:child_process';
delete process.env.VITE_DEMO;
globalThis.window = globalThis; const ls = {}; globalThis.localStorage = { getItem: k => ls[k] ?? null, setItem: (k, v) => { ls[k] = String(v); }, removeItem: k => { delete ls[k]; }, key: () => null, length: 0 };
['arrivals.sample', 'recipes.sample', 'packages.sample', 'photo.sample', 'us.sample', 'meals.sample', 'cal.sample'].forEach(k => localStorage.setItem(k, 'true'));
const { DEMO, clockNow } = await import('../src/lib/demo.js');
assert.equal(DEMO, false);
const real = new Date(); assert(Math.abs(clockNow() - real) < 2000, 'live uses the real clock');
assert.deepEqual((await import('../src/lib/arrivals.js')).getArrivals(), []);
assert.deepEqual((await import('../src/lib/recipes.js')).getAll(), []);
assert.deepEqual((await import('../src/lib/packages.js')).getAll(), []);
assert.equal((await import('../src/lib/photo.js')).displayPhoto(new Date()), null);

const root = path.resolve(new URL('..', import.meta.url).pathname);
function build(demo) {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), demo ? 'demo-' : 'live-'));
  execSync(`npx vite build --outDir ${out} --emptyOutDir`, { cwd: root, stdio: 'pipe', env: { ...process.env, VITE_DEMO: demo ? '1' : '' } });
  const files = []; (function walk(d) { fs.readdirSync(d, { withFileTypes: true }).forEach(e => e.isDirectory() ? walk(path.join(d, e.name)) : files.push(path.join(d, e.name))); })(out);
  return { out, files, text: files.filter(f => /\.(js|html|css)$/.test(f)).map(f => fs.readFileSync(f, 'utf8')).join('\n'), code: files.filter(f => /\.(js|html)$/.test(f)).map(f => fs.readFileSync(f, 'utf8')).join('\n') };
}
const live = build(false);
for (const bad of ['Sample:', 'SAMPLE', 'Taco', 'Tacodillas', 'SAMPLE-0000', 'Alex is 20', 'sunset.jpg', 'Show sample', 'Movies to watch for', 'Plan our weekend', 'Salmon tacos', 'Pool day', 'Farmers mkt', 'Phone case', 'ss-demo', '248 photos']) // v10 mockup fixtures are demo-only too
  assert(!live.text.includes(bad), 'live bundle must not contain ' + JSON.stringify(bad));
assert(!/sample/i.test(live.code), 'no "sample" anywhere in live JS/HTML');
assert(!live.files.some(f => /\/img\/sample\//.test(f)), 'no sample images in live dist');
assert(!live.code.includes('mail-sample'), 'live JS has no sample mail gif path');
assert(!live.text.includes('Harborside'), 'weekend notes removed (v5)');
for (const ok of ['Coming soon', 'Nothing planned yet', 'Add your first grocery', 'No mail today', 'package on the way', 'letters']) assert(live.text.includes(ok), 'live has ' + ok); // ('No packages' was the v9 Today card, removed 11/16)
// #lgapp lives in #lg (outside #stage): its v10.css rule must ship unscoped, never as "#stage #lgapp" (QA 615fdb4)
assert(/(^|[}])#lgapp\{[^}]*position:fixed/.test(live.text), '#lgapp rule ships unprefixed');
assert(!/#stage #lgapp/.test(live.text), '#lgapp is not scoped under #stage');
assert(/(^|[}])#hf\{[^}]*position:fixed/.test(live.text), '#hf rule ships unprefixed');
assert(!/#stage #hf/.test(live.text), '#hf is not scoped under #stage');
const demo = build(true);
for (const need of ['Sample:', 'SAMPLE', 'Tacodillas', 'SAMPLE-0000-0001', 'Salmon tacos']) assert(demo.text.includes(need), 'demo build keeps ' + need);
assert(demo.files.some(f => /\/img\/sample\//.test(f)), 'demo dist keeps sample image');
assert(!demo.text.includes('Harborside'), 'weekend notes removed (v5)');
for (const hook of ['force=doorbell', 'force=alert', 'force=day', 'force=sleep', 'force=lightning', '&]lux=']) { assert(!live.code.includes(hook), 'live has no test hook ' + hook); assert(demo.code.includes(hook), 'demo keeps test hook ' + hook); }
assert(!live.files.some(f => f.endsWith('img/stores/README.md')) && demo.files.some(f => f.endsWith('img/stores/README.md')), 'stores README only in demo');
for (const b of [live, demo]) assert(!/hf-full|hfbtn|welcome-back/i.test(b.text), 'the v5 full-screen launcher and welcome toast stay gone');
for (const b of [live, demo]) assert(/HelloFresh/.test(b.text), 'the HelloFresh widget is in the build');
fs.rmSync(live.out, { recursive: true, force: true }); fs.rmSync(demo.out, { recursive: true, force: true });
console.log('live bundle ok');
