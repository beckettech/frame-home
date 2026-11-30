"""v10 lightning on the Umbrel: NOAA GOES-19 GLM L2 LCFA flashes from the public S3 bucket (keyless, US public domain).
A stdlib port of lightning-proxy/lib/glm.js. GET /live/lightning.json returns the proxy's exact JSON.

Data budget: while thunder is near (feeds.thunder_near, a flash in the last 30 min, or a storm open) it reads the last
30 min of files (92 at first, then about 3 new ones a minute). Otherwise it samples 1 file every 10 min.
Privacy: per-file results keep distance/offset/time from home only. No lat/lon is stored, logged or returned.
"""
import datetime, math, re, threading, time
from concurrent.futures import ThreadPoolExecutor
import feeds, glm, live

BUCKET = "https://noaa-goes19.s3.amazonaws.com"
EARTH_MI = 3958.7613
RADIUS, WINDOW, ALERT_FILES, MAX_STRIKES = 40, 30, 4, 150  # mi, min, newest files that drive the alert, strikes cap
KEEP_MI = 50          # per-file points kept: max of RADIUS and the largest allowed alerts.lightningMi
STALE = 20 * 60       # newest file older than this -> {"error":"stale"}
SAMPLE_EVERY = 600    # gate off: 1 file per 10 min
QUIET_AFTER = 30 * 60  # no flash <= threshold this long -> storm over ("clear")
CACHE_MAX = 140
threshold = lambda: 10  # app.py points this at settings alerts.lightningMi

LOCK = threading.Lock()
FILES = {}  # key -> {"best": (d, dx, dy, t) | None, "pts": [(d, dx, dy, t) <= KEEP_MI]}
STATE = {"keys": [], "err": None, "home": None, "sampled": 0, "full": False, "storm": False, "close": False, "last_in": 0, "last_any": 0}


def r1(x):
    v = math.floor(x * 10 + 0.5) / 10  # JS Math.round(x*10)/10
    return int(v) if v == int(v) else v


