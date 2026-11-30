// Recipes and cook go to real apps. Dead hashes (incl. the removed v9 #app/today, #app/calendar, #app/scenes, #app/home) land on Today.
import assert from 'node:assert/strict';
import fs from 'node:fs';
const src = (p) => fs.readFileSync(new URL('../src/' + p, import.meta.url), 'utf8');

const meals = src('apps/meals.js');
assert(/href: '#app\/recipes'/.test(meals), '#recipes is #app/recipes');
assert(/location\.hash = '#app\/recipes\/cook\/'/.test(meals), 'cook opens the recipes app');
assert(!/href: '#recipes'/.test(meals) && !/hash = 'recipes\/cook\//.test(meals));

// the v9 sidebar Home pages are gone (Alex 11/16): not on disk, not registered
['today', 'who', 'calendar', 'ha-tiles', 'scenes'].forEach(function (f) { assert(!fs.existsSync(new URL('../src/apps/' + f + '.js', import.meta.url)), 'src/apps/' + f + '.js deleted'); });
const idx = src('apps/index.js');
assert(!/import (today|calendar|haTiles|scenes|who)\b/.test(idx), 'no v9 Home page is registered');

const dash = src('v10/dash.js');
const route = dash.slice(dash.indexOf('function onRoute'), dash.indexOf('function fit'));
assert(/function knownMax/.test(dash), 'known full views are listed');
assert(/isMax\(r\) && !knownMax\(r\)\) \{ location\.hash = '#today'/.test(route), 'an unknown hash or dead app route goes to Today');
assert(!/app\/who/.test(dash), "the retired Who's home check is gone");
const appsOk = dash.slice(dash.indexOf('var APPS_OK'), dash.indexOf('function knownMax'));
['meals', 'checklist', 'packages', 'us', 'photo', 'recipes'].forEach(function (id) { assert(new RegExp(id + ': 1').test(appsOk), id + ' is reachable'); });
['today', 'home', 'scenes', 'calendar', 'who'].forEach(function (id) { assert(!new RegExp('\\b' + id + '\\b: 1').test(appsOk), id + ' is not in the list'); });
assert(/!appFor\(r\)\) \{ location\.hash = '#today'/.test(route), 'an unknown app goes to Today');
const maxk = dash.slice(dash.indexOf('var MAXK'), dash.indexOf('\n', dash.indexOf('var MAXK')));
['today', 'home', 'scenes', 'who'].forEach(function (id) { assert(!new RegExp("[{ ,]'?" + id + "'?: 1").test(maxk), id + ' is not a full view'); });
