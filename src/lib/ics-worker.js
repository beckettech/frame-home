// v11 (Tester L-C): parses one ICS text off the main thread, so a 150–350 KB feed can't block a tap or the clock on WebView 106.
import { parseICS } from './ics.js';
self.onmessage = function (e) {
  var r; try { r = { id: e.data.id, p: parseICS(e.data.t) }; } catch (x) { r = { id: e.data.id, err: String(x) }; }
  try { self.postMessage(r); } catch (x) { self.postMessage({ id: e.data.id, err: 'clone' }); }
};
