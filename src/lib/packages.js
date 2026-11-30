import { DEMO } from './demo.js';
// Packages model: manual entries (localStorage) + read-only import (data/packages.json via the bridge) + optional Home Assistant sensors.
// Package = { id, carrier, label, tracking?, status: 'ordered'|'shipped'|'out_for_delivery'|'delivered', eta?, added?, src?: 'import'|'ha', sample? }
// No scraping: the dashboard never contacts a carrier or retailer.
import config from '../config.js';
import { store, save } from './util.js';
import { cacheGet } from './offline.js';
import { haConnected, haStates } from './ha.js';
export var KEY = 'packages.v2', SAMPLE_KEY = 'packages.sample';
export var CARRIERS = ['Amazon', 'UPS', 'USPS', 'FedEx', 'DHL', 'Other'];
export var STATUS = { ordered: 'Ordered', shipped: 'Shipped', out_for_delivery: 'Out for delivery', delivered: 'Delivered' };
export var FLOW = ['ordered', 'shipped', 'out_for_delivery', 'delivered'];
export var PROGRESS = { ordered: 15, shipped: 50, out_for_delivery: 85, delivered: 100 };
export function normalizeStatus(s) {
  var t = String(s || '').toLowerCase().replace(/[_-]+/g, ' ');
  if (/out for delivery|arriving today|with courier/.test(t)) return 'out_for_delivery';
  if (/deliver(ed)?$|delivered|signed/.test(t) && !/out for/.test(t)) return 'delivered';
  if (/transit|ship|picked up|dispatched|on the way|accepted/.test(t)) return 'shipped';
  return 'ordered';
}
var seq = 0; function uid() { return 'p' + Date.now().toString(36) + (seq++).toString(36); }
export function normalizePackage(o, src) {
  if (!o || typeof o !== 'object') return null;
  var label = String(o.label || o.item || o.title || o.description || '').trim(), tr = String(o.tracking || o.tracking_number || '').trim();
  if (!label && !tr) return null;
  var carrier = String(o.carrier || 'Other').trim(), c = CARRIERS.filter(function (x) { return x.toLowerCase() === carrier.toLowerCase(); })[0] || carrier || 'Other';
  var p = { id: String(o.id || (src === 'import' ? 'imp-' + c + '-' + (tr || label) : uid())), carrier: c, label: label || tr, status: FLOW.indexOf(o.status) >= 0 ? o.status : normalizeStatus(o.status) };
  if (tr) p.tracking = tr; if (o.eta) p.eta = String(o.eta); if (src) p.src = src;
  return p;
}
export function parseImport(json) {
  var arr = Array.isArray(json) ? json : json && Array.isArray(json.packages) ? json.packages : [], seen = {};
  return arr.map(function (o) { return normalizePackage(o, 'import'); }).filter(function (p) { if (!p || seen[p.id]) return false; return (seen[p.id] = 1); });
}
export function loadManual() { return store(KEY, []); }
export function saveManual(l) { save(KEY, l); }
export function addManual(list, o) { var p = normalizePackage(o); if (!p) return null; p.added = Date.now(); list.push(p); return p; }
export function cycle(p) { p.status = FLOW[(FLOW.indexOf(p.status) + 1) % FLOW.length]; return p.status; }
export function loadImported() { var e = cacheGet('data.packages'); return e && e.d ? parseImport(e.d) : []; }
// Amazon Order Status sensors (entity names depend on your install; adjust).
export function haPackages() {
  if (!config.packages || !config.packages.ha) return [];
  var st = haStates(), out = [];
  FLOW.forEach(function (s) { var e = st['sensor.amazon_orders_' + s]; if (!e) return; ((e.attributes && e.attributes.orders) || []).forEach(function (o, i) { out.push({ id: 'ha-' + s + i, carrier: 'Amazon', label: o.subject || ('Order ' + o.order_id), status: s, eta: o.updated || '', src: 'ha' }); }); });
  return out;
}
function nCount(v) { var n = +v; return isFinite(n) && n > 0 ? Math.min(9999, Math.floor(n)) : 0; }
function emptyMail() { return { ready: false, mail: { count: 0, image: false }, usps: { delivering: 0, delivered: 0, tracking: [] }, rows: [], on_the_way: [] }; }
// Frame Home /live/packages.json. Missing or unready sensors -> ready:false (calm "no mail data yet"), never an error object.
export function parseLive(j) {
  if (!j || j.ok !== true || !j.ready) return emptyMail();
  var mail = j.mail || {}, usps = j.usps || {}, rows = [], d = nCount(usps.delivering), a = nCount(usps.delivered);
  var tracking = (Array.isArray(usps.tracking) ? usps.tracking : []).map(last4).filter(function (t, i, a) { return t && a.indexOf(t) === i; });
  if (d) rows.push({ id: 'mail-usps-delivering', carrier: 'USPS', label: d === 1 ? 'USPS package arriving' : d + ' USPS packages arriving', status: 'out_for_delivery', src: 'mail' });
  if (a) rows.push({ id: 'mail-usps-delivered', carrier: 'USPS', label: a === 1 ? 'USPS package delivered' : a + ' USPS packages delivered', status: 'delivered', src: 'mail' });
  return { ready: true, mail: { count: nCount(mail.count), image: !!mail.image, rev: mail.rev ? String(mail.rev) : '' }, usps: { delivering: d, delivered: a, tracking: tracking }, updated: j.updated ? String(j.updated) : '', rows: rows, on_the_way: parseOnTheWay(j, { delivering: d, delivered: a, tracking: tracking }) };
}
export function mailSummary(m) {
  var lines = [], n, d, a;
  if (!m || !m.ready) return ['No mail today'];
  n = m.mail && m.mail.count || 0; d = m.usps && m.usps.delivering || 0; a = m.usps && m.usps.delivered || 0;
  if (n) lines.push(n === 1 ? '📬 1 piece of mail today' : '📬 ' + n + ' pieces of mail today');
  if (d) lines.push(d === 1 ? '📦 1 USPS package on the way' : '📦 ' + d + ' USPS packages on the way');
  if (a) lines.push(a === 1 ? '✅ 1 delivered' : '✅ ' + a + ' delivered');
  return lines.length ? lines : ['No mail today'];
}
export function mailLine(m) {
  var parts = [], n, d, a;
  if (!m || !m.ready) return 'No mail today';
  n = m.mail && m.mail.count || 0; d = m.usps && m.usps.delivering || 0; a = m.usps && m.usps.delivered || 0;
  if (n) parts.push(n === 1 ? '📬 1 letter' : '📬 ' + n + ' letters');
  if (d) parts.push(d === 1 ? '📦 1 package on the way' : '📦 ' + d + ' packages on the way');
  if (a) parts.push(a === 1 ? '✅ 1 delivered' : '✅ ' + a + ' delivered');
  return parts.length ? parts.join(' · ') : 'No mail today';
}

