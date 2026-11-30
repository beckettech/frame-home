// Doorbell pop-up (Frame Home 0.4.0, Home Assistant): a ring with `src` opens a full-screen "Front door" view.
// Video = /doorbell/live (MJPEG, server allows 2 viewers) read with fetch so the key stays in the X-Live-Key header (live.js
// get(): never in a URL). A dropped or ended stream is retried (never a snapshot loop). Connecting… until the first frame; Camera offline only after OFFLINE_MS with no picture. Stills every SNAP_MS only when the WebView cannot read a fetch stream. Closing aborts the
// fetch (frees the server's viewer slot), stops every timer and clears the <img>. Pure: the caller injects I/O and timers.
export var POP_MAX = 60e3, FIRST_MS = 4e3, SNAP_MS = 2e3, OFFLINE_MS = 15e3, RETRY_MS = 1500, HD_TRIES = 3, HD_WAIT = [1500, 3000];
// only Frame Home's own rings (src: "ha", ...) open the pop-up; a door event with no src (the old reolink.json path) is ignored
// a door event with no kind counts as a ring (back-compat). Motion (Alex 11/9, 4:50 PM): the same viewer, shorter, quieter.
export var MOTION_MS = 45e3, MOTION_QUIET = 120e3, TILE_MS = 45e3;
// a snapshot camera (Blink, live:false) opened full screen: the cached still at once, then one refetch REFETCH_MS later
// (a failed refetch retries once more). ui = { show(), pull() -> Promise }, t = { setTimeout, clearTimeout }; returns stop()
export var REFETCH_MS = 5e3;
export function snapView(ui, t) {
  var left = 2, T = 0;
  function go() { T = 0; left--; ui.pull().then(null, function () { if (left > 0 && T === 0 && !done) T = t.setTimeout(go, REFETCH_MS); }); }
  var done = false; ui.show(); T = t.setTimeout(go, REFETCH_MS);
  return function stop() { done = true; if (T) t.clearTimeout(T); T = 0; };
}
// snapshot cadence: the door view 3 s, a door tile on screen (home square, page 3) every TILE_MS; 0 = paused (not on screen,
// document.hidden, screensaver or asleep: no timer, no requests)
export function snapGap(view, tileOn, awake) { return !awake || !(view || tileOn) ? 0 : view ? 3e3 : TILE_MS; }
export function isRing(e) { return !!e && e.type === 'door' && (e.kind === 'ring' || !e.kind); }
export function isMotion(e) { return !!e && e.type === 'door' && e.kind === 'motion'; }
export function popRing(e) { return isRing(e) && !!e.src; }
export function popDoor(e) { return (isRing(e) || isMotion(e)) && !!e.src; }
// how long the pop-up stays: 60 s (motion: 45 s), or the event's ttl when shorter (ttl = how long it is news, an upper bound)
export function popMs(e) { var t = e && +e.ttl, d = isMotion(e) ? MOTION_MS : POP_MAX; return t > 0 ? Math.min(POP_MAX, t * 1000) : d; }

// MJPEG bytes -> whole JPEGs (SOI FFD8 .. EOI FFD9); multipart headers between frames are skipped. push(chunk) -> [Uint8Array]
export function jpegSplitter() {
  var buf = new Uint8Array(0);
  return function push(chunk) {
    var b = new Uint8Array(buf.length + chunk.length), out = [], i, s = -1; b.set(buf); b.set(chunk, buf.length);
    for (i = 0; i + 1 < b.length; i++) {
      if (s < 0) { if (b[i] === 0xff && b[i + 1] === 0xd8) s = i; }
      else if (b[i] === 0xff && b[i + 1] === 0xd9) { out.push(b.slice(s, i + 2)); s = -1; i++; }
    }
    buf = s >= 0 ? b.slice(s) : b.slice(Math.max(0, b.length - 1)); // keep a partial frame (or a trailing 0xff)
    if (buf.length > 4e6) buf = new Uint8Array(0); // garbage, not a camera: drop it
    return out;
  };
}

