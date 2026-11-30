// Optional JSON feeds served by the on-device bridge from /data/local/frame-bridge/data/<name>.json (push with adb).
// 200 -> cached (localStorage) for offline; 404 -> file removed, cache cleared; network error -> keep last cache silently.
import config from '../config.js';
import { cachePut, cacheDel } from './offline.js';
// valid(j): optional body check; with it, a 404 or a bad body keeps the last good copy (today.json)
export function syncData(name, valid) {
  if (!config.dataBridge) return Promise.resolve('off');
  return fetch(config.dataBridge + '?f=' + name, { cache: 'no-store' }).then(function (r) {
    if (r.status === 404) { if (!valid) cacheDel('data.' + name); return 'none'; }
    if (!r.ok) return 'error';
    return r.json().then(function (j) { if (valid && !valid(j)) return 'error'; cachePut('data.' + name, j); return 'ok'; });
  }).catch(function () { return 'down'; });
}
