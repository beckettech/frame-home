// v11-edge-nav: calendar header is full-width art; prev/next are edge buttons; reset lives in .mxh.
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
const ls = {}; globalThis.localStorage = { getItem: k => ls[k] ?? null, setItem: (k, v) => { ls[k] = String(v); }, removeItem: k => { delete ls[k]; } };
const src = f => readFileSync(new URL('../src/' + f, import.meta.url), 'utf8');
const { S } = await import('../src/v10/ui.js');
const MO = await import('../src/v10/more.js');
const now = new Date(2026, 10, 13, 15, 18); // Fri Nov 13, 2026
S.need = () => {};
S.feed = { now: +now, calendar: { from: +now, to: +now, events: [] } };

S.monthOff = 0; let h = MO.maxMonth(now);
assert(!/class="mnav"/.test(h), 'month: no mnav in header');
assert(/data-act="mon:-1"/.test(h) && /data-act="mon:1"/.test(h) && !/data-act="mon:0"/.test(h), 'month edge buttons; no reset on current month');
assert(/mailnav-btn prev/.test(h) && /mailnav-btn next/.test(h), 'month uses mailnav-btn');
assert(!/This month/.test(h), 'no This month on current month');
const calhdMo = h.slice(h.indexOf('class="calhd'), h.indexOf('class="bcb"'));
assert(!/mailnav-btn/.test(calhdMo) && !/data-act="mon:/.test(calhdMo), 'month arrows are not inside calhd');

S.monthOff = 1; h = MO.maxMonth(now);
assert(/class="nb mxreset" data-act="mon:0">This month/.test(h), 'This month in mxh');
assert(!/calhd[\s\S]*This month/.test(h), 'This month is not in calhd');
S.monthOff = 0;

S.weekOff = 0; h = MO.maxWeek(now);
assert(!/class="mnav"/.test(h) && /mailnav-btn/.test(h) && !/This week/.test(h), 'week: edge buttons, no reset on this week');
S.weekOff = 1; h = MO.maxWeek(now);
assert(/class="nb mxreset" data-act="wk:0">This week/.test(h) && !/calhd[\s\S]*This week/.test(h), 'This week in mxh');
S.weekOff = 0;

const ui = src('v10/ui.js');
assert.match(ui, /function maxp\(title, inner, seg, extra\)/, 'maxp extra slot');
assert.match(ui, /bbtn">Home<\/span><\/div>' \+ \(extra \|\| ''\) \+ '<h1 class="mxt">/, 'reset sits next to Home');

const css = src('v10/v10.css') + src('style.css');
assert.match(css, /\.bigcal \.bcb\{padding:12px 68px 8px/, 'calendar body gutters');
assert.match(src('v10/hybrid.css'), /\.hy #stage \.bigcal \.bcb\{padding:12px 68px 8px/, 'hybrid does not collapse calendar gutters');
assert.match(css, /#stage \.mailnav-btn\{position:absolute;top:50%;width:56px;height:56px/, 'calendar edge buttons are not .legacy-scoped');
assert.match(css, /body\.dark #stage \.mailnav-btn\{background:#3a3330/, 'dark edge buttons start with body.dark so Vite does not double-scope #stage');
assert.match(css, /#lgapp \.mgrid\{[^}]*margin:0 64px/, 'meals grid gutters');
assert.doesNotMatch(css, /drop-shadow\(|color-mix\(|:has\(/, 'Chrome 106-safe CSS');

const meals = src('apps/meals.js');
assert.match(meals, /mailnav-btn prev/, 'meals edge prev');
assert.match(meals, /offWeek \? h\('button'/, 'This week only when off the current week');
assert.doesNotMatch(meals, /class: 'toolbar'[\s\S]{0,400}This week[\s\S]{0,80}Add to Groceries/, 'meals toolbar is not the old crowded row');

const rec = src('apps/recipes.js');
assert.match(rec, /function viewView\(\)[\s\S]*All recipes[\s\S]*Cook/, 'view toolbar still has All recipes and Cook');
const viewFn = rec.slice(rec.indexOf('function viewView()'), rec.indexOf('function editView()'));
assert.doesNotMatch(viewFn.split('root.appendChild(bar')[1].split('root.appendChild')[0], /Add to Groceries/, 'view toolbar no longer packs Add to Groceries');
assert.match(viewFn, /list-col[\s\S]*Add to Groceries/, 'Add to Groceries sits under the ingredients list');
console.log('v11 edge-nav ok');
