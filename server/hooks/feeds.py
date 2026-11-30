"""v10 lane A: GET /frame/today.json = weather + calendar + countdowns, shaped here so the frame only maps JSON to HTML.

Each source is polled in the background into data/cache/<name>.json = {"t": last good fetch, "data": ..., "err": code|null}.
A failed poll keeps the last good data and records a short code; URLs, query strings and exception text are never
logged or returned. Home location: data/home.json {"lat","lon"} (Setup > Location writes it), else env FRAME_HOME_LAT + FRAME_HOME_LON. No default place: without one,
weather, alerts and lightning report "no_location" ("Set your location in Setup") and fetch nothing.
"""
import datetime, hashlib, ipaddress, json, math, os, random, re, socket, sys, threading, time, urllib.parse, urllib.request
from zoneinfo import ZoneInfo
import ics, store

DATA = os.environ.get("FRAME_HOME_DATA", "/data")  # app.py sets this to its own DATA
TZ_NAME = "America/New_York"
TZ = ZoneInfo(TZ_NAME)
UA = "FrameHome/0.2 (home dashboard)"
BUDGET = 65536  # fota -max for today.json
WEATHER_STALE, CAL_STALE = 3 * 3600, 6 * 3600
LOCK = threading.Lock()


class Upstream(Exception):
    def __init__(self, code="upstream"): self.code = code


def r(x): return int(math.floor(x + 0.5))  # JS Math.round, not banker's rounding


NO_LOCATION = {"ok": False, "stale": True, "t": 0, "err": "no_location", "msg": "Set your location in Setup"}


def home():
    """(lat, lon) from data/home.json, else both env vars; None when neither is a valid pair (there is no default place)."""
    h = load(os.path.join(DATA, "home.json"), {})
    h = h if isinstance(h, dict) else {}
    for lat, lon in ((h.get("lat"), h.get("lon")), (os.environ.get("FRAME_HOME_LAT"), os.environ.get("FRAME_HOME_LON"))):
        try: lat, lon = float(lat), float(lon)
        except (TypeError, ValueError): continue
        if -90 <= lat <= 90 and -180 <= lon <= 180: return lat, lon
    return None


def load(path, default):
    try:
        with open(path) as f: return json.load(f)
    except (OSError, ValueError): return default


WRAPS = (ipaddress.ip_network("64:ff9b::/96"), ipaddress.ip_network("::/96"))  # NAT64, IPv4-compatible


def public(url):
    """A redirect may only go to http(s) on a public address: a calendar host can't bounce us to the LAN, file:// or ftp://."""
    u = urllib.parse.urlsplit(url)
    if u.scheme not in ("http", "https") or not u.hostname: raise ValueError("scheme")
    addrs = {a[4][0].split("%")[0] for a in socket.getaddrinfo(u.hostname, u.port or 443, proto=socket.IPPROTO_TCP)}
    ips = [ipaddress.ip_address(a) for a in addrs]  # WRAPS can hold a LAN IPv4; multicast counts as global
    if not ips or not all(i.is_global and not i.is_multicast and not any(i in n for n in WRAPS) for i in ips): raise ValueError("private")


class Redirects(urllib.request.HTTPRedirectHandler):
    max_redirections = 5

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        public(newurl); return super().redirect_request(req, fp, code, msg, headers, newurl)


OPENER = urllib.request.build_opener(Redirects)


def fetch(url, timeout=15, cap=8 << 20, headers=()):
    """GET -> bytes within `timeout` seconds for the whole download (not per read) and `cap` bytes.
    Any failure is Upstream("upstream"): the caller logs the source name only, never the URL."""
    end, body = time.monotonic() + timeout, bytearray()
    try:
        if urllib.parse.urlsplit(url).scheme not in ("http", "https"): raise ValueError("scheme")
        req = urllib.request.Request(url, headers=dict((("User-Agent", UA),) + tuple(headers)))
        with OPENER.open(req, timeout=timeout) as resp:
            while len(body) <= cap:
                if time.monotonic() > end: raise TimeoutError()
                part = resp.read1(65536)
                if not part: break
                body += part
    except Exception: raise Upstream() from None
    if len(body) > cap: raise Upstream()
    return bytes(body)


def fetch_json(url, **kw):
    try: return json.loads(fetch(url, **kw))
    except ValueError: raise Upstream("parse") from None


# ---------- cache ----------
def cache_path(name): return os.path.join(DATA, "cache", name + ".json")


def cache_get(name): return load(cache_path(name), None) or {"t": 0, "data": None, "err": None}