export var WAY_STEPS = ['on_the_way', 'preparing', 'out_for_delivery', 'delivered'];
export var WAY_LABEL = { on_the_way: 'On the Way', preparing: 'Preparing', out_for_delivery: 'Out for Delivery', delivered: 'Delivered' };
export function last4(tr) {
  var s = String(tr || '').replace(/[\s-]+/g, '');
  if (!s) return '';
  return s.length <= 4 ? s : s.slice(-4);
}
export function wayStep(s) {
  var t = String(s || '').toLowerCase().replace(/[_-]+/g, ' ').trim();
  if (t === 'delivered' || t === 'deliver') return 'delivered';
  if (t === 'out for delivery') return 'out_for_delivery';
  if (t === 'preparing' || t === 'prepared') return 'preparing';
  return 'on_the_way';
}
export function wayProgress(s) {
  var i = WAY_STEPS.indexOf(wayStep(s));
  return i < 0 ? 0 : i;
}
function cleanText(v, max) {
  var t = String(v || '').replace(/\s+/g, ' ').trim();
  if (!t) return '';
  max = max || 160;
  return t.length > max ? t.slice(0, max) : t;
}
function cleanHistory(list) {
  if (!Array.isArray(list)) return [];
  var out = [], i, it, text, at, row;
  for (i = 0; i < list.length && out.length < 20; i++) {
    it = list[i];
    if (typeof it === 'string') text = cleanText(it, 160);
    else if (it && typeof it === 'object') { text = cleanText(it.text || it.status || it.event, 160); at = cleanText(it.at || it.time || it.when, 40); }
    else text = '';
    if (!text) continue;
    row = { text: text };
    if (at) row.at = at;
    out.push(row);
  }
  return out;
}
export function normalizeWay(o) {
  if (!o || typeof o !== 'object') return null;
  var status = wayStep(o.status), tr = last4(o.tracking || o.tracking_number);
  var carrier = String(o.carrier || 'USPS').trim() || 'USPS';
  var p = { id: String(o.id || ('usps-' + status + '-' + (tr || 'x'))), carrier: carrier, status: status };
  if (tr) p.tracking = tr;
  var expected = cleanText(o.expected, 48), by = cleanText(o.by, 24), latest = cleanText(o.latest, 160);
  var hist = cleanHistory(o.history);
  if (expected) p.expected = expected;
  if (by) p.by = by;
  if (latest) p.latest = latest;
  if (hist.length) p.history = hist;
  if (DEMO && o.sample) p.sample = true;
  return p;
}
function waysFromUsps(usps) {
  var d = nCount(usps && usps.delivering), list = [], i, codes, t, seen = {};
  codes = Array.isArray(usps && usps.tracking) ? usps.tracking : [];
  for (i = 0; i < codes.length; i++) {
    t = last4(codes[i]);
    if (!t || seen[t]) continue;
    seen[t] = 1;
    list.push({ id: 'usps-on_the_way-' + t, carrier: 'USPS', status: 'on_the_way', tracking: t });
  }
  while (list.length < d) list.push({ id: 'usps-on_the_way-' + list.length, carrier: 'USPS', status: 'on_the_way' });
  return list;
}
export function parseOnTheWay(j, usps) {
  var raw = j && j.on_the_way, out = [], seen = {}, p, i;
  if (Array.isArray(raw)) {
    for (i = 0; i < raw.length; i++) {
      p = normalizeWay(raw[i]);
      if (!p || seen[p.id]) continue;
      seen[p.id] = 1;
      out.push(p);
    }
  }
  return out.length ? out : waysFromUsps(usps);
}

