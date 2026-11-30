// v9 hidden settings entry: 3 s hold on the clock opens Wi-Fi / Settings / Close, short or moving touches don't, 30 s idle closes it.
import assert from 'node:assert';
import fs from 'node:fs';
import { mock } from 'node:test';
mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1e12 });
function el(tag) { const ls = {}; return { tag, children: [], attrs: {}, text: '', ls, addEventListener(t, f) { (ls[t] = ls[t] || []).push(f); }, setAttribute(k, v) { this.attrs[k] = v; },
  appendChild(c) { c.parent = this; this.children.push(c); return c; }, remove() { const p = this.parent; p.children.splice(p.children.indexOf(this), 1); },
  querySelector(sel) { for (const c of this.children) { if (c.className === sel.slice(1)) return c; const r = c.querySelector && c.querySelector(sel); if (r) return r; } return null; },
  set textContent(t) { this.children = [{ text: t }]; }, get textContent() { return this.children.map(c => c.text || c.textContent || '').join(''); },
  fire(t, e) { (ls[t] || []).forEach(f => f(Object.assign({ target: this, clientX: 0, clientY: 0, preventDefault() { this.prevented = true; } }, e))); } }; }
const clock = el('div'), body = el('body'), imgs = [];
const dl = {}; globalThis.document = { getElementById: id => id === 'clock' ? clock : null, createElement: el, createTextNode: t => ({ text: t }), body,
  addEventListener(t, f) { (dl[t] = dl[t] || new Set()).add(f); }, removeEventListener(t, f) { dl[t] && dl[t].delete(f); } };
const touchDash = () => [...(dl.pointerdown || [])].forEach(f => f({}));
globalThis.Image = function () { imgs.push(this); };
const S = await import('../src/lib/settings.js');
S.initSettings();
const panel = () => body.children[0], btn = name => { const all = []; (function walk(n) { (n.children || []).forEach(c => { if (c.tag === 'button') all.push(c); walk(c); }); })(panel()); return all.find(b => b.children[0].text === name); };

clock.fire('pointerdown'); mock.timers.tick(2900); clock.fire('pointerup'); mock.timers.tick(500);
assert.equal(body.children.length, 0, 'a short press does nothing');
clock.fire('pointerdown'); mock.timers.tick(1000); clock.fire('pointermove', { clientX: 40 }); mock.timers.tick(3000);
assert.equal(body.children.length, 0, 'a swipe across the clock does nothing');
const cm = { prevented: false, preventDefault() { cm.prevented = true; } }; clock.ls.contextmenu[0](cm); assert(cm.prevented, 'WebView long-press menu suppressed');

clock.fire('pointerdown'); mock.timers.tick(3000);
assert.equal(body.children.length, 1, '3 s hold opens the panel'); assert.deepEqual(['Wi-Fi', 'Settings', 'Close'].map(n => !!btn(n)), [true, true, true]);
mock.timers.tick(29000); panel().fire('pointerdown'); mock.timers.tick(29000);
assert.equal(body.children.length, 1, 'input restarts the 30 s timer'); mock.timers.tick(1000);
assert.equal(body.children.length, 0, 'closes itself after 30 s without input');

clock.fire('pointerdown'); mock.timers.tick(3000); panel().fire('click');
assert.equal(body.children.length, 1, 'finger lift-off on the backdrop right after opening does not close it'); mock.timers.tick(600);
panel().fire('click'); assert.equal(body.children.length, 0, 'backdrop tap closes it after 600 ms');

clock.fire('pointerdown'); mock.timers.tick(3000); btn('Wi-Fi').fire('click');
assert.match(imgs.at(-1).src, /^http:\/\/127\.0\.0\.1:8765\/cgi-bin\/beat\?open=wifi&t=\d+$/); let n = imgs.length;
assert.equal(panel().textContent, 'Opening\u2026', 'shows Opening...'); panel().fire('click'); panel().fire('pointerdown'); mock.timers.tick(1900);
assert.equal(body.children.length, 1); assert.equal(imgs.length, n, 'taps while opening are ignored'); assert.equal((dl.pointerdown || new Set()).size, 0, 'done not armed yet');
mock.timers.tick(100); assert.equal(body.children.length, 0, 'closes after ~2 s');
touchDash(); assert.match(imgs.at(-1).src, /beat\?open=done&/, 'first touch back on the dashboard ends the watchdog hold'); n = imgs.length;
touchDash(); assert.equal(imgs.length, n, 'open=done is one-shot');
clock.fire('pointerdown'); mock.timers.tick(3000); btn('Settings').fire('click'); assert.match(imgs.at(-1).src, /beat\?open=settings&/); mock.timers.tick(2000);
clock.fire('pointerdown'); mock.timers.tick(3000); n = imgs.length; btn('Close').fire('click'); assert.equal(body.children.length, 0); assert.equal(imgs.length, n, 'Close opens nothing');
assert.match(S.openUrl('x'), /open=settings&/, 'unknown -> plain Settings, never free text');

const read = f => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
assert.match(read('src/main.js'), /initSettings\(\)/, 'wired in main.js'); assert.match(read('src/style.css'), /#clock\{[^}]*touch-action:none/);
assert.ok(!/Wi-Fi|android\.settings/.test(read('index.html')), 'no visible entry point in the page markup');
mock.timers.reset(); console.log('settings tests passed');
