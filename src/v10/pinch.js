// two-finger pinch on the home calendar (Alex 11/9): fingers closing = month, spreading = week. Fires once per gesture.
// Plain TouchEvent touches (Android 6 WebView); the tap toggle in the calendar header stays the fallback.
export var PINCH_IN = 0.8, PINCH_OUT = 1.25;
function dist(t) { var dx = t[0].clientX - t[1].clientX, dy = t[0].clientY - t[1].clientY; return Math.sqrt(dx * dx + dy * dy); }
export function pincher(onPinch) {
  var d0 = 0, fired = false, seen = 0, mid = null;
  return {
    // start/move return true while two fingers are down (the caller then preventDefaults so the page never zooms)
    start: function (t) { if (!t || t.length < 2) return false; d0 = dist(t) || 1; fired = false; seen = Date.now(); mid = { x: (t[0].clientX + t[1].clientX) / 2, y: (t[0].clientY + t[1].clientY) / 2 }; return true; },
    move: function (t) {
      if (!t || t.length < 2 || !d0) return false;
      seen = Date.now();
      var r = dist(t) / d0;
      if (!fired && (r <= PINCH_IN || r >= PINCH_OUT)) { fired = true; onPinch(r < 1 ? 'in' : 'out', mid); }
      return true;
    },
    end: function (t) { if (d0) seen = Date.now(); if (!t || t.length < 2) d0 = 0; },
    // a click within 500 ms of a two-finger touch is the pinch's own tap: drop it
    eatsTap: function (now) { return !!seen && (now || Date.now()) - seen < 500; }
  };
}
