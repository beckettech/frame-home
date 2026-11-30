// v10 pure helpers (no DOM): month title, month grid cells, chips, who-class, compass, short labels. Unit-tested.
export var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
// Themed word-art month title: class m-<1..12> (styles + bundled fonts in v10.css, October = Creepster)
export function monthTitle(d) { var m = d.getMonth() + 1; return { m: m, cls: 'm-' + m, name: MONTHS[m - 1], year: d.getFullYear() }; }
export function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
function day0(d) { return new Date(d.getFullYear(), d.getMonth(), d.getDate()); }
export function ymd(d) { return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate(); }
// Sunday-first weeks covering month m (0-based) of year y: 5 or 6 rows like the mockup
export function monthCells(y, m, today) {
  var first = new Date(y, m, 1), start = new Date(y, m, 1 - first.getDay()), last = new Date(y, m + 1, 0);
  var n = Math.ceil((first.getDay() + last.getDate()) / 7) * 7, t = day0(today), out = [];
  for (var i = 0; i < n; i++) {
    var d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
    out.push({ date: d, day: d.getDate(), out: d.getMonth() !== m, today: +d === +t, past: d < t });
  }
  return out;
}
// up to 3 chips; 4+ -> 2 chips and "+N more" (mockup rule)
// owner class: b = Alex (calendar 0), e = Sam (calendar 1), be = shared (both / A+S)
export function who(e) { if (e.who) return e.who; if (e.local) return 'n'; // v11 local events: blank who -> neutral chip
  var o = e.owners || [e.ci || 0]; return o.length > 1 ? 'be' : o[0] === 1 ? 'e' : 'b'; }
export var WHO = { b: 'A', e: 'S', be: 'A+S', n: 'A+S' };
// small month cells fit ~8 characters: long titles shorten to their first word
export function shortTitle(t) { t = String(t || '').trim(); return t.length <= 8 ? t : (t.split(/[\s·,:/-]+/)[0] || t).slice(0, 10); }
export function chipTime(e) { if (e.allDay) return ''; var d = new Date(e.start), h = d.getHours(), m = d.getMinutes(); return (h % 12 || 12) + ':' + (m < 10 ? '0' : '') + m + (h < 12 ? 'a' : 'p'); }
// group events by local day key
export function byDay(evs) { var o = {}; evs.forEach(function (e) { var d = new Date(e.start), k = ymd(d); (o[k] = o[k] || []).push(e); if (e.allDay) { for (var x = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1); +x < e.end; x = new Date(x.getFullYear(), x.getMonth(), x.getDate() + 1)) (o[ymd(x)] = o[ymd(x)] || []).push(e); } }); return o; }
// 16-point compass for a vector dx east / dy north (miles)
var PTS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
export function compass(dx, dy) { var a = Math.atan2(dx, dy) * 180 / Math.PI; if (a < 0) a += 360; return PTS[Math.round(a / 22.5) % 16]; }
export function nearest(strikes) { var b = null; (strikes || []).forEach(function (s) { var r = Math.sqrt(s.dx * s.dx + s.dy * s.dy); if (!b || r < b.r) b = { r: r, s: s }; }); return b; }
// "4 min ago" / "just now"
export function agoText(sec) { if (sec == null) return ''; var m = Math.round(sec / 60); return m < 1 ? 'just now' : m + ' min ago'; }
// the ease-out curve the max views and banners slide on
export var SNAP_EASE = 'cubic-bezier(.2,.75,.3,1)';
