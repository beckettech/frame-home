// HelloFresh. The tile asks the loopback bridge (cgi-bin/beat?open=hellofresh) to start the installed Android app.
// The bridge answers "app" only when am start succeeded. Anything else, including the bridge being down, is the website,
// drawn in our own full-screen view so Home stays on top of it.
// Native app: am uses --activity-clear-task, so the system Back key closes HelloFresh and shows the kiosk again.
// Home is the kiosk launcher, so the Home key brings the dashboard forward. The bridge also stamps settings.open;
// when that hold ends, the watchdog navigates the kiosk to live Today. The hash is put back on #today as the app opens,
// so the dashboard is already Home when it resumes.
export var URL = 'https://www.hellofresh.com';
export var PKG = 'com.hellofresh.androidapp';
export function bridgeUrl() { return 'http://127.0.0.1:8765/cgi-bin/beat?open=hellofresh&t=' + Date.now(); }
export function decide(text) { var t = String(text == null ? '' : text).replace(/^\s+|\s+$/g, ''); return t.indexOf('app') === 0 ? 'app' : 'web'; }
export function start(fetchText) {
  return Promise.resolve().then(function () { return fetchText(bridgeUrl()); }).then(decide, function () { return 'web'; });
}
