import { HOOKS } from './demo.js';
// Doorbell popup: Home Assistant person-detected entity -> fullscreen camera preview, Dismiss button, auto-close timer, wakes the screen.
// DISABLED until config.homeAssistant.doorbell.personSensor AND .camera are set (and HA url/token). Test any time: ?force=doorbell or __testDoorbell().
// Camera: MJPEG via HA's camera proxy (token from the camera entity) or doorbell.mjpegUrl (e.g. go2rtc); if the stream errors it falls back to
// a snapshot refresh loop (HA /api/camera_proxy, new frame every refreshMs). All offline-safe: no HA -> the popup simply never fires.
import config from '../config.js';
import { onStateChange, haStates } from './ha.js';
import { wakeNight } from './night.js';
import { wakeSleep } from './sleep.js';
var el, timer, tick, loop, lastClose = 0;
export function doorbellConfigured() { var c = config.homeAssistant, d = c.doorbell || {}; return !!(c.url && d.personSensor && d.camera); }
export function httpBase(wsUrl) { return String(wsUrl || '').replace(/^ws/, 'http').replace(/\/api\/websocket$/, ''); }
// pure: build stream/snapshot URLs from the camera entity state ({attributes:{access_token, entity_picture}})
export function cameraUrls(base, camId, camState, d) {
  var a = camState && camState.attributes || {}, tok = a.access_token || '', pic = a.entity_picture, urls = { stream: '', snapshot: '' };
  if (d && d.mjpegUrl) urls.stream = d.mjpegUrl;
  else if (tok) urls.stream = base + '/api/camera_proxy_stream/' + camId + '?token=' + tok;
  if (d && d.snapshotUrl) urls.snapshot = d.snapshotUrl;
  else if (pic) urls.snapshot = /^https?:/.test(pic) ? pic : base + pic;
  else if (tok) urls.snapshot = base + '/api/camera_proxy/' + camId + '?token=' + tok;
  return urls;
}
export function isTrigger(entity, ns, os, d) { return !!(d && d.personSensor && entity === d.personSensor && ns && ns.state === (d.triggerState || 'on') && (!os || os.state !== ns.state)); }
export function showOverlay(opts) {
  el = document.getElementById('overlay'); hideOverlay(true);
  var secs = opts.seconds || 30, left = secs, img = document.createElement('img'), msg = document.createElement('div'), count = document.createElement('div');
  msg.className = 'dbmsg'; count.className = 'dbcount';
  function urls() { return opts.urls ? opts.urls() : { stream: opts.mjpegUrl || '', snapshot: opts.snapshotUrl || '' }; }
  function snap() { var u = urls().snapshot; if (!u) { msg.textContent = opts.note || 'No camera image available'; return; } msg.textContent = ''; img.src = u + (u.indexOf('?') > -1 ? '&' : '?') + 't=' + Date.now(); }
  function startSnap() { snap(); clearInterval(loop); loop = setInterval(snap, opts.refreshMs || 1000); }
  var u0 = urls();
  if (u0.stream && opts.useStream !== false) { img.onerror = function () { img.onerror = null; startSnap(); }; img.src = u0.stream; } else startSnap();
  var btn = document.createElement('button'); btn.className = 'dbdismiss'; btn.textContent = 'Dismiss'; btn.onclick = function (e) { e.stopPropagation(); hideOverlay(); };
  var h1 = document.createElement('h1'); h1.textContent = opts.title || 'Someone is at the door';
  el.innerHTML = ''; [h1, img, msg, count, btn].forEach(function (n) { el.appendChild(n); }); el.className = '';
  function paint() { count.textContent = 'Closing in ' + left + 's'; } paint();
  tick = setInterval(function () { left--; paint(); }, 1000); timer = setTimeout(hideOverlay, secs * 1000);
  wakeNight(); wakeSleep(); // wakeSleep also fires the screenHook.on physical wake on the transition
}
export function hideOverlay(quiet) { clearTimeout(timer); clearInterval(tick); clearInterval(loop); if (el) { el.className = 'hidden'; el.innerHTML = ''; } if (!quiet) lastClose = Date.now(); }
export function initDoorbell() {
  var c = config.homeAssistant, d = c.doorbell || {}, base = httpBase(c.url);
  window.__testDoorbell = function () {
    var cam = doorbellConfigured();
    showOverlay({ title: 'Test: front door', seconds: 10, refreshMs: d.refreshMs, urls: cam ? function () { return cameraUrls(base, d.camera, haStates()[d.camera], d); } : null, note: 'This is a test. The front-door camera isn’t connected yet, so no live picture will show.' });
  };
  if (HOOKS && /force=doorbell/.test(location.search)) setTimeout(window.__testDoorbell, 1500);
  if (!doorbellConfigured()) return;
  onStateChange(function (entity, ns, os) {
    if (!isTrigger(entity, ns, os, d)) return;
    if (Date.now() - lastClose < (d.cooldownSeconds || 10) * 1000) return;
    showOverlay({ title: d.title || 'Someone is at the door', seconds: d.dismissSeconds, refreshMs: d.refreshMs, urls: function () { return cameraUrls(base, d.camera, haStates()[d.camera], d); } });
  });
}
