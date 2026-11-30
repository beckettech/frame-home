import { clockNow } from './demo.js';
// Next-holiday logic: pure date rules, loops yearly. Easter = Western (Gregorian) via the Anonymous Gregorian (Meeus/Jones/Butcher) algorithm.
export function easter(y) {
  var a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3),
    h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451),
    month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return { m: month, d: day };
}
export function nthWeekday(y, month, weekday, n) { // n-th (1-based) given weekday (0=Sun) of month (1-12)
  var first = new Date(y, month - 1, 1).getDay(); return { m: month, d: 1 + ((weekday - first + 7) % 7) + 7 * (n - 1) };
}
export var HOLIDAYS = [
  { key: 'newyear', name: "New Year's Day", image: 'img/countdowns/newyear.png', on: function () { return { m: 1, d: 1 }; } },
  { key: 'easter', name: 'Easter', image: 'img/countdowns/easter.png', on: easter },
  { key: 'july4', name: 'Independence Day', image: 'img/countdowns/july4.png', on: function () { return { m: 7, d: 4 }; } },
  { key: 'halloween', name: 'Halloween', image: 'img/countdowns/halloween.png', on: function () { return { m: 10, d: 31 }; } },
  { key: 'thanksgiving', name: 'Thanksgiving', image: 'img/countdowns/thanksgiving.png', on: function (y) { return nthWeekday(y, 11, 4, 4); } },
  { key: 'christmas', name: 'Christmas', image: 'img/countdowns/christmas.png', on: function () { return { m: 12, d: 25 }; } },
];
function utc(y, x) { return Date.UTC(y, x.m - 1, x.d); }
// -> { key, name, image, date:{y,m,d}, days } for the soonest holiday on or after `now`'s local date (days 0 = today)
export function nextHoliday(now, only) {
  now = now || clockNow(); var today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()), best = null;
  HOLIDAYS.forEach(function (h) {
    if (only && only.length && only.indexOf(h.key) < 0) return;
    [now.getFullYear(), now.getFullYear() + 1].forEach(function (y) {
      var x = h.on(y), t = utc(y, x), days = Math.round((t - today) / 86400000);
      if (days >= 0 && (!best || days < best.days)) best = { key: h.key, name: h.name, image: h.image, date: { y: y, m: x.m, d: x.d }, days: days };
    });
  });
  return best;
}
