process.env.VITE_DEMO = '1'; // sample logic runs against the demo flag
import assert from 'node:assert';
globalThis.window = globalThis; const ls = {}; globalThis.localStorage = { getItem: k => ls[k] ?? null, setItem: (k, v) => { ls[k] = v; }, key: () => null, length: 0 };
const R = await import('../src/lib/recipes.js');
const P = R.parseIngredient;
assert.deepEqual(P('2 cups flour'), [2, 'cups', 'flour']); assert.deepEqual(P('1 1/2 tbsp olive oil'), [1.5, 'tbsp', 'olive oil']);
assert.deepEqual(P('½ tsp salt'), [0.5, 'tsp', 'salt']); assert.deepEqual(P('1½ cups milk'), [1.5, 'cups', 'milk']);
assert.deepEqual(P('3 eggs'), [3, '', 'eggs']); assert.deepEqual(P('salt to taste'), [0, '', 'salt to taste']); assert.deepEqual(P('200 g spaghetti'), [200, 'g', 'spaghetti']);
assert.deepEqual(P('4 cloves of garlic'), [4, 'cloves', 'garlic']); assert.deepEqual(P('2 tablespoons sugar'), [2, 'tbsp', 'sugar']); assert.equal(P('   '), null);
assert.equal(R.formatIngredient([1.5, 'tbsp', 'olive oil']), '1½ tbsp olive oil'); assert.equal(R.formatIngredient([2, 'cups', 'flour'], 2), '4 cups flour');
// import normalization: strings, arrays, objects mixed; bad entries dropped; stable ids; dedupe
const imp = R.parseImport({ recipes: [{ title: 'Chili', servings: 6, ingredients: ['2 lb ground beef', [1, 'can', 'beans'], { qty: 2, unit: 'tbsp', name: 'chili powder' }, 5], instructions: ['Brown the beef.', { text: 'Simmer {{30 min}}.' }, ''] }, { title: '' }, { title: 'Chili' }, null] });
assert.equal(imp.length, 1); assert.equal(imp[0].id, 'imp-chili'); assert.equal(imp[0].serves, 6); assert.equal(imp[0].ingredients.length, 3); assert.equal(imp[0].steps.length, 2); assert.equal(imp[0].src, 'import');
assert.equal(R.parseImport([{ title: 'A', id: 'x1' }])[0].id, 'x1'); assert.deepEqual(R.parseImport('garbage'), []);
// starts empty; sample only on opt-in and never mixed with real
assert.deepEqual(R.getAll(), []); ls[R.SAMPLE_KEY] = 'true'; assert(R.getAll().every(r => r.sample)); 
R.saveLocal([R.normalizeRecipe({ title: 'Mine', ingredients: ['2 cups rice'], steps: ['Cook'] })]); assert.deepEqual(R.getAll().map(r => r.title), ['Mine']);
// imported recipes come from the offline cache entry data.recipes
ls['cache.v1.data.recipes'] = JSON.stringify({ t: 1, d: [{ title: 'Imported Soup' }] }); assert.deepEqual(R.getAll().map(r => r.title), ['Mine', 'Imported Soup']);
// week plan + combined ingredients
const a = R.normalizeRecipe({ title: 'A', ingredients: ['2 cups flour', '3 eggs'] }), b = R.normalizeRecipe({ title: 'B', ingredients: ['1 cups flour', '1 onion'] });
const look = id => [a, b].find(x => x.id === id);
const ents = R.weekEntries([{ r: a.id }, null, { n: 'Leftovers' }, { r: b.id }, null, null, null], look);
assert.deepEqual(ents.map(e => e.text), ['3 cups flour', '3 eggs', '1 onion']);
const d = new Date(2026, 9, 15); assert.equal(R.weekKey(d), '2026-10-11'); const p = {}; R.weekSlots(p, d)[2] = { r: 'x' }; assert.equal(R.weekSlots(p, new Date(2026, 9, 17))[2].r, 'x');
console.log('recipes tests passed');