var liveMail = null, mailCbs = [];
export var SEEN_KEY = 'packages.mail.seen';
export function onMailChange(fn) { mailCbs.push(fn); return function () { mailCbs = mailCbs.filter(function (f) { return f !== fn; }); }; }
function notifyMail() { for (var i = 0; i < mailCbs.length; i++) try { mailCbs[i](liveMail); } catch (e) {} }
export function setLive(j) { liveMail = parseLive(j); notifyMail(); return liveMail; }
export function clearLive() { liveMail = null; notifyMail(); }
function pad2(n) { return (n < 10 ? '0' : '') + n; }
export function digestDay(m, now) {
  var d = now || new Date(), u = m && m.updated, t;
  if (u) { t = new Date(u); if (!isNaN(+t)) d = t; }
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
}
export function loadSeen() {
  var s = store(SEEN_KEY, null);
  if (!s || typeof s !== 'object') return null;
  var date = String(s.date || '');
  return date ? { date: date, count: nCount(s.count) } : null;
}
export function seeMail(m, now) {
  if (!m || !m.ready) return null;
  var s = { date: digestDay(m, now), count: m.mail && m.mail.count || 0 };
  save(SEEN_KEY, s);
  notifyMail();
  return s;
}
export function badgeLabel(n) { n = nCount(n); return !n ? '' : n > 9 ? '9+' : String(n); }
export function badgeCount(m, now) {
  // Today's mail count all day. Opening Mail does not clear it. Hides at 0; 9+ above 9.
  void now;
  if (!m || !m.ready) return 0;
  return m.mail && m.mail.count || 0;
}
export function mailBadge(m, now) { return badgeLabel(badgeCount(m, now)); }
var DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function mailDayOk(date) {
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date || ''), d;
  if (!m) return false;
  d = new Date(+m[1], +m[2] - 1, +m[3]);
  return d.getFullYear() === +m[1] && d.getMonth() === +m[2] - 1 && d.getDate() === +m[3];
}
export function mailDayParts(date) {
  var m, d;
  if (!mailDayOk(date)) return null;
  m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  d = new Date(+m[1], +m[2] - 1, +m[3]);
  return { day: DOW[d.getDay()], mon: MON[d.getMonth()], n: d.getDate() };
}
export function mailLetters(n) {
  n = nCount(n);
  return !n ? 'No mail' : n === 1 ? '1 letter' : n + ' letters';
}
export function mailDayLabel(date, count, today) {
  var p;
  if (date && date === today) return 'Today';
  p = mailDayParts(date);
  if (!p) return mailLetters(count);
  return p.day + ' ' + p.mon + ' ' + p.n + ' · ' + mailLetters(count);
}
export function parseMailDays(j, today) {
  var t = j && j.today && mailDayOk(j.today) ? String(j.today) : (mailDayOk(today) ? String(today) : '');
  var out = [], seen = {}, i, row, date;
  if (j && j.ok === true && Array.isArray(j.days)) {
    for (i = 0; i < j.days.length; i++) {
      row = j.days[i];
      date = row && mailDayOk(row.date) ? String(row.date) : '';
      if (!date || seen[date]) continue;
      seen[date] = 1;
      out.push({ date: date, count: nCount(row.count), image: !!row.image });
    }
  }
  if (t && !seen[t]) out.push({ date: t, count: 0, image: false });
  out.sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : 0; });
  return { today: t, days: out };
}
export function mailDayAt(days, date) {
  var i;
  for (i = 0; i < (days || []).length; i++) if (days[i].date === date) return days[i];
  return null;
}
export function canStepMailDay(days, current, dir) {
  var i;
  if (!days || !days.length) return false;
  for (i = 0; i < days.length; i++) if (days[i].date === current) break;
  if (i === days.length) i = 0;
  if (dir < 0) return i < days.length - 1;
  if (dir > 0) return i > 0;
  return false;
}
export function stepMailDay(days, current, dir) {
  var i, next;
  if (!days || !days.length) return current;
  for (i = 0; i < days.length; i++) if (days[i].date === current) break;
  if (i === days.length) i = 0;
  next = i + (dir < 0 ? 1 : dir > 0 ? -1 : 0);
  if (next < 0) next = 0;
  if (next >= days.length) next = days.length - 1;
  return days[next].date;
}
export function sampleMail() {
  return { ready: true, sample: true, mail: { count: 3, image: true, src: 'img/sample/mail-sample.gif' },
    usps: { delivering: 1, delivered: 0, tracking: ['4821'] },
    rows: [{ id: 's-mail-usps', sample: true, carrier: 'USPS', label: 'Sample: Birthday card from Sam', status: 'out_for_delivery', src: 'mail' }],
    on_the_way: [normalizeWay({ id: 's-way-1', sample: true, carrier: 'USPS', status: 'on_the_way', tracking: '4821',
      expected: 'MONDAY 16 NOV', by: '9 PM', latest: 'Arrived at USPS facility, AUSTIN, TX, Nov 11 12:11 am',
      history: [
        { text: 'Arrived at USPS facility, AUSTIN, TX', at: 'Nov 11 12:11 am' },
        { text: 'Departed USPS facility, DALLAS, TX', at: 'Nov 10 8:42 pm' },
        { text: 'Accepted at USPS Origin Facility', at: 'Nov 10 2:15 pm' }
      ] })] };
}
export function getMail() {
  if (liveMail) return liveMail;
  if (DEMO && store(SAMPLE_KEY, false)) return sampleMail();
  return emptyMail();
}
export function liveRows() { var m = getMail(); return m.ready ? m.rows : []; }
export function samplePackages() { return [{ id: 's1', sample: true, carrier: 'Amazon', label: 'Sample: Book for Alex', tracking: 'SAMPLE-0000-0001', status: 'shipped' }, { id: 's2', sample: true, carrier: 'USPS', label: 'Sample: Gift for Sam', tracking: 'SAMPLE-0000-0002', status: 'out_for_delivery' }]; }
export function getAll() {
  var real = loadManual().concat(loadImported(), haPackages()), mail = liveRows();
  if (DEMO && !real.length && store(SAMPLE_KEY, false)) return mail.concat(samplePackages());
  return real.concat(mail);
}
export function sortPackages(list) { var o = { out_for_delivery: 0, shipped: 1, ordered: 2, delivered: 3 }; return list.slice().sort(function (a, b) { return o[a.status] - o[b.status]; }); }
void haConnected;
