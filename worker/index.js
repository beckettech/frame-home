// Cloudflare Worker: GET /?url=<webcal/https ics>&from=ISO&to=ISO -> JSON events (CORS enabled).
// Minimal ICS parser (see README limits): VEVENT, all-day, TZID treated as UTC/floating,
// RRULE FREQ=DAILY/WEEKLY(+BYDAY)/MONTHLY/YEARLY with INTERVAL/COUNT/UNTIL, EXDATE.
const ALLOW = /^(webcal|https):\/\/[a-z0-9-]+\.icloud\.com\//i; // not an open proxy
export default {
  async fetch(req) {
    const u = new URL(req.url), src = u.searchParams.get('url') || '';
    const cors = { 'Access-Control-Allow-Origin': '*', 'Content-Type': 'application/json' };
    if (!ALLOW.test(src)) return new Response('{"error":"url not allowed"}', { status: 400, headers: cors });
    const from = new Date(u.searchParams.get('from') || Date.now() - 30 * 864e5), to = new Date(u.searchParams.get('to') || Date.now() + 90 * 864e5);
    const r = await fetch(src.replace(/^webcal:/i, 'https:'), { cf: { cacheTtl: 300 } });
    const events = expand(parse(await r.text()), from, to);
    return new Response(JSON.stringify(events), { headers: { ...cors, 'Cache-Control': 'max-age=300' } });
  },
};
function parseDate(v, params) {
  const allDay = /VALUE=DATE(?!-)/.test(params) || /^\d{8}$/.test(v);
  const m = v.match(/(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?/);
  if (!m) return { d: new Date(NaN), allDay };
  const a = [+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0)];
  return { d: new Date(Date.UTC(...a)), allDay, floating: !m[7] };
}
export function parse(text) {
  const lines = text.replace(/\r?\n[ \t]/g, '').split(/\r?\n/), out = []; let ev = null;
  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') { ev = {}; continue; }
    if (line === 'END:VEVENT') { if (ev && ev.start) out.push(ev); ev = null; continue; }
    if (!ev) continue;
    const i = line.indexOf(':'); if (i < 0) continue;
    const [name, ...p] = line.slice(0, i).split(';'), params = p.join(';'), val = line.slice(i + 1);
    if (name === 'SUMMARY') ev.title = val.replace(/\\([,;\\])/g, '$1').replace(/\\n/g, ' ');
    else if (name === 'LOCATION') ev.location = val.replace(/\\([,;\\])/g, '$1');
    else if (name === 'DTSTART') { const x = parseDate(val, params); ev.start = x.d; ev.allDay = x.allDay; ev.tzid = (params.match(/TZID=([^;]+)/) || [])[1]; }
    else if (name === 'DTEND') ev.end = parseDate(val, params).d;
    else if (name === 'RRULE') ev.rrule = Object.fromEntries(val.split(';').map(s => s.split('=')));
    else if (name === 'EXDATE') (ev.exdates = ev.exdates || []).push(...val.split(',').map(v => parseDate(v, params).d.getTime()));
  }
  return out;
}
export function expand(evs, from, to) {
  const res = [];
  for (const e of evs) {
    const dur = (e.end || new Date(e.start.getTime() + (e.allDay ? 864e5 : 36e5))) - e.start;
    const push = s => { if (s <= to && s.getTime() + dur >= from && !(e.exdates || []).includes(s.getTime())) res.push({ title: e.title || '(no title)', location: e.location, allDay: e.allDay, start: s.toISOString(), end: new Date(s.getTime() + dur).toISOString(), tzid: e.tzid }); };
    if (!e.rrule) { push(e.start); continue; }
    const r = e.rrule, iv = +(r.INTERVAL || 1), until = r.UNTIL ? parseDate(r.UNTIL, '').d : to, max = +(r.COUNT || 1000);
    const days = r.BYDAY ? r.BYDAY.split(',').map(d => ['SU','MO','TU','WE','TH','FR','SA'].indexOf(d.slice(-2))) : null;
    let n = 0, cur = new Date(e.start);
    for (let guard = 0; guard < 2000 && cur <= until && cur <= to && n < max; guard++) {
      if (r.FREQ === 'WEEKLY' && days) {
        const wk = new Date(cur); wk.setUTCDate(wk.getUTCDate() - wk.getUTCDay());
        for (const d of days) { const s = new Date(wk); s.setUTCDate(s.getUTCDate() + d); s.setUTCHours(e.start.getUTCHours(), e.start.getUTCMinutes()); if (s >= e.start && s <= until && n < max) { n++; push(s); } }
        cur.setUTCDate(cur.getUTCDate() + 7 * iv); continue;
      }
      n++; push(new Date(cur));
      if (r.FREQ === 'DAILY') cur.setUTCDate(cur.getUTCDate() + iv);
      else if (r.FREQ === 'WEEKLY') cur.setUTCDate(cur.getUTCDate() + 7 * iv);
      else if (r.FREQ === 'MONTHLY') cur.setUTCMonth(cur.getUTCMonth() + iv);
      else if (r.FREQ === 'YEARLY') cur.setUTCFullYear(cur.getUTCFullYear() + iv);
      else break;
    }
  }
  return res.sort((a, b) => a.start < b.start ? -1 : 1);
}
