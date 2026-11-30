// Page 2 grocery tile and its full list. Item text and the title are painted with textContent only
// (Frame Home stores them raw; textContent is the escape, so a title cannot become HTML). ES5-style source, Chrome 106 target build.
import { ago } from './feed.js';

export var GROC_VIS = 8;
var DAY = 24 * 3600e3;

// `updated` is ISO with an offset (2026-11-04T16:30:00-05:00). Date.parse reads that instant; the age is against the frame clock.
export function groceryAge(updated, now) {
  var t = Date.parse(updated);
  if (typeof updated !== 'string' || !/(?:Z|[+-]\d\d:\d\d)$/.test(updated) || t !== t) return null;
  var ms = Math.max(0, +now - t);
  return { label: 'Updated ' + ago(ms), stale: ms >= DAY };
}

function el(tag, cls) { var n = document.createElement(tag); if (cls) n.className = cls; return n; }
function text(parent, cls, value) { var n = el('span', cls); n.textContent = value; parent.appendChild(n); return n; }

// How many leading rows sit fully inside the list box. A bottom past the box is a cut row, so it is not shown.
export function rowsThatFit(bottoms, boxBottom) {
  var i;
  for (i = 0; i < bottoms.length; i++) if (bottoms[i] > boxBottom + 0.5) return i;
  return bottoms.length;
}
function moreEl(root) { var i, ch = root.children; for (i = 0; i < ch.length; i++) if (ch[i].className === 'gmore') return ch[i]; return null; }
function setMore(root, extra) {
  var m = moreEl(root);
  if (extra <= 0) { if (m) m.parentNode.removeChild(m); return; }
  if (!m) m = text(root, 'gmore', '');
  m.textContent = '+' + extra + ' more';
}
// After paint, drop any row the list clips, then point "+N more" at everything left off. No layout leaves the cap as-is.
function fitRows(list, root, total) {
  if (!list.getBoundingClientRect) return;
  var guard = total + 2, box, kids, i, bottoms, cut, extra, had;
  while (guard--) {
    box = list.getBoundingClientRect();
    if (!box || !box.height) return;
    kids = list.children; bottoms = [];
    for (i = 0; i < kids.length; i++) bottoms.push(kids[i].getBoundingClientRect().bottom);
    cut = rowsThatFit(bottoms, box.bottom); extra = total - cut; had = !!moreEl(root);
    setMore(root, extra);
    if (cut === kids.length && (extra === 0 || had)) return;
    while (list.children.length > cut) list.removeChild(list.children[list.children.length - 1]);
  }
}

// full: every item (the #grocery view). Otherwise the first 8 that fully fit, then "+N more".
export function fillGrocery(root, g, now, full) {
  root.textContent = '';
  if (!full) { // the full list's heading is the view title, set with textContent by the caller
    var head = el('div', 'ghd');
    text(head, 'gti', g && g.title ? g.title : 'Groceries');
    text(head, 'ggo', '›');
    root.appendChild(head);
  }
  if (!g || !g.items.length) { text(root, 'gempty', 'No grocery list yet'); return; }
  var age = groceryAge(g.updated, now);
  if (age) text(root, 'gage' + (age.stale ? ' old' : ''), age.label);
  var list = el('div', 'gls'), items = g.items, n = full ? items.length : Math.min(GROC_VIS, items.length), i, it, row;
  for (i = 0; i < n; i++) {
    it = items[i]; row = el('div', 'gli' + (it.done ? ' done' : ''));
    text(row, 'gcb' + (it.done ? ' on' : ''), it.done ? '✓' : '');
    text(row, 'gt', it.text);
    list.appendChild(row);
  }
  root.appendChild(list);
  if (!full && items.length > n) text(root, 'gmore', '+' + (items.length - n) + ' more');
  if (!full) fitRows(list, root, items.length);
}
