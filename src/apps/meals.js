import { DEMO } from '../lib/demo.js';
import { clockNow } from '../lib/demo.js';
// Weekly dinner plan: 7 slots, pick a recipe (or a quick note), push the week's ingredients to Groceries.
import { h, DAYS, MONTHS, addDays, sameDay } from '../lib/util.js';
import * as R from '../lib/recipes.js';
import * as L from '../lib/lists.js';
import { syncData } from '../lib/data-bridge.js';
import { store, save } from '../lib/util.js';
import { ki } from '../v10/kubai.js';
// Sample dinners, rotated so index 0 (Tacodillas) lands on today's weekday.
var SAMPLE_PLAN = ['Sample: Tacodillas', 'Sample: Chicken bowl', 'Sample: Steak', 'Sample: Spaghetti', 'Sample: Tacos', 'Sample: Pulled pork', 'Sample: Burgers'];
function sampleFor(i, today) { return SAMPLE_PLAN[(i - today.getDay() + 7) % 7]; }
export default {
  id: 'meals', name: 'Meals', icon: '🍽️',
  mount: function (root, ctx) {
    var plan = R.loadPlan(), now = clockNow(), cursor = clockNow(), msg = '', picker = -1, preview = -1, sampleOn = DEMO && store('meals.sample', false);
    function isSample() { return DEMO && sampleOn && !slots().some(Boolean); }
    function slots() { return R.weekSlots(plan, cursor); }
    function look(id) { return R.findRecipe(id); }
    function set(i, v) { slots()[i] = v; R.savePlan(plan); picker = -1; render(); }
    function addGroceries() {
      var ents = R.weekEntries(slots(), look);
      if (!ents.length) { msg = 'No recipes planned this week yet'; render(); return; }
      var st = L.load(), r = L.addMany(st, L.groceriesList(st), ents); L.persist(st);
      msg = r.added + ' added to Groceries' + (r.dupes ? ', ' + r.dupes + ' already on the list' : ''); render();
    }
    function pickerEl() {
      var rs = R.getAll();
      return h('div', { class: 'picker', onclick: function (e) { if (e.target.className === 'picker') { picker = -1; render(); } } }, h('div', { class: 'glass picker-box' }, [
        h('h3', null, 'Dinner for ' + DAYS[picker]),
        rs.length ? h('div', { class: 'rgrid', style: 'grid-template-columns:repeat(2,1fr);margin:10px 0' }, rs.map(function (r) { return h('button', { class: 'btn pickbtn', onclick: function () { set(picker, { r: r.id }); } }, r.emoji + '  ' + r.title); }))
          : h('p', { class: 'muted', style: 'margin:12px 0' }, ['No recipes yet. ', h('a', { href: '#app/recipes', style: 'color:var(--acct)' }, 'Add one in Recipes'), ' (or just type a note below).']),
        h('div', { class: 'row' }, ['Leftovers', 'Eating out', 'Takeout'].map(function (n) { return h('button', { class: 'btn', onclick: function () { set(picker, { n: n }); } }, n); })),
        h('div', { class: 'row' }, [(function () { var i = h('input', { class: 'txt', placeholder: 'Or type a note…' }); i.addEventListener('keydown', function (e) { if (e.keyCode === 13 && i.value.trim()) set(picker, { n: i.value.trim() }); }); return i; })()]),
        h('div', { class: 'row' }, [h('button', { class: 'btn', onclick: function () { set(picker, null); } }, 'Clear this day'), h('div', { style: 'flex:1' }), h('button', { class: 'btn', onclick: function () { picker = -1; render(); } }, 'Close')]),
      ]));
    }
    function render() {
      root.innerHTML = '';
      var start = addDays(cursor, -cursor.getDay()), sl = slots();
      var offWeek = !sameDay(start, addDays(clockNow(), -clockNow().getDay()));
      root.appendChild(h('div', { class: 'toolbar' }, [h('h2', { class: 'mh' }, MONTHS[start.getMonth()] + ' ' + start.getDate() + ' – dinners'), h('span', { class: 'muted', style: 'margin-right:8px' }, msg),
        offWeek ? h('button', { class: 'btn', onclick: function () { cursor = clockNow(); msg = ''; render(); } }, 'This week') : null,
        h('button', { class: 'btn primary', onclick: addGroceries }, [h('span', { class: 'btnk', html: ki('shopping-cart', 18) }), ' Add to Groceries'])]));
      root.appendChild(h('button', { type: 'button', class: 'mailnav-btn prev', 'aria-label': 'Previous week', onclick: function () { cursor = addDays(cursor, -7); msg = ''; render(); } }, '‹'));
      root.appendChild(h('button', { type: 'button', class: 'mailnav-btn next', 'aria-label': 'Next week', onclick: function () { cursor = addDays(cursor, 7); msg = ''; render(); } }, '›'));
      if (isSample()) root.appendChild(h('div', { class: 'sample-banner' }, ['SAMPLE MEAL PLAN – NOT YOUR PLAN ', h('button', { class: 'btn', style: 'padding:2px 12px;margin-left:12px;font-size:13px', onclick: function () { sampleOn = false; save('meals.sample', false); render(); } }, 'Hide')]));
      root.appendChild(h('div', { class: 'mgrid' }, sl.map(function (s, i) {
        if (isSample()) s = { n: sampleFor(i, now), sample: true };
        var d = addDays(start, i), r = s && s.r && look(s.r), body;
        if (s && s.r && !r) body = [h('div', { class: 'e muted' }, '❔'), h('div', { class: 'muted' }, 'Recipe removed')];
        else if (r) body = [h('div', { class: 'e' }, r.emoji), h('div', null, r.title)];
        else if (s && s.n) body = [h('div', { class: 'e', html: ki('utensils', 36) }), h('div', null, s.n)];
        else body = [h('div', { class: 'e muted' }, '＋'), h('div', { class: 'muted' }, 'Tap to plan')];
        return h('div', { class: 'glass mday' + (sameDay(d, now) ? ' today' : '') }, [h('div', { class: 'dn' }, DAYS[i]), h('div', { class: 'num' }, d.getDate()), h('div', { class: 'mmeal', onclick: function () { if (DEMO && s && s.sample) preview = i; else picker = i; render(); } }, body),
          r ? h('button', { class: 'btn', style: 'margin:10px 0 0;font-size:14px', onclick: function () { location.hash = '#app/recipes/cook/' + r.id + '/0'; } }, 'Cook') : null]);
      })));
      root.appendChild(h('p', { class: 'muted', style: 'margin-top:14px' }, R.getAll().length ? 'Tap a day to choose a recipe. Nothing is planned until you do.' : 'Nothing planned yet. Tap a day to plan dinner, or add your first recipe in Recipes. You can also plan “Leftovers”, “Eating out” or any note.'));
      if (DEMO && !R.getAll().length && !isSample() && !slots().some(Boolean)) root.appendChild(h('button', { class: 'btn', style: 'margin:10px 0 0', onclick: function () { sampleOn = true; save('meals.sample', true); render(); } }, 'Show sample meal plan (labeled, for a preview only)'));
      if (DEMO && preview >= 0) root.appendChild(h('div', { class: 'picker', onclick: function (e) { if (e.target.className === 'picker') { preview = -1; render(); } } }, h('div', { class: 'glass picker-box' }, [
        h('div', { class: 'sample-banner' }, 'SAMPLE MEAL PLAN – NOT YOUR PLAN'), h('h3', null, DAYS[preview] + ': ' + sampleFor(preview, now).replace('Sample: ', '')),
        h('p', { class: 'muted', style: 'margin:12px 0' }, 'This sample plan is a preview only. Your real plan will replace it. Hide the sample plan, then tap a day to plan your own dinner.'),
        h('div', { class: 'row' }, [h('button', { class: 'btn', onclick: function () { sampleOn = false; save('meals.sample', false); preview = -1; render(); } }, 'Hide sample plan'), h('div', { style: 'flex:1' }), h('button', { class: 'btn primary', onclick: function () { preview = -1; render(); } }, 'Close')])])));
      if (picker >= 0) root.appendChild(pickerEl());
    }
    render(); syncData('recipes').then(function () { if (picker < 0) render(); });
  },
};