def cache_put(name, data=None, err=None, t=None):
    """Success (err None): new data, t=now. Failure: keep last good data and its t, record the code."""
    os.makedirs(os.path.join(DATA, "cache"), exist_ok=True)
    with LOCK:
        c = cache_get(name)
        c = {"t": t or int(time.time()), "data": data, "err": None} if err is None else dict(c, err=err)
        tmp = f"{cache_path(name)}.tmp{threading.get_ident()}"
        with open(tmp, "w") as f: json.dump(c, f, separators=(",", ":"))
        os.replace(tmp, cache_path(name))
    return c


def rev(prefix, body): return prefix + hashlib.sha256(json.dumps(body, sort_keys=True, separators=(",", ":")).encode()).hexdigest()[:7]


def section(c, body, stale_after, now, prefix):
    """Section envelope: ok/stale/t/rev + body, or the failure shape (+ last good body when there is one)."""
    if c["err"] or body is None:
        out = {"ok": False, "stale": True, "t": c["t"] if c["data"] is not None else 0, "err": c["err"] or "upstream"}
        if body is not None: out.update(body, rev=rev(prefix, body))
        return out
    return dict({"ok": True, "stale": now - c["t"] > stale_after, "t": c["t"], "rev": rev(prefix, body)}, **body)


# ---------- weather ----------
DIRS = ("N", "NE", "E", "SE", "S", "SW", "W", "NW")


def om_url(lat, lon):
    return ("https://api.open-meteo.com/v1/forecast?latitude=%.4f&longitude=%.4f" % (lat, lon) +
            "&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m,wind_direction_10m"
            "&hourly=temperature_2m,weather_code,precipitation_probability"
            "&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,sunrise,sunset"
            "&temperature_unit=fahrenheit&wind_speed_unit=mph&timezone=America%2FNew_York&forecast_days=8")


def reduce_om(j):
    """Keep only what today.json needs (a few KB); hours/days are cut relative to the clock at build time."""
    try:
        c, h, d = j["current"], j["hourly"], j["daily"]
        out = {"now": {"temp": r(c["temperature_2m"]), "code": int(c["weather_code"]), "feels": r(c["apparent_temperature"]),
                       "hum": r(c["relative_humidity_2m"]), "wind": r(c["wind_speed_10m"]), "dir": DIRS[r(c["wind_direction_10m"] / 45) % 8]},
               "hourly": [[t, r(v), int(k), r(p or 0)] for t, v, k, p in zip(h["time"], h["temperature_2m"], h["weather_code"], h["precipitation_probability"]) if v is not None and k is not None],
               "daily": [[t, r(a), r(b), int(k), r(p or 0), sr[11:16], ss[11:16]] for t, k, a, b, p, sr, ss in
                         zip(d["time"], d["weather_code"], d["temperature_2m_max"], d["temperature_2m_min"], d["precipitation_probability_max"], d["sunrise"], d["sunset"]) if a is not None]}
    except (KeyError, TypeError, ValueError, IndexError): raise Upstream("parse") from None
    if not out["hourly"] or not out["daily"]: raise Upstream("parse")
    return out


def reduce_nws(j):
    out = []
    try:
        for f in j.get("features", []):
            p = f["properties"]; end = p.get("ends") or p.get("expires")
            out.append({"id": "nws:" + str(p["id"])[:80], "event": str(p.get("event") or "Alert")[:60],
                        "sev": str(p.get("severity") or "unknown").lower()[:10], "until": int(datetime.datetime.fromisoformat(end).timestamp())})
    except (AttributeError, KeyError, TypeError, ValueError): raise Upstream("parse") from None
    return out


THUNDER = re.compile(r"thunder|tornado", re.I)


def active_alerts(now):
    return sorted((a for a in cache_get("nws")["data"] or [] if a["until"] > now), key=lambda a: a["until"])[:3]


def weather_body(c, now):
    w = c["data"]
    if w is None: return None
    hour = datetime.datetime.fromtimestamp(now + 3599, TZ).strftime("%Y-%m-%dT%H:00")  # the next hour start (now, if on the hour)
    day = datetime.datetime.fromtimestamp(now, TZ).strftime("%Y-%m-%d")
    return {"src": "open-meteo", "unit": "F", "now": w["now"],
            "hours": [{"h": t, "temp": v, "code": k, "pop": p} for t, v, k, p in w["hourly"] if t >= hour][:12],
            "days": [{"d": t, "hi": a, "lo": b, "code": k, "pop": p, "rise": sr, "set": ss} for t, a, b, k, p, sr, ss in w["daily"] if t >= day][:7],
            "alerts": active_alerts(now)}


