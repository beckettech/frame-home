import { HOOKS } from './demo.js';
// Alert banner hook. showAlert({text, icon, level:'warn'|'bad', seconds}); HA rules from config.alerts.rules.
import config from '../config.js';
import { onStateChange } from './ha.js';
var timer;
export function showAlert(o) {
  var el = document.getElementById('alerts'); clearTimeout(timer);
  el.className = o.level === 'bad' ? 'bad' : '';
  el.textContent = (o.icon || '⚠️') + '  ' + o.text;
  el.onclick = hideAlert;
  timer = setTimeout(hideAlert, (o.seconds || config.alerts.seconds || 20) * 1000);
}
export function hideAlert() { clearTimeout(timer); document.getElementById('alerts').className = 'hidden'; }
function nws() {
  var w = config.weather;
  fetch('https://api.weather.gov/alerts/active?point=' + w.lat + ',' + w.lon).then(function (r) { return r.json(); }).then(function (j) {
    var f = j.features && j.features[0]; if (f) showAlert({ icon: '⛈', level: 'bad', text: f.properties.headline, seconds: 60 });
  }).catch(function () {});
}
export function initAlerts() {
  window.__alert = function (t) { showAlert({ icon: '📦', text: t || 'Package delivered at the front door' }); };
  onStateChange(function (entity, ns) {
    config.alerts.rules.forEach(function (r) { if (entity === r.entity && ns && ns.state === r.state) showAlert(r); });
  });
  if (config.alerts.weatherAlerts) { nws(); setInterval(nws, 15 * 60e3); }
  if (HOOKS && /force=alert/.test(location.search)) window.__alert();
}