def hav(lat1, lon1, lat2, lon2):
    p1, p2 = math.radians(lat1), math.radians(lat2)
    a = math.sin((p2 - p1) / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(math.radians(lon2 - lon1) / 2) ** 2
    return 2 * EARTH_MI * math.asin(min(1, math.sqrt(a)))


def offset(home, lat, lon):
    k = math.pi / 180 * EARTH_MI
    return (lon - home[1]) * k * math.cos(math.radians(home[0])), (lat - home[0]) * k


def hour_prefix(now, back=0):
    t = datetime.datetime.fromtimestamp(now - back * 3600, datetime.timezone.utc)
    return f"GLM-L2-LCFA/{t.year}/{t.timetuple().tm_yday:03d}/{t.hour:02d}/"


def list_url(prefix): return BUCKET + "/?list-type=2&prefix=" + prefix


def parse_keys(xml): return sorted(re.findall(r"<Key>([^<]*\.nc)</Key>", xml))


def key_end(key):
    m = re.search(r"_e(\d{4})(\d{3})(\d{2})(\d{2})(\d{2})\d_c", key or "")
    if not m: return None
    y, d, h, mi, s = map(int, m.groups())
    return datetime.datetime(y, 1, 1, tzinfo=datetime.timezone.utc).timestamp() + (d - 1) * 86400 + h * 3600 + mi * 60 + s


def iso(t): return datetime.datetime.fromtimestamp(t, datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.") + f"{int(round(t % 1 * 1000)) % 1000:03d}Z"


def compass(dx, dy): return "N NE E SE S SW W NW".split()[int(math.floor((math.degrees(math.atan2(dx, dy)) % 360) / 45 + 0.5)) % 8]


def reduce(flashes, home):
    """[(lat, lon, t)] -> distances/offsets from home only."""
    best, pts = None, []
    for la, lo, t in flashes:
        d = hav(home[0], home[1], la, lo)
        if best is None or d < best[0]: best = (d,) + offset(home, la, lo) + (t,)
        if d <= KEEP_MI: pts.append((d,) + offset(home, la, lo) + (t,))
    return {"best": best, "pts": pts}


def evaluate(files, now, thr, as_of=None, radius=RADIUS, window=WINDOW):
    """files: reduced, oldest first. The newest ALERT_FILES drive the alert; all of them feed strikes. glm.js evaluate()."""
    recent = files[-ALERT_FILES:]
    bests = [f["best"] for f in recent if f["best"]]
    best = min(bests, key=lambda b: b[0]) if bests else None
    within = sum(1 for f in recent for p in f["pts"] if p[0] <= thr)
    pts = sorted((p for f in files for p in f["pts"] if p[0] <= radius), key=lambda p: p[0])[:MAX_STRIKES]
    return {"alert": bool(best) and best[0] <= thr, "nearestMiles": r1(best[0]) if best else None,
            "ageSeconds": max(0, feeds.r(now - best[3])) if best else None, "count": within, "threshold": thr,
            "radius": radius, "windowMin": window,
            "strikes": [{"dx": r1(p[1]), "dy": r1(p[2]), "ageMin": r1(max(0, now - p[3]) / 60)} for p in pts],
            "asOf": iso(as_of if as_of is not None else now)}


def newest_keys(now, count):
    keys, err = [], None
    for back in range(math.ceil(count / 150) + 1):
        if len(keys) >= count: break
        try: keys = parse_keys(feeds.fetch(list_url(hour_prefix(now, back)), timeout=10, cap=1 << 20).decode("utf-8", "replace")) + keys
        except feeds.Upstream as e: err = err or e
    if not keys and err: raise err
    return keys[-count:]


def load(key, home):
    try: return reduce(glm.flashes(feeds.fetch(BUCKET + "/" + key, timeout=10, cap=8 << 20)), home)
    except Exception: return None  # outage or an unreadable file: skip it, the other files still count



def poll(now=None):
    """One poller tick (every 60 s). Fetches only what the gate allows, then raises storm events. Returns None."""
    now = now or time.time()
    home, thr = feeds.home(), threshold()
    if not home: STATE.update(keys=[], err="no_location"); return None  # no default place: nothing fetched, serve says so
    full = STATE["storm"] or now - STATE["last_any"] < QUIET_AFTER or feeds.thunder_near(now)
    if not full and now - STATE["sampled"] < SAMPLE_EVERY: return None
    try:
        keys = newest_keys(now, WINDOW * 3 + 2 if full else 1)
        if not keys: raise feeds.Upstream()
        if now - (key_end(keys[-1]) or 0) > STALE: raise feeds.Upstream("stale")
    except feeds.Upstream as e:
        STATE["err"] = e.code; raise
    with LOCK:
        if STATE["home"] != home: FILES.clear(); STATE["home"] = home
        todo = [k for k in keys if k not in FILES]
    with ThreadPoolExecutor(6) as ex: got = dict(zip(todo, ex.map(lambda k: load(k, home), todo)))
    with LOCK:
        for k, v in got.items():
            if v: FILES[k] = v
        while len(FILES) > CACHE_MAX: FILES.pop(min(FILES, key=lambda k: key_end(k) or 0))
        keys = [k for k in keys if k in FILES]
        if not keys: STATE["err"] = "upstream"; raise feeds.Upstream()
        STATE.update(keys=keys, err=None, sampled=now, full=full)
        files = [FILES[k] for k in keys]
    pts = [p for f in files for p in f["pts"]]
    STATE["last_any"] = max([STATE["last_any"]] + [p[3] for p in pts if p[0] <= RADIUS])
    STATE["last_in"] = max([STATE["last_in"]] + [p[3] for p in pts if p[0] <= thr])
    storm_events(evaluate(files, now, thr), files, now)
    return None


def storm_events(body, files, now):
    """near: once when a storm starts; a second near (mi <= 3, loud even in quiet hours) once if it closes in; clear after 30 min."""
    near = min((f["best"] for f in files[-ALERT_FILES:] if f["best"]), key=lambda b: b[0], default=None)
    if body["alert"] and (not STATE["storm"] or (not STATE["close"] and body["nearestMiles"] <= live.CLOSE_MI)):
        mi, d = body["nearestMiles"], compass(near[1], near[2])
        live.EVENTS.add("lightning", "near", f"Lightning {feeds.r(mi) if mi >= 1 else '<1'} mi {d}", mi=mi, dir=d)
        STATE["storm"], STATE["close"] = True, STATE["close"] or mi <= live.CLOSE_MI
    elif STATE["storm"] and now - STATE["last_in"] >= QUIET_AFTER:
        live.EVENTS.add("lightning", "clear", "Lightning all clear")
        STATE["storm"] = STATE["close"] = False


def serve(now=None):
    """-> (status, body) for GET /live/lightning.json. Ages are computed per request from the cached files."""
    now = now or time.time()
    with LOCK:
        keys, err = list(STATE["keys"]), STATE["err"]
        files = [FILES[k] for k in keys if k in FILES]
    if err == "no_location": return 503, {"alert": False, "error": err, "msg": "Set your location in Setup"}
    if not files: return (502, {"alert": False, "error": err}) if err else (503, {"alert": False, "error": "not_configured"})
    end = key_end(keys[-1])
    if now - end > STALE: return 502, {"alert": False, "error": "stale"}
    return 200, evaluate(files, now, threshold(), end)
