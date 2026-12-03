import assert from 'node:assert';
globalThis.window = globalThis; globalThis.location = { search: '', hash: '' }; const ls = {}; globalThis.localStorage = { getItem: k => ls[k] ?? null, setItem: (k, v) => { ls[k] = v; }, key: () => null, length: 0 };
globalThis.document = { getElementById: () => null, addEventListener() {} };
const D = await import('../src/lib/overlay.js');
assert.equal(D.httpBase('ws://example.local:8123/api/websocket'), 'http://example.local:8123'); assert.equal(D.httpBase('wss://x.example/api/websocket'), 'https://x.example');
const base = 'http://example.local:8123', cam = { attributes: { access_token: 'abc', entity_picture: '/api/camera_proxy/camera.d?token=abc' } };
let u = D.cameraUrls(base, 'camera.d', cam, {}); assert.equal(u.stream, base + '/api/camera_proxy_stream/camera.d?token=abc'); assert.equal(u.snapshot, base + '/api/camera_proxy/camera.d?token=abc');
u = D.cameraUrls(base, 'camera.d', cam, { mjpegUrl: 'http://example.local:1984/api/stream.mjpeg?src=door' }); assert.equal(u.stream, 'http://example.local:1984/api/stream.mjpeg?src=door');
u = D.cameraUrls(base, 'camera.d', undefined, {}); assert.equal(u.stream, ''); assert.equal(u.snapshot, '');
u = D.cameraUrls(base, 'camera.d', { attributes: { access_token: 't' } }, {}); assert.equal(u.snapshot, base + '/api/camera_proxy/camera.d?token=t');
const d = { personSensor: 'binary_sensor.p' };
assert(D.isTrigger('binary_sensor.p', { state: 'on' }, { state: 'off' }, d)); assert(D.isTrigger('binary_sensor.p', { state: 'on' }, null, d));
assert(!D.isTrigger('binary_sensor.p', { state: 'on' }, { state: 'on' }, d)); assert(!D.isTrigger('binary_sensor.p', { state: 'off' }, { state: 'on' }, d));
assert(!D.isTrigger('binary_sensor.other', { state: 'on' }, null, d)); assert(!D.isTrigger('x', { state: 'on' }, null, { personSensor: '' }));
assert.equal(D.doorbellConfigured(), false); // default config ships disabled
console.log('doorbell tests passed');
