// Live bundle: the lightning popup code is present but has NO test trigger / fake strikes; the demo bundle has them.
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execSync } from 'node:child_process';
const root = path.resolve(new URL('..', import.meta.url).pathname);
function js(demo) {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'lt-'));
  execSync(`npx vite build --outDir ${out} --emptyOutDir`, { cwd: root, stdio: 'pipe', env: { ...process.env, VITE_DEMO: demo ? '1' : '', VITE_LIGHTNING_API_URL: '' } });
  const d = path.join(out, 'assets'); return fs.readdirSync(d).filter(f => f.endsWith('.js')).map(f => fs.readFileSync(path.join(d, f), 'utf8')).join('\n');
}
const live = js(false), demo = js(true);
assert(live.includes('api.rainviewer.com') && live.includes('Closing in'), 'popup present in live');
for (const bad of ['__testLightning', 'force=lightning']) assert(!live.includes(bad), 'live must not contain ' + bad);
assert(!/https:\/\/[a-z0-9-]+\.vercel\.app/.test(live), 'no proxy URL baked into the committed build');
assert(demo.includes('__testLightning'), 'demo has the test trigger');
console.log('lightning live/demo bundle tests passed');
