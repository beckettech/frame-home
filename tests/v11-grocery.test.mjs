// Page 2 grocery tile: Frame Home titles are raw. They are painted with textContent, never as HTML.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const ls = {};
globalThis.localStorage = { getItem: k => ls[k] ?? null, setItem: (k, v) => { ls[k] = String(v); }, removeItem: k => { delete ls[k]; }, key: () => null, length: 0 };
globalThis.window = globalThis;
globalThis.location = { search: '', hash: '' };
import { parseToday, groceryOf, changed } from '../src/v10/feed.js';
import { fillGrocery, groceryAge, GROC_VIS, rowsThatFit } from '../src/v10/grocery.js';

class Node_ {
  constructor(tag) { this.tag = tag; this.children = []; this.className = ''; this._text = null; this.parentNode = null; }
  set textContent(v) { this._text = String(v); this.children = []; }
  get textContent() { return this.children.length ? this.children.map(c => c.textContent).join('') : (this._text == null ? '' : this._text); }
  appendChild(c) { c.parentNode = this; this.children.push(c); return c; }
  removeChild(c) { const i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); c.parentNode = null; return c; }
  all(pred, out = []) { if (pred(this)) out.push(this); this.children.forEach(c => c.all && c.all(pred, out)); return out; }
}
globalThis.document = { createElement: t => new Node_(t), getElementById: () => null, addEventListener() {} };

const src = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const EVIL = '<img src=x onerror=alert(1)>';
const EMOJI = '🛒'.repeat(40);
const UPD = '2026-11-04T16:30:00-05:00';
assert.equal(Date.parse(UPD), Date.UTC(2026, 10, 4, 21, 30, 0), 'the offset is part of the instant');

const g = groceryOf({ updated: UPD, title: 'Groceries', items: [
  { text: 'Milk', done: false }, { text: 'Eggs', done: true }, { text: EVIL, done: false }, { text: EMOJI, done: false }
] });
assert.equal(g.title, 'Groceries');
assert.deepEqual(g.items.map(i => i.text), ['Milk', EVIL, EMOJI, 'Eggs'], 'done items stay, sorted last, in arrival order otherwise');
assert.equal(g.updated, UPD);
assert.equal(groceryOf({ updated: UPD, items: [{ text: 'Milk', done: false }] }).title, 'Groceries', 'a missing title defaults');
assert.deepEqual(groceryOf({ updated: UPD, title: 'Groceries', items: [{ t: 'from-t', done: false }, { text: 'wins', t: 'loses', done: false }] }).items.map(i => i.text), ['from-t', 'wins'], 'text is the field; t is only a fallback');
assert.equal(groceryOf({ ok: false, updated: UPD, title: 'Groceries', items: [{ text: 'Milk', done: false }] }), null, 'ok:false is no list');
assert.equal(groceryOf(null), null, 'an omitted section is no list');
const many = []; for (let i = 0; i < 61; i++) many.push({ text: 'n' + i, done: i === 60 });
assert.equal(groceryOf({ updated: UPD, title: 'Groceries', items: many }).items.length, 60, '60 items at most');
assert.equal(groceryOf({ updated: UPD, title: 'Groceries', items: many }).items[59].text, 'n59');

const root = new Node_('div');
const now = new Date(Date.parse(UPD) + 12 * 60 * 1000);
fillGrocery(root, g, now, false);
assert.equal(root.all(n => n.tag === 'img').length, 0, 'the img markup is not an element');
assert.equal(root.all(n => n.className === 'gti')[0].textContent, 'Groceries');
assert.equal(root.all(n => n.className === 'gt').map(n => n.textContent).join('|'), ['Milk', EVIL, EMOJI, 'Eggs'].join('|'));
const named = groceryOf({ updated: UPD, title: EVIL, items: [{ text: 'Milk', done: false }] });
fillGrocery(root, named, now, false);
assert.equal(root.all(n => n.tag === 'img').length, 0, 'a title is text, not markup');
assert.equal(root.all(n => n.className === 'gti')[0].textContent, EVIL);
fillGrocery(root, g, now, false);
assert.equal(root.all(n => n.className === 'gli done').length, 1);
assert.match(root.all(n => n.className.indexOf('gage') === 0)[0].textContent, /^Updated 12 min ago$/);
assert.equal(root.all(n => n.className === 'gmore').length, 0, 'four items fit');

const age = groceryAge(UPD, now);
assert.equal(age.label, 'Updated 12 min ago'); assert.equal(age.stale, false);
assert.equal(groceryAge(UPD, new Date(Date.UTC(2026, 10, 4, 21, 42))).label, 'Updated 12 min ago', '16:30-05:00 is 21:30 UTC, twelve minutes before 21:42');
assert.equal(groceryAge('2026-11-04T16:30:00', now), null, 'a stamp with no offset is not the feed form');
const old = groceryAge(UPD, new Date(Date.parse(UPD) + 24 * 3600e3 + 60e3));
assert.equal(old.stale, true); assert.equal(old.label, 'Updated 24 h ago');
fillGrocery(root, g, new Date(Date.parse(UPD) + 25 * 3600e3), false);
assert.match(root.all(n => n.className.indexOf('gage') === 0)[0].className, /\bold\b/);

