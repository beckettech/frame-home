import { DEMO } from '../lib/demo.js';
// Recipes: list / view / edit (touch-friendly, minimal inputs) / cook mode. Local recipes + read-only imported feed (data/recipes.json).
import { h, store, save } from '../lib/util.js';
import * as R from '../lib/recipes.js';
import * as L from '../lib/lists.js';
import { syncData } from '../lib/data-bridge.js';
import { onRetry } from '../lib/offline.js';
import { ki } from '../v10/kubai.js';
export var getRecipes = R.getAll;
var EMOJI = ['🍝', '🥗', '🍲', '🍕', '🌮', '🍗', '🥘', '🍜', '🥞', '🍪', '🥪', '🍽️'];
var timers = {};
function beep() { /* muted: Alex 2026-11-19, keyboard clicks only */ }
export function addToGroceries(r, factor) { var st = L.load(), res = L.addMany(st, L.groceriesList(st), R.entriesFor(r, factor)); L.persist(st); return res.added + ' added to Groceries' + (res.dupes ? ', ' + res.dupes + ' already on the list' : ''); }
export default {
  id: 'recipes', name: 'Recipes', icon: 'frying-pan',
  mount: function (root, ctx) {
    var view = { mode: 'list', r: null, step: 0, serves: 0, draft: null }, msg = '', tick, deep = (ctx && ctx.args) || [];
    if (deep[0] === 'cook') { var r0 = R.findRecipe(deep[1]); if (r0) view = { mode: 'cook', r: r0, step: +deep[2] || 0, serves: r0.serves }; }
    function go(v) { view = v; render(); }
    function bar(title, extra) { return h('div', { class: 'toolbar' }, [h('h2', null, title), h('span', { class: 'muted', style: 'margin-right:8px' }, msg)].concat(extra || [])); }
    function listView() {
      var rs = R.getAll(), samples = DEMO && rs.length && rs[0].sample, hasImp = rs.some(function (r) { return r.src === 'import'; });
      root.appendChild(bar('Recipes', [h('button', { class: 'btn primary', onclick: function () { go({ mode: 'edit', draft: { title: '', emoji: '🍽️', serves: 2, ing: '', steps: '' } }); } }, '＋ New recipe')]));
      if (DEMO && samples) root.appendChild(h('div', { class: 'sample-banner' }, ['SAMPLE RECIPES – NOT YOURS ', h('button', { class: 'btn', style: 'padding:2px 12px;margin-left:12px;font-size:13px', onclick: function () { save(R.SAMPLE_KEY, false); render(); } }, 'Hide')]));
      if (!rs.length) {
        root.appendChild(h('div', { class: 'glass cal-empty' }, [h('div', { class: 'empty-ic', html: ki('frying-pan', 56) }), h('h2', null, 'Your recipe box is ready'),
          h('p', null, 'No recipes yet. Tap “New recipe” to add your first family favorite.')].concat(DEMO ? [h('button', { class: 'btn', style: 'margin:14px 0 0', onclick: function () { save(R.SAMPLE_KEY, true); render(); } }, 'Show sample recipes (labeled, for a preview only)')] : [])));
        return;
      }
      root.appendChild(h('div', { class: 'rgrid' }, rs.map(function (r) {
        return h('div', { class: 'glass rcard', onclick: function () { go({ mode: 'view', r: r, serves: r.serves }); } }, [h('div', { class: 'emoji' }, r.emoji), h('h3', null, r.title), h('p', null, r.steps.length + ' steps · serves ' + r.serves + (r.src === 'import' ? ' · imported' : ''))]);
      })));
      void hasImp;
    }
    function viewView() {
      var r = view.r, factor = view.serves / r.serves, ro = (DEMO && r.sample) || r.src === 'import';
      root.appendChild(bar(r.emoji + ' ' + r.title, [h('button', { class: 'btn', onclick: function () { go({ mode: 'list' }); } }, '‹ All recipes'),
        ro ? null : h('button', { class: 'btn', onclick: function () { go({ mode: 'edit', r: r, draft: { title: r.title, emoji: r.emoji, serves: r.serves, ing: r.ingredients.map(function (g) { return R.formatIngredient(g); }).join('\n'), steps: r.steps.join('\n') } }); } }, 'Edit'),
        h('button', { class: 'btn primary', onclick: function () { go({ mode: 'cook', r: r, step: 0, serves: view.serves }); } }, '▶ Cook')]));
      root.appendChild(h('div', { class: 'cols', style: 'height:calc(100% - 60px)' }, [
        h('div', { class: 'glass list-col', style: 'width:360px' }, [h('div', { class: 'row', style: 'margin:0 0 8px' }, [h('b', { style: 'flex:1' }, 'Serves ' + view.serves), h('button', { class: 'btn', onclick: function () { if (view.serves > 1) { view.serves--; render(); } } }, '−'), h('button', { class: 'btn', onclick: function () { view.serves++; render(); } }, '+')]),
          h('ul', null, r.ingredients.map(function (g) { return h('li', { style: 'list-style:none;font-size:19px;padding:7px 0;border-bottom:1px solid var(--line)' }, R.formatIngredient(g, factor)); })),
          h('button', { class: 'btn', style: 'margin:14px 0 0;width:100%', onclick: function () { msg = addToGroceries(r, factor); render(); } }, [h('span', { class: 'btnk', html: ki('shopping-cart', 18) }), ' Add to Groceries']), h('div', { class: 'muted', style: 'margin-top:8px;font-size:14px' }, msg)]),
        h('div', { class: 'glass main-col', style: 'overflow:auto' }, r.steps.map(function (t, i) { return h('div', { style: 'font-size:21px;line-height:1.4;padding:10px 0;border-bottom:1px solid var(--line)' }, [h('b', { style: 'color:var(--acct);margin-right:10px' }, (i + 1) + '.'), t.replace(/\{\{(\d+) ?(min|sec)\}\}/g, '$1 $2')]); })),
      ]));
    }
    function editView() {
      var d = view.draft, title = h('input', { class: 'txt', placeholder: 'Recipe name', value: d.title }),
        ing = h('textarea', { class: 'txt area', placeholder: 'One per line, e.g.\n2 cups flour\n3 eggs' }), steps = h('textarea', { class: 'txt area', placeholder: 'One step per line. Write {{10 min}} to get a timer.' }), sv = h('b', null, String(d.serves));
      ing.value = d.ing; steps.value = d.steps;
      function grab() { d.title = title.value; d.ing = ing.value; d.steps = steps.value; }
      root.appendChild(bar(view.r ? 'Edit recipe' : 'New recipe', [h('button', { class: 'btn', onclick: function () { go(view.r ? { mode: 'view', r: view.r, serves: view.r.serves } : { mode: 'list' }); } }, 'Cancel'),
        view.r ? h('button', { class: 'btn', style: 'color:#b3261e', onclick: function () { if (!window.__delArmed) { window.__delArmed = 1; msg = 'Tap Delete again to confirm'; setTimeout(function () { window.__delArmed = 0; }, 4000); render(); return; } window.__delArmed = 0; R.saveLocal(R.loadLocal().filter(function (x) { return x.id !== view.r.id; })); msg = ''; go({ mode: 'list' }); } }, 'Delete') : null,
        h('button', { class: 'btn primary', onclick: function () {
          grab(); if (!d.title.trim()) { msg = 'Give it a name first'; render(); go(Object.assign({}, view)); return; }
          var rec = R.normalizeRecipe({ id: view.r && view.r.id, title: d.title, emoji: d.emoji, serves: d.serves, ingredients: d.ing.split('\n'), steps: d.steps.split('\n') });
          var all = R.loadLocal(), i = all.map(function (x) { return x.id; }).indexOf(rec.id); if (i >= 0) all[i] = rec; else all.push(rec); R.saveLocal(all); msg = ''; go({ mode: 'view', r: rec, serves: rec.serves });
        } }, 'Save')]));
      root.appendChild(h('div', { class: 'glass main-col edit', style: 'overflow:auto;height:calc(100% - 60px)' }, [
        h('div', { class: 'row', style: 'margin:0 0 12px' }, [title, h('div', { class: 'row', style: 'margin:0 0 0 14px' }, [h('span', { style: 'margin-right:8px' }, 'Serves'), h('button', { class: 'btn', onclick: function () { if (d.serves > 1) { d.serves--; sv.textContent = d.serves; } } }, '−'), sv, h('button', { class: 'btn', onclick: function () { d.serves++; sv.textContent = d.serves; } }, '+')])]),
        h('div', { class: 'sugg-row' }, EMOJI.map(function (e) { return h('button', { class: 'sugg', style: d.emoji === e ? 'outline:3px solid var(--accent)' : '', onclick: function () { grab(); d.emoji = e; go(view); } }, e); })),
        h('div', { class: 'edit-cols' }, [h('div', null, [h('h4', { class: 'aisle' }, 'Ingredients'), ing]), h('div', null, [h('h4', { class: 'aisle' }, 'Steps'), steps])]),
      ]));
    }
    function cookView() {
      var r = view.r, factor = view.serves / r.serves, text = r.steps[view.step] || '', stepEl = h('div', { class: 'steptext' }), timerRow = h('div');
      stepEl.textContent = text.replace(/\{\{(\d+) ?(min|sec)\}\}/g, '$1 $2');
      (text.match(/\{\{\d+ ?(min|sec)\}\}/g) || []).forEach(function (m, i) {
        var n = parseInt(m.replace(/\D/g, ''), 10), secs = m.indexOf('min') > -1 ? n * 60 : n, key = r.id + view.step + '_' + i, t = timers[key];
        var running = !!t, done = t && t.left <= 0, clock = t && !done ? (Math.floor(t.left / 60) + ':' + ('0' + (t.left % 60)).slice(-2)) : '';
        var lab = done ? ' Done!' : (running ? ' ' + clock : ' Start ' + n + ' ' + (m.indexOf('min') > -1 ? 'min' : 'sec') + ' timer');
        timerRow.appendChild(h('button', { class: 'timer' + (t ? (t.left <= 0 ? ' ding' : ' run') : ''), onclick: function () { if (timers[key]) delete timers[key]; else timers[key] = { left: secs }; render(); } }, [h('span', { class: 'btnk', html: ki(done ? 'circle-alert' : 'timer', 16) }), lab]));
      });
      root.appendChild(h('div', { class: 'cook' }, [
        h('div', { class: 'glass side' }, [h('div', { class: 'toolbar' }, [h('h2', { style: 'font-size:24px' }, r.emoji + ' ' + r.title)]),
          h('div', { class: 'row scale' }, [h('span', { style: 'font-size:18px;flex:1' }, 'Serves ' + view.serves), h('button', { class: 'btn', onclick: function () { if (view.serves > 1) { view.serves--; render(); } } }, '−'), h('button', { class: 'btn', onclick: function () { view.serves++; render(); } }, '+')]),
          h('ul', { style: 'margin-top:12px' }, r.ingredients.map(function (g) { return h('li', null, R.formatIngredient(g, factor)); })),
          h('button', { class: 'btn', style: 'margin:14px 0 0;width:100%', onclick: function () { msg = addToGroceries(r, factor); render(); } }, [h('span', { class: 'btnk', html: ki('shopping-cart', 18) }), ' Add to Groceries']), h('div', { class: 'muted', style: 'margin-top:8px;font-size:14px' }, msg)]),
        h('div', { class: 'glass stage' }, [h('div', { class: 'stepno' }, 'Step ' + (view.step + 1) + ' of ' + Math.max(1, r.steps.length)), stepEl, timerRow,
          h('div', { class: 'row' }, [h('button', { class: 'btn', onclick: function () { go({ mode: 'view', r: r, serves: view.serves }); } }, '✕ Exit'), h('div', { style: 'flex:1' }),
            h('button', { class: 'btn', style: 'font-size:24px;padding:16px 32px', onclick: function () { if (view.step > 0) { view.step--; render(); } } }, '‹ Back'),
            h('button', { class: 'btn primary', style: 'font-size:24px;padding:16px 32px', onclick: function () { if (view.step < r.steps.length - 1) { view.step++; render(); } } }, 'Next ›')])]),
      ]));
    }
    function render() { root.innerHTML = ''; ({ list: listView, view: viewView, edit: editView, cook: cookView })[view.mode](); }
    tick = setInterval(function () { var any = false; Object.keys(timers).forEach(function (k) { if (timers[k].left > 0) { timers[k].left--; any = true; if (timers[k].left === 0) beep(); } }); if (any && view.mode === 'cook') render(); }, 1000);
    function refresh() { syncData('recipes').then(function () { if (view.mode === 'list') render(); }); }
    render(); refresh(); var offR = onRetry(refresh), t2 = setInterval(refresh, 5 * 60e3);
    return function () { clearInterval(tick); clearInterval(t2); offR(); };
  },
};
