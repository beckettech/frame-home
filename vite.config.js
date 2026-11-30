import { defineConfig } from 'vite';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execSync } from 'node:child_process';
let BUILD = 'dev'; try { BUILD = execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim() || 'dev'; } catch (e) {} // C12: Settings shows "v11 · <hash>"
// VITE_DEMO=1 -> demo/preview build (sample data + fixed demo date). Default -> LIVE build: no sample assets, no sample code paths.
const demo = process.env.VITE_DEMO === '1';
const dropSampleAssets = () => { let out = 'dist'; return { name: 'drop-sample-assets', apply: 'build', configResolved(c) { out = path.resolve(c.root, c.build.outDir); }, closeBundle() { if (!demo) { fs.rmSync(path.join(out, 'img/sample'), { recursive: true, force: true }); fs.rmSync(path.join(out, 'img/stores/README.md'), { force: true }); } } }; };
// ES5-style source, Chrome 106 target build: WebView 106 on a typical Android photo frame. esbuild and the CSS minifier both target chrome106
// explicitly; no legacy plugin, no polyfills.
// In a build, src/lib/demo.js is replaced by a literal constant so dead sample branches are removed at bundle time.
// HOOKS: the ?force=... / ?lux= test hooks exist only in the demo build and the dev server (stripped from LIVE builds).
let serve = false;
const demoFlag = () => ({ name: 'demo-flag', enforce: 'pre', configResolved(c) { serve = c.command === 'serve'; }, load(id) {
  if (!id.split('?')[0].endsWith('/src/lib/demo.js')) return null;
  const hooks = 'export const HOOKS = ' + (demo || serve) + '; ';
  // demo ?at=YYYY-MM-DDTHH:MM (screenshots): the clock starts there and keeps running; otherwise Oct 18 with the real time of day
  return hooks + (demo ? "export const DEMO = true; var AT = typeof location !== 'undefined' && /[?&]at=(\\d{4})-(\\d\\d)-(\\d\\d)T(\\d\\d):(\\d\\d)/.exec(location.search), T0 = Date.now(); export function clockNow() { var r = new Date(); if (AT) return new Date(+new Date(+AT[1], AT[2] - 1, +AT[3], +AT[4], +AT[5]) + (r - T0)); return new Date(2026, 9, 18, r.getHours(), r.getMinutes(), r.getSeconds()); }"
    : "export const DEMO = false; export function clockNow() { return new Date(); }");
} });
// v10: the iOS 6 dashboard (src/v10/v10.css) lives in #stage; the v9 app styles (src/style.css) keep working for the legacy
// app screens, popups and banners, which live in #lg.legacy. Both sheets are scoped at build time so their class names never
// collide (inline PostCSS plugin: postcss ships with Vite, no extra dependency).
const KEEP = /#(overlay|idle|dim|sleep|alerts|sa|sb|mailfull)\b|^\.slide\b|^\.kb\b/; // fixed full-screen layers: already unique ids
export function scopeSel(sel, root, lead) {
  sel = sel.trim(); if (root === '.legacy' && KEEP.test(sel)) return sel;
  const m = sel.match(lead); // leading html/body (or theme class) compound stays in front of the scope
  if (root === '#stage' && /^(:root|(body)?\.(dark|light|ssonly))$/.test(sel)) return sel; // theme variables stay on html/body so body text inherits them
  if (!m) return root + ' ' + sel;
  const head = m[1], rest = sel.slice(m[0].length).trim();
  if (/^(html|body|:root)$/.test(head) && !rest) return root;
  return head + ' ' + root + (rest ? ' ' + rest : '');
}
const scope = (file, root, lead) => ({ postcssPlugin: 'scope-' + root, Once(css) {
  if (!(css.source && css.source.input.file || '').replace(/\\/g, '/').endsWith(file)) return;
  css.walkRules(r => {
    if (r.parent && r.parent.type === 'atrule' && /keyframes$/i.test(r.parent.name)) return;
    if (root === '#stage' && /^(html|body|#stage|#lg|#lgapp|#hf)(?![\w-])/.test(r.selector)) return; // page-level and layer rules (#lg, #lgapp, #hf live outside #stage) stay as written
    r.selectors = r.selectors.map(x => /^(html|body)(,|$)/.test(x) && root === '.legacy' ? root : scopeSel(x, root, lead));
  });
} });
// build id (cache fix, 11/9): <meta name="frame-build"> in index.html = a hash of the emitted file names (they carry content
// hashes), or FRAME_BUILD. The page sends it in its heartbeat; the frame watchdog reloads the kiosk when it differs from the
// installed index.html (WebView serving a stale cached page). Lives in index.html, so the OTA bundle file list is unchanged.
export function buildId(names) { return (process.env.FRAME_BUILD || crypto.createHash('sha1').update(names.slice().sort().join('\n')).digest('hex')).replace(/[^0-9a-f]/g, '').slice(0, 12) || 'dev'; }
const buildMeta = () => ({ name: 'frame-build', transformIndexHtml: { order: 'post', handler(html, ctx) {
  const id = ctx.bundle ? buildId(Object.keys(ctx.bundle)) : 'dev';
  return html.replace(/<meta charset="utf-8">/i, '$&<meta name="frame-build" content="' + id + '">');
} } });
export default defineConfig({
  define: { __BUILD__: JSON.stringify(BUILD) },
  css: { postcss: { plugins: [
    scope('/src/style.css', '.legacy', /^((?:html|body|:root)(?:[.:\[][^\s>+~]*)?)(?=[\s>+~]|$)\s*(?:body\b\s*)?/),
    scope('/src/v10/v10.css', '#stage', /^((?:body)?\.(?:dark|light|ssonly))(?=[\s>+~]|$)\s*/),
  ] } },
  plugins: [demoFlag(), dropSampleAssets(), buildMeta()],
  esbuild: { target: 'chrome106' },
  build: { target: 'chrome106', cssTarget: 'chrome106' },
});
