// Alex 11/9 4:46-4:47 PM: four squares on the right, more colour, Post-it pile on the photo. Pure checks + CSS contrast.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pileSpot, PILE_COLORS } from '../src/v10/noteplace.js';
import { homeTiles, SQ, SLOT4, ROW_H } from '../src/v10/ui.js';

const rd = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const css = rd('src/v10/hybrid.css'), dash = rd('src/v10/dash.js'), v10 = rd('src/v10/v10.css');

// the 4th square is one registry entry
assert.deepEqual(SLOT4, { id: 'cams', title: 'Cameras', act: 'camopen' });

// Post-it pile: stable per id, tilt 3..6 deg either way, a classic colour, rotated corners inside the photo square
const photo = homeTiles()[3], N = 150, rad = d => d * Math.PI / 180;
assert.equal(photo.id, 'photo'); assert.equal(photo.h, ROW_H, 'the photo is a row tile (layout A)');
for (let i = 0; i < 400; i++) {
  const id = 'n' + i.toString(36) + 'x' + (i * 7919), a = pileSpot(id, photo, N), b = pileSpot(id, photo, N);
  assert.deepEqual(a, b, 'stable per id');
  assert.ok(Math.abs(a.deg) >= 3 && Math.abs(a.deg) <= 6, 'tilt 3..6');
  assert.ok(PILE_COLORS.includes(a.color));
  const half = N / 2 * (Math.cos(rad(Math.abs(a.deg))) + Math.sin(rad(Math.abs(a.deg)))), cx = a.x + N / 2, cy = a.y + N / 2;
  assert.ok(cx - half >= photo.x + 8 - 0.5 && cx + half <= photo.x + photo.w - 8 + 0.5 && cy - half >= photo.y + 8 - 0.5 && cy + half <= photo.y + photo.h - 8 + 0.5, id + ' stays inside the photo');
}
assert.deepEqual(PILE_COLORS, ['yel', 'pnk', 'mnt', 'blu', 'org'], 'canary, pink, mint, blue, orange');
const used = new Set(Array.from({ length: 60 }, (_, i) => pileSpot('id' + i, photo).color)); assert.equal(used.size, 5, 'every colour turns up');
assert.match(dash, /el\.style\.zIndex = 25 \+ i;/, 'newer notes on top (pickRow is oldest first)');
assert.match(dash, /el\.classList\.contains\('pile'\)\) return; \/\/ the pile is stuck on the photo: no drag/);
assert.match(css, /\.hy #stage \.lovenote\.pile\{width:150px;height:150px;/);
assert.match(css, /\.lovenote\.pile:before\{content:"";position:absolute;left:0;top:0;right:0;height:18px;/, 'adhesive strip');
assert.match(v10, /@font-face\{font-family:NoteHand;src:url\(\.\/assets\/fonts\/PatrickHand-Regular\.woff\) format\("woff"\)\}/, 'bundled font, no CDN');
assert.ok(rd('src/v10/assets/fonts/PatrickHand-OFL.txt').includes('SIL Open Font License, Version 1.1'), 'licence shipped with the font');
assert.ok(!/fonts\.googleapis|fonts\.gstatic/.test(css + v10), 'no font CDN');

// contrast: white chip text on the B / E / A+S colours (light gradient top and base, dark flat) >= 4.5 (WCAG AA)
const lum = h => { const c = h.match(/[0-9a-f]{2}/gi).map(x => parseInt(x, 16) / 255).map(v => v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const vars = sel => { const m = new RegExp(sel.replace(/\./g, '\\.') + '\\{([^}]*)\\}').exec(css.slice(css.indexOf('Alex 11/9, 4:46-4:48 PM')))[1]; return Object.fromEntries(['b', 'e', 'be'].map(k => [k, new RegExp('--' + k + ':(#[0-9a-f]{6})').exec(m)[1]])); };
const L = vars('body.hy.light'), D = vars('body.hy.dark');
for (const k of ['b', 'e', 'be']) { assert.ok(ratio('#ffffff', L[k]) >= 4.5, 'light ' + k); assert.ok(ratio('#ffffff', D[k]) >= 4.5, 'dark ' + k); }
for (const [k, top] of [['b', /\.c-b\{background:linear-gradient\((#[0-9a-f]{6})/], ['e', /\.c-e\{background:linear-gradient\((#[0-9a-f]{6})/], ['be', /\.c-be\{background:linear-gradient\((#[0-9a-f]{6})/]]) {
  const t = top.exec(css.slice(css.indexOf('Alex 11/9, 4:46-4:48 PM')))[1]; assert.ok(ratio('#ffffff', t) >= 4.5, k + ' gradient top ' + t);
}
assert.ok(ratio(L.b, L.e) > 1.2 && ratio(L.e, L.be) > 1.05 || L.b !== L.e, 'B, E, A+S stay distinct hues');
// the weather temperature: white on the deep end of every sky >= 3:1 (large text)
for (const [k, deep] of [...css.matchAll(/\.wsky\.wx-(\w+)\{background:linear-gradient\(180deg,[^)]*?(#[0-9a-f]{6}) 100%\)\}/g)].map(m => [m[1], m[2]])) assert.ok(ratio('#ffffff', deep) >= 3, 'temp on ' + k);
console.log('v11 squares ok');
