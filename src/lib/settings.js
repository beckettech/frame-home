// Hidden settings entry (v9): hold the clock ~3 s -> Wi-Fi / Settings / Close; closes itself after 30 s without input.
// The kiosk has no JS bridge, so the buttons ask the loopback bridge (cgi-bin/beat?open=...) to `am start` the Android
// screen over the kiosk; system Back returns here, and the first touch back on the dashboard sends open=done (watchdog
// hold ends). Only works on the frame (127.0.0.1); elsewhere the request just fails.
import { h, layer } from './util.js';
export var HOLD_MS = 3000, IDLE_MS = 30000, BUSY_MS = 2000, GUARD_MS = 600;
export function openUrl(which) { return 'http://127.0.0.1:8765/cgi-bin/beat?open=' + (which === 'wifi' || which === 'done' ? which : 'settings') + '&t=' + Date.now(); }
export function initSettings() {
  var clk = document.getElementById('clock'), el = null, hold, idle, x0 = 0, y0 = 0, opened = 0, busy = false;
  function close() { clearTimeout(idle); busy = false; if (el) { el.remove(); el = null; } }
  function poke() { clearTimeout(idle); idle = setTimeout(close, IDLE_MS); }
  function back() { document.removeEventListener('pointerdown', back, true); new Image().src = openUrl('done'); }
  function go(which) {
    if (busy) return; busy = true; clearTimeout(idle); new Image().src = openUrl(which);
    el.querySelector('.row').textContent = 'Opening\u2026';
    setTimeout(function () { close(); document.addEventListener('pointerdown', back, true); }, BUSY_MS);
  }
  function open() {
    if (el) return;
    el = h('div', { class: 'picker', role: 'dialog', 'aria-label': 'Frame settings', onpointerdown: function () { if (!busy) poke(); }, onclick: function (e) { if (e.target === el && !busy && Date.now() - opened >= GUARD_MS) close(); } },
      h('div', { class: 'glass picker-box', style: 'width:520px;text-align:center' }, [h('div', { class: 'row', style: 'justify-content:center;gap:16px;margin:0' }, [
        h('button', { class: 'btn', onclick: function () { go('wifi'); } }, 'Wi-Fi'),
        h('button', { class: 'btn', onclick: function () { go('settings'); } }, 'Settings'),
        h('button', { class: 'btn', onclick: function () { if (!busy) close(); } }, 'Close')])]));
    layer().appendChild(el); opened = Date.now(); poke();
  }
  function cancel() { clearTimeout(hold); }
  clk.addEventListener('pointerdown', function (e) { x0 = e.clientX; y0 = e.clientY; cancel(); hold = setTimeout(open, HOLD_MS); });
  clk.addEventListener('pointermove', function (e) { if (Math.abs(e.clientX - x0) > 20 || Math.abs(e.clientY - y0) > 20) cancel(); });
  ['pointerup', 'pointercancel', 'pointerleave'].forEach(function (t) { clk.addEventListener(t, cancel); });
  clk.addEventListener('contextmenu', function (e) { e.preventDefault(); }); // WebView's own long-press menu must not steal the hold
}