const dozen = groceryOf({ updated: UPD, title: 'Groceries', items: Array.from({ length: 12 }, (_, i) => ({ text: 'item ' + i, done: i > 9 })) });
fillGrocery(root, dozen, now, false);
assert.equal(root.all(n => n.className.indexOf('gli') === 0).length, GROC_VIS);
assert.equal(root.all(n => n.className === 'gmore')[0].textContent, '+4 more');
assert.equal(root.all(n => n.className === 'gli done').length, 0, 'done items are past the first 8');
fillGrocery(root, dozen, now, true);
assert.equal(root.all(n => n.className.indexOf('gli') === 0).length, 12);
assert.equal(root.all(n => n.className === 'gli done').length, 2);
assert.equal(root.all(n => n.className === 'gmore').length, 0);
assert.equal(root.all(n => n.tag === 'img').length, 0);

assert.equal(rowsThatFit([26, 52, 78, 104], 80), 3, 'a row past the box is not shown');
assert.equal(rowsThatFit([26, 52], 80), 2);
assert.equal(rowsThatFit([90], 80), 0, 'a row that cannot fully fit is omitted');
assert.equal(rowsThatFit([80.4], 80), 1);
assert.equal(rowsThatFit([80.6], 80), 0);
Node_.prototype.getBoundingClientRect = function () {
  if (this.className === 'gls') return { height: 100, bottom: 100 };
  const i = this.parentNode ? this.parentNode.children.indexOf(this) : 0;
  return { height: 30, bottom: [30, 60, 90, 120, 150, 180, 210, 240][i] };
};
fillGrocery(root, dozen, now, false);
assert.equal(root.all(n => n.className.indexOf('gli') === 0).length, 3, 'the cut row and everything after it stay out');
assert.equal(root.all(n => n.className === 'gmore')[0].textContent, '+9 more', 'the more count includes the cut rows');
delete Node_.prototype.getBoundingClientRect;
fillGrocery(root, dozen, now, true);
assert.equal(root.all(n => n.className.indexOf('gli') === 0).length, 12, 'the full list still shows every item');

fillGrocery(root, null, now, false);
assert.equal(root.all(n => n.className === 'gempty')[0].textContent, 'No grocery list yet');
assert.equal(root.all(n => n.className === 'gti')[0].textContent, 'Groceries');
assert.equal(root.all(n => n.textContent.indexOf('Frame Home') >= 0).length, 0, 'the empty state does not point at Frame Home');

const fx = JSON.parse(src('src/v10/fixtures/today.json'));
assert.equal(fx.grocery, undefined, 'today.json has no grocery section');
const feed = parseToday(fx);
assert.equal(feed.grocery, null);
assert.equal(changed(feed, parseToday(fx)).grocery, false, 'a missing list does not keep re-rendering');
const live = parseToday({ v: 1, grocery: { updated: UPD, title: 'Groceries', items: [{ text: 'Milk', done: false }] } });
assert.equal(live.grocery.title, 'Groceries');
assert.equal(live.grocery.items[0].text, 'Milk');
assert.equal(parseToday({ v: 1 }, live).grocery, null, 'omitted section clears the list');
assert.equal(parseToday({ v: 1, grocery: { ok: false, updated: UPD, title: 'Groceries', items: [{ text: 'Milk', done: false }] } }, live).grocery, null);
assert.equal(changed(live, parseToday({ v: 1, grocery: { updated: UPD, title: 'Week', items: [{ text: 'Eggs', done: false }] } })).grocery, true);

const gjs = src('src/v10/grocery.js'), dash = src('src/v10/dash.js'), more = src('src/v10/more.js'), css = src('src/v10/v10.css');
assert.doesNotMatch(gjs, /innerHTML|insertAdjacentHTML|createTextNode/);
assert.match(gjs, /textContent/);
assert.match(dash, /fillGrocery\(nodes\[i\], g, now, full\)/);
assert.match(dash, /h\.textContent = g && g\.title \? g\.title : 'Groceries'/);
assert.match(dash, /var MAXK = \{[^}]*grocery: 1/, '#grocery is still a known view');
assert.match(more, /groceryMaxShell[\s\S]*aria-label="Exit"[\s\S]*data-groc="full"/);
assert.match(css, /\.gt\{[^}]*-webkit-line-clamp:2[^}]*word-break:break-word[^}]*overflow-wrap:anywhere/);
assert.match(css, /\.gti\{[^}]*-webkit-line-clamp:2[^}]*word-break:break-word/);
assert.match(src('device/frame-bridge/frame-home-sync.sh'), /notes, grocery/);

const { groceryMaxShell } = await import('../src/v10/more.js');
assert.match(css, /\.pcov\{[^}]*width:100%;height:100%;object-fit:cover/);
const shell = groceryMaxShell(), i = shell.indexOf('<div class="mxb">') + '<div class="mxb">'.length;
assert.equal(shell.slice(i, shell.length - 12), '<div class="groc full" data-groc="full"></div>', 'the full list shell survives the lazy open split');
assert.match(shell, />Exit</);

console.log('v11 grocery ok');
