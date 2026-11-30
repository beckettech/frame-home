// Weather: Open-Meteo (free, no key), last forecast cached in localStorage with its age. Location comes from config.weather.
// Fetch order (config.weather.via): 'auto' = direct from the page, then the on-device bridge (cgi-bin/weather, wget) if that fails.
import config from '../config.js';
import { cacheGet, cachePut, markFailed, isOffline } from './offline.js';
import { sunTimes, fmtSun } from './sun.js';
import { h } from './util.js';
export var WX = { 0: '☀️', 1: '🌤', 2: '⛅', 3: '☁️', 45: '🌫', 48: '🌫', 51: '🌦', 53: '🌦', 55: '🌧', 56: '🌧', 57: '🌧', 61: '🌧', 63: '🌧', 65: '🌧', 66: '🌧', 67: '🌧', 71: '🌨', 73: '🌨', 75: '❄️', 77: '🌨', 80: '🌦', 81: '🌧', 82: '⛈', 85: '🌨', 86: '🌨', 95: '⛈', 96: '⛈', 99: '⛈' };
export function icon(code) { return WX[code] || '🌡'; }
export function paramString(w) { return 'latitude=' + w.lat + '&longitude=' + w.lon + '&current_weather=true&daily=weathercode,temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto&forecast_days=7&temperature_unit=' + w.unit; }
export function parse(j, unit) { // Open-Meteo JSON -> compact cacheable shape
  if (!j || !j.current_weather || !j.daily || !j.daily.time) throw new Error('bad weather json');
  var d = j.daily;
  return { unit: unit, cur: { temp: j.current_weather.temperature, code: j.current_weather.weathercode }, daily: d.time.map(function (t, i) { return { date: t, hi: d.temperature_2m_max[i], lo: d.temperature_2m_min[i], code: d.weathercode ? d.weathercode[i] : 0, pop: d.precipitation_probability_max ? d.precipitation_probability_max[i] : null }; }) };
}
function clock12(d) { var hr = d.getHours() % 12 || 12, m = d.getMinutes(); return hr + ':' + (m < 10 ? '0' : '') + m + (d.getHours() < 12 ? ' AM' : ' PM'); }
export function ageText(t, now, offline) { // "Updated 5 min ago" / "Offline · last updated 2:14 PM" (real time, never "just now" while offline)
  if (offline) { var d = new Date(t), n = new Date(now || Date.now()), same = d.toDateString() === n.toDateString(); return 'Offline · last updated ' + (same ? '' : (d.getMonth() + 1) + '/' + d.getDate() + ' ') + clock12(d); }
  var mins = Math.round(((now || Date.now()) - t) / 60000);
  if (mins < 90) return 'Updated ' + (mins < 2 ? 'just now' : mins + ' min ago');
  return 'Offline · ' + (mins < 60 * 36 ? Math.round(mins / 60) + ' h old' : Math.round(mins / 1440) + ' d old');
}
export function dayKey(d) { return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }
export function forecastFor(wx, d) { return wx && wx.daily.filter(function (x) { return x.date === dayKey(d); })[0] || null; }
export function sunFor(d) { var w = config.weather; return sunTimes(d, w.lat, w.lon); }
var wxFailed = false;
export function wxOffline() { return wxFailed || isOffline(); } // this feed's own last fetch failed (direct AND bridge), or the same rule as the Offline pill; a bridge success clears it
var listeners = [], current = (function () { var c = cacheGet('weather.v2'); return c ? { wx: c.d, t: c.t } : null; })();
export function getWeather() { return current; }
export function onWeather(fn) { listeners.push(fn); return function () { listeners = listeners.filter(function (f) { return f !== fn; }); }; }
function get(url) { var ctl = typeof AbortController === 'function' ? new AbortController() : null, t = ctl && setTimeout(function () { ctl.abort(); }, 12000); return fetch(url, { cache: 'no-store', signal: ctl ? ctl.signal : undefined }).then(function (r) { clearTimeout(t); if (!r.ok) throw new Error('http ' + r.status); return r.json().then(function (j) { if (r.headers && r.headers.get('X-Stale') === '1') j.__stale = 1; return j; }); }); }
export function refresh() {
  var w = config.weather, via = w.via || 'auto', direct = function () { return get('https://api.open-meteo.com/v1/forecast?' + paramString(w)); };
  var bridge = function () { if (!config.weatherBridge) return Promise.reject(new Error('no bridge')); return get(config.weatherBridge + '?' + paramString(w)); };
  var local = typeof location !== 'undefined' && /^(127\.0\.0\.1|localhost)$/.test(location.hostname || ''); // on the frame the https fetch fails (missing CA root): bridge first
  var p = via === 'bridge' ? bridge() : via === 'direct' ? direct() : local ? bridge().catch(direct) : direct().catch(bridge);
  return p.then(function (j) { if (j.__stale && current) throw new Error('stale'); var wx = parse(j, w.unit), e = cachePut('weather.v2', wx); current = { wx: wx, t: e.t }; markFailed('weather', false); wxFailed = false; listeners.forEach(function (f) { f(current); }); return current; })
    .catch(function () { markFailed('weather', true); wxFailed = true; listeners.forEach(function (f) { f(current); }); return current; });
}
// Small per-day UI bits shared by the Today forecast card and the Calendar week view.
export function dayWx(d) { // [icon + hi/lo (only if inside the cached forecast), sun up / sun down times]
  var f = forecastFor(current && current.wx, d), st = sunFor(d), out = [];
  if (f) out.push(h('div', { class: 'dwx' }, [h('span', { class: 'dwi' }, icon(f.code)), h('b', null, Math.round(f.hi) + '°'), h('span', { class: 'muted' }, ' ' + Math.round(f.lo) + '°')]));
  out.push(h('div', { class: 'dsun' }, st.polar ? [h('span', null, st.polar === 'day' ? '☀ sun up all day' : 'sun down all day')] : [h('span', { title: 'Sunrise' }, '🌅 ' + fmtSun(st.sunrise).replace(' ', '')), h('span', { title: 'Sunset' }, '🌇 ' + fmtSun(st.sunset).replace(' ', ''))]));
  return out;
}
