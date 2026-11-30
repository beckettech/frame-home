'use strict';
// Frame Home phone UI. Plain fetch + DOM; every POST sends X-Frame-Admin: 1 (the server refuses it otherwise).
var $ = function (id) { return document.getElementById(id); };
function api(path, body) {
  var o = body === undefined ? { cache: 'no-store' } : { method: 'POST', cache: 'no-store', headers: { 'X-Frame-Admin': '1', 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
  return fetch(path, o).then(function (r) {
    if (r.status === 401) { location.reload(); throw new Error('login'); }
    return r.json().then(function (j) { if (!r.ok) { var e = new Error(j.error || 'http'); e.body = j; e.status = r.status; throw e; } return j; });
  });
}
function note(el, text, kind) { el.textContent = text; el.className = 'note' + (kind ? ' ' + kind : ''); }
function ago(t) {
  var s = Math.max(0, Date.now() / 1000 - t);
  if (s < 90) return 'just now';
  if (s < 3600) return Math.round(s / 60) + ' min ago';
  if (s < 172800) return Math.round(s / 3600) + ' h ago';
  return Math.round(s / 86400) + ' days ago';
}
function uptime(sec) { sec = +sec; if (!sec) return ''; var d = Math.floor(sec / 86400), h = Math.floor(sec % 86400 / 3600); return 'up ' + (d ? d + ' d ' : '') + h + ' h'; }

// Same pick as the frame (frame-dashboard-v5 lib/photo.js hourPick): the local date seeds a shuffle of the sorted ss- list.
function hash32(s) { var h = 2166136261; for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; } return h; }
function dayKey(d) { var m = d.getMonth() + 1, x = d.getDate(); return d.getFullYear() + '-' + (m < 10 ? '0' : '') + m + '-' + (x < 10 ? '0' : '') + x; }
function hourPick(list, d) {
  if (!list.length) return null;
  var a = list.slice().sort(), r = hash32(dayKey(d)) || 1;
  for (var i = a.length - 1; i > 0; i--) { r ^= r << 13; r >>>= 0; r ^= r >>> 17; r ^= r << 5; r >>>= 0; var j = r % (i + 1), t = a[i]; a[i] = a[j]; a[j] = t; }
  return a[d.getHours() % a.length];
}

var WHO = { alex: 'Alex', sam: 'Sam' };
var current = null;
function renderStatus(s) {
  var f = s.frame, st = $('status'), bits = [];
  st.className = 'status ' + (f.seen ? (f.online ? 'on' : 'off') : '');
  $('status-text').textContent = !f.seen ? 'No check-in from the frame yet' : f.online ? 'Frame is online' : 'Frame is offline';
  if (f.seen) bits.push('Seen ' + ago(f.seen));
  if (f.v) bits.push('v' + f.v);
  if (f.up) bits.push(uptime(f.up));
  if (s.hub.configured) bits.push(s.hub.ok ? 'adb ' + s.hub.adb : 'hub unreachable');
  $('status-meta').textContent = bits.filter(Boolean).join(' \u00b7 ');
  var p = s.photos, pm = [];
  pm.push((p.p || 0) + ' photos, ' + (p.ss || 0) + ' wide ones for the frame');
  if (p.lastOk) pm.push('checked ' + ago(p.lastOk));
  if (p.lastError) pm.push('last check failed: ' + albumWords(p.lastError));
  $('photos-meta').textContent = pm.join(' \u00b7 '); albumMeta(s); locMeta(s.setup.location);
  var rows = [['Frame key', s.setup.frameKey], ['Albums', !!s.setup.album || (s.setup.inbox ? 'inbox' : false)], ['Location', s.setup.location ? true : 'nolocation'], ['Calendar', s.setup.calendar ? true : 'nolocation'], ['Adb hub', s.hub.configured ? (s.hub.ok ? true : 'down') : 'off']];
  $('setup').innerHTML = '';
  rows.forEach(function (r) {
    var dt = document.createElement('dt'), dd = document.createElement('dd');
    dt.textContent = r[0];
    dd.textContent = r[1] === true ? 'Set' : r[1] === false ? 'Missing' : r[1] === 'inbox' ? 'Local folder' : r[1] === 'off' ? 'Not set up' : r[1] === 'nolocation' ? 'Not set' : 'Unreachable';
    if (r[1] === false || r[1] === 'down' || r[1] === 'nolocation') dd.className = 'miss';
    dt.className = ''; $('setup').append(dt, dd);
  });
}
function renderPhotos(j) {  // one photo an hour on the frame, never a slideshow
  var ss = j.list.filter(function (n) { return n.indexOf('ss-') === 0; }), ps = j.list.filter(function (n) { return n.indexOf('p-') === 0; });
  var pick = hourPick(ss, new Date());
  $('print').className = 'print card' + (pick ? '' : ' empty');
  if (pick) { $('now-img').src = '/api/img/' + pick; $('now-img').alt = 'This hour\u2019s photo'; }
  $('now-cap').textContent = pick ? 'This hour' : 'No wide photos yet. Add some to the shared album.';
  var g = $('grid'); g.innerHTML = '';
  ps.slice(0, 12).forEach(function (n) {
    var li = document.createElement('li'), im = document.createElement('img');
    im.src = '/api/img/t-' + n.slice(2); im.alt = ''; im.loading = 'lazy'; im.width = 160; im.height = 160;
    li.append(im); g.append(li);
  });
}
function radio(name, v) { var r = document.querySelector('input[name=' + name + '][value="' + v + '"]'); if (r) r.checked = true; }
function picked(name) { var r = document.querySelector('input[name=' + name + ']:checked'); return r ? r.value : ''; }
function fill(s) {  // Display: layout and snow are new in 0.5.0 (A and on until saved)
  current = { boost: s.boost, theme: s.theme, layout: s.layout || 'a', snow: s.snow !== false };
  $('boost').value = current.boost; $('snow').checked = current.snow; radio('theme', current.theme); radio('layout', current.layout);
  sync(); $('save').disabled = true;
}
function form() { return { boost: +$('boost').value, theme: picked('theme'), layout: picked('layout'), snow: $('snow').checked }; }
function sync() {
  var b = +$('boost').value, f = form();
  $('boost-out').textContent = b ? '+' + b + '%' : 'Off';
  $('save').disabled = !current || ['boost', 'theme', 'layout', 'snow'].every(function (k) { return f[k] === current[k]; });
}
function load() {
  return Promise.all([api('/api/status'), api('/api/settings'), api('/api/photos')]).then(function (r) { renderStatus(r[0]); fill(r[1]); renderPhotos(r[2]); });
}
function dash() {
  api('/api/me').then(function (j) {
    $('who').textContent = 'Hi ' + (j.user === 'alex' ? 'Alex' : 'Sam');
    document.querySelectorAll('.alex').forEach(function (b) { b.hidden = j.user !== 'alex'; });  // Connections, album link, Shortcut token
    if (j.user === 'alex') { haBox(); calBox(); albumBox(); groceryBox(); }
  });
  var taps = 0, tt;  // hidden who-picker: tap the name 5 times (only does anything when the app runs with FRAME_HOME_OPEN=1)
  $('who').addEventListener('click', function () {
    clearTimeout(tt); tt = setTimeout(function () { taps = 0; }, 1500); if (++taps < 5 || $('who-pick')) return; taps = 0;
    var box = document.createElement('p'); box.id = 'who-pick';
    [['Alex', 'alex'], ['Sam', 'sam'], ['Auto', 'auto']].forEach(function (o) {
      var b = document.createElement('button'); b.type = 'button'; b.className = 'btn'; b.textContent = o[0];
      b.addEventListener('click', function () { api('/api/who', { who: o[1] }).then(function () { location.reload(); }, function () { box.remove(); }); });
      box.appendChild(b);
    });
    $('who').after(box);
  });
  $('boost').addEventListener('input', sync); $('snow').addEventListener('change', sync);
  document.querySelectorAll('input[name=theme], input[name=layout]').forEach(function (r) { r.addEventListener('change', sync); });
  $('settings').addEventListener('submit', function (e) {
    e.preventDefault(); $('save').disabled = true;
    api('/api/settings', form()).then(function (s) {
      fill(s); note($('save-note'), 'Saved. The frame applies it within 5 minutes.', 'ok');
    }, function (err) { sync(); note($('save-note'), 'Not saved' + (err.body && err.body.field ? ' (' + err.body.field + ')' : '') + '. Try again.', 'err'); });
  });
  document.querySelectorAll('[data-cmd]').forEach(function (b) {
    b.addEventListener('click', function () {
      b.disabled = true;
      api('/api/command', { cmd: b.dataset.cmd }).then(function () {
        note($('cmd-note'), '\u201c' + b.textContent + '\u201d sent. The frame runs it at its next check-in (within 5 min).', 'ok');
      }, function () { note($('cmd-note'), 'Couldn\u2019t send that. Try again.', 'err'); }).then(function () { b.disabled = false; });
    });
  });
  document.querySelectorAll('[data-test]').forEach(function (b) {
    b.addEventListener('click', function () {
      b.disabled = true;
      api('/api/test-event', { kind: b.dataset.test }).then(function () {
        note($('test-note'), '\u201c' + b.textContent + '\u201d sent. The frame shows it within a few seconds.', 'ok');
      }, function (err) { note($('test-note'), err.status === 429 ? 'Wait a few seconds between tests.' : 'Couldn\u2019t send that. Try again.', 'err'); })
        .then(function () { setTimeout(function () { b.disabled = false; }, 3000); });
    });
  });
  $('refresh').addEventListener('click', function () {
    $('refresh').disabled = true;
    api('/api/refresh', {}).then(albumCheck, function () { $('refresh').disabled = false; });
  });
  load(); tabs(); loadLists();
  setInterval(function () { api('/api/status').then(renderStatus); }, 60000);
}
function tabs() {  // 4 tabs on one page, picked by the #hash so Back and a saved link work
  function show() {
    var t = (location.hash || '#home').slice(1); if (!$('v-' + t)) t = 'home';
    document.querySelectorAll('.view').forEach(function (v) { v.hidden = v.id !== 'v-' + t; });
    document.querySelectorAll('[data-tab]').forEach(function (a) { if (a.dataset.tab === t) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
    if (t === 'lists') loadLists();
  }
  function top() { show(); setTimeout(function () { window.scrollTo(0, 0); }, 0); }  // #settings is also the Display form's id: never jump to it
  window.addEventListener('hashchange', top); window.addEventListener('load', top); top();
}
function loadLists() {  // groceries as the iPhone Shortcut last sent them; read-only here
  return api('/api/lists').then(function (g) {
    var items = g.items || [];
    $('groc-title').textContent = g.title || 'Groceries';
    $('groc-meta').textContent = g.updated ? items.filter(function (i) { return !i.done; }).length + ' to get · ' + ago(Date.parse(g.updated) / 1000) : 'Nothing sent yet';
    $('groc').replaceChildren.apply($('groc'), items.map(function (i) {
      var li = document.createElement('li'); li.textContent = i.text; if (i.done) li.className = 'done'; return li;
    }));
  }, function () {});
}
// v11: notes, local events, door camera. Text goes in with textContent only.
function row(text, sub, buttons) {
  var li = document.createElement('li'), p = document.createElement('p'), m = document.createElement('span');
  p.textContent = text; m.className = 'meta'; m.textContent = sub; p.append(document.createElement('br'), m); li.append(p);
  buttons.forEach(function (b) { var x = document.createElement('button'); x.type = 'button'; x.className = 'link'; x.textContent = b[0]; x.addEventListener('click', b[1]); li.append(x); });
  return li;
}
function wait(err) { return err.status === 429 ? 'Wait 2 seconds and try again.' : err.status === 409 ? 'That list is full.' : err.body && err.body.field ? 'Check the ' + err.body.field + '.' : 'Couldn\u2019t save that. Try again.'; }
var pastCursor = null;
function pastWhen(n) {
  var d = new Date(n.created * 1000);
  return n.from + ' \u00b7 ' + d.toLocaleDateString([], { month: 'short', day: 'numeric' }) + ' \u00b7 ' + d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}
function pastRow(n) {
  var li = document.createElement('li'), p = document.createElement('p'), m = document.createElement('span');
  p.textContent = n.text; m.className = 'meta'; m.textContent = pastWhen(n); p.append(document.createElement('br'), m); li.append(p);
  return li;
}
function loadPast(reset, liveIds) {
  var q = '/api/notes/history?limit=50';
  if (!reset && pastCursor) q += '&before=' + pastCursor.before + '&id=' + encodeURIComponent(pastCursor.id);
  return api(q).then(function (j) {
    var ids = liveIds || {}, rows = j.items.filter(function (n) { return !ids[n.id]; }).map(pastRow);
    var box = $('past-notes');
    if (reset) box.replaceChildren.apply(box, rows);
    else rows.forEach(function (r) { box.append(r); });
    var last = j.items[j.items.length - 1];
    pastCursor = last ? { before: last.created, id: last.id } : null;
    $('past-more').hidden = !j.more;
  });
}
function loadNotes() {
  return api('/api/notes').then(function (j) {
    var ids = {};
    $('notes').replaceChildren.apply($('notes'), j.items.map(function (n) {
      ids[n.id] = 1;
      return row(n.text, n.from + ' \u00b7 ' + new Date(n.created * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }), [['Delete', function () {
        api('/api/notes/delete', { id: n.id }).then(loadNotes, function (err) { note($('note-note'), wait(err), 'err'); });
      }]]);
    }));
    pastCursor = null;
    return loadPast(true, ids);
  });
}
var editing = null;
function addDay(s, n) { var t = new Date(s + 'T12:00'); t.setDate(t.getDate() + n); return dayKey(t); }
function evForm(e) {
  editing = e ? e.id : null; $('ev-save').textContent = e ? 'Save event' : 'Add event'; $('ev-cancel').hidden = !e;
  $('ev-title').value = e ? e.title : ''; $('ev-date').value = e ? e.start.slice(0, 10) : dayKey(new Date()); $('ev-all').checked = e ? e.allDay : true;
  $('ev-start').value = e && !e.allDay ? e.start.slice(11) : '09:00'; $('ev-end').value = e && !e.allDay ? e.end.slice(11) : '10:00';  // Cancel resets these too
  var last = e ? (e.allDay ? addDay(e.end, -1) : e.end.slice(0, 10)) : '';
  $('ev-until').value = e && last !== e.start.slice(0, 10) ? last : '';  // keeps a multi-day end on edit
  $('ev-times').hidden = $('ev-all').checked;
}
function loadEvents() {
  return api('/api/events').then(function (j) {
    $('events').replaceChildren.apply($('events'), j.items.map(function (e) {
      var last = e.allDay ? addDay(e.end, -1) : e.end.slice(0, 10), multi = last !== e.start.slice(0, 10);
      var when = e.start.slice(0, 10) + (e.allDay ? (multi ? '\u2013' + last : '') + ' \u00b7 all day'
        : ' \u00b7 ' + e.start.slice(11) + '\u2013' + (multi ? last + ' ' : '') + e.end.slice(11)) + (e.dup ? ' \u00b7 also in iCloud' : '');
      return row(e.title, when, [['Edit', function () { evForm(e); }], ['Delete', function () {
        api('/api/events/delete', { id: e.id }).then(loadEvents, function (err) { note($('ev-note'), wait(err), 'err'); });
      }]]);
    }));
  });
}
function albumWords(code) {  // photo poll codes in plain words; the code itself goes in small text
  return code === 'no-source' ? 'No album added' : code === 'bad-token' ? 'The album link isn\u2019t valid'
    : /^none-usable/.test(code) ? 'No usable photos in the album' : /^(net|bad-host|bad-json|http-|assets-)/.test(code) ? 'Couldn\u2019t reach the album' : 'The check failed';
}
function albumMeta(s) { $('album-meta').textContent = s.setup.album ? 'Set' : 'Not set'; }  // the link itself never comes back
function albumCheck() {  // 'Checking the album…' beside the button until the next status load
  $('refresh').disabled = true; $('album-checking').hidden = false;
  setTimeout(function () { load().then(function () { $('refresh').disabled = false; $('album-checking').hidden = true; }); }, 4000);
}
function locMeta(set) { $('loc-meta').textContent = 'Location: ' + (set ? 'set' : 'not set'); }  // the numbers never come back
function locSaved(r, cleared) {
  $('loc-in').value = ''; locMeta(r.location === 'set');
  note($('loc-note'), cleared ? (r.location === 'set' ? 'Cleared. The app\u2019s own setting still applies.' : 'Cleared.') : 'Saved.', 'ok');
}
function locErr(err) { note($('loc-note'), err.status === 400 ? 'Use two numbers: latitude, longitude.' : err.status === 403 ? 'Only Alex can change the location.' : wait(err), 'err'); }
function loadDoor() {
  return api('/api/door').then(function (d) {
    $('door-meta').textContent = d.configured ? d.user + '@' + d.host + (d.ok ? ' \u00b7 working' : d.err ? ' \u00b7 error: ' + d.err : '') : 'No camera yet.';
    $('door-clear').hidden = !d.configured; $('door-pw').value = '';
  });
}
function v11() {
  $('note-text').addEventListener('input', function () { $('note-count').textContent = $('note-text').value.length + '/120'; });
  $('note-form').addEventListener('submit', function (e) {
    e.preventDefault();
    api('/api/notes', { text: $('note-text').value }).then(function () {
      $('note-text').value = ''; $('note-count').textContent = '0/120'; note($('note-note'), 'Posted.', 'ok'); return loadNotes();
    }, function (err) { note($('note-note'), wait(err), 'err'); });
  });
  $('ev-all').addEventListener('change', function () { $('ev-times').hidden = $('ev-all').checked; if (!$('ev-all').checked) $('ev-until').value = ''; });
  $('ev-cancel').addEventListener('click', function () { evForm(null); });
  $('ev-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var d = $('ev-date').value, all = $('ev-all').checked, b = { title: $('ev-title').value, allDay: all, start: all ? d : d + 'T' + $('ev-start').value };
    var u = $('ev-until').value || d;
    if (all) b.end = addDay(u > d ? u : d, 1);
    else {
      b.end = u + 'T' + $('ev-end').value;
      if (!$('ev-until').value && b.end < b.start) b.end = addDay(d, 1) + 'T' + $('ev-end').value;  // 22:00-01:00 ends tomorrow; 10:00-10:00 stays and the server says 'end'
    }
    if (editing) b.id = editing;
    api('/api/events', b).then(function () { evForm(null); note($('ev-note'), 'Saved.', 'ok'); return loadEvents(); }, function (err) { note($('ev-note'), wait(err), 'err'); });
  });
  $('door-form').addEventListener('submit', function (e) {
    e.preventDefault();
    api('/api/door/secret', { host: $('door-host').value.trim(), user: $('door-user').value.trim(), password: $('door-pw').value }).then(function () {
      note($('door-note'), 'Saved.', 'ok'); return loadDoor();
    }, function (err) { note($('door-note'), wait(err), 'err'); });
  });
  $('door-clear').addEventListener('click', function () { api('/api/door/secret', { clear: true }).then(loadDoor, function (err) { note($('door-note'), wait(err), 'err'); }); });
  function locSave() {  // "lat, lon" as Maps copies it
    var m = /^\s*(-?\d+(?:\.\d+)?)\s*[,\s]\s*(-?\d+(?:\.\d+)?)\s*$/.exec($('loc-in').value);
    if (!m) return note($('loc-note'), 'Use two numbers: latitude, longitude.', 'err');
    api('/api/location', { lat: Number(m[1]), lon: Number(m[2]) }).then(function (r) { locSaved(r); }, locErr);
  }
  $('loc-save').addEventListener('click', locSave);
  $('loc-in').addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); locSave(); } });
  $('loc-clear').addEventListener('click', function () { api('/api/location', { clear: true }).then(function (r) { locSaved(r, true); }, locErr); });
  $('send-key').addEventListener('click', function () {  // the key never reaches the phone: only sent / not sent and a plain word
    var words = { nohub: 'The adb hub isn\u2019t set up.', nokey: 'There is no frame key yet.', token: 'The hub refused its token.', busy: 'The hub is busy. Try again.',
      exists: 'The frame already has a different key.', unconfirmed: 'The hub couldn\u2019t confirm the key was set.', offline: 'The frame isn\u2019t connected.',
      unreachable: 'Couldn\u2019t reach the hub.', refused: 'The frame didn\u2019t take the key.' };
    $('send-key').disabled = true; $('key-status').textContent = 'Sending\u2026';
    api('/api/frame/sendkey', {}).then(function (r) { $('key-status').textContent = r.sent ? 'Sent. The frame has the key.' : words[r.err] || 'Not sent.'; },
      function (err) { $('key-status').textContent = err.status === 403 ? 'Only Alex can send the key.' : wait(err); })
      .then(function () { $('send-key').disabled = false; });
  });
  evForm(null); loadNotes(); loadEvents(); loadDoor();
  $('past-more').addEventListener('click', function () { loadPast(false); });
}

