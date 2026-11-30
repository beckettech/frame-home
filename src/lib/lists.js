import { DEMO } from './demo.js';
// Shared lists model (Groceries, To-do, ...): pure logic + localStorage persistence. No DOM.
import { store, save } from './util.js';
import config from '../config.js';
export var KEY = 'lists.v2';
export var AISLES = ['Produce', 'Dairy & Eggs', 'Meat & Seafood', 'Bakery', 'Pantry', 'Frozen', 'Snacks', 'Drinks', 'Household', 'Other'];
// Ordered rules, first match wins (specific phrases before generic words). Keywords match at a word start, so "tomato" matches "tomatoes".
var RULES = [
  ['Frozen', 'ice cream frozen popsicle gelato sorbet waffles fries tater'],
  ['Pantry', 'peanut butter almond butter nut butter tomato sauce tomato paste canned can of broth stock bouillon soy sauce hot sauce olive oil vegetable oil cooking oil vinegar pasta spaghetti penne noodle rice flour sugar salt pepper spice baking powder baking soda yeast cereal oat granola bean lentil chickpea honey syrup jam jelly ketchup mustard mayo salsa sauce seasoning chili flakes cumin paprika cinnamon vanilla cocoa chocolate chip coconut milk'],
  ['Dairy & Eggs', 'milk butter cheese parmesan cheddar mozzarella feta yogurt yoghurt cream egg sour cream cottage'],
  ['Meat & Seafood', 'chicken beef pork turkey bacon sausage ham steak ground salmon shrimp fish tuna cod lamb meatball hot dog'],
  ['Bakery', 'bread sourdough bagel tortilla bun roll croissant muffin pita naan baguette cake'],
  ['Produce', 'apple banana avocado lemon lime onion garlic potato tomato lettuce spinach kale carrot celery pepper cucumber broccoli cauliflower mushroom berry berries strawberr blueberr raspberr grape orange cilantro parsley basil mint ginger zucchini squash corn cabbage scallion herb fruit salad pear peach mango pineapple melon asparagus pea green bean sweet potato'],
  ['Snacks', 'chip cracker cookie pretzel popcorn nut almond granola bar candy snack'],
  ['Drinks', 'water soda juice coffee tea beer wine seltzer sparkling kombucha lemonade'],
  ['Household', 'paper towel toilet paper tissue soap detergent dish sponge trash bag foil wrap shampoo conditioner toothpaste toothbrush deodorant lotion cleaner bleach battery light bulb diaper wipe'],
];
var PATS = RULES.map(function (r) { return [r[0], splitKeys(r[1])]; });
function splitKeys(s) { // keywords are single words; multi-word phrases are written in the string, so match known phrases first
  var phrases = ['peanut butter', 'almond butter', 'nut butter', 'tomato sauce', 'tomato paste', 'can of', 'soy sauce', 'hot sauce', 'olive oil', 'vegetable oil', 'cooking oil', 'baking powder', 'baking soda', 'chili flakes', 'coconut milk', 'sour cream', 'ice cream', 'hot dog', 'paper towel', 'toilet paper', 'trash bag', 'light bulb', 'sweet potato', 'green bean', 'granola bar', 'chocolate chip'];
  var out = [], rest = ' ' + s + ' ';
  phrases.forEach(function (p) { if (rest.indexOf(' ' + p + ' ') >= 0) { out.push(p); rest = rest.replace(' ' + p + ' ', ' '); } });
  rest.trim().split(/\s+/).forEach(function (w) { if (w) out.push(w); });
  return out;
}
export function aisleFor(text) {
  var t = ' ' + String(text).toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ') + ' ';
  for (var i = 0; i < PATS.length; i++) for (var k = 0; k < PATS[i][1].length; k++) if (t.indexOf(' ' + PATS[i][1][k]) >= 0) return PATS[i][0];
  return 'Other';
}
var seq = 0;
function uid() { return Date.now().toString(36) + (seq++).toString(36) + Math.random().toString(36).slice(2, 5); }
// Grocery stores come from config.groceryStores ([{key,name,color,icon}]); an item's `st` is a store key, '' = any store.
export function stores() { return config.groceryStores || []; }
export function setStore(item, key) { if (!key || stores().some(function (x) { return x.key === key; })) { if (key) item.st = key; else delete item.st; } return item; }
export function nextStore(item) { var k = [''].concat(stores().map(function (x) { return x.key; })), i = k.indexOf(item.st || ''); return k[(i + 1) % k.length]; }
export function storeCounts(list) { var c = { '': 0, _none: 0 }; stores().forEach(function (x) { c[x.key] = 0; }); list.items.forEach(function (i) { if (i.d) return; c[''] += 1; if (!i.st) c._none += 1; if (i.st && c[i.st] != null) c[i.st] += 1; }); return c; }
export function blank() {
  return { active: 0, lists: [{ id: 'groceries', name: 'Groceries', kind: 'groceries', items: [] }, { id: 'todo', name: 'To-do', kind: 'todo', items: [] }], recent: {} };
}
export function load() { var s = store(KEY, null); if (!s || !s.lists) return blank(); dropTest(s); return s; }
// shortcut: v5 one-time cleanup of the '+ zztest' suggestion left by on-device testing (2026-10-19); harmless afterwards
function dropTest(s) {
  var hit = false; Object.keys(s.recent || {}).forEach(function (id) { var r = s.recent[id] || [], k = r.filter(function (x) { return x.k !== 'zztest'; }); if (k.length !== r.length) { s.recent[id] = k; hit = true; } });
  if (hit) persist(s);
}
export function persist(s) { save(KEY, s); }
export function groceriesList(s) {
  var l = s.lists.filter(function (x) { return x.kind === 'groceries'; })[0];
  if (!l) { l = { id: 'groceries', name: 'Groceries', kind: 'groceries', items: [] }; s.lists.unshift(l); if (s.active >= 0) s.active++; }
  return l;
}
function bump(s, list, text) {
  var r = s.recent[list.id] || (s.recent[list.id] = []), k = text.toLowerCase(), e = r.filter(function (x) { return x.k === k; })[0];
  if (e) { e.n++; e.ts = Date.now(); e.t = text; } else r.push({ k: k, t: text, n: 1, ts: Date.now() });
  if (r.length > 60) { r.sort(function (a, b) { return b.n - a.n || b.ts - a.ts; }); r.length = 40; }
}
// opts: { name } base ingredient name for de-duplication, { sample }
export function addItem(s, list, text, opts) {
  text = String(text || '').replace(/\s+/g, ' ').trim(); if (!text) return false;
  opts = opts || {};
  var nm = (opts.name || text).toLowerCase();
  if (list.items.some(function (i) { return !i.d && (i.n || i.t.toLowerCase()) === nm; })) return false;
  var it = { id: uid(), t: text, n: nm, d: false, ts: Date.now() };
  if (list.kind === 'groceries') { it.a = aisleFor(opts.name || text); if (opts.store && stores().some(function (x) { return x.key === opts.store; })) it.st = opts.store; }
  if (DEMO && opts.sample) it.s = 1; else bump(s, list, opts.name ? opts.name.replace(/^./, function (c) { return c.toUpperCase(); }) : text);
  list.items.push(it); return true;
}
export function addMany(s, list, entries) { // entries: [{text, name}] -> {added, dupes}
  var r = { added: 0, dupes: 0 };
  entries.forEach(function (e) { if (addItem(s, list, e.text, { name: e.name })) r.added++; else r.dupes++; });
  return r;
}
export function toggle(s, list, id) { var it = byId(list, id); if (it) { it.d = !it.d; if (it.d && !it.s) bump(s, list, it.t); } return it; }
function byId(list, id) { return list.items.filter(function (i) { return i.id === id; })[0]; }
export function remove(list, id) { var i = list.items.map(function (x) { return x.id; }).indexOf(id); return i < 0 ? null : list.items.splice(i, 1)[0]; }
export function restore(list, item) { list.items.push(item); }
export function clearDone(list) { var n = list.items.length; list.items = list.items.filter(function (i) { return !i.d; }); return n - list.items.length; }
export function suggestions(s, list, max) {
  var r = (s.recent[list.id] || []).slice().sort(function (a, b) { return b.n - a.n || b.ts - a.ts; }), out = [];
  r.forEach(function (e) { if (out.length < (max || 8) && !list.items.some(function (i) { return !i.d && (i.n || i.t.toLowerCase()) === e.k; })) out.push(e.t); });
  return out;
}
// store filter: '' = All (everything); a store key = only items tagged for that store; UNTAGGED = only items with no store. Aisle grouping still applies.
export var UNTAGGED = '_none';
export function sections(list, store) {
  var keep = function (i) { return !store || (store === UNTAGGED ? !i.st : i.st === store); };
  var open = list.items.filter(function (i) { return !i.d && keep(i); }), done = list.items.filter(function (i) { return i.d && keep(i); }), out = [];
  if (list.kind === 'groceries') AISLES.forEach(function (a) { var g = open.filter(function (i) { return (i.a || 'Other') === a; }); if (g.length) out.push({ title: a, items: g }); });
  else if (open.length) out.push({ title: '', items: open });
  if (done.length) out.push({ title: 'Done', items: done });
  return out;
}
// ---- clearly flagged sample items (user opts in; removable in one tap) ----
export function addSample(s) {
  var g = groceriesList(s), t = s.lists.filter(function (x) { return x.kind === 'todo'; })[0];
  ['Sample: flour tortillas', 'Sample: shredded cheese', 'Sample: chicken breasts', 'Sample: steak', 'Sample: spaghetti', 'Sample: ground beef', 'Sample: pulled pork', 'Sample: burger buns', 'Sample: avocados', 'Sample: salsa'].forEach(function (x) { addItem(s, g, x, { sample: true }); });
  if (t) addItem(s, t, 'Sample: Plan our weekend', { sample: true });
}
export function hasSamples(s) { return s.lists.some(function (l) { return l.items.some(function (i) { return i.s; }); }); }
export function removeSamples(s) { s.lists.forEach(function (l) { l.items = l.items.filter(function (i) { return !i.s; }); }); }
