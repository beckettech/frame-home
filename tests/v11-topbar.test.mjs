// Top bar fix (Alex 11/16): the month title must close its own tag. A stray quote ('</h1">') left the <h1>/<h2> open, so the themed
// art, the Month/Week toggle and the B/E/A+S chips rendered inside the title: the banner was clipped off the top of the card and the
// toggle and chips floated over the SUN/MON row (home card and the full Calendar Month/Week bar).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
globalThis.window = globalThis; const ls = {}; globalThis.localStorage = { getItem: k => ls[k] ?? null, setItem: (k, v) => { ls[k] = String(v); }, removeItem: k => { delete ls[k]; }, key: () => null, length: 0 };
const { titleHtml } = await import('../src/v10/ui.js');
for (const tag of ['h1', 'h2']) {
  for (const m of [0, 10, 11]) {
    const h = titleHtml(new Date(2026, m, 15), tag);
    assert.ok(h.startsWith('<' + tag + ' class="mt '), tag + ' opens');
    assert.ok(h.endsWith('</' + tag + '>'), tag + ' closes with a clean end tag: ' + h.slice(-12));
    assert.equal((h.match(/<\/[a-z0-9]+[^a-z0-9>]/gi) || []).length, 0, 'no junk inside an end tag');
    assert.equal((h.match(/<span\b/g) || []).length, (h.match(/<\/span>/g) || []).length, 'spans balanced');
  }
}
// no end tag anywhere in the v10 sources carries junk after its name (the same bug class)
for (const f of ['ui.js', 'dash.js', 'more.js', 'season.js']) {
  const s = readFileSync(new URL('../src/v10/' + f, import.meta.url), 'utf8');
  assert.ok(!/<\/' \+ \w+ \+ '"/.test(s) && !/<\/[a-z][a-z0-9]*"/.test(s), f + ': no </tag" end tags');
}
console.log('v11-topbar ok');
