// Sunrise / sunset / solar noon computed locally (NOAA solar calculator algorithm, zenith 90.833 deg). No network.
// sunTimes(date, lat, lon) uses the calendar day of `date` in the DEVICE time zone (assumes the frame is where config lat/lon is).
// -> { sunrise: Date|null, sunset: Date|null, noon: Date, polar: 'day'|'night'|null }
var RAD = Math.PI / 180;
function jd(y, m, d) { // Julian day at 0h UT of the date
  if (m <= 2) { y -= 1; m += 12; }
  var a = Math.floor(y / 100), b = 2 - a + Math.floor(a / 4);
  return Math.floor(365.25 * (y + 4716)) + Math.floor(30.6001 * (m + 1)) + d + b - 1524.5;
}
function solar(T) { // T = Julian centuries since J2000
  var L0 = (280.46646 + T * (36000.76983 + T * 0.0003032)) % 360, M = 357.52911 + T * (35999.05029 - 0.0001537 * T), e = 0.016708634 - T * (0.000042037 + 0.0000001267 * T);
  var C = Math.sin(M * RAD) * (1.914602 - T * (0.004817 + 0.000014 * T)) + Math.sin(2 * M * RAD) * (0.019993 - 0.000101 * T) + Math.sin(3 * M * RAD) * 0.000289;
  var truL = L0 + C, om = 125.04 - 1934.136 * T, lam = truL - 0.00569 - 0.00478 * Math.sin(om * RAD);
  var eps0 = 23 + (26 + (21.448 - T * (46.815 + T * (0.00059 - T * 0.001813))) / 60) / 60, eps = eps0 + 0.00256 * Math.cos(om * RAD);
  var decl = Math.asin(Math.sin(eps * RAD) * Math.sin(lam * RAD)) / RAD, y = Math.pow(Math.tan(eps * RAD / 2), 2);
  var eq = 4 * (y * Math.sin(2 * L0 * RAD) - 2 * e * Math.sin(M * RAD) + 4 * e * y * Math.sin(M * RAD) * Math.cos(2 * L0 * RAD) - 0.5 * y * y * Math.sin(4 * L0 * RAD) - 1.25 * e * e * Math.sin(2 * M * RAD)) / RAD; // minutes
  return { decl: decl, eq: eq };
}
export function sunTimes(date, lat, lon) {
  var y = date.getFullYear(), m = date.getMonth() + 1, d = date.getDate(), base = Date.UTC(y, m - 1, d); // 0h UTC of that calendar date
  function at(minUTC) { return new Date(base + minUTC * 60000); }
  var T0 = (jd(y, m, d) + 0.5 - 2451545) / 36525, s = solar(T0), noonMin = 720 - 4 * lon - s.eq; // first estimate
  var T1 = (jd(y, m, d) + noonMin / 1440 - 2451545) / 36525, s1 = solar(T1); noonMin = 720 - 4 * lon - s1.eq;
  var cosH = (Math.cos(90.833 * RAD) - Math.sin(lat * RAD) * Math.sin(s1.decl * RAD)) / (Math.cos(lat * RAD) * Math.cos(s1.decl * RAD));
  if (cosH > 1) return { sunrise: null, sunset: null, noon: at(noonMin), polar: 'night' };
  if (cosH < -1) return { sunrise: null, sunset: null, noon: at(noonMin), polar: 'day' };
  var H = Math.acos(cosH) / RAD; // degrees
  function refine(sign) { // recompute declination/eq at the event time for accuracy
    var t = noonMin + sign * 4 * H, s2 = solar((jd(y, m, d) + t / 1440 - 2451545) / 36525);
    var c2 = (Math.cos(90.833 * RAD) - Math.sin(lat * RAD) * Math.sin(s2.decl * RAD)) / (Math.cos(lat * RAD) * Math.cos(s2.decl * RAD)), h2 = Math.acos(Math.max(-1, Math.min(1, c2))) / RAD;
    return 720 - 4 * lon - s2.eq + sign * 4 * h2;
  }
  return { sunrise: at(refine(-1)), sunset: at(refine(1)), noon: at(noonMin), polar: null };
}
export function fmtSun(d) { if (!d) return '--'; var h = d.getHours() % 12 || 12, m = d.getMinutes(); return h + ':' + (m < 10 ? '0' : '') + m + (d.getHours() < 12 ? ' AM' : ' PM'); }
