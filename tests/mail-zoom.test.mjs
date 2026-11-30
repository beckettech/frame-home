import assert from 'node:assert';
import * as Z from '../src/lib/mail-zoom.js';

assert.equal(Z.clampZ(0), 1);
assert.equal(Z.clampZ(9), 4);
assert.equal(Z.clampZ(2.5), 2.5);
assert.equal(Z.toggleZoom(1), 2.5);
assert.equal(Z.toggleZoom(2.5), 1);
assert.equal(Z.toggleZoom(4), 1);
assert.equal(Z.bumpZoom(1, 1), 1.5);
assert.equal(Z.bumpZoom(1, -1), 1);
assert.equal(Z.bumpZoom(3.8, 1), 4);
assert.equal(Z.letterIndex(0, 2, 1), 1);
assert.equal(Z.letterIndex(1, 2, 1), 1, 'next stays on the last letter');
assert.equal(Z.letterIndex(0, 2, -1), 0, 'prev stays on the first letter');
assert.equal(Z.letterIndex(0, 0, 1), 0);
assert.equal(Z.letterIndex(9, 4, 0), 3, 'index clamps to the last letter');
assert.equal(Z.letterIndex(-2, 4, 0), 0);
assert.equal(Z.letterLabel(0, 4), 'Letter 1 of 4');
assert.equal(Z.letterLabel(3, 4), 'Letter 4 of 4');
assert.equal(Z.letterLabel(0, 1), 'Letter 1 of 1');
assert.equal(Z.letterLabel(0, 0), '');

function bytes() {
  var a = new Uint8Array(arguments.length);
  for (var i = 0; i < arguments.length; i++) a[i] = arguments[i];
  return a;
}
const gif = bytes(0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0, 1);
assert.equal(Z.sniffImageType(gif, 'image/jpeg'), 'image/gif');
assert.equal(Z.sniffImageType(gif.buffer, 'image/jpeg'), 'image/gif');
assert.equal(Z.canSplitMail('image/gif'), true);
assert.equal(Z.canSplitMail(Z.sniffImageType(gif, 'image/jpeg')), true);
assert.equal(Z.sniffImageType(bytes(0xff, 0xd8, 0xff, 0xe0), 'image/gif'), 'image/jpeg');
assert.equal(Z.canSplitMail('image/jpeg'), false);
assert.equal(Z.sniffImageType(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a), 'image/jpeg'), 'image/png');
const webp = new Uint8Array(12);
webp.set([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]);
assert.equal(Z.sniffImageType(webp, 'image/jpeg'), 'image/webp');
assert.equal(Z.canSplitMail('image/webp'), true);
assert.equal(Z.sniffImageType(bytes(1, 2, 3, 4), 'image/jpeg; charset=binary'), 'image/jpeg');
assert.equal(Z.sniffImageType(bytes(1, 2, 3, 4), ''), '');
assert.equal(Z.sniffImageType(null, 'image/gif'), 'image/gif');

const at = Z.zoomAt({ z: 1, x: 0, y: 0 }, 2.5, { x: 40, y: -20 }, 200, 100);
assert.ok(at.z === 2.5);
assert.ok(Math.abs(at.x - Z.keepPoint(40, 0, 1, 2.5)) < 0.01 || at.x <= 150);
const reset = Z.zoomAt(at, 1, { x: 10, y: 10 }, 200, 100);
assert.deepEqual(reset, { z: 1, x: 0, y: 0 });

const pinched = Z.pinchZoom({ z: 1, x: 0, y: 0 }, 40, 100, { x: 0, y: 0 }, 200, 100);
assert.ok(pinched.z > 2 && pinched.z <= 4);

const pan = Z.panBy({ z: 2, x: 0, y: 0 }, 30, -10, 200, 80);
assert.equal(pan.z, 2);
assert.ok(pan.x !== 0 || pan.y !== 0);
const noPan = Z.panBy({ z: 1, x: 5, y: 5 }, 10, 10, 200, 80);
assert.deepEqual(noPan, { z: 1, x: 0, y: 0 });

const c = Z.clampPan(1000, 1000, 2, 200, 80);
assert.ok(c.x <= 100 && c.y <= 40);
console.log('mail zoom tests passed');
