import { DEMO } from '../lib/demo.js';
// Shared lists: Groceries (auto-sorted by aisle) and To-do. Big touch targets, swipe-left-to-delete, recent-item suggestions.
import { h } from '../lib/util.js';
import { enqueue } from '../lib/offline.js';
import * as L from '../lib/lists.js';
// Store badges are inlined into the bundle (no network/file fetch, so they can't render blank after a hard reload).
var INLINE = {}, INL = {};
try { INLINE = import.meta.glob('../../public/img/stores/*.svg', { query: '?raw', import: 'default', eager: true }); } catch (e) {} // (glob only exists inside the Vite build; plain Node tests skip it)
Object.keys(INLINE).forEach(function (k) { INL[k.split('/').pop()] = INLINE[k]; });
var ICON = function (st) {
  if (!st || !st.icon) return null;
  var svg = INL[String(st.icon).split('/').pop()];
  return svg ? h('span', { class: 'sti', role: 'img', 'aria-label': st.name, html: svg }) : h('img', { class: 'sti', src: st.icon, alt: st.name });
};
function up(el, attr) { for (var i = 0; el && i < 4; i++, el = el.parentNode) if (el.getAttribute && el.getAttribute(attr)) return true; return false; }
export { KEY } from '../lib/lists.js';
var SWIPE_DELETE_PX = 140;
export default {
  id: 'checklist', name: 'Lists', icon: '✅',
  mount: function (root) {
    var s = L.load(), filter = '', undo = null, body, side, bar, chips, banner;
    function cur() { return s.lists[s.active] || s.lists[0]; }
    function commit() { L.persist(s); enqueue({ op: 'edit' }); paint(); }
    function storeOf(k) { return L.stores().filter(function (x) { return x.key === k; })[0]; }
    function swipeRow(list, it) {
      var fg = h('div', { class: 'swipe-fg item' + (it.d ? ' done' : '') }, [h('div', { class: 'check' }, it.d ? '✓' : ''), h('div', { class: 't' }, it.t), list.kind === 'groceries' && L.stores().length ? h('div', { class: 'stg' + (it.st ? ' on' : ''), 'data-st': '1', title: 'Tap to change store' }, it.st ? ICON(storeOf(it.st)) : '＋') : null, h('div', { class: 'x', 'data-x': '1' }, '✕')]);
      var row = h('div', { class: 'swipe' }, [h('div', { class: 'swipe-bg' }, 'Delete'), fg]), sx = 0, sy = 0, dx = 0, mode = '', down = false, downT = null;
      function end(e) {
        if (!down) return; down = false; fg.style.transition = 'transform .18s'; 
        if (mode === 'swipe' && dx < -SWIPE_DELETE_PX) { fg.style.transform = 'translateX(-1300px)'; setTimeout(function () { del(list, it); }, 160); }
        else { fg.style.transform = ''; row.className = 'swipe'; if (mode === '' && e.type === 'pointerup') { if (up(downT, 'data-x')) del(list, it); else if (up(downT, 'data-st')) { L.setStore(it, L.nextStore(it)); commit(); } else { L.toggle(s, list, it.id); commit(); } } }
      }
      fg.addEventListener('pointerdown', function (e) { down = true; downT = e.target; mode = ''; sx = e.clientX; sy = e.clientY; dx = 0; fg.style.transition = 'none'; try { fg.setPointerCapture(e.pointerId); } catch (x) {} });
      fg.addEventListener('pointermove', function (e) {
        if (!down) return; dx = e.clientX - sx; var dy = e.clientY - sy;
        if (mode === '' && Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy)) mode = 'swipe';
        else if (mode === '' && Math.abs(dy) > 12) mode = 'scroll';
        if (mode === 'swipe') { fg.style.transform = 'translateX(' + Math.min(0, dx) + 'px)'; row.className = 'swipe moving' + (dx < -SWIPE_DELETE_PX ? ' armed' : ''); }
      });
      fg.addEventListener('pointerup', end); fg.addEventListener('pointercancel', end);
      return row;
    }
    function del(list, it) { undo = { list: list, item: L.remove(list, it.id) }; commit(); }
    function paint() {
      var list = cur(), open = list.items.filter(function (i) { return !i.d; }).length;
      side.innerHTML = '';
      s.lists.forEach(function (l, i) { side.appendChild(h('div', { class: 'li' + (i === s.active ? ' on' : ''), onclick: function () { s.active = i; L.persist(s); paint(); } }, l.name + '   ' + l.items.filter(function (x) { return !x.d; }).length)); });
      var nl = h('input', { class: 'txt', placeholder: '+ New list' });
      nl.addEventListener('keydown', function (e) { if (e.keyCode === 13 && nl.value.trim()) { s.lists.push({ id: 'l' + Date.now().toString(36), name: nl.value.trim(), kind: 'todo', items: [] }); s.active = s.lists.length - 1; commit(); } });
      side.appendChild(h('div', { class: 'row' }, nl));
      bar.innerHTML = '';
      bar.appendChild(h('h2', null, list.name)); bar.appendChild(h('span', { class: 'muted', style: 'margin-right:6px' }, open + ' left'));
      if (undo) bar.appendChild(h('button', { class: 'btn', onclick: function () { L.restore(undo.list, undo.item); undo = null; commit(); } }, '↩ Undo delete'));
      if (list.items.some(function (i) { return i.d; })) bar.appendChild(h('button', { class: 'btn', onclick: function () { L.clearDone(list); commit(); } }, 'Clear done'));
      if (list.kind !== 'groceries' || !L.stores().length) filter = '';
      banner.innerHTML = '';
      if (list.kind === 'groceries' && L.stores().length) {
        var cnt = L.storeCounts(list), row = h('div', { class: 'storetabs' }, [h('button', { class: 'stab' + (filter ? '' : ' on'), onclick: function () { filter = ''; paint(); } }, 'All ' + cnt[''])]);
        L.stores().forEach(function (st) { row.appendChild(h('button', { class: 'stab' + (filter === st.key ? ' on' : ''), style: filter === st.key ? 'background:' + st.color + ';border-color:' + st.color : '', onclick: function () { filter = filter === st.key ? '' : st.key; paint(); } }, [ICON(st), st.name + ' ' + cnt[st.key]])); });
        if (cnt._none) row.appendChild(h('button', { class: 'stab' + (filter === L.UNTAGGED ? ' on' : ''), onclick: function () { filter = filter === L.UNTAGGED ? '' : L.UNTAGGED; paint(); } }, 'Untagged ' + cnt._none));
        banner.appendChild(row);
      }
      if (DEMO && L.hasSamples(s)) banner.appendChild(h('div', { class: 'sample-banner' }, ['SAMPLE ITEMS – NOT YOUR LISTS ', h('button', { class: 'btn', style: 'padding:2px 12px;margin-left:12px;font-size:13px', onclick: function () { L.removeSamples(s); commit(); } }, 'Remove samples')]));
      body.innerHTML = '';
      var secs = L.sections(list, filter);
      if (!secs.length) {
        body.appendChild(h('div', { class: 'muted empty-note' }, [list.kind === 'groceries' ? (filter === L.UNTAGGED ? 'Every item has a store. Nothing untagged.' : filter ? 'Nothing for ' + storeOf(filter).name + ' yet. New items you add here are tagged for it.' : 'Add your first grocery. Items you add below sort by aisle automatically, and you can tag a store (Publix, Target, Sprouts).') : 'Nothing to do yet. Add your first to-do below.', h('br'),
          DEMO && !L.hasSamples(s) && s.lists.every(function (l) { return !l.items.length; }) ? h('button', { class: 'btn', style: 'margin:14px 0 0', onclick: function () { L.addSample(s); commit(); } }, 'Add sample items (labeled, removable)') : null]));
      }
      secs.forEach(function (sec) {
        if (sec.title) body.appendChild(h('div', { class: 'aisle' }, sec.title));
        sec.items.forEach(function (it) { body.appendChild(swipeRow(list, it)); });
      });
      chips.innerHTML = '';
      L.suggestions(s, list, 8).forEach(function (t) { chips.appendChild(h('button', { class: 'sugg', onclick: function () { L.addItem(s, list, t, { store: filter }); commit(); } }, '+ ' + t)); });
    }
    var input = h('input', { class: 'txt', placeholder: 'Add item…' });
    function add() { var l = cur(); if (L.addItem(s, l, input.value, { store: filter })) { input.value = ''; commit(); } else input.value = ''; }
    input.addEventListener('keydown', function (e) { if (e.keyCode === 13) add(); });
    side = h('div', { class: 'glass list-col' }); bar = h('div', { class: 'toolbar' }); body = h('div', { class: 'list-body' }); chips = h('div', { class: 'sugg-row' }); banner = h('div');
    root.appendChild(h('div', { class: 'cols' }, [side, h('div', { class: 'glass main-col' }, [banner, bar, body, chips, h('div', { class: 'row' }, [input, h('button', { class: 'btn primary', style: 'padding:14px 26px;font-size:20px', onclick: add }, 'Add')])])]));
    paint();
  },
};
