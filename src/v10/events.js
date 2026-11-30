// Frame Home lane-B events -> banner plan (pure, ES5-style). Server reconcile Oct 28: types door | lightning | info,
// kinds person | ring | package | near | clear | test. Field names follow bek-frame-home hooks/live.py sounds():
// `chime` = the chime to play normally, `quiet` = the chime to play inside quiet hours (names door | lightning | soft | none).
// The frame decides whether it is quiet hours (settings quiet {start,end}); alerts.chime / volume stay in chime.js.
var NEAR_GAP = 30 * 60e3; // a restarted server can repeat 'near' mid-storm: one banner per storm until 'clear'
// the server's defaults, for an event that lacks the fields: -> [chime, quiet]
function dflt(e) {
  if (e.type === 'door') return e.kind === 'package' ? ['soft', 'none'] : ['door', 'soft'];
  if (e.type === 'lightning') return e.kind === 'clear' ? ['none', 'none'] : ['lightning', e.mi != null && e.mi <= 3 ? 'lightning' : 'none'];
  return ['soft', 'none'];
}
// -> { chime } | null; quietNow = inside the frame's quiet hours
export function sound(e, quietNow) {
  var d = dflt(e), n = quietNow ? e.quiet || d[1] : e.chime || d[0];
  return n === 'none' ? null : { chime: n };
}
var TITLE = { person: 'Someone is at the door', ring: 'Doorbell', package: 'Package delivered', near: 'Lightning nearby', clear: 'Lightning · all clear', test: 'Test alert' };
// -> { icon, title, sub, go (route on tap or ''), sound, wake } | null (ignored); st = { near: ms of the last near banner } (mutated)
export function plan(e, st, now, quietNow) {
  if (!e || !e.type) return null;
  if (e.type === 'info' && (e.kind === 'note' || e.kind === 'note_del' || e.kind === 'cal')) return null; // v11 data kinds: no banner, chime or wake
  if (e.type === 'lightning') {
    if (e.kind === 'clear') st.near = 0;
    else if (e.kind === 'near') { if (st.near && now - st.near < NEAR_GAP) return null; st.near = now; }
    else return null; // only near / clear exist
  }
  var s = sound(e, quietNow), test = e.kind === 'test';
  var t = String(e.title || TITLE[e.kind] || (e.type === 'door' ? 'Front door' : 'Frame Home')).slice(0, 60);
  if (test && !/test/i.test(t)) t = 'Test · ' + t;
  var go = e.type === 'door' ? (e.kind === 'package' ? 'app/packages' : 'door') : e.type === 'lightning' && e.kind === 'near' ? 'radar' : '';
  var sub = e.type === 'lightning' && e.kind === 'near' && e.mi != null ? Math.round(e.mi) + ' mi' + (e.dir ? ' ' + String(e.dir).slice(0, 3) : '') : '';
  // v11 door still: `snap` is the server's 8-hex ring rev (-> /live/door.jpg?snap=<rev>); anything else (old path form) = no picture
  var snap = e.type === 'door' && e.kind !== 'package' && /^[0-9a-f]{4,16}$/.test(String(e.snap || '')) ? String(e.snap) : '';
  return { icon: e.type === 'lightning' ? 'bolt' : e.kind === 'package' ? 'box' : e.type === 'door' ? 'door' : 'info', title: t, sub: sub, go: go, sound: s, wake: !!s, snap: snap };
}
export var BANNER_MS = 30e3;
