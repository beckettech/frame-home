// v11 frame side: sticky notes, local events, `cal` refetch hint, door ring still, Settings health dot, LightningRadar bolt
import assert from 'node:assert';
import fs from 'node:fs';
const { parseToday, changed, notesOf, liveNotes, note, oldData, health, healthBad } = await import('../src/v10/feed.js');
const { plan } = await import('../src/v10/events.js');
const { stickies, chip } = await import('../src/v10/ui.js');
const { who, WHO } = await import('../src/v10/model.js');
const live = await import('../src/v10/live.js');
const config = (await import('../src/config.js')).default;
const fx = n => JSON.parse(fs.readFileSync(new URL('../src/v10/fixtures/' + n, import.meta.url)));
const src = p => fs.readFileSync(new URL('../src/' + p, import.meta.url), 'utf8');
const T = Date.parse('2026-10-28T19:00:00-04:00'); // the fixture day, evening
const MID = Date.parse('2026-10-29T00:00:00-04:00') / 1000;

// ---- feed: notes, `now`, local events, ok:false calendars
const t = parseToday(fx('today.json'), null, T);
assert.equal(t.now, Date.parse('2026-10-28T18:00:00-04:00'), 'top-level `now` parsed (staleness clock)');
assert.equal(t.notes.length, 4, 'all four sample notes live before midnight');
assert.deepStrictEqual(t.notes.map(n => n.from), ['Sam', 'Alex', 'Sam', 'Alex'], 'newest first');
assert(t.notes.every(n => n.from === 'Alex' || n.from === 'Sam'));
assert.equal(t.meta.notes.rev, 'n4e1a7c2');
assert.equal(parseToday(fx('today.json'), null, MID * 1000).notes.length, 0, 'expired at midnight (server `expires` honoured)');
const loc = t.calendar.events.filter(e => e.local);
assert.equal(loc.length, 2, 'local events kept'); assert(loc.every(e => e.uid.indexOf('l-') === 0));
assert(/ loc"/.test(chip(loc[0])) && !/ loc"/.test(chip(t.calendar.events.find(e => !e.local))), 'local chip gets the dashed edge class');
assert.equal(who(loc[0]), 'n', 'blank-who local event is neutral (no colour)'); assert.equal(WHO.n, 'A+S');
assert.equal(t.meta.calendar.off, false);
const st = parseToday(fx('today-stale.json'), t, T);
assert.equal(st.calendar.events.length, 2, 'not_configured still renders its local events');
assert.equal(st.meta.calendar.off, true, "feed:'off' = not set up");
assert.equal(oldData(st, 'calendar', T), 0, 'not set up -> no old-data badge');
assert.notEqual(oldData(st, 'weather', T), 0, 'a real failure still badges');
const er = fx('today.json'); Object.assign(er.calendar, { ok: false, stale: true, feed: 'error' });
const pe = parseToday(er, null, T);
assert(pe.calendar.events.length > 50 && !pe.meta.calendar.off && oldData(pe, 'calendar', T), 'feed error: events rendered + badge');
assert.equal(parseToday(Object.assign(fx('today.json'), { notes: { ok: false, stale: true, t: 0, err: 'parse', items: [] } }), t, T).notes, null, 'broken notes section -> keep the last good');
assert(changed(t, parseToday(Object.assign(fx('today.json'), { notes: { ok: true, rev: 'x', items: [] } }), t, T)).notes, 'notes rev change -> re-render');

// ---- defensive caps: 20 notes, 120 chars (no split surrogate), Alex/Sam only, 200 local events, 60-char local titles
const many = Array.from({ length: 25 }, (_, i) => ({ id: 'n' + i, from: i % 2 ? 'Alex' : 'Sam', text: 'note ' + i, created: 1000 + i, expires: MID }));
assert.equal(notesOf(many, T).length, 20, 'max 20 notes');
assert.equal(note({ id: 'a', from: 'Alex', text: 'x'.repeat(300), expires: MID }).text.length, 120, 'text cut to 120');
assert.equal(note({ id: 'a', from: 'Alex', text: 'x'.repeat(119) + '\ud83d\ude00', expires: MID }).text.length, 119, 'no half emoji');
assert.equal(note({ id: 'a', from: 'Someone', text: 'hi', expires: MID }), null, 'only Alex and Sam');
assert.equal(note({ id: 'a', from: 'Alex', text: '   ', expires: MID }), null, 'blank dropped');
assert.equal(notesOf([many[0], many[0]], T).length, 1, 'deduped by id');
assert.equal(liveNotes([{ expires: MID }], MID * 1000).length, 0, 'past expiry hidden by the 30 s tick');
const big = fx('today.json');
big.calendar.events = big.calendar.events.concat(Array.from({ length: 230 }, (_, i) => ({ id: 'l-' + i, s: '2026-10-25T10:00', e: '2026-10-25T11:00', all: false, title: 'y'.repeat(90), who: '', local: true })));
const pb = parseToday(big, null, T), bl = pb.calendar.events.filter(e => e.local);
assert.equal(bl.length, 200, 'max 200 local events'); assert.equal(bl.find(e => e.title[0] === 'y').title.length, 60, 'local title cut to 60');

