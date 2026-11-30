// Manual brightness: stored on the frame, honoured by day, never rewritten by the auto-dim timer.
import assert from 'node:assert';
globalThis.window = globalThis;
const ls = {};
globalThis.localStorage = { getItem: k => ls[k] ?? null, setItem: (k, v) => { ls[k] = String(v); }, removeItem: k => { delete ls[k]; }, key: () => null, length: 0 };
const dimEl = { style: {} };
globalThis.document = {
  getElementById: id => id === 'dim' ? dimEl : null,
  addEventListener() {},
  documentElement: { className: '', setAttribute() {}, classList: { toggle() {}, add() {}, remove() {} } },
  createElement: () => ({ style: {} }),
};
globalThis.location = { search: '', hash: '' };
globalThis.fetch = () => new Promise(() => {});
globalThis.setInterval = () => 0;
const amb = await import('../src/lib/ambient.js');
const { isl } = await import('../src/v10/ui.js');
const { maxSettings } = await import('../src/v10/more.js');

amb.initAmbient();
assert.equal(amb.setManualLevel(0.1), 0.3);
assert.equal(JSON.parse(ls['bright.manual']), 0.3);
assert.equal(amb.setManualLevel(2), 1);
assert.equal(JSON.parse(ls['bright.manual']), 1);
assert.equal(amb.manualLevel(), 1);
ls['bright.manual'] = JSON.stringify('nope');
assert.equal(amb.manualLevel(), 1, 'garbage in the store reads as full brightness');
ls['bright.manual'] = 'not-json';
assert.equal(amb.manualLevel(), 1);
amb.setManualLevel(0.55);
const kept = ls['bright.manual'];
amb.apply(); amb.apply();
assert.equal(ls['bright.manual'], kept, 'apply() never writes the manual level');

assert.equal(isl(40), '<div class="isl"><div class="f" style="width:40%"></div><div class="k" style="left:40%"></div></div>');
assert(isl(40, 'bright').indexOf('data-sl="bright"') >= 0, 'opt-in slider key');
const html = maxSettings(new Date(2026, 9, 29, 14, 0));
assert(html.indexOf('data-sl="bright"') >= 0, 'settings has the brightness slider');
assert(html.indexOf('Brightness boost') < 0, 'the boost picture-slider is gone');
console.log('v11-bright: ok');