// d = { stream(signal, hd) -> Promise<Response>, snap() -> Promise<objectURL>, show(url|''), mode('live'|'snap'|'off'),
//       url(Uint8Array) -> objectURL, revoke(url), setTimeout, clearTimeout, abort() -> {signal, abort}, canStream() -> bool (optional) }
export function viewer(d) {
  var on = false, ac = null, reader = null, firstT = 0, snapT = 0, retryT = 0, offT = 0, hdWaitT = 0, last = '', gen = 0, mode = 'off', hd = false, got = false, stillsOn = false, offArmed = false;
  var holdAc = null, holdReader = null, holdHd = false, hdTry = 0;
  function setMode(m) { if (mode === m) return; mode = m; d.mode(m); }
  function put(u) {
    var old = last; last = u; d.show(u);
    if (!got) {
      got = true; d.clearTimeout(offT); offT = 0;
      setMode(stillsOn ? 'stills' : 'live');
    } else if (!stillsOn && mode !== 'live') setMode('live');
    if (old && old !== u) d.revoke(old);
  }
  function armOffline() {
    if (offArmed || got) return;
    offArmed = true;
    offT = d.setTimeout(function () {
      offT = 0;
      if (!on || got) return; // ignore gen: retries must not cancel the 15 s "no picture yet" timer
      setMode('offline');
    }, OFFLINE_MS);
  }
  function snapLoop(g) {
    snapT = 0; if (!on || g !== gen) return;
    d.snap().then(function (u) { if (on && g === gen) put(u); else d.revoke(u); }, function () {})
      .then(function () { if (on && g === gen) snapT = d.setTimeout(function () { snapLoop(g); }, SNAP_MS); });
  }
  function stills(g) {
    stillsOn = true;
    if (!got) setMode(mode === 'offline' ? 'offline' : 'connecting');
    armOffline(); snapLoop(g);
  }
  function cut() { d.clearTimeout(firstT); firstT = 0; if (reader) { try { reader.cancel(); } catch (e) {} reader = null; } if (ac) { try { ac.abort(); } catch (e) {} ac = null; } }
  function dropHold() { if (holdReader) { try { holdReader.cancel(); } catch (e) {} holdReader = null; } if (holdAc) { try { holdAc.abort(); } catch (e) {} holdAc = null; } }
  function retry(g, resume) {
    if (!on || g !== gen) return;
    cut();
    retryT = d.setTimeout(function () {
      retryT = 0;
      if (!on || g !== gen) return;
      gen++; live(gen, resume);
    }, got ? 500 : RETRY_MS);
  }
  // Profile switch ended with no JPEG: keep the current picture (and the hold stream), retry with backoff, then stay on the hold/default quietly.
  function failSwitch(g) {
    if (!on || g !== gen) return;
    cut();
    hdTry++;
    if (hdTry < HD_TRIES) {
      hdWaitT = d.setTimeout(function () {
        hdWaitT = 0;
        if (!on || g !== gen) return;
        gen++; live(gen, true);
      }, HD_WAIT[Math.min(hdTry, HD_WAIT.length) - 1]);
      return;
    }
    hdTry = 0;
    hd = holdAc ? holdHd : false;
    if (holdAc) { ac = holdAc; reader = holdReader; holdAc = holdReader = null; }
    else { hd = false; gen++; live(gen, true); }
  }
  function live(g, resume) {
    if (d.canStream && !d.canStream()) { if (resume) return; stills(g); return; }
    if (!resume) setMode(got ? 'live' : (mode === 'offline' ? 'offline' : 'connecting'));
    armOffline();
    // Park the current stream on a profile switch so its frames keep showing until the new profile has a JPEG (and so we do not close default then immediately open HD).
    if (resume && (ac || reader) && !holdAc) { holdAc = ac; holdReader = reader; holdHd = !hd; ac = null; reader = null; }
    else if (resume) cut();
    else { dropHold(); cut(); }
    ac = d.abort();
    var thisAc = ac, split = jpegSplitter(), saw = false;
    firstT = d.setTimeout(function () {
      firstT = 0;
      if (saw || !on || g !== gen) return;
      if (resume) failSwitch(g);
    }, FIRST_MS);
    d.stream(thisAc.signal, hd).then(function (r) {
      if (!on || g !== gen) {
        if (r && r.body && r.body.cancel) try { r.body.cancel(); } catch (e) {}
        return;
      }
      if (!r || !r.body || !r.body.getReader) { // unreadable body: release the slot, then stills (no MJPEG reader)
        if (r && r.body && r.body.cancel) try { r.body.cancel(); } catch (e) {}
        cut(); stills(g); return;
      }
      reader = r.body.getReader();
      var thisReader = reader;
      function pump() {
        return thisReader.read().then(function (x) {
          if (!on) return;
          var isHold = holdAc === thisAc, isCurrent = ac === thisAc;
          if (!isHold && !isCurrent) return;
          if (x.done) { if (isCurrent) throw new Error('stream ended'); return; }
          var f = split(x.value);
          if (f.length) {
            if (isCurrent) { saw = true; d.clearTimeout(firstT); firstT = 0; hdTry = 0; dropHold(); }
            put(d.url(f[f.length - 1]));
          }
          return pump();
        });
      }
      return pump();
    }).then(null, function () {
      if (!on || g !== gen) return;
      if (resume && !saw) { failSwitch(g); return; }
      retry(g, !!got || !!resume);
    });
  }
  return {
    start: function () { if (on) return; on = true; hd = false; got = false; stillsOn = false; offArmed = false; hdTry = 0; dropHold(); gen++; live(gen); },
    stop: function () { if (!on) return; on = false; hd = false; got = false; stillsOn = false; offArmed = false; hdTry = 0; gen++; d.clearTimeout(firstT); d.clearTimeout(snapT); d.clearTimeout(retryT); d.clearTimeout(offT); d.clearTimeout(hdWaitT); firstT = snapT = retryT = offT = hdWaitT = 0; dropHold(); cut(); mode = 'off'; d.show(''); if (last) d.revoke(last); last = ''; d.mode('off'); },
    setHd: function (want) {
      want = !!want;
      if (want === hd) return;
      hd = want;
      if (!on || stillsOn || (mode !== 'live' && mode !== 'connecting' && mode !== 'offline')) return;
      d.clearTimeout(firstT); firstT = 0; d.clearTimeout(hdWaitT); hdWaitT = 0; hdTry = 0;
      if (holdAc && want === holdHd) { cut(); ac = holdAc; reader = holdReader; holdAc = holdReader = null; return; }
      gen++; live(gen, true);
    },
    hd: function () { return hd; },
    mode: function () { return mode; },
    open: function () { return on; }
  };
}


