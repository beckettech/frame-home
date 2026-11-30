// Wi-Fi status for the Settings tile. Source: the on-device bridge cgi-bin/wifi (device/frame-bridge), which prints ONLY
// whitelisted `wpa_cli status` / `signal_poll` lines (ssid, wpa_state, ip_address, RSSI) as key=value text. Never a PSK.
// No bridge / no answer -> falls back to navigator.onLine (connected, SSID unknown).
import config from '../config.js';
var cur = null, listeners = [];
function unesc(s) { return s.replace(/\\x([0-9a-fA-F]{2})/g, function (_, h) { return String.fromCharCode(parseInt(h, 16)); }); }
export function bars(rssi) { return rssi == null ? null : rssi >= -55 ? 4 : rssi >= -65 ? 3 : rssi >= -75 ? 2 : rssi >= -85 ? 1 : 0; }
// key=value text -> { connected, ssid, ip, rssi, bars, state } ; anything else (psk=, passphrase, unknown keys) is ignored
export function parseWifi(text) {
  var o = {}; String(text || '').split(/\r?\n/).forEach(function (l) { var i = l.indexOf('='); if (i > 0) o[l.slice(0, i).trim().toLowerCase()] = l.slice(i + 1).trim(); });
  var state = o.wpa_state || '', rssi = /^-?\d+$/.test(o.rssi || '') ? +o.rssi : null, ssid = o.ssid ? unesc(o.ssid).replace(/[\u0000-\u001f]/g, '').slice(0, 32) : '';
  return { connected: state === 'COMPLETED', state: state || 'UNKNOWN', ssid: state === 'COMPLETED' ? ssid : '', ip: /^[\d.]+$/.test(o.ip_address || '') ? o.ip_address : '', rssi: rssi, bars: bars(rssi) };
}
export function fallback(online) { return { connected: !!online, state: online ? 'COMPLETED' : 'DISCONNECTED', ssid: '', ip: '', rssi: null, bars: null, guess: true }; }
// tile text: "BE" / "Connected" / "Offline"
export function label(w) { return !w || !w.connected ? 'Offline' : w.ssid || 'Connected'; }
export function getWifi() { return cur || fallback(typeof navigator === 'undefined' || navigator.onLine !== false); }
export function onWifi(f) { listeners.push(f); }
function set(w) { cur = w; listeners.forEach(function (f) { try { f(w); } catch (e) {} }); }
export function refresh() {
  if (!config.wifiBridge) { set(null); return Promise.resolve(); }
  return fetch(config.wifiBridge, { cache: 'no-store' }).then(function (r) { if (!r.ok) throw 0; return r.text(); })
    .then(function (t) { set(parseWifi(t)); }, function () { set(null); });
}
export function initWifi() { refresh(); setInterval(refresh, 60e3); window.addEventListener('online', function () { refresh(); }); window.addEventListener('offline', function () { set(null); }); }
