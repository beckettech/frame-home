process.env.VITE_DEMO = '1'; // sample logic runs against the demo flag
import assert from 'node:assert';
const U = await import('../src/lib/us-sample.js');
const s = U.usSample();
assert.equal(s.lists.length, 2); assert(s.lists.every(l => /^Sample:/.test(l.title) && l.items.length >= 3 && l.items.every(i => /^Sample:/.test(i))));
assert.deepEqual(s.notes.map(n => n.from), ['Alex', 'Sam']); assert(s.notes.every(n => /^Sample:/.test(n.text)));
assert(/^Sample: 100 days together$/.test(s.together.label) && s.together.days === 100);
assert(s.past.length >= 3); assert(s.past.every(n => (n.from === 'Alex' || n.from === 'Sam') && /^Sample:/.test(n.text) && n.created > 0));
assert.deepEqual([...new Set(s.past.map(n => n.from))].sort(), ['Alex', 'Sam']);
const newest = s.past.slice().sort((a, b) => b.created - a.created);
assert.equal(newest[0].created, Math.max(...s.past.map(n => n.created)));
assert(U.noteWhen({ created: 1791846000 }).includes('Oct')); // America/New_York
assert(!/\b(Riley|Jordan|Beck|Emily)\b/.test(JSON.stringify(s)));
console.log('us ok');
