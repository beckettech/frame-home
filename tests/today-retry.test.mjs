// offline.js retries: a calendar that failed at mount is refetched on retry, its cal* flag clears on success, and the
// 30 s retry loop stops (no endless weather refetch). (The v9 today.js source checks went with that file, 11/16.)
import assert from 'node:assert';
import { mock } from 'node:test';
const ls = {}; globalThis.localStorage = { get length() { return Object.keys(ls).length; }, key: i => Object.keys(ls)[i], getItem: k => k in ls ? ls[k] : null, setItem: (k, v) => { ls[k] = String(v); }, removeItem: k => { delete ls[k]; } };
globalThis.window = globalThis; globalThis.addEventListener = () => {};
globalThis.document = { body: { classList: { add() {}, remove() {} }, appendChild() {} }, createElement: () => ({ style: {}, textContent: '' }) };
mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
const { default: config } = await import('../src/config.js');
config.calendarBridge = 'http://bridge/cal';
const O = await import('../src/lib/offline.js');
const { loadAll } = await import('../src/lib/calendar-data.js');
let up = false, fetches = 0;
globalThis.fetch = async () => { fetches++; if (!up) throw new Error('down'); return { status: 200, text: async () => 'BEGIN:VCALENDAR\nEND:VCALENDAR\n' }; };
O.initOffline && O.initOffline();
let retries = 0; const offR = O.onRetry(() => { retries++; return loadAll(); });
await loadAll(); // mount while the bridge is down -> cal* failing
const flush = () => new Promise(r => setImmediate(r));
mock.timers.tick(30000); await flush(); await flush();
assert.ok(retries >= 1, 'failing calendar is retried');
up = true; mock.timers.tick(30000); await flush(); await flush();
const n = retries; mock.timers.tick(120000); await flush();
assert.equal(retries, n, 'after a successful retry the cal flags clear and the retry loop stops');
offR(); console.log('today-retry ok');
