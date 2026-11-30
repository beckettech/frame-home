import assert from 'node:assert';
globalThis.window = globalThis; const ls = {}; globalThis.localStorage = { getItem: k => ls[k] ?? null, setItem: (k, v) => { ls[k] = v; }, removeItem: k => { delete ls[k]; }, key: () => null, length: 0 };
const { ageText } = await import('../src/lib/weather.js');
const t = new Date(2026, 9, 15, 14, 14).getTime(), now = t + 30000;
assert.equal(ageText(t, now), 'Updated just now');
assert.equal(ageText(t, now, true), 'Offline · last updated 2:14 PM', 'offline shows the real time, never "just now"');
assert.match(ageText(t, t + 86400000 * 2, true), /^Offline · last updated 10\/15 2:14 PM$/);
console.log('weather ok');
// Offline only when ALL reporting sources fail; navigator.onLine is ignored (stale after a late Wi-Fi join). One feed down (calendar) is not offline (Node 21+ has a read-only global navigator: set it only when missing)
{ const O = await import('../src/lib/offline.js'), W = await import('../src/lib/weather.js');
  if (!globalThis.navigator) globalThis.navigator = { onLine: true }; globalThis.document = { createElement: () => ({ style: {} }), body: { appendChild() {}, classList: { add() {}, remove() {} } } };
  assert.equal(O.isOffline(), false); assert.equal(W.wxOffline(), false);
  let ev = []; O.onOfflineChange(v => ev.push(v));
  O.markFailed('weather', false); O.markFailed('cal0', true);
  assert.equal(O.isOffline(), false, 'calendar absent/failed alone is not offline'); assert.equal(W.wxOffline(), false);
  O.markFailed('weather', true); assert.equal(O.isOffline(), false, 'weather + calendar alone is not offline');
  O.markFailed('door', true); O.markFailed('fh', true); assert.equal(O.isOffline(), true, 'door + Frame Home + calendar failing => offline');
  const t = Date.now() - 1000; assert.match(W.ageText(t, null, W.wxOffline()), /^Offline · last updated /);
  O.markFailed('door', false); O.markFailed('fh', false);
  O.markFailed('weather', false); assert.equal(O.isOffline(), false);
  O.markFailed('cal0', false);
  navigator.onLine = false; assert.equal(O.isOffline(), false, 'navigator.onLine alone is ignored (stale after late Wi-Fi join)'); navigator.onLine = true;
  await new Promise(r => setTimeout(r, 5)); assert.deepEqual(ev, [true, false]); }
{ const O = await import('../src/lib/offline.js'); // frame scenario: a stale navigator.onLine flag must not hide working feeds
  O.markFailed('cal1', true); O.markFailed('cal1', null); assert.equal(O.isOffline(), false, 'null drops a feed from the vote (nocfg 404)');
  navigator.onLine = false; O.markFailed('cal0', true); assert.equal(O.isOffline(), false, 'browser offline + only a calendar failing is not offline'); O.markFailed('cal0', false); O.markFailed('weather', true); assert.equal(O.isOffline(), false, 'browser offline + weather failing is not offline while another feed is ok');
  navigator.onLine = true; assert.equal(O.isOffline(), false, 'cal0 ok, so not every feed failed'); O.markFailed('weather', false); }
// refresh(): bridge succeeds, https never attempted when served from 127.0.0.1; https is the fallback; success = online + fresh
{ const O = await import('../src/lib/offline.js'), W = await import('../src/lib/weather.js');
  const body = { current_weather: { temperature: 80, weathercode: 1 }, daily: { time: ['2026-10-15'], temperature_2m_max: [85], temperature_2m_min: [70], weathercode: [1], precipitation_probability_max: [10] } };
  let urls = []; globalThis.fetch = async u => { urls.push(u); if (u.startsWith('https://')) throw new TypeError('net_error -202'); return { ok: true, json: async () => body }; };
  globalThis.location = { hostname: '127.0.0.1' }; O.markFailed('cal0', true);
  const r = await W.refresh();
  assert.deepEqual(urls.map(u => u.split('?')[0]), ['http://127.0.0.1:8765/cgi-bin/weather'], 'bridge first, no https attempt');
  assert.equal(O.isOffline(), false); assert.equal(W.wxOffline(), false); assert.ok(Date.now() - r.t < 5000, 'fresh timestamp');
  assert.match(W.ageText(r.t, null, W.wxOffline()), /^Updated just now$/);
  urls = []; globalThis.fetch = async u => { urls.push(u); if (u.startsWith('http://')) throw new TypeError('bridge down'); return { ok: true, json: async () => body }; };
  await W.refresh(); assert.deepEqual(urls.map(u => u.split(':')[0]), ['http', 'https'], 'https fallback'); assert.equal(W.wxOffline(), false);
  globalThis.location = { hostname: 'example.com' }; urls = []; globalThis.fetch = async u => { urls.push(u); return { ok: true, json: async () => body }; };
  await W.refresh(); assert.match(urls[0], /^https:/, 'non-local pages try https first');
  globalThis.fetch = async () => { throw new Error('x'); }; await W.refresh(); assert.equal(O.isOffline(), false, 'weather + calendar alone is not offline');
  O.markFailed('door', true); O.markFailed('fh', true); assert.equal(O.isOffline(), true, 'door + Frame Home + calendar failing => offline');
  console.log('weather bridge ok'); }
// honest freshness: weather's own failed fetch shows Offline + the real last-update time even when another feed (calendar) is fine;
// a later bridge success clears it (no Offline after success)
{ const O = await import('../src/lib/offline.js'), W = await import('../src/lib/weather.js');
  const body = { current_weather: { temperature: 80, weathercode: 1 }, daily: { time: ['2026-10-15'], temperature_2m_max: [85], temperature_2m_min: [70], weathercode: [1], precipitation_probability_max: [10] } };
  globalThis.location = { hostname: '127.0.0.1' }; globalThis.fetch = async () => ({ ok: true, json: async () => body });
  O.markFailed('cal0', false); const ok = await W.refresh(); assert.equal(W.wxOffline(), false);
  globalThis.fetch = async () => { throw new Error('down'); }; const kept = await W.refresh();
  assert.equal(O.isOffline(), false, 'calendar is fine, so the page is not offline'); assert.equal(kept.t, ok.t, 'cached values keep their real fetch time');
  assert.equal(W.wxOffline(), true, 'weather fetch failed -> weather says so');
  assert.match(W.ageText(kept.t, kept.t + 5000, W.wxOffline()), /^Offline · last updated \d+:\d\d [AP]M$/, 'never "Updated just now" for cached values after a failure');
  globalThis.fetch = async () => ({ ok: true, json: async () => body }); await W.refresh();
  assert.equal(W.wxOffline(), false, 'bridge success must not show Offline');
  console.log('weather honest-state ok'); }

