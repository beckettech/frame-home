import assert from 'node:assert/strict';
import { loveList } from '../src/apps/us.js';

var a = loveList([], [{ from: 'Sam', text: 'Hi' }]);
assert.equal(a.n, 1);
assert.deepEqual(a.top[0], { from: 'Sam', text: 'Hi' });

var b = loveList([{ from: 'Alex', text: 'A' }], [{ from: 'Sam', text: 'B' }]);
assert.equal(b.n, 1);
assert.deepEqual(b.top[0], { from: 'Alex', text: 'A' });