function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; }
function btn(text, cls, fn) { var b = el('button', cls, text); b.type = 'button'; b.addEventListener('click', fn); return b; }
function albumBox() {  // Alex only: one album link, write-only; it replaces the default album's link
  $('album-form').addEventListener('submit', function (e) {
    e.preventDefault();
    api('/api/albums', { default_link: $('album-link').value }).then(function () {
      $('album-link').value = ''; $('album-meta').textContent = 'Set'; note($('album-note'), 'Saved. New photos arrive within a few minutes.', 'ok');
    }, function (err) { note($('album-note'), err.status === 400 ? 'That isn\u2019t an iCloud shared-album link. Copy it again from Photos.' : err.status === 409 ? 'That album is already added.' : wait(err), 'err'); });
  });
}
function calBox() {  // Alex only: the calendar link goes in once and never comes back, only set / not set
  var f = $('cal-form'); f.hidden = false;
  function show(set) {
    $('cal-meta').textContent = 'Calendar link: ' + (set ? 'set' : 'not set');
    $('cal-clear').hidden = !set; $('cal-url').value = '';
  }
  function err(e) { note($('cal-note'), e.status === 400 ? 'That doesn\u2019t look like a calendar link.' : wait(e), 'err'); }
  f.addEventListener('submit', function (e) {
    e.preventDefault();
    api('/api/calendar', { url: $('cal-url').value }).then(function (r) {
      note($('cal-note'), r.calendar === 'set' ? 'Saved.' : 'Nothing to save.', 'ok'); show(r.calendar === 'set');
    }, err);
  });
  $('cal-clear').addEventListener('click', function () { api('/api/calendar', { clear: true }).then(function () { note($('cal-note'), 'Removed.', 'ok'); show(false); }, err); });
  api('/api/status').then(function (s) { show(!!s.setup.calendar); });
}
function haBox() {  // Alex only: HA's token goes in once and never comes back, only set / not set
  var f = $('ha-form'); f.hidden = false;
  function show() {
    return api('/api/ha').then(function (d) {
      $('ha-meta').textContent = 'Token: ' + d.token + (d.ws === 'connected' ? ' \u00b7 connected' : d.err ? ' \u00b7 error: ' + d.err : '') +
        (d.lastPress ? ' \u00b7 last ring ' + ago(d.lastPress) : '');
      $('ha-clear').hidden = d.token !== 'set'; $('ha-token').value = '';
    });
  }
  function err(e) { note($('ha-note'), e.status === 400 ? 'That doesn\u2019t look like a Home Assistant token.' : wait(e), 'err'); }
  f.addEventListener('submit', function (e) {
    e.preventDefault();
    api('/api/ha/token', { token: $('ha-token').value.trim() }).then(function () { note($('ha-note'), 'Saved.', 'ok'); return show(); }, err);
  });
  $('ha-clear').addEventListener('click', function () { api('/api/ha/token', { clear: true }).then(function () { note($('ha-note'), 'Removed.', 'ok'); return show(); }, err); });
  show();
}
function groceryBox() {  // Alex only: the Shortcut's token goes in once and never comes back, only set / not set
  function show(j) { $('grocery-meta').textContent = j.token === 'set' ? 'Set' : 'Not set'; }
  api('/api/grocery/token').then(show, function () {});
  $('grocery-form').addEventListener('submit', function (e) {
    e.preventDefault();
    api('/api/grocery/token', { token: $('grocery-token').value.trim() }).then(function (j) {
      $('grocery-token').value = ''; show(j); note($('grocery-note'), 'Saved. Put the same token in the Shortcut.', 'ok');
    }, function (err) { note($('grocery-note'), err.status === 400 ? 'Use 16 to 128 letters, digits, - or _.' : wait(err), 'err'); });
  });
}
document.addEventListener('DOMContentLoaded', function () { dash(); v11(); });
