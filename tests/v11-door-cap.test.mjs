// v11 fixes after 881c9f2: doorCap err-before-at (backend restart, camera failing), sticky layer pointer-events, `cal` deferred while asleep or hidden
import assert from 'node:assert';
import fs from 'node:fs';
const src = p => fs.readFileSync(new URL('../src/' + p, import.meta.url), 'utf8'), dash = src('v10/dash.js');
const { doorCap } = await import('../src/v10/more.js'), NOW = Date.parse('2026-10-28T16:04:00-04:00');
assert.equal(doorCap({ url: '', at: 0, live: false }, NOW), 'Connecting…', 'no frame yet, camera fine -> Connecting…');
assert(/^<span class="old">No live image<\/span>$/.test(doorCap({ url: '', at: 0, live: false, err: true }, NOW)), 'backend restart + camera failing (ok:false, err, at:0) -> No live image, not Connecting… forever');
assert(/^<span class="old">No live image · Updated /.test(doorCap({ url: 'x', at: NOW - 5e3, err: true }, NOW)) && /^<span class="">Updated /.test(doorCap({ url: 'x', at: NOW - 5e3 }, NOW)), 'last frame + caption / fresh frame');
assert(/S\.door = on \? \{ url: '', at: 0, live: false, err: doorDown \}/.test(dash), 'door.json ok:false seen before the camera tile exists still marks it down');
assert(/#lg > :not\(#dim\)\{pointer-events:auto\}/.test(src('v10/v10.css')), 'legacy layer stays pointer-events:none except #dim');
assert(/function calKick\(\) \{ if \(calT \|\| !calWant \|\| !awake\(\)\) return;/.test(dash) && /function awake\(\) \{ return !window\.__sleepShowing && !document\.hidden; \}/.test(dash) && /tickN % 15 === 0/.test(dash) && /if \(!doorT\) doorKick\(\); calKick\(\);/.test(dash), '`cal` is deferred while asleep or hidden');
console.log('v11 door caption / sticky taps / cal deferral ok');