// ---- stickies: max 3 + "+N more", escaped, newest gets the fade-in class only when fresh
const h4 = stickies(t.notes, t.notes[0].id);
assert.equal((h4.match(/class="stk /g) || []).length, 3, 'three stickies'); assert(/>\+1 more</.test(h4), '+N more');
assert(/class="stk e s1 new"/.test(h4) && (h4.match(/ new"/g) || []).length === 1, 'fresh note fades in');
assert(!/more</.test(stickies(t.notes.slice(0, 3))), 'no pill at 3');
assert.equal(stickies([]), '', 'no notes -> nothing');
assert(/&lt;b&gt;/.test(stickies([note({ id: 'z', from: 'Alex', text: '<b>hi</b>', expires: MID })])), 'escaped');
const css = src('style.css');

// ---- lane B: note / note_del / cal are data, never a banner; door ring carries a snap rev
['note', 'note_del', 'cal'].forEach(k => assert.equal(plan({ type: 'info', kind: k, title: 'x' }, { near: 0 }, T, false), null, k + ' -> no banner'));
const ring = plan({ type: 'door', kind: 'ring', title: 'Someone is at the door', chime: 'door', quiet: 'soft', snap: '1a2b3c4d' }, { near: 0 }, T, false);
assert.equal(ring.snap, '1a2b3c4d'); assert.equal(ring.go, 'door');
assert.equal(plan({ type: 'door', kind: 'ring', title: 'x', snap: '/live/door.jpg' }, { near: 0 }, T, false).snap, '', 'old path form -> no still');
assert.equal(plan({ type: 'door', kind: 'package', title: 'x', snap: '1a2b3c4d' }, { near: 0 }, T, false).snap, '', 'package -> no still');
const dash = src('v10/dash.js');
assert(/kind === 'note' \|\| e\.kind === 'note_del' \|\| e\.kind === 'cal'\)\) return onData\(e\);[^\n]*\n  var p = plan\(/.test(dash), 'data kinds handled before plan()');
assert(/notesOf\(\[e\.note\]\.concat\(S\.notes\)/.test(dash) && /n\.id !== String\(e\.noteId\)/.test(dash), 'note adds (deduped), note_del removes by noteId');
assert(/function calKick\(\) \{ if \(calT \|\| !calWant \|\| !awake\(\)\) return; calT = setTimeout\(function \(\) \{ calT = 0; if \(!awake\(\)\) return;[^]*?\}, 2e3\); \}/.test(dash), 'cal: 2 s debounce, awake only');
assert(/tickN % 15 === 0/.test(dash) && /if \(!doorT\) doorKick\(\); calKick\(\);/.test(dash), 'a cal heard asleep runs on wake');
assert(/tickN % 30 === 0\) expireNotes/.test(dash), '30 s expiry tick (coalesced)');
assert(/img\.decode \? img\.decode\(\)[^]*?if \(t\) t\.src = url/.test(dash), 'ring still decoded off-DOM, then swapped');
assert(/route === 'door' \? 500 : 1000/.test(dash), '2 fps door view / 1 fps banner');
assert(/if \(\(!big && !up\) \|\| !awake\(\)\) return ringStop\(\);/.test(dash), 'stops on dismiss / 30 s auto-dismiss / sleep');
assert(/No live image/.test(src('v10/v10.css')) && /data-down/.test(dash) && /^<span class="old">No live image · Updated \d{1,2}:\d{2} [AP]M<\/span>$/.test((await import('../src/v10/more.js')).doorCap({ url: 'x', at: T - 6 * 60e3, err: true }, T)), 'unreachable -> last frame + caption: err + frame = exactly "No live image · Updated h:mm AM/PM"');
assert(/if \(box\) box\.toggleAttribute\('data-down', doorDown\);/.test(dash) && !/removeAttribute\('data-down'\)/.test(dash) && /doorDown = j\.ok === false/.test(dash), 'door.json ok:false while the jpg still serves -> a good pull keeps the No live image caption');
assert(/return !!j && j\.configured !== false;/.test(dash) && /x && x\.status === 404 \? false : null/.test(dash) && /if \(bellOn\) camState\(true\); else if \(r\[0\] !== null\) camState\(r\[0\]\);/.test(dash), 'configured:false / 404 (and no HA doorbell) -> No camera yet');
assert(/clearTimeout\(doorT\); doorT = 0; if \(!S\.door \|\| !hasCamera\(\)\) return;[^\n]*\n  if \(ring\) return;/.test(dash), 'ring session owns the door pulls');
assert(fx('door.json').configured === true && fx('events.json').events[0].snap === '1a2b3c4d', 'fixtures on the v11 shapes');
const v10css = src('v10/v10.css');
assert(/\.evp\{flex:0 0 256px;height:144px/.test(v10css), 'banner still 256x144 stage = 320x180 panel');
assert(/\.dmimg img\{object-fit:contain\}/.test(v10css), 'door view letterboxed');

// ---- health dot
const ok = health(t, true, t.now + 5 * 60e3);
assert.equal(healthBad(ok), '', 'fresh -> green');
assert.equal(healthBad(health(t, false, t.now)), 'Wi-Fi off');
assert.equal(healthBad(health(t, true, t.now + 21 * 60e3)), 'Frame Home not reachable', 'today.json > 20 min old by `now`');
assert.equal(healthBad(health(null, true, T)), 'Frame Home not reachable', 'no feed yet');
const sw = fx('today.json'); sw.weather.stale = true;
assert.equal(healthBad(health(parseToday(sw, null, T), true, t.now)), 'Weather not updating');
assert.equal(healthBad(health(pe, true, t.now)), 'Calendar not updating');
const so = health(Object.assign(parseToday(fx('today-stale.json'), t, T), { now: t.now }), true, t.now);
assert.deepStrictEqual(so.find(r => r[0] === 'Calendar'), ['Calendar', 'Not set up in Frame Home', true], 'Frame Home calendar off / not_configured is amber (calendar-sync-diag 11/10)');
const sk = Object.assign(parseToday(sw, null, T), {}); sk.meta.weather.t = t.now - 40 * 60e3; // stale for 40 min on the server's clock
assert.deepStrictEqual(health(sk, true, t.now - 3 * 3600e3).find(r => r[0] === 'Weather'), ['Weather', 'Updated 40 min ago', true], 'age on the server clock, not the (skewed / ?at) device clock');
sk.meta.weather.t = t.now; assert.deepStrictEqual(health(sk, true, t.now).find(r => r[0] === 'Weather'), ['Weather', 'Not updating', true], 'amber never says "just now"');
const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
assert(/<div id="dim"><\/div>/.test(html) && !/id="ssn"/.test(html) && !/id="idle"/.test(html), 'auto-dim layer stays; screensaver overlay is gone');
assert(/healthKey\(clockNow\(\)\)/.test(dash) && /healthCheck\(\);\n  \}/.test(dash), 'page 2 re-renders only when the health text changes (per minute + per feed)');

// ---- LightningRadar: SVG bolt with the CSS colour (no emoji glyph)
const lr = src('components/LightningRadar.js');
assert(!/\u26a1/.test(lr) && /fill="currentColor"/.test(lr), 'bolt is an inline SVG');
assert(/html:not\(\[data-theme=dark\]\) #lightning \.lt-bolt\{color:#a87d00\}/.test(src('components/LightningRadar.css')));

// ---- 401 is still fine: key dropped and re-read, the error surfaces (cal refetch swallows it; lane A keeps polling)
const saved = { fh: config.frameHome, db: config.dataBridge }, calls = [], realFetch = globalThis.fetch;
config.frameHome = Object.assign({}, config.frameHome, { live: 'http://frame-home.test' }); config.dataBridge = '/cgi-bin/data';
let status = 401;
globalThis.fetch = (u) => { calls.push(String(u)); return Promise.resolve(/\?f=live$/.test(u) ? { ok: true, status: 200, json: () => ({ k: 'test-only' }) } : { ok: status === 200, status, json: () => ({ v: 1 }) }); };
await assert.rejects(live.liveToday(), (e) => e.status === 401);
status = 200; assert.deepStrictEqual(await live.liveToday(), { v: 1 });
assert.equal(calls.filter(u => /\?f=live$/.test(u)).length, 2, '401 -> key re-read once');
assert(calls.includes('http://frame-home.test/live/today.json'));
assert(/liveToday\(\)\)\.then\(function \(j\) \{ if \(!isToday\(j\)\) return;[^\n]*, function \(\) \{\}\);/.test(dash), 'cal refetch failure is swallowed');
// §13 door URLs: first pull after a door event pins ?snap=<rev>, refreshes are ?live=1&n=<counter>, the tile stays ?w=
assert.equal(live.doorQ('1a2b3c4d', 0), '?snap=1a2b3c4d'); assert.equal(live.doorQ('', 3), '?live=1&n=3');
status = 200; calls.length = 0; globalThis.fetch = (u) => { calls.push(String(u)); return Promise.resolve(/\?f=live$/.test(u) ? { ok: true, status: 200, json: () => ({ k: 'test-only' }) } : { ok: true, status: 200, blob: () => new Blob(['x']) }); };
await live.doorSnap(0, live.doorQ('1a2b3c4d', 0)); await live.doorSnap(0, live.doorQ('', 1)); await live.doorSnap(320);
assert.deepEqual(calls.filter(u => /door\.jpg/.test(u)).map(u => u.replace(/^.*door\.jpg/, '')), ['?snap=1a2b3c4d', '?live=1&n=1', '?w=320']);
assert(/var q = doorQ\(r\.n \? '' : r\.rev, r\.n\); r\.n\+\+;/.test(dash) && /ring = \{ rev: rev, n: 0 \}/.test(dash), 'ring: snap once per door event, then live=1&n=');
globalThis.fetch = realFetch; config.frameHome = saved.fh; config.dataBridge = saved.db;
console.log('v11 features ok');
