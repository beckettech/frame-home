// Minimal Home Assistant WebSocket client (STUB — auth, state cache, subscribe_events, call_service).
import config from '../config.js';
import { cacheGet, cachePut, markFailed } from './offline.js';
var ws, id = 1, pending = {}, listeners = [], states = cacheGet('ha.states') ? cacheGet('ha.states').d : {}, connected = false, haSaveT;
function persist() { clearTimeout(haSaveT); haSaveT = setTimeout(function () { cachePut('ha.states', states); }, 2000); }
export function haConnected() { return connected; }
export function haStates() { return states; }
export function onStateChange(fn) { listeners.push(fn); return function () { listeners = listeners.filter(function (f) { return f !== fn; }); }; }
function send(msg) { msg.id = id++; ws.send(JSON.stringify(msg)); return new Promise(function (res) { pending[msg.id] = res; }); }
export function callService(domain, service, data) { return connected ? send({ type: 'call_service', domain: domain, service: service, service_data: data || {} }) : Promise.reject('offline'); }
export function connectHA() {
  var c = config.homeAssistant; if (!c.url || !c.token) return false;
  ws = new WebSocket(c.url);
  ws.onmessage = function (ev) {
    var m = JSON.parse(ev.data);
    if (m.type === 'auth_required') ws.send(JSON.stringify({ type: 'auth', access_token: c.token }));
    else if (m.type === 'auth_ok') {
      connected = true; markFailed('ha', false);
      send({ type: 'get_states' }).then(function (r) { (r.result || []).forEach(function (s) { states[s.entity_id] = s; }); persist(); listeners.forEach(function (f) { f(null, null); }); });
      send({ type: 'subscribe_events', event_type: 'state_changed' });
    } else if (m.type === 'result' && pending[m.id]) { pending[m.id](m); delete pending[m.id]; }
    else if (m.type === 'event' && m.event.event_type === 'state_changed') {
      var d = m.event.data; states[d.entity_id] = d.new_state; persist();
      listeners.forEach(function (f) { f(d.entity_id, d.new_state, d.old_state); });
    }
  };
  ws.onclose = function () { connected = false; markFailed('ha', true); listeners.forEach(function (f) { f(null, null); }); setTimeout(connectHA, 5000); };
  return true;
}
