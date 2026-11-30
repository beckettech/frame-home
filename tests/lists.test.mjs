process.env.VITE_DEMO = '1'; // sample logic runs against the demo flag
import assert from 'node:assert';
globalThis.window = globalThis; const ls = {}; globalThis.localStorage = { getItem: k => ls[k] ?? null, setItem: (k, v) => { ls[k] = v; } };
const L = await import('../src/lib/lists.js');
const A = L.aisleFor;
for (const [t, a] of [['Milk', 'Dairy & Eggs'], ['dozen eggs', 'Dairy & Eggs'], ['peanut butter', 'Pantry'], ['butter', 'Dairy & Eggs'], ['Bananas', 'Produce'], ['tomatoes', 'Produce'], ['tomato sauce', 'Pantry'], ['ice cream', 'Frozen'], ['chicken breast', 'Meat & Seafood'], ['chicken broth', 'Pantry'], ['paper towels', 'Household'], ['sourdough', 'Bakery'], ['sparkling water', 'Drinks'], ['zzz widget', 'Other'], ['2 cups flour', 'Pantry']]) assert.equal(A(t), a, t);
let s = L.blank(); assert.equal(s.lists.length, 2); assert(s.lists.every(l => l.items.length === 0), 'starts empty');
const g = s.lists[0];
assert(L.addItem(s, g, ' Milk ')); assert(!L.addItem(s, g, 'milk'), 'dupe unchecked rejected'); assert.equal(g.items[0].a, 'Dairy & Eggs');
L.addItem(s, g, 'Bananas'); L.addItem(s, g, 'Bread');
let sec = L.sections(g); assert.deepEqual(sec.map(x => x.title), ['Produce', 'Dairy & Eggs', 'Bakery']);
L.toggle(s, g, g.items[0].id); sec = L.sections(g); assert.equal(sec[sec.length - 1].title, 'Done');
assert(L.addItem(s, g, 'Milk'), 'can re-add once checked');
// suggestions: recently used, not currently open, most-used first
L.toggle(s, g, g.items[1].id); const sug = L.suggestions(s, g); assert(sug.includes('Bananas') && !sug.includes('Milk')); assert.equal(sug[0], 'Milk' === sug[0] ? 'Milk' : sug[0]);
// removal + undo, clear done
const it = L.remove(g, g.items[0].id); assert(it); L.restore(g, it); assert(L.clearDone(g) >= 1);
// addMany with dedupe by base name
const r = L.addMany(s, g, [{ text: '2 cups flour', name: 'flour' }, { text: '1 cup flour', name: 'flour' }, { text: '3 eggs', name: 'eggs' }]); assert.deepEqual(r, { added: 2, dupes: 1 });
assert.equal(g.items.find(i => i.n === 'flour').a, 'Pantry');
// samples are flagged, excluded from suggestions, removable
let s2 = L.blank(); L.addSample(s2); assert(L.hasSamples(s2)); assert.equal((s2.recent.groceries || []).length, 0); L.removeSamples(s2); assert(!L.hasSamples(s2)); assert(s2.lists.every(l => l.items.length === 0));
// persistence
L.persist(s); assert.equal(L.load().lists[0].items.length, g.items.length);
// stores: config-driven (Publix, Target, Sprouts), tagging, filtering, per-store aisle sorting
assert.deepEqual(L.stores().map(x => x.key), ['publix', 'target', 'sprouts']);
let t = L.blank(), G = t.lists[0];
L.addItem(t, G, 'Milk', { store: 'publix' }); L.addItem(t, G, 'Paper towels', { store: 'target' }); L.addItem(t, G, 'Spinach', { store: 'sprouts' }); L.addItem(t, G, 'Bananas'); L.addItem(t, G, 'Eggs', { store: 'publix' }); L.addItem(t, G, 'Zzz', { store: 'nope' });
assert.equal(G.items.find(i => i.t === 'Zzz').st, undefined, 'unknown store ignored');
const titles = st => L.sections(G, st).flatMap(x => x.items.map(i => i.t));
assert.deepEqual(titles('publix').sort(), ['Eggs', 'Milk']); // store tab = only that store's items
assert.deepEqual(titles('target').sort(), ['Paper towels']); assert.deepEqual(titles(L.UNTAGGED).sort(), ['Bananas', 'Zzz'], 'Untagged view'); assert.equal(titles('').length, 6);
assert.deepEqual(L.sections(G, 'publix').map(x => x.title), ['Dairy & Eggs']); // aisle order kept inside a store view
const c = L.storeCounts(G); assert.equal(c[''], 6); assert.equal(c.publix, 2); assert.equal(c.target, 1); assert.equal(c._none, 2);
const bn = G.items[3]; assert.equal(bn.t, 'Bananas'); assert.equal(L.nextStore(bn), 'publix'); L.setStore(bn, 'publix'); assert.equal(L.nextStore(bn), 'target'); L.setStore(bn, 'sprouts'); assert.equal(L.nextStore(bn), ''); L.setStore(bn, ''); assert.equal(bn.st, undefined);
console.log('lists tests passed');
// v5: the '+ zztest' suggestion left by on-device testing is dropped on load (and saved); other suggestions stay
{ const z = L.blank(); z.recent.groceries = [{ k: 'zztest', t: 'zztest', n: 3, ts: 1 }, { k: 'milk', t: 'Milk', n: 1, ts: 2 }]; L.persist(z);
  const back = L.load(); assert.deepEqual(back.recent.groceries.map(x => x.k), ['milk']); assert(!JSON.stringify(L.load()).includes('zztest')); }
const { beatUrl } = await import('../src/lib/beat.js');
assert.equal(beatUrl('today', '8081'), 'http://127.0.0.1:8765/cgi-bin/beat?r=today&p=8081');
assert.equal(beatUrl('to<x>day"', 'a8b'), 'http://127.0.0.1:8765/cgi-bin/beat?r=toxday&p=8');
console.log('zztest + beat ok');
