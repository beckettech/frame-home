// Camera zoom (Alex 11/9): pinch, double-tap 1x -> 2x -> 3x -> 1x, drag to pan while zoomed. CSS transform on the <img> only.
// onZoom(z) fires when the scale changes so the live door can request a sharper stream. Each pop-up builds a fresh <img>, so close / another camera is 1x again. A lone tap at 1x is
// still "tap to close" (onTap), after the double-tap window.
export var ZMAX = 3;
export function nextZoom(z) { return z < 1.5 ? 2 : z < 2.5 ? 3 : 1; }
export function keep(p, x, z, z2) { return p - (p - x) * z2 / z; } // the point p (px from the centre) stays under the finger
export function zoomer(box, img, onTap, onZoom) {
  var z = 1, x = 0, y = 0, pin = null, pan = null, moved = false, lastT = 0, tapT = 0;
  function rel(t) { var r = box.getBoundingClientRect(); return { x: t.clientX - r.left - r.width / 2, y: t.clientY - r.top - r.height / 2 }; }
  function paint() {
    var mx = box.clientWidth * (z - 1) / 2, my = box.clientHeight * (z - 1) / 2;
    x = Math.max(-mx, Math.min(mx, x)); y = Math.max(-my, Math.min(my, y));
    img.style.transform = z === 1 ? '' : 'translate(' + x + 'px,' + y + 'px) scale(' + z + ')';
  }
  function to(z2, p) { var z0 = z; x = keep(p.x, x, z, z2); y = keep(p.y, y, z, z2); z = z2; if (z === 1) x = y = 0; paint(); if (onZoom && z !== z0) onZoom(z); }
  function two(t) { var a = rel(t[0]), b = rel(t[1]); return { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, p: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } }; }
  box.addEventListener('touchstart', function (e) {
    e.preventDefault(); e.stopPropagation(); var t = e.touches;
    if (t.length === 2) { pin = two(t); pin.z = z; pan = null; moved = true; }
    else if (t.length === 1 && !pin) { var p = rel(t[0]); pan = { x: p.x, y: p.y, x0: x, y0: y }; moved = false; }
  }, { passive: false });
  box.addEventListener('touchmove', function (e) {
    e.preventDefault(); var t = e.touches;
    if (pin && t.length === 2) { var n = two(t); to(Math.max(1, Math.min(ZMAX, pin.z * n.d / pin.d)), n.p); return; }
    if (pan && t.length === 1) { var p = rel(t[0]); if (Math.abs(p.x - pan.x) + Math.abs(p.y - pan.y) > 10) moved = true; if (z > 1) { x = pan.x0 + p.x - pan.x; y = pan.y0 + p.y - pan.y; paint(); } }
  }, { passive: false });
  box.addEventListener('touchend', function (e) {
    e.preventDefault(); e.stopPropagation();
    if (e.touches.length) { pin = null; var p = rel(e.touches[0]); pan = { x: p.x, y: p.y, x0: x, y0: y }; return; } // one finger left: it pans on
    pin = null; pan = null; if (moved) return;
    var now = Date.now(), q = rel(e.changedTouches[0]);
    if (now - lastT < 320) { clearTimeout(tapT); lastT = 0; to(nextZoom(z), q); return; }
    lastT = now; tapT = setTimeout(function () { lastT = 0; if (z === 1 && onTap) onTap(); }, 320);
  }, { passive: false });
  box.addEventListener('click', function (e) { e.stopPropagation(); }, false); // taps on the picture are the zoomer's (touch above)
}
