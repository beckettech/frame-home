export function h(tag, attrs, children) {
  var el = document.createElement(tag);
  attrs = attrs || {};
  Object.keys(attrs).forEach(function (k) {
    if (k === 'class') el.className = attrs[k];
    else if (k.indexOf('on') === 0) el.addEventListener(k.slice(2), attrs[k]);
    else if (k === 'html') el.innerHTML = attrs[k];
    else el.setAttribute(k, attrs[k]);
  });
  (children == null ? [] : [].concat(children)).forEach(function (c) {
    if (c == null || c === false) return;
    el.appendChild(typeof c === 'object' ? c : document.createTextNode(String(c)));
  });
  return el;
}
export function store(key, def) {
  try { var v = localStorage.getItem(key); return v ? JSON.parse(v) : def; } catch (e) { return def; }
}
export function save(key, v) { try { localStorage.setItem(key, JSON.stringify(v)); } catch (e) {} }
export var DAYS = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
export var FULLDAYS = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
export var MONTHS = ['January','February','March','April','May','June','July','August','September','October','November','December'];
export function fmtTime(d) { var hr = d.getHours() % 12 || 12, m = d.getMinutes(); return hr + ':' + (m < 10 ? '0' : '') + m + (d.getHours() < 12 ? ' AM' : ' PM'); }
export function clockText(d) { return fmtTime(d).replace(/ (AM|PM)/, ''); }
export function greeting(d) { var hr = d.getHours(); return hr < 12 ? 'Good morning' : hr < 17 ? 'Good afternoon' : 'Good evening'; }
export function dateText(d) { return FULLDAYS[d.getDay()] + ', ' + MONTHS[d.getMonth()] + ' ' + d.getDate(); }
export function sameDay(a, b) { return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate(); }
export function addDays(d, n) { var x = new Date(d.getTime()); x.setDate(x.getDate() + n); return x; }

// Calendar ownership visuals (shared by Calendar + Today). Two owners -> two-colour bar/pill; chips carry the names.
export function ownBg(e) { var c = e.colors || [e.color]; return c.length > 1 ? 'linear-gradient(90deg,' + c[0] + ' 50%,' + c[1] + ' 50%)' : c[0]; }
export function ownBar(e) { var c = e.colors || [e.color]; return c.length > 1 ? 'linear-gradient(180deg,' + c[0] + ' 50%,' + c[1] + ' 50%)' : c[0]; }
export function ownChips(e) { var n = e.names || [e.calendar], c = e.colors || [e.color]; return h('span', { class: 'ochips' }, n.map(function (x, i) { return h('span', { class: 'ochip', style: 'background:' + c[i] }, x); })); }
// v10: popups/banners from the v9 code go in #lg (the .legacy layer, where the v9 styles apply); plain body elsewhere
export function layer() { var l = typeof document.getElementById === 'function' ? document.getElementById('lg') : null; return l || document.body; }
