import { DEMO, clockNow } from '../lib/demo.js';
// Mail tab: today's letter scans first, then On the way cards, then a collapsed manual list.
import { h } from '../lib/util.js';
import config from '../config.js';
import * as P from '../lib/packages.js';
import * as Z from '../lib/mail-zoom.js';
import { syncData } from '../lib/data-bridge.js';
import { onRetry } from '../lib/offline.js';
import { onStateChange } from '../lib/ha.js';
import { liveOn, packagesLive, mailGif, mailDays, mailDayGif } from '../v10/live.js';
var EMOJI = { Amazon: '📦', UPS: '🟤', USPS: '✉️', FedEx: '🟣', DHL: '🟡', Other: '📮' };
var pk = config.packages || {}; // stand-in badge image per carrier (public/img/stores/), else emoji
function icon(c, cls) { var u = pk.icons && pk.icons[c]; return u ? h('img', { class: cls || 'cicon', src: u, alt: c }) : (EMOJI[c] || '📮'); }
function dropUrls(list) {
  (list || []).forEach(function (u) { if (u && u.indexOf('blob:') === 0) try { URL.revokeObjectURL(u); } catch (e) {} });
}
// Split an Informed Delivery GIF into one still per envelope. Falls back to the whole image.
function splitMail(url, cap, done) {
  if (!url) { done([]); return; }
  if (typeof ImageDecoder === 'undefined') { done([url]); return; }
  fetch(url).then(function (r) { return r.arrayBuffer().then(function (buf) { return { t: (r.headers.get('content-type') || '').split(';')[0], buf: buf }; }); }).then(function (x) {
    var typ = Z.sniffImageType(x.buf, x.t);
    if (!Z.canSplitMail(typ)) { done([url]); return; }
    var dec = new ImageDecoder({ data: x.buf, type: typ }), out = [];
    var ready = dec.tracks.ready;
    if (dec.completed) ready = ready.then(function () { return dec.completed; }, function () {});
    return ready.then(function () {
      var n = (dec.tracks.selectedTrack && dec.tracks.selectedTrack.frameCount) || 0, i = 0;
      if (cap > 0 && n > cap) n = cap;
      function next() {
        if (i >= n) { try { dec.close(); } catch (e) {} done(out.length ? out : [url]); return; }
        dec.decode({ frameIndex: i++ }).then(function (res) {
          var c = document.createElement('canvas'), img = res.image;
          var w = Math.max(img.displayWidth || 0, img.codedWidth || 0) || img.displayWidth || 0;
          var ht = Math.max(img.displayHeight || 0, img.codedHeight || 0) || img.displayHeight || 0;
          c.width = w; c.height = ht;
          c.getContext('2d').drawImage(img, 0, 0, w, ht);
          try { img.close(); } catch (e) {}
          out.push(c.toDataURL('image/png'));
          next();
        }, function () { try { dec.close(); } catch (e) {} done(out.length ? out : [url]); });
      }
      if (n <= 1) { try { dec.close(); } catch (e) {} done([url]); return; }
      next();
    });
  }).catch(function () { done([url]); });
}
function rail(p) {
  var step = P.wayProgress(p.status);
  return h('div', { class: 'wayrail', 'aria-hidden': 'true' }, P.WAY_STEPS.map(function (s, i) {
    return h('i', { class: 'waydot' + (i < step ? ' done' : (i === step ? ' on' : '')) });
  }));
}
export default {
  id: 'packages', name: 'Mail', icon: '📫',
  mount: function (root) {
    var carrier = pk.defaultCarrier || 'Amazon', adding = false, manualOpen = false, msg = '', dLabel = '', dTr = '', gifUrl = '', gifRev = '', thumbs = [], thumbGen = 0, full = null, letter = 0, openWay = '', sx = 0, sy = 0, swiping = false, dayPack = P.parseMailDays(null, P.digestDay(null, clockNow())), selected = '', loadingDay = '';
    root.className = ((root.className || '') + ' pkgroot').replace(/^\s+/, '');
    function dropGif() { if (gifUrl && gifUrl.indexOf('blob:') === 0) try { URL.revokeObjectURL(gifUrl); } catch (e) {} gifUrl = gifRev = ''; thumbs = []; }
    function hideUnder(on) {
      var sels = ['#stage', '#lg', '#lgapp', '#max'], i, el;
      for (i = 0; i < sels.length; i++) {
        el = document.querySelector(sels[i]);
        if (!el) continue;
        if (on) {
          if (!el.getAttribute('data-mz')) el.setAttribute('data-mz', el.style.visibility || '');
          el.style.visibility = 'hidden';
        } else if (el.getAttribute('data-mz') !== null) {
          el.style.visibility = el.getAttribute('data-mz');
          el.removeAttribute('data-mz');
        }
      }
      document.documentElement.classList.toggle('mailzoom', !!on);
    }
    function closeFull() { if (full && full.parentNode) full.parentNode.removeChild(full); full = null; hideUnder(false); }
    function openFull(src, alt) {
      closeFull();
      var zstate = { z: 1, x: 0, y: 0 }, img, stage, lastTap = 0, pinching = false, d0 = 0, mid = null, panning = false, px = 0, py = 0, moved = false;
      function apply() { if (img) img.style.transform = 'translate(' + zstate.x + 'px,' + zstate.y + 'px) scale(' + zstate.z + ')'; }
      function sz() { return { w: img.offsetWidth, h: img.offsetHeight }; }
      function pt(ev, el) {
        var b = el.getBoundingClientRect(), t = ev.touches && ev.touches[0] ? ev.touches[0] : ev;
        return { x: t.clientX - (b.left + b.width / 2), y: t.clientY - (b.top + b.height / 2) };
      }
      function dist(t) { var dx = t[0].clientX - t[1].clientX, dy = t[0].clientY - t[1].clientY; return Math.sqrt(dx * dx + dy * dy); }
      function midOf(t) { return { x: (t[0].clientX + t[1].clientX) / 2, y: (t[0].clientY + t[1].clientY) / 2 }; }
      function midPt(t, el) {
        var b = el.getBoundingClientRect(), m = midOf(t);
        return { x: m.x - (b.left + b.width / 2), y: m.y - (b.top + b.height / 2) };
      }
      function bump(dir) { var s = sz(); zstate = Z.zoomAt(zstate, Z.bumpZoom(zstate.z, dir), { x: 0, y: 0 }, s.w, s.h); apply(); }
      function onDown(ev) {
        var t = ev.touches;
        if (t && t.length >= 2) {
          pinching = true; panning = false; d0 = dist(t) || 1; mid = midPt(t, stage); ev.preventDefault(); return;
        }
        if (zstate.z > Z.ZMIN) {
          panning = true; moved = false;
          px = (t && t[0] ? t[0].clientX : ev.clientX); py = (t && t[0] ? t[0].clientY : ev.clientY);
          ev.preventDefault();
        }
      }
      function onMove(ev) {
        var t = ev.touches, s, dx, dy;
        if (pinching && t && t.length >= 2) {
          s = sz(); zstate = Z.pinchZoom(zstate, d0, dist(t) || 1, mid || midPt(t, stage), s.w, s.h); apply(); ev.preventDefault(); return;
        }
        if (panning && zstate.z > Z.ZMIN) {
          dx = (t && t[0] ? t[0].clientX : ev.clientX) - px; dy = (t && t[0] ? t[0].clientY : ev.clientY) - py;
          if (Math.abs(dx) > 2 || Math.abs(dy) > 2) moved = true;
          s = sz(); zstate = Z.panBy(zstate, dx, dy, s.w, s.h);
          px = (t && t[0] ? t[0].clientX : ev.clientX); py = (t && t[0] ? t[0].clientY : ev.clientY);
          apply(); ev.preventDefault();
        }
      }
      function onUp(ev) {
        if (pinching) { pinching = false; d0 = 0; return; }
        if (panning) { panning = false; if (moved) return; }
        var now = Date.now();
        if (now - lastTap < 320) {
          var s = sz(), p = pt(ev.changedTouches && ev.changedTouches[0] ? ev.changedTouches[0] : ev, stage);
          zstate = Z.zoomAt(zstate, Z.toggleZoom(zstate.z), p, s.w, s.h); apply(); lastTap = 0; ev.preventDefault(); return;
        }
        lastTap = now;
      }
      full = h('div', { id: 'mailfull', class: 'mailfull', role: 'dialog', 'aria-label': alt || "Today's mail" }, [
        stage = h('div', { class: 'mailfull-stage' }, [
          img = h('img', { src: src, alt: alt || "Today's mail", draggable: 'false' })
        ]),
        h('button', { type: 'button', class: 'mailfull-close', 'aria-label': 'Close', onclick: function (e) { e.stopPropagation(); closeFull(); } }, 'Close'),
        h('div', { class: 'mailfull-zoom' }, [
          h('button', { type: 'button', 'aria-label': 'Zoom out', onclick: function (e) { e.stopPropagation(); bump(-1); } }, '−'),
          h('button', { type: 'button', 'aria-label': 'Zoom in', onclick: function (e) { e.stopPropagation(); bump(1); } }, '+')
        ])
      ]);
      img.style.imageRendering = 'auto';
      stage.addEventListener('touchstart', onDown, { passive: false });
      stage.addEventListener('touchmove', onMove, { passive: false });
      stage.addEventListener('touchend', onUp);
      stage.addEventListener('mousedown', onDown);
      stage.addEventListener('mousemove', onMove);
      stage.addEventListener('mouseup', onUp);
      stage.addEventListener('dblclick', function (ev) {
        var s = sz(), p = pt(ev, stage);
        zstate = Z.zoomAt(zstate, Z.toggleZoom(zstate.z), p, s.w, s.h); apply(); ev.preventDefault();
      });
      hideUnder(true);
      document.body.appendChild(full);
      full.style.zIndex = '2147483000';
      full.style.position = 'fixed';
    }
    function syncAdd() {
      var btn = document.getElementById('pkg-add');
      if (!btn) return;
      btn.textContent = adding ? 'Close' : '+ Add';
      btn.setAttribute('aria-label', adding ? 'Close' : 'Add a package');
      btn.onclick = function (e) { if (e && e.stopPropagation) e.stopPropagation(); adding = !adding; if (adding) manualOpen = true; if (!adding) msg = ''; render(); };
    }
    function isToday() { return !selected || selected === dayPack.today; }
    function shownMail(live) {
      var row, past;
      if (isToday()) return live;
      row = P.mailDayAt(dayPack.days, selected);
      if (!row) return { ready: true, mail: { count: 0, image: false }, usps: { delivering: 0, delivered: 0, tracking: [] }, rows: [], on_the_way: [], day: selected };
      past = { ready: true, mail: { count: row.count, image: !!row.image, rev: selected }, usps: { delivering: 0, delivered: 0, tracking: [] }, rows: [], on_the_way: [], day: selected };
      return past;
    }
    function dayBar() {
      var date = selected || dayPack.today, row = P.mailDayAt(dayPack.days, date), count = row ? row.count : 0;
      var live = P.getMail();
      if (isToday() && live && live.ready) count = live.mail && live.mail.count || 0;
      var lab = P.mailDayLabel(date, count, dayPack.today) || 'Today';
      var prevOff = !P.canStepMailDay(dayPack.days, date, -1), nextOff = !P.canStepMailDay(dayPack.days, date, 1);
      var prev = h('button', { type: 'button', class: 'mailday-btn prev' + (prevOff ? ' is-off' : ''), 'aria-label': 'Previous day', onclick: function () { if (!prevOff) goDay(P.stepMailDay(dayPack.days, date, -1)); } }, '‹');
      var next = h('button', { type: 'button', class: 'mailday-btn next' + (nextOff ? ' is-off' : ''), 'aria-label': 'Next day', onclick: function () { if (!nextOff) goDay(P.stepMailDay(dayPack.days, date, 1)); } }, '›');
      if (prevOff) prev.setAttribute('disabled', 'disabled');
      if (nextOff) next.setAttribute('disabled', 'disabled');
      return h('div', { class: 'mailday' }, [
        prev,
        h('div', { class: 'mailday-lab' }, lab),
        next
      ]);
    }
    function goDay(date) {
      if (!P.mailDayOk(date) || date === selected) return;
      selected = date;
      letter = 0;
      closeFull();
      if (isToday()) pullMail();
      else pullDay(date);
      render();
    }
    function mailEmpty(line) { return h('div', { class: 'mail-empty' }, [h('div', { class: 'mail-empty-ic', 'aria-hidden': 'true' }, '📭'), h('p', null, line)]); } // C16: icon + one line, not a fake row
    function summaryCard(m) {
      var line, kids, empty;
      if (!isToday()) {
        line = (m.ready && m.mail && m.mail.count) ? P.mailLetters(m.mail.count) : 'No mail';
        empty = line === 'No mail';
        return empty ? mailEmpty('No mail') : null;
      }
      line = P.mailLine(m); if (line === 'No mail today' && !(DEMO && m.sample)) return mailEmpty(line); kids = [h('div', { class: 'psum-line' }, line)];
      if (DEMO && m.sample) kids.push(h('span', { class: 'sample-tag psum-tag' }, 'Sample'));
      return h('div', { class: 'glass psum' + (line === 'No mail today' ? ' psum-empty' : '') }, kids);
    }
    function letterView(m) {
      var srcs = thumbs.length ? thumbs : ((DEMO && m.sample && m.mail.src) ? [m.mail.src] : (gifUrl ? [gifUrl] : []));
      if (!(m.ready && m.mail.image && srcs.length)) return null;
      var n = srcs.length, i = Z.letterIndex(letter, n, 0), alt = (DEMO && m.sample) ? 'Sample mail scan' : (m.day && m.day !== dayPack.today ? P.mailDayLabel(m.day, n, dayPack.today) : "Today's mail scan");
      var prevOff = i <= 0, nextOff = i >= n - 1, swiped = false;
      letter = i;
      function go(dir) {
        var next = Z.letterIndex(letter, n, dir);
        if (next === letter) return;
        letter = next;
        closeFull();
        render();
      }
      function pick(j) {
        j = Z.letterIndex(j, n, 0);
        if (j === letter) return;
        letter = j;
        closeFull();
        render();
      }
      function onStart(ev) { var t = ev.touches && ev.touches[0]; if (!t || (ev.touches && ev.touches.length > 1)) { swiping = false; return; } swiping = true; swiped = false; sx = t.clientX; sy = t.clientY; }
      function onEnd(ev) {
        var t = ev.changedTouches && ev.changedTouches[0], dx, dy;
        if (!swiping || !t) { swiping = false; return; }
        dx = t.clientX - sx; dy = t.clientY - sy; swiping = false;
        if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.2) {
          swiped = true;
          if (ev.preventDefault) ev.preventDefault();
          go(dx < 0 ? 1 : -1);
        }
      }
      var prev = n > 1 ? h('button', { type: 'button', class: 'mailnav-btn prev' + (prevOff ? ' is-off' : ''), 'aria-label': 'Previous letter', onclick: function () { if (!prevOff) go(-1); } }, '‹') : null;
      var next = n > 1 ? h('button', { type: 'button', class: 'mailnav-btn next' + (nextOff ? ' is-off' : ''), 'aria-label': 'Next letter', onclick: function () { if (!nextOff) go(1); } }, '›') : null;
      if (prev && prevOff) prev.setAttribute('disabled', 'disabled');
      if (next && nextOff) next.setAttribute('disabled', 'disabled');
      var frame = h('div', { class: 'mailstage-frame' }, [
        prev,
        h('button', { type: 'button', class: 'mailstage-shot', onclick: function () { if (swiped) { swiped = false; return; } openFull(srcs[i], alt); } }, [
          h('img', { src: srcs[i], alt: alt + ' ' + (i + 1) })
        ]),
        next
      ]);
      frame.addEventListener('touchstart', onStart, { passive: true });
      frame.addEventListener('touchend', onEnd);
      var kids = [
        frame,
        h('div', { class: 'mailnav' }, Z.letterLabel(i, n))
      ];
      if (n > 1) {
        kids.push(h('div', { class: 'mailthumbs' }, srcs.map(function (src, j) {
          var on = j === i, btn = h('button', {
            type: 'button',
            class: 'mailthumb' + (on ? ' is-on' : ''),
            'aria-label': Z.letterLabel(j, n),
            onclick: function () { pick(j); }
          }, [h('img', { src: src, alt: '' })]);
          if (on) btn.setAttribute('aria-current', 'true');
          return btn;
        })));
      }
      return h('div', { class: 'mailstage' }, kids);
    }
    function wayCard(p) {
      var kids = [h('div', { class: 'waystatus' }, P.WAY_LABEL[p.status] || 'On the Way')];
      if (p.expected) kids.push(h('div', { class: 'wayday' }, p.expected));
      if (p.by) kids.push(h('div', { class: 'wayby' }, 'by ' + p.by));
      if (p.latest) kids.push(h('div', { class: 'waylatest' }, p.latest));
      if (p.tracking) kids.push(h('div', { class: 'waytr' }, 'Ending in ' + p.tracking));
      else if (!p.expected && !p.by && !p.latest) kids.push(h('div', { class: 'wayday' }, p.carrier || 'USPS'));
      if (DEMO && p.sample) kids.push(h('span', { class: 'sample-tag waytag' }, 'Sample'));
      if (openWay === p.id && p.history && p.history.length) {
        kids.push(h('ul', { class: 'wayhist' }, p.history.map(function (row) {
          return h('li', null, row.text + (row.at ? ' · ' + row.at : ''));
        })));
      }
      return h('button', { type: 'button', class: 'glass waycard', onclick: function () { openWay = openWay === p.id ? '' : p.id; render(); } }, [
        h('div', { class: 'waymain' }, kids),
        rail(p)
      ]);
    }
    function ownList() {
      return P.sortPackages(P.getAll().filter(function (p) { return p.src !== 'mail'; }));
    }
    function render() {
      root.innerHTML = '';
      syncAdd();
      var list = ownList(), live = P.getMail(), mail = shownMail(live), ways = isToday() ? (mail.on_the_way || []) : [];
      var tr = h('input', { class: 'txt', placeholder: 'Tracking number (optional)', value: dTr }), lb = h('input', { class: 'txt', placeholder: 'What is it? (e.g. Running shoes)', value: dLabel });
      tr.addEventListener('input', function () { dTr = tr.value; }); lb.addEventListener('input', function () { dLabel = lb.value; });
      function add() { var l = P.loadManual(), p = P.addManual(l, { carrier: carrier, label: lb.value, tracking: tr.value }); if (!p) { msg = 'Add a name or tracking number'; render(); return; } P.saveManual(l); adding = false; msg = ''; dLabel = dTr = ''; render(); }
      var shots = letterView(mail);
      var empty = !list.length && !shots && !ways.length && !adding;
      var page = h('div', { class: 'pkgpage' + (empty ? ' pkg-empty' : '') }, []);
      if (msg) page.appendChild(h('p', { class: 'muted pkgmsg' }, msg));
      page.appendChild(dayBar());
      var sum = summaryCard(mail);
      if (sum) page.appendChild(sum);
      if (shots) page.appendChild(shots);
      if (ways.length) {
        page.appendChild(h('div', { class: 'waysec' }, [h('div', { class: 'wayh' }, 'On the way')].concat(ways.map(wayCard))));
      }
      if (list.length || adding || manualOpen) {
        var man = h('div', { class: 'mansec' }, [
          h('button', { type: 'button', class: 'mansec-btn', onclick: function () { manualOpen = !manualOpen; if (!manualOpen) adding = false; render(); } }, manualOpen ? 'Hide packages' : (list.length ? 'Packages (' + list.length + ')' : 'Packages'))
        ]);
        if (manualOpen || adding) {
          if (adding) man.appendChild(h('div', { class: 'glass addpk' }, [
            h('div', { class: 'sugg-row' }, P.CARRIERS.map(function (c) { return h('button', { class: 'sugg', style: c === carrier ? 'background:var(--accent);color:#fff' : '', onclick: function () { carrier = c; render(); } }, [icon(c, 'cicon sm'), ' ' + c]); })),
            h('div', { class: 'row', style: 'margin:0' }, [lb, tr, h('button', { class: 'btn primary', style: 'padding:14px 26px;font-size:20px', onclick: add }, 'Add')])]));
          if (list.length) man.appendChild(h('div', { class: 'pklist' }, list.map(function (p) {
            var ro = !!(p.src || (DEMO && p.sample)), label = p.label;
            if (DEMO && p.sample && label.indexOf('Sample: ') === 0) label = label.slice(8);
            return h('div', { class: 'glass pkrow' }, [
              h('div', { class: 'ic' }, icon(p.carrier, 'cicon sm')),
              h('div', { class: 'tt' }, [h('h3', null, label)]),
              h(ro ? 'span' : 'button', { class: 'badge chip-s ' + p.status, onclick: ro ? null : function () { var l = P.loadManual(), q = l.filter(function (x) { return x.id === p.id; })[0]; if (q) { P.cycle(q); P.saveManual(l); render(); } } }, P.STATUS[p.status]),
              ro ? null : h('button', { class: 'x', style: 'border:0;background:transparent;color:inherit;font-size:24px;padding:10px 14px', onclick: function () { P.saveManual(P.loadManual().filter(function (x) { return x.id !== p.id; })); render(); } }, '✕')]);
          })));
        }
        page.appendChild(man);
      }
      root.appendChild(page);
    }
    function applySrc(src, rev, cap) {
      if (!src) { dropGif(); render(); return; }
      if (rev && rev === gifRev && thumbs.length) { render(); return; }
      if (gifUrl && gifUrl !== src) { try { if (gifUrl.indexOf('blob:') === 0) URL.revokeObjectURL(gifUrl); } catch (e) {} }
      gifUrl = src.indexOf('blob:') === 0 ? src : '';
      gifRev = rev || src;
      thumbs = [];
      letter = 0;
      var g = ++thumbGen;
      splitMail(src, cap || 0, function (urls) { if (g !== thumbGen) return; thumbs = urls; render(); });
      render();
    }
    function showLocal() {
      var m = shownMail(P.getMail()), src = (DEMO && isToday() && m.sample && m.mail.src) ? m.mail.src : '';
      if (src) applySrc(src, src, m.mail && m.mail.count || 0); else { if (gifUrl) dropGif(); render(); }
    }
    function pullMail() {
      if (!isToday()) { render(); return; }
      if (!liveOn()) { showLocal(); return; }
      packagesLive().then(function (j) {
        var m = P.setLive(j);
        if (m.ready && m.mail.image && m.mail.rev) {
          if (m.mail.rev === gifRev && thumbs.length) { render(); return; }
          mailGif().then(function (url) { if (!isToday()) return; applySrc(url, m.mail.rev, m.mail.count || 0); }, function () { if (isToday()) showLocal(); });
        } else { showLocal(); }
      }, function () { showLocal(); });
    }
    function pullDays() {
      if (!liveOn()) { render(); return; }
      mailDays().then(function (j) {
        var pack = P.parseMailDays(j, dayPack.today || P.digestDay(P.getMail(), clockNow()));
        dayPack = pack;
        if (!selected) selected = pack.today;
        if (selected && selected !== pack.today && !P.mailDayAt(pack.days, selected)) selected = pack.today;
        if (!isToday()) pullDay(selected);
        else render();
      }, function () { render(); });
    }
    function pullDay(date) {
      var row;
      if (!P.mailDayOk(date) || date === dayPack.today) return;
      row = P.mailDayAt(dayPack.days, date);
      if (!row || !row.image) { dropGif(); render(); return; }
      if (gifRev === date && thumbs.length) { render(); return; }
      var g = date;
      loadingDay = date;
      mailDayGif(date).then(function (url) {
        if (selected !== g) return;
        loadingDay = '';
        applySrc(url, date, row.count || 0);
      }, function () { if (selected === g) { loadingDay = ''; dropGif(); render(); } });
    }
    function load() { syncData('packages').then(function () { pullDays(); pullMail(); render(); }); }
    syncAdd(); render(); load(); var t = setInterval(load, 5 * 60e3), off = onStateChange(render), offR = onRetry(load);
    return function () {
      clearInterval(t); off(); offR(); closeFull(); dropGif();
      root.className = (root.className || '').replace(/\bpkgroot\b/g, '').replace(/\s+/g, ' ').replace(/^\s+|\s+$/g, '');
      var btn = document.getElementById('pkg-add'); if (btn) btn.onclick = null;
    };
  },
};
