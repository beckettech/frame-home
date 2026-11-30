import { DEMO } from './demo.js';
// Recipes + meal plan model. Pure logic + localStorage; no DOM.
// Recipe: { id, title, emoji, serves, ingredients: [[qty, unit, name]], steps: [string], src?: 'import', sample?: true }
import { store, save, addDays } from './util.js';
import { cacheGet } from './offline.js';
export var KEY = 'recipes.v2', PLAN_KEY = 'mealplan.v2', SAMPLE_KEY = 'recipes.sample';
var UNITS = { cup: 'cup', cups: 'cups', tbsp: 'tbsp', tablespoon: 'tbsp', tablespoons: 'tbsp', tsp: 'tsp', teaspoon: 'tsp', teaspoons: 'tsp', g: 'g', kg: 'kg', oz: 'oz', lb: 'lb', lbs: 'lb', ml: 'ml', l: 'l', clove: 'clove', cloves: 'cloves', can: 'can', cans: 'cans', pinch: 'pinch', slice: 'slice', slices: 'slices', bunch: 'bunch', stick: 'stick', sticks: 'sticks', pkg: 'pkg', package: 'pkg' };
var VULG = { '½': 0.5, '¼': 0.25, '¾': 0.75, '⅓': 1 / 3, '⅔': 2 / 3, '⅛': 0.125 };
export function parseIngredient(line) {
  var s = String(line).replace(/\s+/g, ' ').trim(); if (!s) return null;
  var m = /^(\d+ \d+\/\d+|\d+\/\d+|\d*\.\d+|\d+)?\s?([½¼¾⅓⅔⅛])?\s*/.exec(s), q = 0, rest = s;
  if ((m[1] || m[2]) && m[0]) {
    if (m[1]) { var p = m[1].split(' '); p.forEach(function (x) { if (x.indexOf('/') > 0) { var f = x.split('/'); q += +f[0] / +f[1]; } else q += +x; }); }
    if (m[2]) q += VULG[m[2]];
    rest = s.slice(m[0].length);
  }
  var w = rest.split(' '), first = (w[0] || '').toLowerCase().replace(/\.$/, ''), unit = '';
  if (q && UNITS[first] && w.length > 1) { unit = UNITS[first]; w.shift(); }
  var name = w.join(' ').replace(/^of /i, '').trim();
  if (!name) return null;
  return [Math.round(q * 1000) / 1000, unit, name];
}
export function fmtQty(q) {
  if (!q) return '';
  var w = Math.floor(q), f = q - w, fr = [[0.125, '⅛'], [0.25, '¼'], [0.333, '⅓'], [0.5, '½'], [0.667, '⅔'], [0.75, '¾']], best = null;
  fr.forEach(function (x) { if (Math.abs(f - x[0]) < 0.04) best = x[1]; });
  if (f < 0.04) return String(w);
  if (best) return (w ? w : '') + best;
  return (Math.round(q * 10) / 10).toString();
}
export function formatIngredient(g, factor) { var q = fmtQty((g[0] || 0) * (factor || 1)); return (q ? q + ' ' : '') + (g[1] ? g[1] + ' ' : '') + g[2]; }
var seq = 0; function uid() { return 'r' + Date.now().toString(36) + (seq++).toString(36); }
// Accepts hand-written / script-generated JSON. Ingredients: "2 cups flour" | [2,"cups","flour"] | {qty,unit,name}. Steps: strings.
export function normalizeRecipe(o, src) {
  if (!o || typeof o !== 'object' || !String(o.title || o.name || '').trim()) return null;
  var ing = (o.ingredients || []).map(function (g) {
    if (typeof g === 'string') return parseIngredient(g);
    if (Array.isArray(g)) return g.length >= 3 && g[2] ? [+g[0] || 0, String(g[1] || ''), String(g[2])] : null;
    if (g && g.name) return [+(g.qty != null ? g.qty : g.quantity) || 0, String(g.unit || ''), String(g.name)];
    return null;
  }).filter(Boolean);
  var steps = (o.steps || o.instructions || []).map(function (x) { return String(typeof x === 'object' && x ? (x.text || '') : x).trim(); }).filter(Boolean);
  var r = { id: String(o.id || (src === 'import' ? 'imp-' + String(o.title || o.name).toLowerCase().replace(/[^a-z0-9]+/g, '-') : uid())), title: String(o.title || o.name).trim(), emoji: o.emoji || '🍽️', serves: Math.max(1, Math.round(+o.serves || +o.servings || 2)), ingredients: ing, steps: steps };
  if (src) r.src = src;
  return r;
}
export function parseImport(json) {
  var arr = Array.isArray(json) ? json : json && Array.isArray(json.recipes) ? json.recipes : [];
  var seen = {}; return arr.map(function (o) { return normalizeRecipe(o, 'import'); }).filter(function (r) { if (!r || seen[r.id]) return false; return (seen[r.id] = 1); });
}
export function loadLocal() { return store(KEY, []); }
export function saveLocal(list) { save(KEY, list); }
export function loadImported() { var e = cacheGet('data.recipes'); return e && e.d ? parseImport(e.d) : []; }
export function sampleRecipes() {
  return [
    { id: 'sample-tacodillas', sample: true, emoji: '🌮', title: 'Sample: Tacodillas', serves: 2, ingredients: [[4, '', 'flour tortillas'], [1.5, 'cups', 'shredded cheese'], [1, 'lb', 'cooked chicken, shredded'], [1, 'tbsp', 'taco seasoning'], [1, '', 'avocado']], steps: ['Toss the chicken with the taco seasoning.', 'Fill half of each tortilla with cheese and chicken; fold over.', 'Toast in a hot pan {{3 min}} per side until crisp.', 'Slice and serve with avocado.'] },
    { id: 'sample-chicken-bowl', sample: true, emoji: '🍗', title: 'Sample: Chicken bowl', serves: 2, ingredients: [[2, '', 'chicken breasts'], [1, 'cup', 'rice'], [1, 'cup', 'black beans'], [1, '', 'avocado'], [0.5, 'cup', 'salsa']], steps: ['Cook the rice {{15 min}}.', 'Sear the seasoned chicken {{6 min}} per side, then slice.', 'Warm the beans.', 'Build bowls with rice, beans, chicken, avocado and salsa.'] },
  ];
}
export function getAll() { // local first, then imported; samples only when there is nothing real and the user opted in
  var real = loadLocal().concat(loadImported());
  if (DEMO && !real.length && store(SAMPLE_KEY, false)) return sampleRecipes();
  return real;
}
export function findRecipe(id) { return getAll().filter(function (r) { return r.id === id; })[0] || null; }
export function entriesFor(r, factor) { return r.ingredients.map(function (g) { return { text: formatIngredient(g, factor), name: g[2] }; }); }
// ---- meal plan: { weekKey: [slot x 7] }, slot = null | {r: recipeId} | {n: 'free text'} ----
export function weekKey(d) { var s = addDays(d, -d.getDay()); return s.getFullYear() + '-' + (s.getMonth() + 1) + '-' + s.getDate(); }
export function loadPlan() { return store(PLAN_KEY, {}); }
export function savePlan(p) { save(PLAN_KEY, p); }
export function weekSlots(plan, d) { var k = weekKey(d); return plan[k] || (plan[k] = [null, null, null, null, null, null, null]); }
// Combine ingredients across the week's recipes: same name+unit are summed. -> [{text,name}]
export function weekEntries(slots, lookup) {
  var tot = {}, order = [];
  slots.forEach(function (sl) {
    var r = sl && sl.r && lookup(sl.r); if (!r) return;
    r.ingredients.forEach(function (g) {
      var k = g[2].toLowerCase() + '|' + g[1]; if (!tot[k]) { tot[k] = [0, g[1], g[2]]; order.push(k); } tot[k][0] += g[0] || 0;
    });
  });
  return order.map(function (k) { var g = tot[k]; return { text: formatIngredient(g, 1), name: g[2] }; });
}
