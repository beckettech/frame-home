// ICS (RFC 5545) parser + recurrence expander. Pure ES module, no DOM, JSON-safe parse result (cacheable in localStorage).
// Supported: line unfolding/unescaping, VEVENT (SUMMARY, LOCATION, DESCRIPTION [kept, capped at 600 chars; used for the Alex/Sam note rule]), DTSTART/DTEND/DURATION, all-day (VALUE=DATE),
// UTC (Z), floating, TZID (IANA via Intl, a few Windows names, else VTIMEZONE offsets, else floating), RRULE FREQ=DAILY|WEEKLY|MONTHLY|YEARLY
// with INTERVAL, COUNT, UNTIL, BYDAY (incl. ordinals like 2TU / -1FR), BYMONTHDAY, BYMONTH, WKST; EXDATE, RDATE, RECURRENCE-ID overrides,
// STATUS:CANCELLED. BYSETPOS (nth instance in the period, e.g. MONTHLY;BYDAY=SU;BYSETPOS=3 = 3rd Sunday); NOT supported: BYWEEKNO/BYYEARDAY, sub-daily FREQ, EXRULE.
var DOW = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
var WIN_TZ = { 'Eastern Standard Time': 'America/New_York', 'Central Standard Time': 'America/Chicago', 'Mountain Standard Time': 'America/Denver', 'Pacific Standard Time': 'America/Los_Angeles', 'GMT Standard Time': 'Europe/London', 'W. Europe Standard Time': 'Europe/Berlin', 'UTC': 'UTC' };
var DAY_MS = 86400000;

