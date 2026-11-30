import { nthWeekday } from '../lib/holidays.js';
// Monthly calendar themes (Alex 11/10, 9:13 + 9:20 AM). THEMES has one entry per month (1-12); a month with no entry keeps the plain
// pastel bar and cells. An entry: font + size (the month title, a bundled face from v10.css), l / d (light / dark: bar = background,
// ink = title, sub = range / quote / toggle text and art lines, pill = Month/Week track, on = the picked segment), art (inline SVG
// body, viewBox 0 0 600 48, drawn in the free space between the title and the toggle, cropped from the middle when that is narrow),
// quotes (optional, one a day, beside the title; not in Layout B's narrow bar) and deco (24x24 SVG bodies scattered on the month's
// EMPTY day cells, one <symbol> each, reused through <use>). November is Gilmore Girls (Alex 9:20: "you can copy from the show"):
// self-drawn SVG only, no stills or downloaded art; the frame is private. Contrast pairs: plans/frame-usability/seasonal/NOTES.md.
function leaf(x, y, s, r, c) { return '<g transform="translate(' + x + ' ' + y + ') rotate(' + r + ') scale(' + s + ')"><path d="M0-10L2-5 6-7 5-2 10-3 7 1 9 3 3 3 2 7 0 6-2 7-3 3-9 3-7 1-10-3-5-2-6-7-2-5Z" fill="' + c + '"/><path d="M0 6V12" stroke="' + c + '" stroke-width="1.4"/></g>'; }
function dots(pts, r) { return pts.map(function (p) { return '<circle cx="' + p[0] + '" cy="' + p[1] + '" r="' + (p[3] || r) + '" fill="' + p[2] + '"/>'; }).join(''); }
function steam(x, y) { return '<path d="M' + x + ' ' + y + 'c-3-3 3-5 0-8M' + (x + 5) + ' ' + y + 'c-3-3 3-5 0-8" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" opacity=".55"/>'; }
function mug(x, band) { return steam(x + 4, 24) + '<path d="M' + x + ' 26h16v12a5 5 0 0 1-5 5h-6a5 5 0 0 1-5-5Z" fill="#fff8ee" stroke="currentColor" stroke-width="1.2"/><path d="M' + (x + 16) + ' 30a4 4 0 0 1 0 8" fill="none" stroke="currentColor" stroke-width="1.6"/><rect x="' + x + '" y="31" width="16" height="3" fill="' + band + '"/><ellipse cx="' + (x + 8) + '" cy="26.5" rx="7" ry="1.6" fill="#8a5434"/>'; }
function cane(x, y) { return '<path d="M' + x + ' ' + (y + 22) + 'V' + (y + 6) + 'a5 5 0 0 1 10 0" fill="none" stroke="#fff" stroke-width="4" stroke-linecap="round"/><path d="M' + x + ' ' + (y + 22) + 'V' + (y + 6) + 'a5 5 0 0 1 10 0" fill="none" stroke="#d9435c" stroke-width="4" stroke-dasharray="3 3" stroke-linecap="butt"/>'; }
function holly(x, y) { return '<path d="M' + x + ' ' + y + 'c-4-6-12-6-15-2 3 0 3 3 6 3-2 2 0 4 3 3 1 2 4 2 6-4ZM' + x + ' ' + y + 'c4-6 12-6 15-2-3 0-3 3-6 3 2 2 0 4-3 3-1 2-4 2-6-4Z" fill="#5c9a6e"/>' + dots([[x - 2, y + 1, '#d9435c'], [x + 2, y + 1, '#d9435c'], [x, y - 2, '#e8687d']], 2.2); }
function flake(x, y, s) { return '<path d="M' + x + ' ' + (y - s) + 'V' + (y + s) + 'M' + (x - s * .87) + ' ' + (y - s / 2) + 'L' + (x + s * .87) + ' ' + (y + s / 2) + 'M' + (x - s * .87) + ' ' + (y + s / 2) + 'L' + (x + s * .87) + ' ' + (y - s / 2) + '" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" opacity=".6"/>'; }
function gift(x, w, h, c, rb) { return '<rect x="' + x + '" y="' + (44 - h) + '" width="' + w + '" height="' + h + '" rx="1.5" fill="' + c + '"/><rect x="' + (x + w / 2 - 1.5) + '" y="' + (44 - h) + '" width="3" height="' + h + '" fill="' + rb + '"/><path d="M' + (x + w / 2) + ' ' + (44 - h) + 'c-5-5-8 0 0 0c5-5 8 0 0 0" fill="none" stroke="' + rb + '" stroke-width="1.8"/>'; }
function bauble(x, y, c, drop) { return '<path d="M' + x + ' ' + (y - drop) + 'V' + (y - 2) + '" stroke="#5c9a6e" stroke-width="1.1"/><rect x="' + (x - 1.8) + '" y="' + (y - 3.4) + '" width="3.6" height="2.6" rx=".5" fill="#c9a04a"/><circle cx="' + x + '" cy="' + (y + 4.6) + '" r="5.2" fill="' + c + '"/><path d="M' + (x - 2.6) + ' ' + (y + 3) + 'c1.6-1.8 3.6-1.8 5.2 0" fill="none" stroke="#fff" stroke-width="1" opacity=".45"/>'; }
function wreath(cx, cy) {
  var o = '', i, a, x, y, f;
  for (i = 0; i < 14; i++) {
    a = (i * 360 / 14 - 90) * Math.PI / 180;
    x = (cx + Math.cos(a) * 12).toFixed(1); y = (cy + Math.sin(a) * 12).toFixed(1);
    f = i % 2 ? '#3f7a53' : '#5c9a6e';
    o += '<ellipse cx="' + x + '" cy="' + y + '" rx="5.2" ry="3.1" fill="' + f + '" transform="rotate(' + (i * 360 / 14).toFixed(1) + ' ' + x + ' ' + y + ')"/>';
  }
  for (i = 0; i < 8; i++) {
    a = (i * 45 + 18) * Math.PI / 180;
    x = (cx + Math.cos(a) * 7.2).toFixed(1); y = (cy + Math.sin(a) * 7.2).toFixed(1);
    o += '<ellipse cx="' + x + '" cy="' + y + '" rx="3.2" ry="2" fill="#2c573f" transform="rotate(' + (i * 45) + ' ' + x + ' ' + y + ')" opacity=".95"/>';
  }
  o += dots([[cx - 4, cy - 3, '#d9435c'], [cx + 3.5, cy - 5, '#e8687d'], [cx + 5.5, cy + 2, '#d9435c'], [cx - 2, cy + 5.5, '#e8687d'], [cx + 3.5, cy + 6, '#d9435c'], [cx - 6, cy + 1, '#e8687d']], 1.7);
  o += '<path d="M' + (cx - 7) + ' ' + (cy + 13) + 'c-4 5 1 7 7 3c6 4 11 2 7-3c-3 2-7 2-7 2s-4 0-7-2Z" fill="#d9435c"/><path d="M' + (cx - 2) + ' ' + (cy + 13.5) + 'h4v4h-4Z" fill="#f2c14e"/>';
  return o;
}
// a string of bulbs hung along the bar: quadratic swags, n segments of width w from x0, sagging sag px below y0
function swag(x0, y0, w, n, sag, step, cs, line) {
  var d = 'M' + x0 + ' ' + y0, o = '', i, x, t;
  for (i = 0; i < n; i++) d += 'Q' + (x0 + i * w + w / 2) + ' ' + (y0 + 2 * sag) + ' ' + (x0 + (i + 1) * w) + ' ' + y0;
  for (i = 0, x = x0 + step / 2; x < x0 + n * w; x += step, i++) { t = ((x - x0) % w) / w; o += '<circle cx="' + x + '" cy="' + (y0 + 4 * sag * t * (1 - t) + 2.5).toFixed(1) + '" r="2.7" fill="' + cs[i % cs.length] + '"/>'; }
  return '<path d="' + d + '" fill="none" ' + line + '/>' + o;
}
function sign(x, y, w, h, bg, fg, txt, fs, font) { return '<g class="sg"><rect x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '" rx="2" fill="' + bg + '" stroke="currentColor" stroke-width="1"/><text x="' + (x + w / 2) + '" y="' + (y + h / 2 + fs * .36) + '" text-anchor="middle" font-family="' + font + '" font-size="' + fs + '" font-weight="700" fill="' + fg + '">' + txt + '</text></g>'; }
var NOV = swag(30, 7, 270, 2, 10, 30, ['#ffd37a', '#ffe9b8'], 'stroke="currentColor" stroke-width="1" opacity=".5"') +
  leaf(40, 30, 1.1, -20, '#e58a4e') + leaf(70, 18, .8, 25, '#d9a441') + leaf(244, 41, .7, 40, '#e58a4e') + leaf(352, 42, .7, -30, '#d9a441') + leaf(560, 28, 1.1, 30, '#e58a4e') + leaf(530, 14, .7, -35, '#c9583c') + leaf(476, 40, .8, 15, '#c9583c') +
  // the diner: its carafe (orange decaf collar), the hanging Luke's sign on a bracket, a mug; the town gazebo; a mug, the Stars Hollow welcome sign, pie
  '<path d="M96 25h12v4c8 3 10 9 9 15h-30c-1-6 1-12 9-15Z" fill="#fff8ee" stroke="currentColor" stroke-width="1.2"/><rect x="95" y="22" width="14" height="5" rx="1.5" fill="#f0a35e"/><path d="M88 36h28c0 3-1 6-2 8h-24c-1-2-2-5-2-8Z" fill="#8a5434"/><path d="M109 23h4" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>' +
  '<path class="sg" d="M146 10h60M150 10v4M202 10v4" stroke="currentColor" stroke-width="1.3"/>' + sign(144, 14, 64, 18, '#4a5b46', '#fff3dc', 'Luke’s', 13, 'Georgia,serif') +
  mug(216, '#e07a5f') + mug(364, '#7fa6c9') +
  '<path d="M300 3v5" stroke="currentColor" stroke-width="1.4"/><circle cx="300" cy="3" r="1.6" fill="currentColor"/>' +
  '<path d="M300 8L268 22q32 4 64 0Z" fill="#fffaf3" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/><path d="M268 22q32 4 64 0v2q-32 5-64 0Z" fill="#e9b48f"/>' +
  '<g stroke="currentColor" stroke-width="1.6"><path d="M274 25v13M288 26v12M300 26v12M312 26v12M326 25v13"/></g><path d="M272 33h56" stroke="currentColor" stroke-width="1" opacity=".7"/>' +
  '<path d="M266 38h68v3h-68Z" fill="#fffaf3" stroke="currentColor" stroke-width="1.2"/><path d="M290 41h20v3h-20Z" fill="#e9b48f" stroke="currentColor" stroke-width="1"/>' +
  '<path class="sg" d="M398 30v14M454 30v14" stroke="#8a5434" stroke-width="2.4"/>' + sign(390, 13, 72, 19, '#fffaf3', '#3f6b4c', 'Stars Hollow', 10.5, 'Georgia,serif') +
  '<path d="M490 44l26-14 6 14Z" fill="#f6d39b" stroke="currentColor" stroke-width="1.1"/><path d="M516 30l6 14" stroke="#c46a3d" stroke-width="3"/>';
var DEC = swag(8, 4, 118, 5, 7, 22, ['#e8687d', '#f2c14e', '#7fb6dd', '#8fd3a1', '#f4e1a8'], 'stroke="#3f7a53" stroke-width="2.2"') +
  bauble(86, 22, '#e8687d', 10) + bauble(174, 20, '#f2c14e', 8) + bauble(428, 20, '#7fb6dd', 8) + bauble(516, 22, '#e8687d', 10) +
  wreath(128, 30) + holly(200, 36) + cane(228, 18) +
  // tree: three fuller tiers, a gold star, baubles; a pile of presents at its foot
  '<path d="M300 6l-16 12h7l-14 11h7l-15 11h62l-15-11h7l-14-11h7Z" fill="#5c9a6e" stroke="#3f7a53" stroke-width="1" stroke-linejoin="round"/><rect x="295" y="40" width="10" height="5" rx=".6" fill="#8a5434"/>' +
  '<path d="M300 0l2 4.4 4.6.4-3.5 3.1 1.1 4.6-4.2-2.5-4.2 2.5 1.1-4.6-3.5-3.1 4.6-.4Z" fill="#f2c14e"/>' +
  dots([[292, 16, '#e8687d'], [310, 18, '#f2c14e'], [286, 26, '#7fb6dd'], [314, 28, '#e8687d'], [298, 24, '#f4e1a8'], [290, 34, '#f2c14e'], [312, 35, '#7fb6dd'], [300, 37, '#e8687d']], 2) +
  gift(250, 18, 13, '#e8687d', '#fff4d6') + gift(328, 20, 14, '#7fb6dd', '#fff4d6') + gift(350, 13, 9, '#f2c14e', '#d9435c') + gift(236, 12, 8, '#2c573f', '#f2c14e') +
  cane(372, 18) + holly(404, 36) + wreath(472, 30) +
  flake(52, 34, 4.5) + flake(560, 34, 4.5) + flake(214, 40, 3) + flake(388, 40, 3);
var LEAF = '<path d="M12 2l2.4 5 4.6-2.4-1.2 6 5.2-1.2-3.6 4.8 2.4 2.4-7.2 0-1.2 4.8-1.4-1.6-1.4 1.6-1.2-4.8-7.2 0 2.4-2.4-3.6-4.8 5.2 1.2-1.2-6 4.6 2.4Z" fill="#e58a4e"/>';
var DZ11 = [LEAF, LEAF.replace('#e58a4e', '#d9a441'),
  '<path d="M5 9h12v8a4 4 0 0 1-4 4H9a4 4 0 0 1-4-4Z" fill="#fff8ee" stroke="currentColor" stroke-width="1.4"/><path d="M17 11a3 3 0 0 1 0 6" fill="none" stroke="currentColor" stroke-width="1.6"/><rect x="5" y="12.5" width="12" height="2.5" fill="#e07a5f"/><path d="M9 7c-2-2 2-3 0-5M13 7c-2-2 2-3 0-5" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/>', // diner mug
  '<path d="M3 20l15-9 3 9Z" fill="#f6d39b" stroke="currentColor" stroke-width="1.2"/><path d="M18 11l3 9" stroke="#c46a3d" stroke-width="2.6"/>', // pie
  '<path d="M12 3v3" stroke="currentColor" stroke-width="1.4"/><path d="M12 6L3 12q9 2 18 0Z" fill="#fffaf3" stroke="currentColor" stroke-width="1.2"/><path d="M6 13v6M12 13v6M18 13v6M3 19h18v2H3Z" stroke="currentColor" stroke-width="1.4" fill="#e9b48f"/>']; // gazebo
var DZ12 = ['<path d="M12 4v3" stroke="currentColor" stroke-width="1.4"/><rect x="10" y="6" width="4" height="3" rx=".8" fill="#c9a04a"/><circle cx="12" cy="15" r="7" fill="#e8687d"/><path d="M5.5 14h13" stroke="#fff4d6" stroke-width="1.6"/>', // bauble
  '<circle cx="12" cy="15" r="7" fill="#7fb6dd"/><rect x="10" y="6" width="4" height="3" rx=".8" fill="#c9a04a"/><path d="M8 13l2 2 2-2 2 2 2-2" fill="none" stroke="#fff" stroke-width="1.4"/>',
  '<path d="M9 21V9a4 4 0 0 1 8 0" fill="none" stroke="#fff" stroke-width="3.4" stroke-linecap="round"/><path d="M9 21V9a4 4 0 0 1 8 0" fill="none" stroke="#d9435c" stroke-width="3.4" stroke-dasharray="2.4 2.4"/>', // candy cane
  '<path d="M12 2l-6 7h3l-5 6h3l-4 5h18l-4-5h3l-5-6h3Z" fill="#5c9a6e"/><rect x="10.5" y="20" width="3" height="3" fill="#8a5434"/><circle cx="10" cy="12" r="1.2" fill="#f2c14e"/><circle cx="14" cy="16" r="1.2" fill="#e8687d"/>', // tree
  '<rect x="4" y="9" width="16" height="12" rx="1.5" fill="#e8687d"/><rect x="10.5" y="9" width="3" height="12" fill="#fff4d6"/><path d="M12 9c-5-5-8 0 0 0c5-5 8 0 0 0" fill="none" stroke="#fff4d6" stroke-width="1.6"/>', // gift
  '<circle cx="12" cy="12" r="8" fill="none" stroke="#5c9a6e" stroke-width="4"/><circle cx="8" cy="8" r="1.6" fill="#d9435c"/><circle cx="16" cy="9" r="1.6" fill="#e8687d"/><circle cx="9" cy="16" r="1.6" fill="#d9435c"/><path d="M9 20c-3 3 1 4 3 1c2 3 6 2 3-1c-2 1-3 1-3 1s-1 0-3-1Z" fill="#d9435c"/>']; // wreath
export var THEMES = {
  11: { font: 'M03', size: 31, art: NOV, deco: DZ11, // Gilmore Girls fall: Luke's, coffee, the gazebo under string lights, Stars Hollow, maple leaves
    l: { bar: '#f8e3cf', ink: '#6e2f12', sub: '#6b3d22', pill: '#efd0b4', on: '#fffaf4' },
    d: { bar: '#3a2a24', ink: '#f6cf9c', sub: '#e9c9ad', pill: '#271c18', on: '#5a4232' },
    // the dock (Alex 11/11: the bottom bar matches the month): the banner's cream / brown, a string of warm bulbs with maple leaves
    dk: { l: { bg: '#f8e3cf', ink: '#6e2f12', sub: '#6b3d22', line: 'rgba(110,47,18,.16)', on: '#fffaf4', onink: '#6e2f12', ring: '#e58a4e' },
      d: { bg: '#3a2a24', ink: '#f6cf9c', sub: '#e9c9ad', line: 'rgba(246,207,156,.16)', on: '#5a4232', onink: '#f6cf9c', ring: '#e09860' },
      art: 'nov' } },
  12: { font: 'M12', size: 34, art: DEC, deco: DZ12, // Christmas: garland of lights, wreaths, the tree with gifts, ornaments, candy canes, holly
    l: { bar: '#f3efe4', ink: '#8e1f35', sub: '#2c573f', pill: '#e6dccb', on: '#fffdf8' },
    d: { bar: '#1f3329', ink: '#ffd0d8', sub: '#cfe6d6', pill: '#132219', on: '#3b5546' },
    dk: { l: { bg: '#f3efe4', ink: '#8e1f35', sub: '#2c573f', line: 'rgba(142,31,53,.16)', on: '#fffdf8', onink: '#8e1f35', ring: '#c4a078' },
      d: { bg: '#1f3329', ink: '#ffd0d8', sub: '#cfe6d6', line: 'rgba(207,230,214,.16)', on: '#3b5546', onink: '#ffd0d8', ring: '#e8687d' },
      art: 'dec' } }
};
// 11 = Stars Hollow (Nov 1 through Thanksgiving), 12 = Christmas (the next day through Dec 25), else none.
export function themeKey(d) {
  var y = d.getFullYear(), mon = d.getMonth(), day = d.getDate();
  if (mon !== 10 && mon !== 11) return 0;
  var tg = nthWeekday(y, 11, 4, 4).d;
  if (mon === 10) return day <= tg ? 11 : 12;
  return day <= 25 ? 12 : 0;
}
export function monthTheme(d) { return THEMES[themeKey(d)] || null; }
// for a .calhd: c = extra classes, s = its style attribute (the theme as CSS variables, see pastel.css), a = quote + art; all '' with no theme
export function barTheme(d) {
  var k = themeKey(d), t = THEMES[k], v = '', x; if (!t) return { c: '', s: '', a: '' };
  for (x in t.l) v += '--l-' + x + ':' + t.l[x] + ';--d-' + x + ':' + t.d[x] + ';';
  return { c: ' th th-' + k, s: ' style="' + v + '--thf:' + t.font + ';--ths:' + t.size + 'px"',
    a: (t.quotes ? '<span class="thq">“' + t.quotes[d.getDate() % t.quotes.length] + '”</span>' : '') + '<span class="tha" aria-hidden="true"><svg viewBox="0 0 600 48" preserveAspectRatio="xMidYMid slice">' + t.art + '</svg></span>' };
}
// empty-cell decorations: the symbols once per grid (defs) and one small <use> per empty day (cellDeco), picked by that day's
// theme (a November grid can carry both fall and Christmas doodles). Fixed, no randomness, no animation. Bottom-right of the
// cell, behind its content, faint; never in a cell with events (monthGrid decides).
export function decoDefs(y, m) {
  var seen = {}, out = '', d, dt, k, t;
  for (d = 1; d <= 31; d++) {
    dt = new Date(y, m, d); if (dt.getMonth() !== m) break;
    k = themeKey(dt); t = THEMES[k];
    if (!k || !t || !t.deco || seen[k]) continue; seen[k] = 1;
    out += t.deco.map(function (b, i) { return '<symbol id="dz' + k + '-' + i + '" viewBox="0 0 24 24">' + b + '</symbol>'; }).join('');
  }
  return out ? '<svg class="dzdefs" width="0" height="0" aria-hidden="true">' + out + '</svg>' : '';
}
export function cellDeco(y, m, day) {
  var k = themeKey(new Date(y, m, day)), t = THEMES[k]; if (!t || !t.deco) return '';
  var i = (day * 7 + y) % t.deco.length;
  return '<svg class="cdeco' + (day % 2 ? ' r' : '') + '" aria-hidden="true"><use href="#dz' + k + '-' + i + '"/></svg>';
}
// the dock's month theme (any THEMES entry with dk): c = classes for the dock tile (dth + th-<m>, which also tints the Kubai icons, see
// pastel.css), s = its CSS variables (--l-d* / --d-d*), a = the light string along its top edge (12px, above the icons, never under text)
var DKART = {
  nov: function () { var o = swag(0, 1, 125, 8, 1.6, 31.25, ['#ffd37a', '#f0a35e', '#ffe9b8', '#e58a4e'], 'stroke="currentColor" stroke-width="1" opacity=".45"'), x;
    for (x = 125; x < 1000; x += 250) o += leaf(x, 3, .36, (x / 125) % 4 ? 30 : -25, (x / 125) % 4 ? '#c9583c' : '#d9a441'); return o; },
  dec: function () { return swag(0, 1, 100, 10, 1.6, 25, ['#e8687d', '#f2c14e', '#7fb6dd', '#8fd3a1', '#f4e1a8'], 'stroke="#3f7a53" stroke-width="2.2"'); }
};
export function dockTheme(d) {
  var k = themeKey(d), t = THEMES[k], v = '', x; if (!t || !t.dk) return { c: '', s: '', a: '' };
  for (x in t.dk.l) v += '--l-d' + x + ':' + t.dk.l[x] + ';--d-d' + x + ':' + t.dk.d[x] + ';';
  return { c: ' dth th-' + k, s: v, a: DKART[t.dk.art] ? '<span class="dtha" aria-hidden="true"><svg viewBox="0 0 1000 12" preserveAspectRatio="xMidYMin slice">' + DKART[t.dk.art]() + '</svg></span>' : '' };
}