export function doorEvent(e, pop, sound) {
  if (isMotion(e)) { if (pop.quiet()) return ''; pop.ring(e); return 'motion'; }
  sound(e); pop.ring(e); return 'ring';
}

// the pop-up's lifetime: ring(e) opens or extends it (repeats while open refresh the timer, never a second pop-up, never a new
// stream). A ring while a motion pop-up is open upgrades it (ring title, ring timer). close() = a person closed it (X or tap):
// motion stays quiet for 2 min (rings still show); the timer running out does not start that quiet.
// ui = { open(e), update(e), close() }, t = { setTimeout, clearTimeout, now }
export function popup(ui, t) {
  var open = false, endT = 0, until = 0, kind = '', quietTill = 0;
  function shut() { if (!open) return; open = false; t.clearTimeout(endT); endT = 0; until = 0; kind = ''; ui.close(); }
  function arm(end) { until = end; t.clearTimeout(endT); endT = t.setTimeout(shut, Math.max(0, end - t.now())); }
  return {
    ring: function (e, ms) {
      var mo = isMotion(e); if (mo && t.now() < quietTill) return false;
      ms = ms || popMs(e); var end = t.now() + ms;
      if (open) {
        if (!mo && kind === 'motion') { kind = 'ring'; arm(end); ui.update(e); return false; } // upgrade: ring title + ring timer
        if (end > until) arm(end);
        if (!mo || kind === 'motion') ui.update(e); // a motion repeat never retitles a ring
        return false;
      }
      open = true; kind = mo ? 'motion' : 'ring'; arm(end); ui.open(e); return true;
    },
    close: function () { if (!open) return; quietTill = t.now() + MOTION_QUIET; shut(); },
    quiet: function () { return t.now() < quietTill; },
    kind: function () { return kind; },
    isOpen: function () { return open; }
  };
}
