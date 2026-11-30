// v11-calfix follow-ups from Tester's v11 UX audit (B1 / H1-H11): calendar empty + error states, lane A on the device, notes cache.
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
const ls = {}; globalThis.localStorage = { getItem: k => ls[k] ?? null, setItem: (k, v) => { ls[k] = String(v); }, removeItem: k => { delete ls[k]; } };
const rd = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8'), src = f => rd('src/' + f);
const { S, calState, monthGrid } = await import('../src/v10/ui.js');
const config = (await import('../src/config.js')).default;
S.need = () => {};
const now = new Date(2026, 9, 29, 15, 26);

// B1(d): an empty grid says why
S.feed = null; S.cal = null; S.calRes = null;
assert.equal(calState(0), '', 'still loading: no banner');
assert.equal(calState(3), '', 'events: no banner');
S.calRes = config.calendars.map(() => ({ status: 'down', parsed: null }));
assert.equal(calState(0), 'err', 'bridge down, nothing cached -> unreachable');
S.calRes = config.calendars.map(() => ({ status: 'nocfg', parsed: null }));
assert.equal(calState(0), 'off', 'bridge has no calendar URLs -> not connected');
S.calRes = config.calendars.map((_, i) => ({ status: i ? 'nocfg' : 'ok', parsed: { events: [] } }));
assert.equal(calState(0), 'none', 'connected, nothing this month');
S.feed = { calendar: { from: 0, to: 9e15, events: [] } }; S.calRes = null;
assert.equal(calState(0), 'none', 'today.json calendar present -> empty month');
assert(/class="cst cst-none">No events this month</.test(monthGrid(2026, 9, false, now)), 'banner rendered in the grid');
// M-A: Week and Day show the same "unreachable" state as Month (the tile opens Week); L-A: a feed that reported an error with no events is not "No events"
{
  const MV = await import('../src/v10/more.js'), { parseToday } = await import('../src/v10/feed.js');
  const down = () => config.calendars.length ? config.calendars.map(() => ({ status: 'down', parsed: null })) : [{ status: 'down', parsed: null }];
  S.cal = { eventsBetween: () => [], cachedAll: () => null }; S.feed = null; S.calRes = down();
  const ncal = config.calendars.length; if (!ncal) config.calendars.push({ url: 'x' });
  assert(/cst cst-err">Calendar unreachable/.test(MV.maxWeek(now)), 'Week: unreachable banner');
  assert(/cst cst-err inl">Calendar unreachable/.test(MV.maxDay(now)), 'Day: unreachable banner');
  S.calRes = config.calendars.map(() => ({ status: 'ok', parsed: { events: [] } }));
  assert(/cst-none">No events this week/.test(MV.maxWeek(now)) && !/class="cst/.test(MV.maxDay(now)), 'empty week says so; Day keeps "Nothing planned yet"');
  S.feed = parseToday({ calendar: { ok: false, feed: 'error', from: '2026-10-01', to: '2026-11-30', events: [] } }, null, +now);
  assert.equal(S.feed.meta.calendar.err, true, 'feed error flagged');
  S.calRes = down();
  assert.equal(calState(0), 'err', 'feed error + ICS down -> unreachable, not "No events"');
  assert(/cst-err">Calendar unreachable/.test(monthGrid(2026, 9, false, now)), 'Month banner says unreachable');
  S.feed = parseToday({ calendar: { ok: false, feed: 'off', from: '2026-10-01', to: '2026-11-30', events: [] } }, null, +now);
  assert.equal(S.feed.meta.calendar.err, false, 'not set up is not an error');
  if (!ncal) config.calendars.length = 0;
  S.cal = null; S.calRes = null;
}
S.feed = null;
assert(/\.dark \.cst\{/.test(src('v10/v10.css')), 'banner has a dark variant');

// B1(a,b) + H11: the device serves and syncs today.json; pushed notes are cached across reloads
assert(/recipes\|packages\|countdowns\|notes\|settings\|chime\|today\|live\) ;;/.test(rd('device/frame-bridge/cgi-bin/data')), 'cgi-bin/data allows today + live');
const sync = rd('device/frame-bridge/frame-home-sync.sh');
assert(/get 65536 \/frame\/today\.json/.test(sync) && /'\{"v":1'\*\)/.test(sync) && /settings\n  today\n/.test(sync), 'sync pulls today.json (v1 only) each pass');
const dash = src('v10/dash.js');
assert(/cachePut\('v11\.notes', S\.notes\)/.test(dash) && /cacheGet\('v11\.notes'\)/.test(dash), 'notes cached + restored');
// H2 / H5 / H6: holiday + countdown tiles open the v10 Countdowns view; the feed's imageless item borrows the local picture
const { countdownList } = await import('../src/v10/feed.js');
const MO = await import('../src/v10/more.js');
const loc = [{ title: 'Road trip', date: '2026-11-19', image: 'img/countdowns/new-car.jpg' }];
let cl = countdownList([{ title: 'Road trip', date: '2026-11-19' }, { title: 'road trip', date: '2026-11-19' }, { title: 'Trip', date: '2026-12-01' }], loc, now);
assert.equal(cl.length, 2, 'deduped by title + date'); assert.equal(cl[0].image, 'img/countdowns/new-car.jpg', 'image filled from config');
cl = countdownList([{ title: 'Anniversary', date: '2026-12-05' }], [{ title: 'Anniversary', date: '2019-12-05', yearly: true, image: 'img/countdowns/anniv.jpg' }], now);
assert.equal(cl[0].image, 'img/countdowns/anniv.jpg', 'M-C: yearly countdown matches on title + month/day');
assert.equal(countdownList([{ title: 'Anniversary', date: '2026-12-06' }], [{ title: 'Anniversary', date: '2019-12-05', yearly: true, image: 'x.jpg' }], now)[0].image, '', 'different day: no match');
cl = countdownList(null, loc, now); assert.equal(cl[0].title, 'Road trip', 'no feed: local list');
cl = countdownList([], loc, now); assert.equal(cl[0].title, 'Road trip', 'empty pulled list falls back to local');
cl = countdownList([{ title: 'Trip', date: '2026-12-01' }], loc, now); assert.deepEqual(cl.map(c => c.title), ['Trip'], 'non-empty pulled list wins');
assert(/'sq holt nopad', '#countdowns'/.test(dash) && /'sq wxsq nopad', '#weather'/.test(dash) && !/app\/today/.test(dash), 'holiday tile routes to #countdowns, the weather card (countdown slot) to #weather');
const cv = MO.maxCountdowns(now);
assert(/Halloween<\/div><div class="cdcd">Sat Oct 31<\/div><div class="cdcn">2 <small>days/.test(cv), 'holiday card');
assert(/New Year&#39;s Day|New Year's Day/.test(cv) && /Fri Jan 1<\/div><div class="cdcn">64 <small>days/.test(cv), 'chained holidays count from today');

// H9: Settings status follows what the frame fetched itself; "Not set up" is not "Not reachable"
{
  const { health, healthBad } = await import('../src/v10/feed.js');
  const T = +now, row = (rs, k) => rs.find(r => r[0] === k);
  const okCal = { n: 1, res: [{ status: 'ok', parsed: {}, cached: false, t: T - 60e3 }] };
  let rs = health(null, true, T, { fh: 'none', wx: { t: T - 5 * 60e3, failed: false }, cal: okCal });
  assert.deepStrictEqual(row(rs, 'Frame Home'), ['Frame Home', 'Not set up', false], 'no today.json on the bridge (404) is not "unreachable"');
  assert.deepStrictEqual(row(rs, 'Weather'), ['Weather', 'Up to date', false], 'weather tile fed by its own fetch -> up to date');
  assert.deepStrictEqual(row(rs, 'Calendar'), ['Calendar', 'Up to date', false], 'ICS fetched -> up to date');
  assert.equal(healthBad(rs), '', 'green while every tile has fresh data');
  rs = health(null, true, T, { fh: 'down', wx: { t: 0, failed: true }, cal: { n: 1, res: [{ status: 'down', parsed: null }] } });
  assert.deepStrictEqual(rs.slice(1).map(r => r[1]), ['Not reachable', 'Not reachable', 'Not reachable']);
  assert.equal(healthBad(rs), 'Frame Home not reachable');
  rs = health(null, true, T, { fh: 'none', wx: null, cal: { n: 1, res: [{ status: 'down', parsed: {}, cached: true, t: T - 2 * 3600e3 }] } });
  assert.deepStrictEqual(row(rs, 'Calendar'), ['Calendar', 'Updated 2 h ago', false], 'cached ICS within 6 h is fine, with its age');
  assert.deepStrictEqual(row(health(null, true, T, { fh: 'off', cal: { n: 0 } }), 'Calendar'), ['Calendar', 'Not set up', false]);
  assert.deepStrictEqual(row(health(null, true, T, { fh: undefined, cal: { n: 1, res: null } }), 'Frame Home'), ['Frame Home', 'Checking…', false], 'pending is not amber');
  assert(/S\.todayRes = r/.test(src('v10/dash.js')) && /health\(f, wifiNow\(\)\.connected, [^)]*, o\)/.test(src('v10/more.js')), 'wired to the real fetch results');
}

// M9 (M6-M8 lived on pages 2/3, gone 11/9)
{
  const more = await import('../src/v10/more.js');
  var setHtml = more.maxSettings(now).replace(/<div class="row[^"]*"[^>]*data-act="(?:snow|autodim|photo)"[^>]*>[\s\S]*?<\/div>/g, '');
  assert(!/class="tog/.test(setHtml), 'M9: Settings has no fake toggle (Snow, Auto-dim and Photo are working ones)');
}
// M-E (Tester): M5 dots hidden behind full-screen views, M11 active-seg pulse/reset, M13 48 px segments + Prev/Next, M14 row feedback
{
  const css = src('v10/v10.css'), d = src('v10/dash.js');
  assert(!/id="dots"/.test(readFileSync(new URL('../index.html', import.meta.url), 'utf8')) && !/#dots/.test(css), 'M5: one page, no page dots at all');
  assert(/\.seg6 span,\.seg span\{min-height:48px/.test(css) && /\.nb\{min-height:48px/.test(css) && /\.chip\{pointer-events:none\}/.test(css), 'M13: 48 px targets; chips defer to their cell');
  assert(/if \(to === route\)/.test(d) && /pulse\(el\)/.test(d) && /aria-current="true"/.test(src('v10/ui.js')), 'M11: active segment answers');
  assert(/Opening Android Wi-Fi/.test(d) && /frame bridge offline/.test(d) && /Restarting…/.test(d), 'M14: Other networks / Restart give feedback');
}
// L-B (Tester): today.json calendar ~22 h old. ICS live -> the tile shows the ICS (no pill) and Settings says Up to date;
// ICS not live -> the tile keeps the old feed data with a dated pill and Settings says how old it is.
{
  const { health } = await import('../src/v10/feed.js'), UI = await import('../src/v10/ui.js');
  const T = +now, t = T - 22 * 3600e3, f = { now: T, meta: { calendar: { t, stale: false }, weather: { t: T, stale: false } }, calendar: { from: 0, to: 9e15, events: [] }, weather: {} };
  const live = [{ status: 'ok', parsed: {}, cached: false, t: T - 60e3 }], cached = [{ status: 'down', parsed: {}, cached: true, t: T - 2 * 3600e3 }];
  const cal = rs => rs.find(r => r[0] === 'Calendar');
  S.feed = f; S.calRes = live;
  assert.deepStrictEqual(cal(health(f, true, T, { fh: 'ok', cal: { n: 1, res: live } })), ['Calendar', 'Local file only', true], 'old feed, page on its local file: amber');
  assert.equal(UI.calOld(now), 0, 'ICS live: no Old data pill');
  S.calRes = cached;
  assert.deepStrictEqual(cal(health(f, true, T, { fh: 'ok', cal: { n: 1, res: cached } })), ['Calendar', 'Updated 22 h ago', true]);
  assert.equal(UI.calOld(now), t);
  assert.match(UI.oldPill(t, now), />Old · Oct 28</, 'pill dates non-today data, short');
  assert.match(UI.oldPill(T - 3600e3, now), />Old · 2:26 PM</, 'today: time only'); assert.match(UI.oldPill(-1, now), />Old data</);
  const off = { now: T, meta: { calendar: { off: true }, weather: { t: T, stale: false } }, weather: {} };
  assert.deepStrictEqual(cal(health(off, true, T, { fh: 'ok', cal: { n: 1, res: live } })), ['Calendar', 'Local file only', true], 'Frame Home calendar off -> local-file fallback is amber');
  assert.deepStrictEqual(cal(health(off, true, T, { fh: 'ok', cal: { n: 1, res: cached } })), ['Calendar', 'Local file · updated 2 h ago', true], 'with the age when the page knows it');
  assert.deepStrictEqual(cal(health(off, true, T, { fh: 'ok' })), ['Calendar', 'Not set up in Frame Home', true]);
  S.feed = null; S.calRes = null;
}
// L-C: no Worker (node, old WebView, file://) -> parseAsync parses on the main thread
{
  const { parseAsync } = await import('../src/lib/calendar-data.js'), { parseICS } = await import('../src/lib/ics.js');
  const ics = 'BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:a\nSUMMARY:Alex dinner\nDTSTART:20261029T190000\nDTEND:20261029T200000\nEND:VEVENT\nEND:VCALENDAR\n';
  assert.equal(typeof Worker, 'undefined');
  assert.deepStrictEqual(await parseAsync(ics), parseICS(ics));
}
// Lows: L1 Settings says v11, __FRAME_BRIDGE only in VITE_STAGING builds (L3 Scenes was removed 11/16)
assert.match(readFileSync(new URL('../src/v10/more.js', import.meta.url), 'utf8'), /class="stver">v11 · ' \+ \(typeof __BUILD__ !== 'undefined' \? __BUILD__ : 'dev'\)/);
assert.match(readFileSync(new URL('../src/lib/calendar-data.js', import.meta.url), 'utf8'), /STAGING && typeof window/);
// L-N2: a bridge 404/500 on Other networks shows the failure text (readable CORS response, not no-cors)
assert.match(src('v10/dash.js'), /fetch\(openUrl\('wifi'\), \{ cache: 'no-store' \}\)\.then\(function \(r\) \{ if \(!r\.ok\) throw r;/);
console.log('v11-ux ok');
