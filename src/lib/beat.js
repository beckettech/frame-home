// Kiosk heartbeat (v5): tells the frame's loopback bridge which screen is showing, so the OTA health check can see the
// live Today screen after an update and the watchdog can notice a dead WebView. Only on the frame (127.0.0.1); the
// request carries the screen id and port, nothing else. Fails silently anywhere else.
export function beatUrl(route, port) { return 'http://127.0.0.1:8765/cgi-bin/beat?r=' + String(route || '').replace(/[^a-z]/g, '').slice(0, 16) + '&p=' + (String(port).replace(/\D/g, '') || '0'); }
// the build this page was loaded from (<meta name="frame-build">, hex, set at build time); '' when missing (dev, old build)
export function buildOf(doc) { var m = doc && doc.querySelector && doc.querySelector('meta[name="frame-build"]'), v = m && m.getAttribute('content') || ''; return /^[0-9a-f]{1,12}$/.test(v) ? v : ''; }
export function initBeat(getRoute) {
  if (location.hostname !== '127.0.0.1') return;
  var b = buildOf(document); // &b=: the watchdog compares it with the installed build and reloads a stale cached page
  function ping() { try { new Image().src = beatUrl(getRoute(), location.port) + (b ? '&b=' + b : '') + '&t=' + Date.now(); } catch (e) {} }
  window.addEventListener('hashchange', function () { setTimeout(ping, 1500); });
  setTimeout(ping, 3000); setInterval(ping, 5 * 60e3);
}
