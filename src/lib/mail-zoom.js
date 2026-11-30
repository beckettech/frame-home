// Mail-scan zoom state (Chrome 106, no live DOM). Double-tap toggles 2.5x at the
// tapped point; +/− step by 0.5; pinch scales around the midpoint; pan while zoomed.
export var ZMIN = 1, ZMAX = 4, ZTAP = 2.5, ZSTEP = 0.5;

export function clampZ(z) {
  z = +z;
  if (!isFinite(z) || z < ZMIN) return ZMIN;
  if (z > ZMAX) return ZMAX;
  return z;
}

export function toggleZoom(z) { return clampZ(z) > ZMIN ? ZMIN : ZTAP; }

export function bumpZoom(z, dir) { return clampZ((+z || ZMIN) + (dir < 0 ? -ZSTEP : ZSTEP)); }

export function keepPoint(p, x, z, z2) {
  z = +z || ZMIN;
  return p - (p - (x || 0)) * z2 / z;
}

export function clampPan(x, y, z, w, h) {
  z = clampZ(z);
  var mx = Math.max(0, (w || 0) * (z - 1) / 2), my = Math.max(0, (h || 0) * (z - 1) / 2);
  return { x: Math.max(-mx, Math.min(mx, x || 0)), y: Math.max(-my, Math.min(my, y || 0)) };
}

export function zoomAt(state, z2, point, w, h) {
  state = state || { z: ZMIN, x: 0, y: 0 };
  z2 = clampZ(z2);
  var z = clampZ(state.z), p = point || { x: 0, y: 0 }, x = 0, y = 0, c;
  if (z2 !== ZMIN) { x = keepPoint(p.x, state.x, z, z2); y = keepPoint(p.y, state.y, z, z2); }
  c = clampPan(x, y, z2, w, h);
  return { z: z2, x: c.x, y: c.y };
}

export function pinchZoom(state, d0, d1, point, w, h) {
  state = state || { z: ZMIN, x: 0, y: 0 };
  return zoomAt(state, (state.z || ZMIN) * (d1 || 1) / (d0 || 1), point, w, h);
}

export function panBy(state, dx, dy, w, h) {
  var c;
  if (!state || !(state.z > ZMIN)) return { z: ZMIN, x: 0, y: 0 };
  c = clampPan((state.x || 0) + (dx || 0), (state.y || 0) + (dy || 0), state.z, w, h);
  return { z: state.z, x: c.x, y: c.y };
}

export function letterIndex(i, n, dir) {
  n = n | 0;
  if (n <= 0) return 0;
  i = (i | 0) + (dir || 0);
  if (i < 0) return 0;
  if (i > n - 1) return n - 1;
  return i;
}

export function letterLabel(i, n) {
  n = n | 0;
  if (n <= 0) return '';
  return 'Letter ' + (letterIndex(i, n, 0) + 1) + ' of ' + n;
}

export function sniffImageType(buf, typ) {
  typ = typ ? String(typ).split(';')[0].trim().toLowerCase() : '';
  var u = buf && (buf.byteLength != null ? new Uint8Array(buf) : buf), i;
  function at(s, o) {
    o = o || 0;
    if (!u || u.length < o + s.length) return false;
    for (i = 0; i < s.length; i++) if (u[o + i] !== s.charCodeAt(i)) return false;
    return true;
  }
  if (at('GIF87a') || at('GIF89a')) return 'image/gif';
  if (u && u.length >= 8 && u[0] === 0x89 && at('PNG', 1) && u[4] === 0x0d && u[5] === 0x0a && u[6] === 0x1a && u[7] === 0x0a) return 'image/png';
  if (u && u.length >= 3 && u[0] === 0xff && u[1] === 0xd8 && u[2] === 0xff) return 'image/jpeg';
  if (at('RIFF') && at('WEBP', 8)) return 'image/webp';
  if (typ.indexOf('image/') === 0) return typ;
  return '';
}

export function canSplitMail(type) {
  return type === 'image/gif' || type === 'image/webp';
}