// ---------- parsing ----------
function unesc(s) { return s.replace(/\\([nN,;\\])/g, function (_, c) { return c === 'n' || c === 'N' ? '\n' : c; }); }
function parseLine(line) {
  var i = 0, inQ = false, colon = -1;
  for (; i < line.length; i++) { var c = line[i]; if (c === '"') inQ = !inQ; else if (c === ':' && !inQ) { colon = i; break; } }
  if (colon < 0) return null;
  var head = line.slice(0, colon).split(/;(?=(?:[^"]*"[^"]*")*[^"]*$)/), params = {};
  for (var k = 1; k < head.length; k++) { var eq = head[k].indexOf('='); if (eq > 0) params[head[k].slice(0, eq).toUpperCase()] = head[k].slice(eq + 1).replace(/"/g, ''); }
  return { name: head[0].toUpperCase(), params: params, value: line.slice(colon + 1) };
}
export function parseDateValue(v, params) { // -> {y,m,d,h,i,s,allDay,utc,tz}
  var m = /^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)?(Z)?)?$/.exec((v || '').trim());
  if (!m) return null;
  var allDay = !m[4] || (params && params.VALUE === 'DATE');
  return { y: +m[1], m: +m[2], d: +m[3], h: allDay ? 0 : +m[4], i: allDay ? 0 : +m[5], s: allDay ? 0 : +(m[6] || 0), allDay: !!allDay, utc: !!m[7], tz: m[7] ? 'UTC' : (params && params.TZID) || null };
}
function parseDuration(v) { // -> ms or {days} for P1D style handled as ms (all-day uses days separately)
  var m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(v.trim());
  if (!m) return null;
  var ms = ((+m[2] || 0) * 7 * 24 * 3600 + (+m[3] || 0) * 86400 + (+m[4] || 0) * 3600 + (+m[5] || 0) * 60 + (+m[6] || 0)) * 1000;
  return m[1] === '-' ? -ms : ms;
}
function parseRule(v) {
  var r = { freq: '', interval: 1, count: null, until: null, byday: [], bymonthday: [], bymonth: [], bysetpos: [], wkst: 1 };
  v.split(';').forEach(function (p) {
    var eq = p.indexOf('='), k = p.slice(0, eq).toUpperCase(), val = p.slice(eq + 1);
    if (k === 'FREQ') r.freq = val.toUpperCase();
    else if (k === 'INTERVAL') r.interval = Math.max(1, parseInt(val, 10) || 1);
    else if (k === 'COUNT') r.count = parseInt(val, 10);
    else if (k === 'UNTIL') r.until = parseDateValue(val, {});
    else if (k === 'BYDAY') val.split(',').forEach(function (x) { var mm = /^([+-]?\d+)?(SU|MO|TU|WE|TH|FR|SA)$/i.exec(x.trim()); if (mm) r.byday.push({ n: mm[1] ? parseInt(mm[1], 10) : 0, d: DOW.indexOf(mm[2].toUpperCase()) }); });
    else if (k === 'BYMONTHDAY') r.bymonthday = val.split(',').map(Number);
    else if (k === 'BYMONTH') r.bymonth = val.split(',').map(Number);
    else if (k === 'BYSETPOS') val.split(',').forEach(function (x) { var n = parseInt(x, 10); if (n) r.bysetpos.push(n); });
    else if (k === 'WKST') r.wkst = Math.max(0, DOW.indexOf(val.toUpperCase()));
  });
  return r;
}
export function parseICS(text) {
  var lines = String(text).replace(/\r\n?/g, '\n').replace(/\n[ \t]/g, '').split('\n');
  var events = [], tz = {}, calName = '', stack = [], cur = null, curTz = null, obs = null;
  lines.forEach(function (raw) {
    if (!raw) return;
    var p = parseLine(raw); if (!p) return;
    if (p.name === 'BEGIN') {
      stack.push(p.value);
      if (p.value === 'VEVENT') cur = { props: [] };
      else if (p.value === 'VTIMEZONE') curTz = { id: '', obs: [] };
      else if (p.value === 'STANDARD' || p.value === 'DAYLIGHT') obs = { kind: p.value };
    } else if (p.name === 'END') {
      stack.pop();
      if (p.value === 'VEVENT' && cur) { var e = buildEvent(cur.props); if (e) events.push(e); cur = null; }
      else if (p.value === 'VTIMEZONE' && curTz) { if (curTz.id) tz[curTz.id] = curTz.obs; curTz = null; }
      else if ((p.value === 'STANDARD' || p.value === 'DAYLIGHT') && obs && curTz) { if (obs.to != null && obs.start) curTz.obs.push(obs); obs = null; }
    } else if (cur) cur.props.push(p);
    else if (obs) {
      if (p.name === 'TZOFFSETTO') obs.to = offMs(p.value);
      else if (p.name === 'DTSTART') obs.start = parseDateValue(p.value, {});
      else if (p.name === 'RRULE') obs.rule = parseRule(p.value);
    } else if (curTz) { if (p.name === 'TZID') curTz.id = p.value; }
    else if (stack.length === 1 && (p.name === 'X-WR-CALNAME' || p.name === 'NAME')) calName = unesc(p.value);
  });
  return { events: events, tz: tz, name: calName };
}
function offMs(v) { var m = /^([+-])(\d\d)(\d\d)(\d\d)?$/.exec(v.trim()); if (!m) return 0; var ms = ((+m[2]) * 3600 + (+m[3]) * 60 + (+(m[4] || 0))) * 1000; return m[1] === '-' ? -ms : ms; }
function buildEvent(props) {
  var e = { uid: '', title: '', location: '', description: '', start: null, end: null, dur: null, rule: null, ex: [], rdates: [], rid: null, cancelled: false };
  props.forEach(function (p) {
    switch (p.name) {
      case 'UID': e.uid = p.value; break;
      case 'SUMMARY': e.title = unesc(p.value); break;
      case 'DESCRIPTION': e.description = unesc(p.value).slice(0, 600); break;
      case 'LOCATION': e.location = unesc(p.value); break;
      case 'DTSTART': e.start = parseDateValue(p.value, p.params); break;
      case 'DTEND': e.end = parseDateValue(p.value, p.params); break;
      case 'DURATION': e.dur = parseDuration(p.value); break;
      case 'RRULE': e.rule = parseRule(p.value); break;
      case 'EXDATE': p.value.split(',').forEach(function (v) { var d = parseDateValue(v, p.params); if (d) { if (!d.tz && e.start && e.start.tz) d.tz = e.start.tz; e.ex.push(d); } }); break;
      case 'RDATE': p.value.split(',').forEach(function (v) { var d = parseDateValue(v, p.params); if (d) e.rdates.push(d); }); break;
      case 'RECURRENCE-ID': e.rid = parseDateValue(p.value, p.params); break;
      case 'STATUS': e.cancelled = /CANCELLED/i.test(p.value); break;
    }
  });
  if (!e.start) return null;
  if (e.rid && !e.rid.tz && e.start.tz) e.rid.tz = e.start.tz;
  return e;
}

// ---------- time zones ----------
var fmtCache = {};
function ianaOk(z) { if (fmtCache[z] !== undefined) return !!fmtCache[z]; try { fmtCache[z] = new Intl.DateTimeFormat('en-US', { timeZone: z, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }); } catch (x) { fmtCache[z] = false; } return !!fmtCache[z]; }
var offMemo = {}, offN = 0;
function offsetAt(z, ms) { // zone offset (ms) at UTC instant. v11: memoized per 15-min UTC slot (zone offsets and transitions sit on
  // 15-min boundaries, so the offset is constant inside a slot); formatToParts is the hot spot with a 157 KB feed on WebView 106
  var k = z + (ms - ms % 900000), v = offMemo[k]; if (v !== undefined) return v;
  if (++offN > 20000) { offMemo = {}; offN = 0; }
  return (offMemo[k] = offsetRaw(z, ms - ms % 900000));
}
function offsetRaw(z, ms) {
  var parts = fmtCache[z].formatToParts(new Date(ms)), o = {};
  parts.forEach(function (p) { o[p.type] = +p.value; });
  return Date.UTC(o.year, o.month - 1, o.day, o.hour === 24 ? 0 : o.hour, o.minute, o.second) - Math.floor(ms / 1000) * 1000;
}
function nthDow(y, m, dow, n) { // day-of-month of the nth (or -nth) weekday, or null
  var dim = new Date(Date.UTC(y, m, 0)).getUTCDate(), d;
  if (n > 0) { var f = new Date(Date.UTC(y, m - 1, 1)).getUTCDay(); d = 1 + ((dow - f + 7) % 7) + (n - 1) * 7; return d <= dim ? d : null; }
  var l = new Date(Date.UTC(y, m - 1, dim)).getUTCDay(); d = dim - ((l - dow + 7) % 7) + (n + 1) * 7; return d >= 1 ? d : null;
}
function vtzOffset(obsList, w) { // best-effort VTIMEZONE: latest observance onset <= wall time
  var wm = Date.UTC(w.y, w.m - 1, w.d, w.h, w.i, w.s), best = -Infinity, off = obsList[0].to;
  obsList.forEach(function (o) {
    var cands = [];
    if (o.rule && o.rule.freq === 'YEARLY' && o.rule.bymonth.length) {
      [w.y - 1, w.y].forEach(function (y) {
        var m = o.rule.bymonth[0], bd = o.rule.byday[0], d = bd ? nthDow(y, m, bd.d, bd.n || 1) : o.start.d;
        if (d) cands.push(Date.UTC(y, m - 1, d, o.start.h, o.start.i, o.start.s));
      });
    } else cands.push(Date.UTC(o.start.y, o.start.m - 1, o.start.d, o.start.h, o.start.i, o.start.s));
    cands.forEach(function (c) { if (c <= wm && c > best) { best = c; off = o.to; } });
  });
  return off;
}
export function wallToMs(w, tz, tzdefs) { // wall clock in zone -> UTC ms. allDay/floating -> device-local time.
  if (w.allDay || !tz) return new Date(w.y, w.m - 1, w.d, w.h, w.i, w.s).getTime();
  var guess = Date.UTC(w.y, w.m - 1, w.d, w.h, w.i, w.s);
  if (tz === 'UTC') return guess;
  var z = WIN_TZ[tz] || tz;
  if (ianaOk(z)) { var t = guess - offsetAt(z, guess), o2 = offsetAt(z, t); if (guess - o2 !== t) t = guess - o2; return t; }
  if (tzdefs && tzdefs[tz] && tzdefs[tz].length) return guess - vtzOffset(tzdefs[tz], w);
  return new Date(w.y, w.m - 1, w.d, w.h, w.i, w.s).getTime(); // unknown zone: treat as floating
}

// ---------- recurrence ----------
function dim(y, m) { return new Date(Date.UTC(y, m, 0)).getUTCDate(); }
function monthDays(rule, y, m, dflt) { // days of month matching BYMONTHDAY/BYDAY (or the default day)
  var out = [], n = dim(y, m);
  if (rule.bymonthday.length) rule.bymonthday.forEach(function (v) { var d = v < 0 ? n + 1 + v : v; if (d >= 1 && d <= n) out.push(d); });
  if (rule.byday.length) {
    var wd = [];
    rule.byday.forEach(function (b) {
      if (b.n) { var d = nthDow(y, m, b.d, b.n); if (d) wd.push(d); }
      else for (var d2 = 1; d2 <= n; d2++) if (new Date(Date.UTC(y, m - 1, d2)).getUTCDay() === b.d) wd.push(d2);
    });
    out = rule.bymonthday.length ? out.filter(function (d) { return wd.indexOf(d) >= 0; }) : wd;
  }
  if (!rule.bymonthday.length && !rule.byday.length) out = dflt <= n ? [dflt] : [];
  return out.sort(function (a, b) { return a - b; });
}
function period(rule, k, st) { // -> array of UTC day numbers (days since epoch) for period k, plus periodStart day
  var iv = rule.interval, s0 = Date.UTC(st.y, st.m - 1, st.d) / DAY_MS, out = [], ps;
  if (rule.freq === 'DAILY') {
    var d = s0 + k * iv; ps = d; var dt = new Date(d * DAY_MS), dow = dt.getUTCDay();
    if ((!rule.byday.length || rule.byday.some(function (b) { return b.d === dow; })) && (!rule.bymonth.length || rule.bymonth.indexOf(dt.getUTCMonth() + 1) >= 0) && (!rule.bymonthday.length || rule.bymonthday.indexOf(dt.getUTCDate()) >= 0)) out.push(d);
  } else if (rule.freq === 'WEEKLY') {
    var sdow = new Date(s0 * DAY_MS).getUTCDay(), anchor = s0 - ((sdow - rule.wkst + 7) % 7) + 7 * iv * k; ps = anchor;
    var dows = rule.byday.length ? rule.byday.map(function (b) { return b.d; }) : [sdow];
    dows.forEach(function (dw) { var d3 = anchor + ((dw - rule.wkst + 7) % 7); if (!rule.bymonth.length || rule.bymonth.indexOf(new Date(d3 * DAY_MS).getUTCMonth() + 1) >= 0) out.push(d3); });
  } else if (rule.freq === 'MONTHLY') {
    var mi = (st.m - 1) + k * iv, y = st.y + Math.floor(mi / 12), m = mi % 12 + 1; ps = Date.UTC(y, m - 1, 1) / DAY_MS;
    if (!rule.bymonth.length || rule.bymonth.indexOf(m) >= 0) monthDays(rule, y, m, st.d).forEach(function (dd) { out.push(Date.UTC(y, m - 1, dd) / DAY_MS); });
  } else if (rule.freq === 'YEARLY') {
    var y2 = st.y + k * iv; ps = Date.UTC(y2, 0, 1) / DAY_MS;
    (rule.bymonth.length ? rule.bymonth : [st.m]).forEach(function (mm) { monthDays(rule, y2, mm, st.d).forEach(function (dd) { out.push(Date.UTC(y2, mm - 1, dd) / DAY_MS); }); });
  }
  out.sort(function (a, b) { return a - b; });
  if (rule.bysetpos && rule.bysetpos.length) {
    var picked = [], seen = {};
    rule.bysetpos.forEach(function (n) {
      var v = n < 0 ? out[out.length + n] : n > 0 ? out[n - 1] : undefined;
      if (v != null && !seen[v]) { seen[v] = 1; picked.push(v); }
    });
    out = picked.sort(function (a, b) { return a - b; });
  }
  return { days: out, start: ps };
}
function mkWall(dayNum, st) { var dt = new Date(dayNum * DAY_MS); return { y: dt.getUTCFullYear(), m: dt.getUTCMonth() + 1, d: dt.getUTCDate(), h: st.h, i: st.i, s: st.s, allDay: st.allDay, tz: st.tz }; }
function untilMs(u, tz, tzdefs, allDayEvt) {
  if (u.utc) return Date.UTC(u.y, u.m - 1, u.d, u.h, u.i, u.s);
  if (u.allDay) return wallToMs({ y: u.y, m: u.m, d: u.d, h: 23, i: 59, s: 59, allDay: allDayEvt }, tz, tzdefs);
  return wallToMs(u, tz, tzdefs);
}
// Expand parsed calendar into instances overlapping [fromMs, toMs): [{uid,title,location,start,end,allDay}]
export function expand(parsed, fromMs, toMs) {
  var out = [], tzd = parsed.tz || {}, overrides = {};
  parsed.events.forEach(function (e) { if (e.rid) overrides[e.uid + '|' + wallToMs(e.rid, e.rid.tz || e.start.tz, tzd)] = true; });
  function add(e, s, en) {
    if (e.cancelled) return;
    if (en > s ? (en > fromMs && s < toMs) : (s >= fromMs && s < toMs)) out.push({ uid: e.uid, title: e.title || '(No title)', location: e.location, description: e.description || '', start: s, end: en, allDay: !!e.start.allDay });
  }
  var PAD = 2 * DAY_MS, fromDay = Math.floor((fromMs - PAD) / DAY_MS);
  parsed.events.forEach(function (e) {
    var st = e.start;
    if (!e.rule && !e.rdates.length) { // v11: one-off far outside the range -> skip the zone math (wall-as-UTC is within 14 h of the instant)
      var en = e.end || st, gs = Date.UTC(st.y, st.m - 1, st.d, st.h || 0, st.i || 0), ge = Date.UTC(en.y, en.m - 1, en.d, en.h || 0, en.i || 0) + (e.dur || 0) + DAY_MS;
      if (gs - PAD > toMs || ge + PAD < fromMs) return;
    }
    var tz = st.tz, ad = st.allDay, s0 = wallToMs(st, tz, tzd), e0;
    if (e.end) e0 = wallToMs(e.end, e.end.tz || tz, tzd);
    else if (e.dur != null) e0 = ad ? wallToMs({ y: st.y, m: st.m, d: st.d + Math.round(e.dur / DAY_MS), h: 0, i: 0, s: 0, allDay: true }, null) : s0 + e.dur;
    else e0 = ad ? wallToMs({ y: st.y, m: st.m, d: st.d + 1, h: 0, i: 0, s: 0, allDay: true }, null) : s0;
    if (e0 < s0) e0 = s0;
    var dayspan = ad ? (!e.end && e.dur != null ? Math.max(1, Math.round(e.dur / DAY_MS)) : Math.max(1, Math.round((Date.UTC(e.end ? e.end.y : st.y, (e.end ? e.end.m : st.m) - 1, e.end ? e.end.d : st.d + 1) - Date.UTC(st.y, st.m - 1, st.d)) / DAY_MS))) : 0;
    function inst(w) { var s = wallToMs(w, tz, tzd); return [s, ad ? wallToMs({ y: w.y, m: w.m, d: w.d + dayspan, h: 0, i: 0, s: 0, allDay: true }, null) : s + (e0 - s0)]; }
    if (e.rid || (!e.rule && !e.rdates.length)) { add(e, s0, e0); return; }
    var exs = {}; e.ex.forEach(function (x) { exs[wallToMs(x, x.tz || tz, tzd)] = 1; });
    function emit(w, n) { var r = inst(w); if (exs[r[0]] || overrides[e.uid + '|' + r[0]]) return; add(e, r[0], r[1]); void n; }
    emit(st, 0); // DTSTART is always the first instance
    e.rdates.forEach(function (rd) { var w = { y: rd.y, m: rd.m, d: rd.d, h: rd.allDay ? 0 : rd.h, i: rd.i, s: rd.s, allDay: ad, tz: tz }; emit(w, 0); });
    var rule = e.rule; if (!rule || !/^(DAILY|WEEKLY|MONTHLY|YEARLY)$/.test(rule.freq)) return;
    var count = 1, lim = rule.until ? untilMs(rule.until, tz, tzd, ad) : Infinity, stopDay = Math.floor(toMs / DAY_MS) + 2, startDay = Date.UTC(st.y, st.m - 1, st.d) / DAY_MS;
    for (var k = 0; k < 50000; k++) {
      var per = period(rule, k, st);
      if (per.start > stopDay) break;
      for (var j = 0; j < per.days.length; j++) {
        var dn = per.days[j]; if (dn <= startDay) continue; // DTSTART already emitted
        if (rule.count && count >= rule.count) return;
        if (dn < fromDay) { if (lim !== Infinity && dn * DAY_MS > lim + PAD) return; count++; continue; } // v11: before the range, only count (no zone math)
        var w = mkWall(dn, st), r = inst(w);
        if (r[0] > lim) return;
        count++; emit(w, count);
      }
    }
  });
  // overrides (and cancelled-instance markers) are emitted above as single events via add(); sort
  return out.sort(function (a, b) { return a.start - b.start || (b.allDay - a.allDay) || (a.title < b.title ? -1 : 1); });
}
