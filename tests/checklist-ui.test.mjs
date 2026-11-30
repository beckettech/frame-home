// Row interactions in the Lists app, against a tiny fake DOM: tap = check, tap ✕ = delete (even with pointer capture), swipe-left = delete.
import assert from 'node:assert';
class Node_ { constructor(t) { this.tag = t; this.children = []; this.parentNode = null; this.attrs = {}; this.style = {}; this.ls = {}; this.className = ''; this.textContent = ''; this.value = ''; }
  setAttribute(k, v) { this.attrs[k] = String(v); } getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
  appendChild(c) { c.parentNode = this; this.children.push(c); return c; }
  set innerHTML(v) { this.children = []; } get innerHTML() { return ''; }
  addEventListener(t, f) { (this.ls[t] = this.ls[t] || []).push(f); }
  setPointerCapture() { this.captured = true; }
  fire(t, e) { (this.ls[t] || []).forEach(f => f(Object.assign({ type: t, target: this, pointerId: 1 }, e))); }
  all(pred, out = []) { if (pred(this)) out.push(this); this.children.forEach(c => c.all && c.all(pred, out)); return out; } }
globalThis.document = { createElement: t => new Node_(t), createTextNode: t => { const n = new Node_('#text'); n.textContent = t; return n; } };
globalThis.window = globalThis; const ls = {}; globalThis.localStorage = { getItem: k => ls[k] ?? null, setItem: (k, v) => { ls[k] = v; } };
globalThis.setTimeout = (f) => { f(); return 0; }; // run the 160ms swipe-out delay immediately
const L = await import('../src/lib/lists.js'); const app = (await import('../src/apps/checklist.js')).default;
function setup(items) { for (const k in ls) delete ls[k]; const s = L.blank(); items.forEach(t => L.addItem(s, s.lists[1], t)); s.active = 1; L.persist(s); const root = new Node_('div'); app.mount(root); return root; }
const rows = root => root.all(n => n.className === 'swipe'), fg = r => r.children[1], xBtn = r => fg(r).all(n => n.getAttribute('data-x'))[0];
const items = () => L.load().lists[1].items;
// tap on ✕ deletes (pointer capture redirects pointerup to the row, so the target at pointerdown decides)
let root = setup(['a', 'b']); let r = rows(root)[0]; assert.equal(rows(root).length, 2);
let x = xBtn(r); fg(r).fire('pointerdown', { target: x, clientX: 500, clientY: 10 }); fg(r).fire('pointerup', { target: fg(r), clientX: 500, clientY: 10 });
assert.equal(items().length, 1, '✕ removes the item'); assert.equal(items()[0].d, false); assert.equal(rows(root).length, 1);
// plain tap on the row text toggles done (no delete)
r = rows(root)[0]; const txt = fg(r).all(n => n.className === 't')[0]; fg(r).fire('pointerdown', { target: txt, clientX: 100, clientY: 10 }); fg(r).fire('pointerup', { target: fg(r), clientX: 100, clientY: 10 });
assert.equal(items().length, 1); assert.equal(items()[0].d, true, 'tap checks');
// swipe left past the threshold deletes
r = rows(root)[0]; fg(r).fire('pointerdown', { target: fg(r), clientX: 600, clientY: 10 }); fg(r).fire('pointermove', { target: fg(r), clientX: 400, clientY: 12 }); fg(r).fire('pointerup', { target: fg(r), clientX: 400, clientY: 12 });
assert.equal(items().length, 0, 'swipe-left removes the item');
// short swipe snaps back and does not delete or toggle
root = setup(['c']); r = rows(root)[0]; fg(r).fire('pointerdown', { target: fg(r), clientX: 600, clientY: 10 }); fg(r).fire('pointermove', { target: fg(r), clientX: 540, clientY: 11 }); fg(r).fire('pointerup', { target: fg(r), clientX: 540, clientY: 11 });
assert.equal(items().length, 1); assert.equal(items()[0].d, false);
// a ✕ pressed and dragged away (scroll) does not delete
fg(r).fire('pointerdown', { target: xBtn(r), clientX: 500, clientY: 10 }); fg(r).fire('pointermove', { target: fg(r), clientX: 500, clientY: 60 }); fg(r).fire('pointerup', { target: fg(r), clientX: 500, clientY: 60 });
assert.equal(items().length, 1, 'scroll gesture starting on ✕ keeps the item');
console.log('checklist-ui ok');
