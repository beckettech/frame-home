// v11 C16: an empty Mail day shows an icon and one line, never a row card that looks like a real entry.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const src = readFileSync(new URL('../src/apps/packages.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../src/style.css', import.meta.url), 'utf8');
assert.ok(src.includes("function mailEmpty(line)") && src.includes("return empty ? mailEmpty('No mail') : null;"), 'empty past day');
assert.ok(src.includes("if (line === 'No mail today' && !(DEMO && m.sample)) return mailEmpty(line);"), 'empty today');
assert.ok(!src.includes("[h('div', { class: 'psum-line' }, 'No mail')]"), 'no fake row');
assert.ok(/\.mail-empty\{[^}]*padding:24px 16px/.test(css), 'padded, nothing near the edges');
console.log('v11-mail-empty ok');