def thunder_near(now):
    """Lightning gate: a WMO thunder code (95-99) within -1..+3 h, or an active NWS thunderstorm/tornado alert."""
    w = cache_get("weather")["data"]
    if w:
        lo = datetime.datetime.fromtimestamp(now - 3600, TZ).strftime("%Y-%m-%dT%H:00")
        hi = datetime.datetime.fromtimestamp(now + 3 * 3600, TZ).strftime("%Y-%m-%dT%H:00")
        if any(lo <= t <= hi and 95 <= k <= 99 for t, _, k, _ in w["hourly"]): return True
    return any(THUNDER.search(a["event"]) for a in active_alerts(now))


# ---------- countdowns ----------
def is_date(s):
    if not isinstance(s, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", s): return None
    try: return datetime.date.fromisoformat(s)
    except ValueError: return None


def js_slice(s, n):  # String.prototype.slice(0, n): UTF-16 code units, as the frame's countdowns.js does
    return s.encode("utf-16-le")[:2 * n].decode("utf-16-le", "ignore")


def next_on(d, y):  # Feb 29 -> Feb 28 in non-leap years
    import calendar
    return datetime.date(y, d.month, min(d.day, calendar.monthrange(y, d.month)[1]))


IMAGE_RE = re.compile(r"[A-Za-z0-9_\-./:%?=&~+]{1,199}")


def safe_image(v):
    """A countdown image path/URL, as the frame's countdowns.js safeImage() accepts it, else "" (dropped)."""
    v = v.strip() if isinstance(v, str) else ""
    return v if IMAGE_RE.fullmatch(v) and not re.match(r"(javascript|data|file):", v, re.I) and ".." not in v else ""


def countdowns_body(settings_items, now):
    today = datetime.datetime.fromtimestamp(now, TZ).date()
    extra = load(os.path.join(DATA, "countdowns.json"), [])
    extra = extra.get("countdowns", []) if isinstance(extra, dict) else extra if isinstance(extra, list) else []
    items, pinned = [], False
    for o in list(settings_items) + extra[:100]:
        if not isinstance(o, dict): continue
        d, title = is_date(o.get("date")), str(o.get("title") or o.get("name") or "").strip()[:60]
        if not d or not title: continue
        it = {"title": title, "date": o["date"], "yearly": o.get("yearly") is True, "emoji": js_slice(str(o.get("emoji") or ""), 4),
              "anniversary": o.get("anniversary") is True}
        if safe_image(o.get("image")): it["image"] = safe_image(o.get("image"))  # 0.3.2 (calfix M-C): the frame shows it
        if it["yearly"]:
            nxt = next_on(d, today.year)
            if nxt < today: nxt = next_on(d, today.year + 1)
            it["days"] = (nxt - today).days
            if nxt.year - d.year > 0: it["years"] = nxt.year - d.year
        else:
            it["days"] = (d - today).days
            if it["days"] < -1: continue  # passed one-offs drop off after a day (as countdowns.js)
        if o.get("pin") is True and not pinned: it["pin"] = pinned = True
        items.append(it)
    items.sort(key=lambda i: i["days"])
    return {"asOf": today.isoformat(), "items": items[:50]}


# ---------- today.json ----------
NOT_CONFIGURED = {"ok": False, "stale": True, "t": 0, "err": "not_configured"}


# ---------- calendar (ICS expanded here, so the frame's weak CPU never runs ics.js) ----------
CAL_MAX, TITLE_MAX = 400, 60


def cal_url_path(): return os.path.join(DATA, "calendar.url")


def parse_cal_url(u):
    """https/webcal, no whitespace. The returned URL is never logged or returned to a client."""
    if not isinstance(u, str): return None
    u = u.strip()
    if u.lower().startswith("webcal://"): u = "https://" + u[9:]
    if not re.match(r"https?://[^\s/]+", u, re.I) or any(c.isspace() for c in u): return None
    return u


def cal_url():
    """data/calendar.url (Setup or SSH). Never logged, cached or returned. None when the file is absent."""
    try:
        with open(cal_url_path()) as f: u = f.read().strip()
    except OSError: return None
    u = parse_cal_url(u)
    if u is None: raise Upstream("not_configured")
    return u


def cal_window(now):
    """1st of last month minus 7 days .. end of next month plus 14 days, as local dates. Both inclusive (the frame's
    feed.js covers() reads `to` as the last day), so expand() runs to midnight after `to`."""
    d = datetime.datetime.fromtimestamp(now, TZ).date()
    last = (d.replace(day=1) - datetime.timedelta(days=1)).replace(day=1)
    after_next = (d.replace(day=28) + datetime.timedelta(days=4)).replace(day=1)
    after_next = (after_next.replace(day=28) + datetime.timedelta(days=4)).replace(day=1)
    return last - datetime.timedelta(days=7), after_next + datetime.timedelta(days=13)


def who(desc):
    b = bool(re.search(r"(?<![A-Za-z0-9_])alex(?![A-Za-z0-9_])", desc, re.I))
    e = bool(re.search(r"(?<![A-Za-z0-9_])sam(?![A-Za-z0-9_])", desc, re.I))
    return "be" if b == e else "b" if b else "e"


def local_ms(day): return int(datetime.datetime(day.year, day.month, day.day, tzinfo=TZ).timestamp()) * 1000


def wall(ms, all_day):
    t = datetime.datetime.fromtimestamp(ms / 1000, TZ)
    return t.strftime("%Y-%m-%d") if all_day else t.strftime("%Y-%m-%dT%H:%M")


def shape_calendar(text, now):
    if "BEGIN:VCALENDAR" not in text[:4096].upper(): raise Upstream("parse")
    frm, to = cal_window(now)
    inst = ics.expand(ics.parse(text), local_ms(frm), local_ms(to + datetime.timedelta(days=1)))
    if len(inst) > CAL_MAX:  # keep the ones nearest now (index order is start order, so ties stay stable)
        keep = sorted(range(len(inst)), key=lambda i: abs(inst[i]["start"] - now * 1000))[:CAL_MAX]
        inst = [inst[i] for i in sorted(keep)]
    ev = []
    for x in inst:  # no location, no description: only what the frame draws
        try: ev.append({"id": hashlib.sha256(f"{x['uid']}|{x['start']}".encode()).hexdigest()[:8], "s": wall(x["start"], x["allDay"]),
                        "e": wall(x["end"], x["allDay"]), "all": x["allDay"], "title": js_slice(x["title"], TITLE_MAX), "who": who(x["description"])})
        except (ValueError, OverflowError, OSError): continue  # an end past year 9999 (DTEND 99991231, DURATION P99999999D): skip that event
    return {"from": frm.isoformat(), "to": to.isoformat(), "events": ev}


def poll_calendar():
    u = cal_url()
    if u is None:
        sys.stderr.write(f"{time.strftime('%Y-%m-%dT%H:%M:%S')} calendar: not configured\n")
        return None  # calendar_section answers that, nothing to cache
    return shape_calendar(fetch(u, timeout=20).decode("utf-8", "replace"), time.time())


def calendar_section(now, local=()):
    """Feed section + the phone's local events (appended, `local:true`, `l-` ids as stored). `feed` = ok|off|error (off also has
    `reason`: not_configured, as `err`; the value stays "off" because every frame build reads feed === 'off' as "not set up"); local events
    stay when iCloud is off or failing. A local event that repeats a feed event (same all/s, same normalised title) is hidden."""
    frm, to = (d.isoformat() for d in cal_window(now))
    if not os.path.exists(cal_url_path()): sec, feed = dict(NOT_CONFIGURED, reason="not_configured"), "off"
    else:
        c = cache_get("calendar")
        if c["data"] is None and not c["err"]: sec, feed = dict(NOT_CONFIGURED, err="upstream"), "error"  # first poll not done yet
        else: sec, feed = section(c, c["data"], CAL_STALE, now, "c"), "error" if c["err"] else "ok"
    fe = sec.get("events") or []
    loc = [{"id": i["id"], "s": i["start"], "e": i["end"], "all": i["allDay"], "title": i["title"], "who": "", "local": True}
           for i in sorted(local, key=lambda i: i["start"]) if i["start"][:10] <= to and i["end"] > (frm if i["allDay"] else frm + "T00:00")
           and not dup(i, fe)]
    body = {"from": sec.get("from", frm), "to": sec.get("to", to), "events": fe + loc}
    sec.update(body, rev=rev("c", body), feed=feed)
    return sec


def dup(i, feed): return any(f["all"] == i["allDay"] and f["s"] == i["start"] and store.norm(f["title"]) == store.norm(i["title"]) for f in feed)


def notes_section(notes, now):
    """notes: the stored items, or None when notes.json is unreadable (then ok:false, never a failed today.json)."""
    if notes is None: return {"ok": False, "stale": True, "t": 0, "err": "parse", "rev": rev("n", []), "items": []}
    items = sorted((store.note_out(n) for n in reversed(notes) if n["expires"] > now), key=lambda n: n["created"], reverse=True)[:20]
    return {"ok": True, "rev": rev("n", items), "items": items}


def today(settings_items, now=None, local=(), notes=(), grocery=None):
    now = int(now or time.time())
    wc = cache_get("weather")
    cd = countdowns_body(settings_items, now)
    out = {"v": 1, "gen": now, "now": datetime.datetime.fromtimestamp(now, TZ).isoformat(timespec="seconds"), "tz": TZ_NAME,
           "weather": section(wc, weather_body(wc, now), WEATHER_STALE, now, "w") if home() else dict(NO_LOCATION), "calendar": calendar_section(now, local),
           "countdowns": dict({"ok": True, "rev": rev("d", cd)}, **cd), "notes": notes_section(notes, now)}
    if grocery: out["grocery"] = grocery  # 0.3.5: left out until a list has been pushed
    out["calendar"]["trimmed"], had = 0, len(out["calendar"]["events"])  # how many events the 64 KB trim dropped
    body = json.dumps(out, separators=(",", ":"), ensure_ascii=False)
    while len(body.encode()) > BUDGET and grocery and grocery["items"]:  # 0.3.5: the list gives way before any calendar event
        grocery["items"].pop(); body = json.dumps(out, separators=(",", ":"), ensure_ascii=False)
    while len(body.encode()) > BUDGET and out["calendar"]["events"]:  # shed the 1/8 of events (feed or local) furthest from now
        ev, n = out["calendar"]["events"], days(wall(now * 1000, False))
        keep = sorted(range(len(ev)), key=lambda i: abs(days(ev[i]["s"]) - n))[:len(ev) * 7 // 8]  # 1 -> 0: always ends
        ev[:] = [ev[i] for i in sorted(keep)]; out["calendar"]["trimmed"] = had - len(ev)
        out["calendar"]["rev"] = rev("c", {k: v for k, v in out["calendar"].items() if k not in ("ok", "stale", "t", "rev", "err", "feed", "trimmed")})
        body = json.dumps(out, separators=(",", ":"), ensure_ascii=False)
    return body


def days(s):  # "YYYY-MM-DD[THH:MM]" -> fractional days, for distance only
    d = datetime.date(int(s[:4]), int(s[5:7]), int(s[8:10])).toordinal()
    return d + (int(s[11:13]) * 60 + int(s[14:16])) / 1440 if len(s) > 10 else d


# ---------- poller ----------
def located():
    h = home()
    if not h: raise Upstream("no_location")
    return h


def poll_weather():
    lat, lon = located()
    return reduce_om(fetch_json(om_url(lat, lon), timeout=15))


def poll_nws():
    lat, lon = located()
    return reduce_nws(fetch_json("https://api.weather.gov/alerts/active?point=%.4f,%.4f" % (lat, lon), timeout=10,
                                 headers=(("Accept", "application/geo+json"),)))


JOBS = {"weather": (poll_weather, 1800, 60), "nws": (poll_nws, 600, 20), "calendar": (poll_calendar, 900, 30)}  # name: (fn, every s, jitter s)


def run_job(name):
    fn = JOBS[name][0]
    try:
        out = fn()
        if out is not None: cache_put(name, out)  # None: the job keeps its own state (lightning)
    except Upstream as e: cache_put(name, err=e.code); sys.stderr.write(f"{time.strftime('%Y-%m-%dT%H:%M:%S')} poll {name}: {e.code}\n")
    except Exception as e:  # a bug, not an outage: type only (exception text can carry a URL)
        cache_put(name, err="parse"); sys.stderr.write(f"{time.strftime('%Y-%m-%dT%H:%M:%S')} poll {name}: error {type(e).__name__}\n")


def poller(stop=None):
    """One thread per job: a slow calendar or a bad GLM file can only hold up its own feed."""
    ts = [threading.Thread(target=job_loop, args=(n, stop), daemon=True, name="poll-" + n) for n in list(JOBS)]
    for t in ts: t.start()
    for t in ts: t.join()


NUDGE = {}  # lane name -> time of the last wake(); that lane polls on its next 1 s tick


def wake(*names):
    for n in names: NUDGE[n] = time.time()


def job_loop(name, stop=None):
    due = ran = 0
    while not (stop and stop.is_set()):
        if time.time() >= due or NUDGE.get(name, 0) > ran:
            ran = time.time(); run_job(name); _, every, jit = JOBS[name]; due = time.time() + every + random.uniform(-jit, jit)
        time.sleep(1)
