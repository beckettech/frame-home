import assert from 'node:assert/strict';
import { barBox, runs, ownOnly } from '../src/v10/spbar.js';

// --- barBox ---------------------------------------------------------------
// normal run (no wrap): starts at a.x, ends at b.x + b.w, keeps y/h
assert.deepEqual(
  barBox({ x: 40, y: 8, w: 60, h: 12 }, { x: 300, y: 8, w: 60, h: 12 }, null, null, false, false),
  { x: 40, y: 8, w: 320, h: 12 }
);

// l=true starts at ca.x (column left edge)
assert.deepEqual(
  barBox({ x: 50, y: 8, w: 60, h: 12 }, { x: 300, y: 8, w: 60, h: 12 }, { x: 40, y: 0, w: 70, h: 50 }, null, true, false),
  { x: 40, y: 8, w: 320, h: 12 }
);

// r=true ends at cb.x + cb.w (column right edge)
assert.deepEqual(
  barBox({ x: 50, y: 8, w: 60, h: 12 }, { x: 340, y: 8, w: 60, h: 12 }, null, { x: 340, y: 0, w: 70, h: 50 }, false, true),
  { x: 50, y: 8, w: (340 + 70) - 50, h: 12 } // = cb.x+cb.w - a.x = 410-50
);

// l and r together span full columns on both ends
assert.deepEqual(
  barBox({ x: 60, y: 8, w: 30, h: 12 }, { x: 340, y: 8, w: 40, h: 12 }, { x: 50, y: 0, w: 70, h: 50 }, { x: 340, y: 0, w: 70, h: 50 }, true, true),
  { x: 50, y: 8, w: (340 + 70) - 50, h: 12 } // = cb.x+cb.w - ca.x = 410-50
);

// a run covering 3 columns with 4px gaps gives one width that includes both gaps (no seams)
assert.deepEqual(
  barBox({ x: 60, y: 8, w: 50, h: 12 }, { x: 190, y: 8, w: 50, h: 12 }, null, null, false, false),
  { x: 60, y: 8, w: (190 + 50) - 60, h: 12 } // = b.x+b.w - a.x; the two 4px gaps are inside that width
);

// --- runs -----------------------------------------------------------------
// one event 'x' over two rows: lab,r / -,- then lab, / -, gives [[0,2],[3,4]]
assert.deepEqual(
  runs([
    { key: 'x', lab: true, r: true },   // i=0 labelled start, continues right
    { key: 'x', lab: false, r: true },  // x's second segment (sp-r -> run continues)
    { key: 'x', lab: false, r: false }, // x's third segment (no sp-r -> run ends here) [0,2]
    { key: 'x', lab: true, r: true },   // i=3 labelled start of the second row, continues right
    { key: 'x', lab: false, r: false }  // x's fifth segment (no sp-r -> run ends here) [3,4]
  ]),
  [[0, 2], [3, 4]]
);

// two interleaved keys in one row are kept apart
assert.deepEqual(
  runs([
    { key: 'a', lab: true, r: true },   // a starts run at i=0
    { key: 'b', lab: false, r: false }, // b spacer (different event)
    { key: 'a', lab: false, r: false }  // a's second segment -> run [0,2] ends here
  ]),
  [[0, 2]]
);

// a lone labelled segment with r=false is [[i,i]]
assert.deepEqual(
  runs([
    { key: 'a', lab: true, r: false },   // i=0 labelled start, no continuation -> [0,0]
    { key: 'b', lab: false, r: false }   // b unlabelled spacer (no run)
  ]),
  [[0, 0]]
);

// --- ownOnly (loop guard) ---------------------------------------------------
assert.equal(ownOnly([{ nodeType: 1, className: 'spbar sp-l' }]), true);   // our overlay bar only -> ignore the mutation
assert.equal(ownOnly([{ nodeType: 1, className: 'chip sp' }]), false);    // a real chip element -> rebuild
assert.equal(ownOnly([{ nodeType: 3 }]), false);                          // text nodes don't count as elements
assert.equal(ownOnly([]), false);                                        // no nodes at all

// importing spbar.js in Node must not throw (no DOM at import). If we got here, it didn't.
assert.equal(true, true);
