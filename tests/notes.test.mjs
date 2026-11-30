import assert from 'node:assert'; import { execFileSync } from 'node:child_process'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
globalThis.window = globalThis; globalThis.location = { search: '', hash: '' }; const ls = {}; globalThis.localStorage = { getItem: k => ls[k] ?? null, setItem: (k, v) => { ls[k] = v; }, key: () => null, length: 0 };
globalThis.document = { getElementById: () => null, addEventListener() {} };
const N = await import('../src/lib/notes.js');
assert.deepEqual(N.parse('x'), []); assert.deepEqual(N.parse([{ t: 5, text: ' ' }, { t: 0, text: 'a' }, null, { t: 10, from: 'Alex', text: 'hi' }, { t: 20, text: 'newer' }]).map(n => n.text), ['newer', 'hi']);
assert.equal(N.parse([{ t: 1, text: 'x'.repeat(400) }])[0].text.length, 280);
assert.equal(N.ago(Date.now() - 30e3), 'just now'); assert.equal(N.ago(Date.now() - 20 * 60e3), '20 min ago'); assert.equal(N.ago(Date.now() - 3 * 3600e3), '3 h ago'); assert.equal(N.ago(Date.now() - 2 * 86400e3), '2 d ago');
const now = 1e12; const notes = [{ t: now - 60e3 }, { t: now - 3600e3 }];
assert.equal(N.unseen(notes, 0, now).length, 1); assert.equal(N.unseen(notes, now - 120e3, now).length, 1); assert.equal(N.unseen(notes, now, now).length, 0);
// end to end: the real CGI script (sh) -> notes.json -> parse(). Skipped if no POSIX sh available.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'notes-')); fs.writeFileSync(path.join(dir, 'notes.conf'), 'PIN=4242\n');
const cgi = new URL('../device/frame-bridge/notes-www/cgi-bin/note', import.meta.url).pathname;
function post(body) { return execFileSync('sh', [cgi], { input: body, env: { ...process.env, BRIDGE_DIR: dir, REQUEST_METHOD: 'POST', CONTENT_LENGTH: String(Buffer.byteLength(body)) } }).toString(); }
assert(post('pin=4242&from=Alex&text=' + encodeURIComponent('I \u2665 you, "really" \\ caf\u00e9')).includes('"ok":true'));
assert(post('pin=1&text=x').includes('wrong PIN')); assert(post('pin=4242&text=again').includes('slow down'));
const got = N.parse(JSON.parse(fs.readFileSync(path.join(dir, 'data/notes.json'), 'utf8')));
assert.equal(got.length, 1); assert.equal(got[0].from, 'Alex'); assert.equal(got[0].text, 'I \u2665 you, "really" \\ caf\u00e9');
fs.rmSync(dir, { recursive: true });
console.log('notes tests passed');
