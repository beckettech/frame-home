// v10 dashboard helpers: month word-art title pick, calendar cells + chip rule, Wi-Fi status parse (never a PSK),
// the CSS scoping that keeps the v9 and v10 sheets apart, and the sleep-screen wake guard on its own.
import assert from 'node:assert';
import fs from 'node:fs';
globalThis.window = globalThis; globalThis.location = { search: '', hash: '' };
const ls = {}; globalThis.localStorage = { getItem: k => ls[k] ?? null, setItem: (k, v) => { ls[k] = String(v); }, removeItem: k => { delete ls[k]; }, key: () => null, length: 0 };
const M = await import('../src/v10/model.js');
const css = fs.readFileSync(new URL('../src/v10/v10.css', import.meta.url), 'utf8');

// month title: each month its own class, and every class has its own local word-art font (October = Creepster)
for (let m = 0; m < 12; m++) {
  const t = M.monthTitle(new Date(2026, m, 15));
  assert.equal(t.cls, 'm-' + (m + 1)); assert.equal(t.name, M.MONTHS[m]); assert.equal(t.year, 2026);
  const f = 'M' + String(m + 1).padStart(2, '0');
  assert.ok(new RegExp('\\.' + t.cls + '\\{font-family:' + f + ',').test(css), t.name + ' title style');
  assert.ok(new RegExp('font-family:' + f + ';src:url\\(\\./assets/fonts/month/').test(css), t.name + ' font is bundled locally');
}
assert.equal(M.monthTitle(new Date(2026, 9, 1)).name, 'October'); assert.equal(M.monthTitle(new Date(2026, 9, 31, 23, 59)).cls, 'm-10');
assert.ok(/font-family:M10;src:url\(\.\/assets\/fonts\/month\/m10-creepster\.woff\)/.test(css), 'October = Creepster');
assert.ok(!/fonts\.googleapis|fonts\.gstatic|@import/.test(css), 'no remote fonts');

// calendar cells: Sunday-first whole weeks; Oct 2026 = Sep 27 .. Oct 31 (5 rows); today / past / outside flags
const cells = M.monthCells(2026, 9, new Date(2026, 9, 28, 14, 8));
assert.equal(cells.length, 35); assert.equal(cells[0].day, 27); assert.ok(cells[0].out); assert.equal(cells[34].day, 31);
assert.deepEqual(cells.filter(c => c.today).map(c => c.day), [28]);
assert.ok(cells[30].past && !cells[31].past && !cells[32].past, 'before today = past');
assert.equal(M.monthCells(2026, 1, new Date(2026, 1, 1)).length, 28); // Feb 2026: Sun 1 .. Sat 28 = 4 rows assert.equal(M.monthCells(2026, 7, new Date()).length, 42); // Aug 2026 spans 6 weeks
// chips: up to 3, 4+ -> 2 chips + "+N more"
assert.equal(M.who({ owners: [0, 1] }), 'be'); assert.equal(M.who({ ci: 1 }), 'e'); assert.equal(M.who({}), 'b');
assert.equal(M.compass(1, -0.4), 'ESE'); assert.equal(M.esc('<b a="1">'), '&lt;b a=&quot;1&quot;&gt;');

// Wi-Fi: whitelisted wpa_cli key=value text; anything else (psk, passphrase) is ignored and never returned
const W = await import('../src/lib/wifi.js');
const w = W.parseWifi('bssid=aa:bb:cc:dd:ee:ff\nssid=Home\nwpa_state=COMPLETED\nip_address=192.168.100.13\npsk=hunter2secret\npassphrase=x\nRSSI=-61\n');
assert.deepEqual(w, { connected: true, state: 'COMPLETED', ssid: 'Home', ip: '192.168.100.13', rssi: -61, bars: 3 });
assert.ok(!JSON.stringify(w).includes('hunter2'), 'no PSK in the parsed status');
assert.equal(W.parseWifi('wpa_state=SCANNING\nssid=Home').connected, false); assert.equal(W.parseWifi('wpa_state=SCANNING\nssid=Home').ssid, '');
assert.equal(W.parseWifi('').state, 'UNKNOWN'); assert.equal(W.parseWifi('ip_address=1.2.3.4;rm\nwpa_state=COMPLETED').ip, '');
assert.equal(W.bars(-50), 4); assert.equal(W.bars(-90), 0); assert.equal(W.bars(null), null);
assert.equal(W.label(W.fallback(false)), 'Offline'); assert.equal(W.label({ connected: true, ssid: '' }), 'Connected');
const cgi = fs.readFileSync(new URL('../device/frame-bridge/cgi-bin/wifi', import.meta.url), 'utf8');
assert.ok(!/wpa_supplicant\.conf|list_networks|get_network/.test(cgi), 'CGI never reads network config');

// CSS scoping (vite.config.js): v9 sheet under .legacy, v10 sheet under #stage; overlays and theme roots stay put
const { scopeSel } = await import('../vite.config.js');
const L = /^((?:html|body|:root)(?:[.:\[][^\s>+~]*)?)(?=[\s>+~]|$)\s*(?:body\b\s*)?/, S = /^((?:body)?\.(?:dark|light|ssonly))(?=[\s>+~]|$)\s*/;
assert.equal(scopeSel(':root', '.legacy', L), '.legacy');
assert.equal(scopeSel('.tile', '.legacy', L), '.legacy .tile');
assert.equal(scopeSel('html[data-theme=dark] .tile', '.legacy', L), 'html[data-theme=dark] .legacy .tile');
assert.equal(scopeSel('#overlay img', '.legacy', L), '#overlay img');
assert.equal(scopeSel('.tile', '#stage', S), '#stage .tile');
assert.equal(scopeSel('.dark .bg', '#stage', S), '.dark #stage .bg');
assert.equal(scopeSel('.dark', '#stage', S), '.dark'); assert.equal(scopeSel(':root', '#stage', S), ':root');

// sleep-screen wake guard: sleep.js swallows the rest of the waking tap by itself (no idle listener involved)
let now = 1e6; Date.now = () => now;
const I = await import('../src/lib/idle.js');
globalThis.document = { getElementById: () => null }; globalThis.dispatchEvent = () => true; globalThis.Event = class { constructor(t) { this.type = t; } };
const ev = type => ({ type, n: 0, preventDefault() { this.n++; }, stopPropagation() { this.n++; }, stopImmediatePropagation() { this.n++; } });
assert.equal(I.eatGuarded(ev('click')), false, 'no guard before a wake');
I.wakeTap(ev('pointerdown'));
assert.equal(I.inGuard(), true);
assert.equal(I.eatGuarded(ev('click')), true); assert.equal(I.eatGuarded(ev('keydown')), false, 'keys are never eaten');
now += 401; assert.equal(I.eatGuarded(ev('click')), false, 'guard ends after 400 ms');
console.log('v10: ok');
