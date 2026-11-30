// GET /api/lightning -> {alert, nearestMiles, ageSeconds, count, threshold, asOf}. Home comes from the HOME_LAT / HOME_LON env vars ONLY.
// Requires ?k=<LIGHTNING_TOKEN> (Vercel env). The response never contains coordinates (just the nearest flash distance, rounded). Errors are quiet: the dashboard shows nothing on any non-200.
import { createHash, timingSafeEqual } from 'node:crypto';
import { check } from '../lib/glm.js';

export function homeFromEnv(env) {
  var lat = parseFloat(env.HOME_LAT), lon = parseFloat(env.HOME_LON);
  if (!isFinite(lat) || !isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return { lat: lat, lon: lon };
}
export const MAP_CENTER = { lat: 40.71, lon: -74.01 }; // public centre of the dashboard map (New York, NY); NOT the home. Keep equal to CENTER in src/lib/lightning.js
export function numEnv(v, def, lo, hi) { var n = parseFloat(v); return n >= lo && n <= hi ? n : def; }
export function thresholdFromEnv(env) { var t = parseFloat(env.LIGHTNING_MILES); return t > 0 && t <= 100 ? t : 10; }

// Shared-secret check: ?k=<LIGHTNING_TOKEN>. Fails closed (no token configured = not served). Constant-time compare on hashes.
export function tokenOk(env, given) {
  var want = String(env.LIGHTNING_TOKEN || ''); if (want.length < 16) return null; // null = not configured / too short to be a secret
  var a = createHash('sha256').update(want).digest(), b = createHash('sha256').update(String(given || '')).digest();
  return timingSafeEqual(a, b);
}
export async function run(env, fetchFn, now, token) {
  var ok = tokenOk(env, token);
  if (ok === null) return { status: 503, cache: 'no-store', body: { alert: false, error: 'not_configured' } };
  if (!ok) return { status: 404, cache: 'no-store', body: { error: 'not_found' } }; // no hint that an endpoint exists
  var home = homeFromEnv(env);
  if (!home) return { status: 503, cache: 'no-store', body: { alert: false, error: 'not_configured' } };
  try {
    var body = await check(fetchFn, home, {
      threshold: thresholdFromEnv(env), now: now,
      windowMin: numEnv(env.STRIKE_WINDOW_MIN, 30, 5, 60), radius: numEnv(env.STRIKE_RADIUS_MI, 40, 15, 100),
      homeMarker: env.HOME_MARKER === '1', mapCenter: MAP_CENTER, // HOME_MARKER=1 (opt-in) also returns home's offset from the public map centre
    });
    return { status: 200, cache: 'public, s-maxage=25, stale-while-revalidate=30', body: body };
  } catch (e) {
    // message is only one of our short codes or an S3 status; never include coordinates
    return { status: 502, cache: 'public, s-maxage=5', body: { alert: false, error: e && e.message === 'stale' ? 'stale' : 'upstream' } };
  }
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') { res.statusCode = 204; res.end(); return; }
  var token = ''; try { token = new URL(req.url, 'http://x').searchParams.get('k') || ''; } catch (e) {}
  var r = await run(process.env, fetch, Date.now(), token);
  res.statusCode = r.status;
  res.setHeader('Cache-Control', r.cache);
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(r.body));
}
