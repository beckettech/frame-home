// Alex 11/9: the home page shows one key thing per tile, taps open the details; the calendar bar (and a pinch) switches
// Month <-> Week in place; no weather strip; one header bar; Who's home retired; the page reports its build id.
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { pincher, PINCH_IN, PINCH_OUT } from '../src/v10/pinch.js';
import { homeWeek, fitChips, FIT, WK_HEAD, S, photosTile } from '../src/v10/ui.js';
import { beatUrl, buildOf } from '../src/lib/beat.js';

const src = f => readFileSync(new URL('../src/' + f, import.meta.url), 'utf8');
const dash = src('v10/dash.js'), css = src('v10/v10.css');

// ---- pinch: synthetic two-finger touches
const T = (...p) => p.map(([x, y]) => ({ clientX: x, clientY: y }));
let got = [];
const p = pincher((dir, mid) => got.push([dir, mid]));
assert.equal(p.start(T([100, 100])), false, 'one finger is not a pinch');
assert.equal(p.move(T([100, 100])), false);
assert.equal(p.start(T([100, 100], [300, 100])), true, 'two fingers start a pinch');
assert.equal(p.move(T([110, 100], [290, 100])), true); assert.equal(got.length, 0, 'ratio 0.9: below the threshold, nothing yet');
p.move(T([150, 100], [250, 100])); assert.deepEqual(got, [['in', { x: 200, y: 100 }]], 'fingers closing to 0.5: pinch in (month), midpoint kept');
p.move(T([190, 100], [210, 100])); p.move(T([0, 100], [600, 100])); assert.equal(got.length, 1, 'fires once per gesture');
p.end(T([0, 100])); p.end([]);
got = []; p.start(T([200, 200], [240, 200])); p.move(T([180, 200], [260, 200])); assert.deepEqual(got.map(g => g[0]), ['out'], 'fingers spreading: pinch out (week)');
assert.ok(p.eatsTap(), 'the tap right after a pinch is eaten');
assert.ok(!p.eatsTap(Date.now() + 600), 'a later tap goes through');
assert.ok(!pincher(() => {}).eatsTap(), 'no pinch yet: taps go through');
got = []; const q = pincher(d => got.push(d)); q.start(T([0, 0], [100, 0])); q.move(T([0, 0], [100 * PINCH_OUT - 1, 0])); q.move(T([0, 0], [100 * PINCH_IN + 1, 0]));
assert.equal(got.length, 0, 'thresholds are 0.8 / 1.25');
assert.match(dash, /touchstart', function \(e\) \{ if \(onCal\(e\) && pinch\.start\(e\.touches\)\) e\.preventDefault\(\); \}, \{ passive: false \}/, 'a second finger on the calendar starts the pinch (no page swipe to cancel)');
assert.match(dash, /touchmove', function \(e\) \{ if \(e\.touches\.length >= 2 && pinch\.move\(e\.touches\)\) e\.preventDefault\(\); \}, \{ passive: false \}/, 'two-finger moves never zoom the page');
assert.match(dash, /if \(pinch\.eatsTap\(\)\) return;/, 'the click a pinch leaves behind is dropped');
assert.match(css, /\.tile\.cal\{touch-action:none\}|\.tile\.cal\{[^}]*touch-action:none/, 'the calendar card is touch-action:none');
assert.match(dash, /if \(dir === 'in'\) \{ setCal\('month'\); return; \}/);
assert.match(dash, /closest\('\[data-day\]'\)[\s\S]{0,200}at = addDays\(d, -d\.getDay\(\)\)/, 'pinch out on a month day opens that week');

// ---- Month/Week toggle in the calendar bar
assert.match(dash, /<div class="calhd' \+ th\.c \+ '"' \+ th\.s \+ ' data-act="calv" role="button"/, 'the whole calendar bar is the toggle (th: the month theme)');
assert.match(dash, /if \(p\[0\] === 'calv'\) \{ if \(!isMax\(route\)\) setCal\(calMode === 'week' \? 'month' : 'week'\); return; \}/);
assert.match(dash, /LEGEND\.replace\('class="legend"', 'class="legend" data-act="legend"'\)/, 'A / S / A+S chips are not the toggle');
assert.match(dash, /if \(p\[0\] === 'legend'\) return;/);
assert.match(dash, /store\('homeCal', 'month'\) === 'week' \? 'week' : 'month'/, 'defaults to month, remembers the last choice');
assert.match(dash, /save\('homeCal', m\)/);
assert.match(css, /\.tile\.cal \.calhd\{height:48px/, 'bar is a 48px tap target');
assert.match(css, /\.calhd \.cvt span\{height:30px/, 'visible Month/Week segment');

// ---- the home week view
const ev = (d, h, t, w) => ({ uid: d + t, title: t, start: +new Date(2026, 10, d, h), end: +new Date(2026, 10, d, h + 1), allDay: false, who: w });
S.feed = { calendar: { from: +new Date(2026, 9, 1), to: +new Date(2026, 11, 31), events: [ev(9, 7, 'Gym'), ev(9, 17, 'Pick up dry cleaning'), ev(9, 18, 'Pilates'), ev(9, 19, 'Dinner at home'), ev(9, 20, 'Late call'), ev(9, 21, 'Pack bags'), ev(9, 22, 'Read'), ev(10, 7, 'Gym')] }, meta: { calendar: { t: Date.now(), stale: false, has: true } } };
const wk = homeWeek(new Date(2026, 10, 8), new Date(2026, 10, 9, 9, 30), 240);
assert.equal((wk.match(/class="hwd/g) || []).length, 7, 'seven day columns');
assert.match(wk, /class="hwd today" data-day="2026-11-9"/, 'today marked; each day carries data-day (tap = Day view)');
assert.match(wk, /style="margin-top:\d+px" class="chip c-[a-z]+">[^<]/, 'chips carry the B/E colour and the full title (no time on the home card, Alex 11/9)');
const mon = wk.slice(wk.indexOf('data-day="2026-11-9"'), wk.indexOf('data-day="2026-11-10"')), shown = (mon.match(/class="chip/g) || []).length;
assert.ok(shown >= 3 && shown < 7, 'a busy day shows what fits');
assert.match(mon, new RegExp('\\+' + (7 - shown) + ' more'), 'the rest is counted in +N more');
assert.equal(fitChips([{ title: 'a' }, { title: 'b' }], 200, FIT.wk).chips.length, 2);
assert.equal(fitChips([{ title: 'Pick up dry cleaning' }, { title: 'Gym' }], 64, FIT.wk).chips.length, 1, 'long titles take more lines');
assert.equal(fitChips([{ title: 'a' }, { title: 'b' }], 64, FIT.wk).chips.length, 2, 'short ones fit in the same room');
assert.ok(WK_HEAD > 0);

// ---- no top header bar (Alex 11/9): the clock + short date sit at the dock's left end; lightning + offline small beside it
assert.ok(!/weekStrip|'wks'/.test(dash), 'the This week strip is gone');
assert.ok(!/hb\.x, hb\.y|by\('hdr'\)|hdr1/.test(dash), 'no header bar tile on page 1');
assert.match(dash, /'<div class="dkc"><div class="dkr"><div id="clock">/, 'the clock is the first thing in the dock');
assert.match(dash, /<div class="dkd"><span id="cldw"><\/span> <span id="cldm"><\/span> <span id="cldn"><\/span>/, 'short date under the clock (Mon Nov 9)');
assert.match(dash, /ltBadge\(S\.lt\) \+ \(off \? '<span class="dko"/, 'lightning badge and a small offline pill next to the clock');
assert.ok(!/id="clgr"/.test(dash), 'no greeting line');
assert.ok(!/data-act="theme"[^\n]*Auto/.test(dash.slice(dash.indexOf('function dock'), dash.indexOf('function dock') + 1500)), 'Light/Dark/Auto left the dock');
assert.match(src('v10/more.js'), /data-act="theme"|'theme'/, 'theme stays reachable in Settings');
assert.match(css, /#stage\.p1~#lg #offline-badge\{display:none!important\}/, 'no floating badge on page 1');

// ---- one key thing per tile; taps open the details
const cd = dash.slice(dash.indexOf('function countdownTile'), dash.indexOf('var laneOn'));
assert.ok(!/DAYS\[d\.getDay\(\)\]|<br>/.test(cd), 'countdown: days + label, no date line');
assert.match(src('v10/ui.js'), /if \(bare\) return '<div class="pbig solo bare"><img class="pcov" alt="Photo of the day" src="' \+ p\.url/, 'home photo: just the photo, no caption');
assert.match(pg0(), /photosTile\(now, true\)/); void photosTile;
function pg0() { return dash.slice(dash.indexOf('function page1'), dash.indexOf('// ---------- lazy chunks')); }
const pg = dash.slice(dash.indexOf('function page1'), dash.indexOf('// ---------- lazy chunks'));
assert.ok(!/countdownTile\(/.test(pg.replace('function countdownTile(', '')), 'countdown card hidden for now (code kept)');
for (const [cls, go] of [['sq wxsq nopad', '#weather'], ['sq holt nopad', '#countdowns'], ['sq phst nopad', '#app/photo']]) assert.ok(pg.includes("'" + cls + "', '" + go + "')"), cls + ' tile opens ' + go);
assert.ok(pg.includes("camSq(S.cams, S.camI, S.camSnap, S.door, now, S.camNet), 'sq doorsq nopad')"), 'the front door square (it opens the viewer through data-act)');
assert.match(pg, /'#calendar' \+ \(calMode === 'week' \? '\/week' : ''\)/, 'the calendar tile opens the full calendar in the shown mode');
assert.match(pg, /weatherCard\(wx, now, S\.lt\)/, 'the weather card (countdown style) sits in the countdown slot and opens #weather');
assert.match(dash, /\['weather', '[^']+', 'Weather'\]/, 'Weather on the dock');
assert.match(dash, /if \(dd && !isMax\(route\) && el\.closest && el\.closest\('\.tile\.cal'\)\) \{[^}]*S\.dayAt = new Date[\s\S]{0,200}location\.hash = 'calendar\/day'/, 'a day on the home calendar opens its Day view');
const clk = dash.slice(dash.indexOf("st.addEventListener('click'"), dash.indexOf('wireMaxSwipe(); wireSliders()'));
assert.ok(clk.indexOf('pinch.eatsTap') < clk.indexOf("getAttribute('data-act')") && clk.indexOf("getAttribute('data-act')") < clk.indexOf("getAttribute('data-day')"), 'routing order: pinch tap dropped, then actions (toggle, +N) before day cells and tiles');
assert.ok(!/\.tile\.hdr1\{/.test(css), 'header bar CSS gone');

// ---- Who's home retired
const apps = src('apps/index.js');
assert.ok(!/import who|, who,/.test(apps), "Who's home is not registered");
assert.ok(!existsSync(new URL('../src/apps/who.js', import.meta.url)) && !existsSync(new URL('../src/lib/who.js', import.meta.url)), 'sources deleted (11/16)');
assert.ok(!dash.includes("['app/who'"), 'not on the dock');

// ---- build id in the heartbeat (cache fix)
const meta = c => ({ querySelector: s => (s === 'meta[name="frame-build"]' && c != null ? { getAttribute: () => c } : null) });
assert.equal(buildOf(meta('0a1b2c3d4e5f')), '0a1b2c3d4e5f');
assert.equal(buildOf(meta('x"><script>')), '', 'only hex ids are sent');
assert.equal(buildOf(meta(null)), '');
assert.match(src('lib/beat.js'), /\(b \? '&b=' \+ b : ''\)/, 'the heartbeat carries &b=');
assert.ok(/^http:\/\/127\.0\.0\.1:8765\/cgi-bin\/beat\?r=today&p=8081$/.test(beatUrl('today', 8081)), 'r and p unchanged');
const vc = readFileSync(new URL('../vite.config.js', import.meta.url), 'utf8');
assert.match(vc, /<meta name="frame-build" content="/, 'vite writes the build id into index.html');
assert.match(vc, /buildMeta\(\)\]/);

console.log('v11 home tidy ok');
