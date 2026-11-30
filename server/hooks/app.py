#!/usr/bin/env python3
"""Frame Home: the LAN phone app for the home frame (Umbrel app bek-frame-home, port 8706).

Two route groups, split hard:
  frame  GET /photos/list, /photos/<name>, /frame/settings.json, /frame/today.json, /frame/commands, /frame/beat   ?k=<data/frame.key>
  live   GET /live/events, /live/lightning.json, /live/today.json, /live/door.json, /live/door.jpg (+ OPTIONS)   X-Live-Key: <data/live.key> (or ?k= for curl); CORS for the frame page only
         GET /doorbell/snapshot.jpg (0.5.11: Doorbell Restream still, HA fallback), /doorbell/live (MJPEG; 0.5.13 ~1280x960 q2, or ?hd=1 ~1920x1440, from Doorbell Restream when up, else HA fluent, 2 HA viewers), /doorbell/status.json: same key and CORS (0.4.0, Home Assistant, ha.py; ring + motion on /live/events)
         GET /cameras.json, /camera/<id>/snapshot.jpg: Cameras tile (0.4.1; 0.5.11 doorbell still from the restream, else Blink stills; same live key/CORS)
         GET /live/packages.json, /live/mail/usps.gif, /live/mail/days.json, /live/mail/YYYY-MM-DD.gif: Mail tab (0.5.9; last 30 days of Informed Delivery scans in private data/mail-archive/, keyed like /live/mail; notes are never pruned)
         GET /live/notes.json: Past notes, newest first and paginated (0.5.7; append-only history in data/notes-history.json)
  phone  / and /api/*   LAN/tailnet with FRAME_HOME_OPEN=1 (Sam, or Alex by IP or the hidden picker), or a device paired before 0.5.0; X-Frame-Admin header on POST
Secrets live only in data/: frame.key (made here on first start, 0600, never regenerated; Setup "Send key to frame" hands it to the
adb hub server to server), live.key (made here on first start or when missing/empty, 0600, never overwritten if 16+ chars, never logged), and, written by Alex: ha.token, albums.json (shared-album links), default-album.url, hub.token, calendar.url, reolink.json. None is ever logged or shown.
The access log prints the path only, never the query string (?k= rides on fota's command line).
"""
import datetime, fcntl, hashlib, hmac, http.server, io, ipaddress, json, os, random, re, secrets, select, sys, threading, time, urllib.error, urllib.parse, urllib.request
try: from PIL import Image, ImageDraw, ImageFilter, ImageOps
except ImportError: Image = ImageDraw = ImageFilter = ImageOps = None  # deps couldn't install Pillow: serve anyway, photos keep the last good set
import door, feeds, ha, lightning, live, restream, store

DATA = os.environ.get("FRAME_HOME_DATA", "/data")
STATIC = os.path.join(os.path.dirname(os.path.abspath(__file__)), "static")
PHOTOS = os.path.join(DATA, "photos")
feeds.DATA = door.DATA = ha.DATA = DATA
feeds.JOBS["door"] = (door.poll, 1, 0)  # does nothing until data/reolink.json exists
feeds.JOBS["lightning"] = (lightning.poll, 60, 5)
lightning.threshold = lambda: (settings().get("alerts") or {}).get("lightningMi", 10)
HUB_URL = os.environ.get("HUB_URL", "").rstrip("/")  # e.g. http://127.0.0.1:8703; token in data/hub.token. Empty = no hub reads.
USERS = ("alex", "sam")
W, H, MAX_EACH, SCAN_MAX = 1280, 800, 60, 240
NAME_RE = re.compile(r"^(p|ss)-[A-Za-z0-9-]{1,64}\.jpg$")
GUID_RE = re.compile(r"^[A-Za-z0-9-]{1,64}$")
COMMANDS = ("reload", "sync", "test-chime")
LIVE_ORIGIN = os.environ.get("FRAME_HOME_LIVE_ORIGIN", "http://127.0.0.1:8081")  # the frame page; exact, never *
HOLD = float(os.environ.get("FRAME_HOME_HOLD", "25"))
TESTS = {"door": ("door", "Test: Someone is at the door", None, {}), "lightning": ("lightning", "Test: Lightning 8 mi SW", 8.0, {"dir": "SW"}),
         "lightning-close": ("lightning", "Test: Lightning 2 mi N", 2.0, {"dir": "N"})}
TEST_LAST, TEST_LOCK = {}, threading.Lock()  # per user: Alex testing doesn't block Sam
V11_POSTS = ("/api/events", "/api/events/delete", "/api/notes", "/api/notes/delete", "/api/door/secret", "/api/albums", "/api/albums/delete", "/api/frame/sendkey", "/api/location", "/api/ha/token", "/api/calendar")  # 4 KB bodies, 1 write / 2 s / user
WRITE_GAP, WRITE_LAST, WRITE_LOCK = 2, {}, threading.Lock()


def peer_open(sock):
    """False once the client hung up, so a dead long-poll gives its slot back. Bytes sent after the request are read and
    dropped (HTTP/1.0: this connection closes after the reply), so 1 stray byte can't hide the EOF behind it."""
    try:
        for _ in range(16):
            if not select.select([sock], [], [], 0)[0]: return True
            if not sock.recv(65536): return False
        return True
    except (OSError, ValueError): return False
if Image: Image.MAX_IMAGE_PIXELS = 60_000_000


class PollError(Exception):
    def __init__(self, code): self.code = code


def now(): return int(time.time())


def atomic_write(path, data, mode=0o644):
    tmp = f"{path}.tmp{os.getpid()}-{threading.get_ident()}"
    if os.path.islink(tmp) or (os.path.lexists(tmp) and not os.path.isdir(tmp)): os.remove(tmp)  # a dead process's leftover with a reused pid; O_EXCL would refuse it
    try:
        with os.fdopen(os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "wb") as f:  # 0600 from birth; widened below only if asked
            f.write(data if isinstance(data, bytes) else data.encode()); f.flush(); os.fsync(f.fileno())
        os.chmod(tmp, mode); os.replace(tmp, path)
    except BaseException:
        try: os.remove(tmp)  # 0.3.5: no tmp left behind by a failed write
        except OSError: pass
        raise


def load_json(path, default):
    try:
        with open(path) as f: return json.load(f)
    except (OSError, ValueError): return default


def save_json(path, obj, mode=0o644): atomic_write(path, json.dumps(obj, separators=(",", ":")), mode)


def secret(name):
    try:
        with open(os.path.join(DATA, name)) as f: t = f.read().strip()
    except (OSError, ValueError): t = ""  # ValueError: undecodable bytes; no traceback, so no key bytes in stderr
    if name == "live.key" and len(t) < 16:
        return ensure_live_key()
    return t


def audit(user, what):
    with os.fdopen(os.open(os.path.join(DATA, "audit.log"), os.O_WRONLY | os.O_APPEND | os.O_CREAT, 0o600), "a") as f: f.write(f"{time.strftime('%Y-%m-%dT%H:%M:%S%z')} {user} {what}\n")


# ---------- photos ----------
def printlook(im, guid):
    """Mods' print filter (samples/printlook.py), unchanged: warmth, fade, guid-seeded grain, soft vignette. No border."""
    r, g, b = im.split()
    r = r.point(lambda v: min(255, int(v * 1.05))); b = b.point(lambda v: int(v * 0.93))
    im = Image.merge("RGB", (r, g, b)).point(lambda v: int(14 + v * 0.92))
    im = Image.blend(im.convert("L").convert("RGB"), im, 0.92)
    rnd = random.Random(int(hashlib.sha256(guid.encode()).hexdigest()[:8], 16))
    noise = Image.frombytes("L", (W, H), bytes(max(0, min(255, int(rnd.gauss(128, 5)))) for _ in range(W * H)))
    im = Image.blend(im, Image.merge("RGB", (noise,) * 3), 0.5).point(lambda v: max(0, min(255, v * 2 - 128)))
    mask = Image.new("L", (W, H), 0); ImageDraw.Draw(mask).ellipse((-W * 0.25, -H * 0.25, W * 1.25, H * 1.25), fill=255)
    return Image.composite(im, im.point(lambda v: int(v * 0.85)), mask.filter(ImageFilter.GaussianBlur(120)))


def jpeg(im, q, cap=1 << 20):
    while q >= 50:
        b = io.BytesIO(); im.save(b, "JPEG", quality=q, optimize=True)
        if b.tell() <= cap: return b.getvalue()
        q -= 8
    return None


def process(raw, guid):
    """-> (p bytes, ss bytes or None, thumb bytes). Orientation is decided after EXIF rotation."""
    im = ImageOps.exif_transpose(Image.open(io.BytesIO(raw))).convert("RGB")
    ss = jpeg(printlook(ImageOps.fit(im, (W, H), Image.LANCZOS), guid), 82) if im.width / im.height >= 1.2 else None
    p = im.copy(); p.thumbnail((W, H), Image.LANCZOS)
    t = im.copy(); t.thumbnail((480, 300), Image.LANCZOS)
    return jpeg(p, 80), ss, jpeg(t, 72)


def inbox_source():
    """Local folder data/inbox/*.jpg|png (dev, or a manual drop). Newest first by mtime."""
    d = os.path.join(DATA, "inbox"); items = []
    for n in os.listdir(d):
        if n.lower().endswith((".jpg", ".jpeg", ".png")):
            st = os.stat(os.path.join(d, n))  # full name + mtime + size: no collisions, and a replaced file is reprocessed
            guid = hashlib.sha256(f"{n}\0{st.st_mtime_ns}\0{st.st_size}".encode()).hexdigest()[:16]
            items.append((st.st_mtime, guid, os.path.join(d, n)))
    items.sort(reverse=True)
    paths = {g: p for _, g, p in items}
    return [g for _, g, _ in items], lambda g: open(paths[g], "rb").read()


ICLOUD_HOST = re.compile(r"^p\d+-sharedstreams\.icloud\.com$")
ASSET_HOST = re.compile(r"^[a-z0-9.-]+\.icloud-content\.com$")


def icloud_post(host, token, ep, body):
    req = urllib.request.Request(f"https://{host}/{token}/sharedstreams/{ep}", data=json.dumps(body).encode(),
                                 headers={"Content-Type": "text/plain"}, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=30) as r: return r.status, json.loads(r.read(8 << 20)), r.headers
    except urllib.error.HTTPError as e:
        try: js = json.loads(e.read(65536) or b"{}")
        except ValueError: js = {}
        return e.code, js, e.headers
    except (urllib.error.URLError, OSError): raise PollError("net")  # never keep the exception text: it can carry the URL
    except ValueError: raise PollError("bad-json")


def icloud_source(token, dates=None):
    """Public shared-album API (unverified live). Cache bytes, never URLs. dates (optional) gets guid -> dateCreated."""
    host = "p23-sharedstreams.icloud.com"
    for _ in range(3):
        st, js, hdr = icloud_post(host, token, "webstream", {"streamCtag": None})
        if st != 330: break
        host = str(js.get("X-Apple-MMe-Host") or hdr.get("X-Apple-MMe-Host") or "")
        if not ICLOUD_HOST.fullmatch(host): raise PollError("bad-host")
    if st != 200: raise PollError(f"http-{st}")
    photos = [p for p in js.get("photos") or [] if isinstance(p, dict) and p.get("mediaAssetType") != "video"
              and GUID_RE.fullmatch(str(p.get("photoGuid", ""))) and isinstance(p.get("derivatives"), dict)]
    photos.sort(key=lambda p: str(p.get("dateCreated", "")), reverse=True)
    order = [p["photoGuid"] for p in photos][:SCAN_MAX]
    if dates is not None: dates.update((p["photoGuid"], str(p.get("dateCreated", ""))) for p in photos[:SCAN_MAX])
    best = {}
    for p in photos:
        ds = [d for d in p["derivatives"].values() if isinstance(d, dict) and d.get("checksum")]
        if ds: best[p["photoGuid"]] = max(ds, key=lambda d: int(d.get("width") or 0))["checksum"]
    urls = {}

    def get(guid):
        if guid not in urls:
            chunk = order[order.index(guid):][:25]
            st, js, _ = icloud_post(host, token, "webasseturls", {"photoGuids": chunk})
            if st != 200: raise PollError(f"assets-{st}")
            items = js.get("items") or {}
            for g in chunk:
                it = items.get(best.get(g)) or {}
                loc, path = str(it.get("url_location", "")), str(it.get("url_path", ""))
                urls[g] = f"https://{loc}{path}" if ASSET_HOST.fullmatch(loc) and path.startswith("/") else None
        if not urls.get(guid): raise ValueError("no url")  # this photo is skipped, the poll goes on
        try:
            with urllib.request.urlopen(urls[guid], timeout=60) as r: return r.read(40 << 20)
        except (urllib.error.URLError, OSError): raise PollError("net")
    return [g for g in order if g in best], get


# ---------- albums: Alex's shared iCloud albums, merged ----------
TOKEN_RE = re.compile(r"[A-Za-z0-9]{1,200}")  # 0.3.2: newer album tokens are ~75 chars
ALBUMS_MAX = 20
ALBUM_LOCK = threading.Lock()


def albums_path(): return os.path.join(DATA, "albums.json")


def load_albums():
    """data/albums.json (0600): {"next": n, "albums": [{"id", "name", "token", "on"}]}. Tokens never leave this file."""
    a = load_json(albums_path(), None)
    if isinstance(a, dict) and isinstance(a.get("albums"), list) and type(a.get("next")) is int: return a
    return {"next": 1, "albums": []}  # shortcut: a corrupt file reads as empty (atomic writes make that unlikely)


def save_albums(a): save_json(albums_path(), a, 0o600)


def migrate_album():
    """0.2.x data/album.token -> album a0 "Family" (on), once; the old file becomes album.token.migrated
    (0600; .migrated.1, .2 ... if that exists). A bad or empty token stays in place with a warning. Safe to rerun."""
    old = os.path.join(DATA, "album.token")
    with ALBUM_LOCK:
        if os.path.lexists(albums_path()): os.chmod(albums_path(), 0o600)
        if not os.path.isfile(old): return "none"
        tok = secret("album.token").rsplit("#", 1)[-1].rstrip("/")
        if not TOKEN_RE.fullmatch(tok): return "warning: not a shared-album link, left in place (set the album link on the Photos tab)"
        new = not os.path.lexists(albums_path())
        if new: save_albums({"next": 1, "albums": [{"id": "a0", "name": "Family", "token": tok, "on": True}]})
        dst, n = old + ".migrated", 1
        while os.path.lexists(dst): dst, n = f"{old}.migrated.{n}", n + 1  # never overwrite an earlier backup
        os.chmod(old, 0o600); os.replace(old, dst)
        return "migrated" if new else f"warning: not added (albums.json exists), kept as {os.path.basename(dst)}; set the album link on the Photos tab"


def default_album():
    """0.3.4: one album is the default (can't be removed). data/default-album.url (Alex writes it, like calendar.url; never
    logged or shown) picks it: an album with that token, else it's added as "Family". Without the file the first album is it."""
    with ALBUM_LOCK:
        a = load_albums(); al = a["albums"]; m = ALBUM_RE.fullmatch(secret("default-album.url"))
        cur = next((x for x in al if m and x["token"] == m.group(1)), None)
        if m and not cur:
            if len(al) >= ALBUMS_MAX: return "warning: default-album.url not added (albums full)"
            cur = {"id": f"a{a['next']}", "name": "Family", "token": m.group(1), "on": True}; al.append(cur); a["next"] += 1
        cur = cur or next((x for x in al if x.get("default")), None) or (al[0] if al else None)
        if not cur: return "none"
        if all(x.get("default", False) == (x is cur) for x in al): return f"{cur['id']}"
        for x in al: x.pop("default", None)
        cur["default"] = True; save_albums(a)
        return f"{cur['id']} (set)"


def photo_id(aid, guid):
    """a0 (the migrated album) keeps the bare photoGuid, so the frame keeps its files; others get "<aid>-", hashed past 64 chars."""
    if aid == "a0": return guid
    pid = f"{aid}-{guid}"
    return pid if len(pid) <= 64 else f"{aid}-{hashlib.sha256(guid.encode()).hexdigest()[:40]}"


def owner(m): return m.get("a", "a0") if isinstance(m, dict) else ""  # index.json entries from 0.2.x have no "a": they are a0's


def listed_ids(): return {n.split("-", 1)[1][:-4] for n in current_list()}


def albums_source(al):
    """Every enabled album, merged newest first by dateCreated. An album that fails this poll keeps its listed photos, and so
    does a removed one (until newer photos push them out); a disabled album's photos drop off."""
    meta, on = load_json(os.path.join(PHOTOS, "index.json"), {}), [x for x in al if x["on"]]
    ids, errs, rows, gets = {x["id"] for x in al}, {}, [], {}
    for x in on:
        dates = {}
        try: order, get = icloud_source(x["token"], dates)
        except PollError as e: errs[x["id"]] = e.code; continue
        for g in order:
            pid = photo_id(x["id"], g)
            if pid not in gets: gets[pid] = (get, g); rows.append((dates.get(g, ""), pid, x["id"]))
    if on and len(errs) == len(on):
        e = PollError(errs[on[0]["id"]]); e.albums = errs; raise e  # nothing reachable: keep the last good set
    listed = listed_ids()
    for pid, m in meta.items():
        a = owner(m)
        if pid in listed and pid not in gets and a and (a in errs or a not in ids):
            gets[pid] = None; rows.append((str(m.get("d", "")), pid, a))
    rows.sort(key=lambda r: r[0], reverse=True)  # stable: one album keeps its own order

    def get(pid):
        if not gets[pid]: raise ValueError("kept")  # carried: refresh keeps the files it has (a pruned p- stays gone)
        f, g = gets[pid]; return f(g)
    return [r[1] for r in rows], get, {"own": {r[1]: (r[2], r[0]) for r in rows}, "errs": errs, "final": not on}


def pick_source():
    al = load_albums()["albums"]
    if al: return albums_source(al)
    if os.path.isdir(os.path.join(DATA, "inbox")): return inbox_source()
    raise PollError("no-source")


REFRESH_LOCK = threading.Lock()


def refresh(source=None):
    """One poll. Writes ss- then t- then p- per photo, list.txt (atomic) after every listed file exists, then prunes.
    A failed poll keeps the last good set."""
    if not REFRESH_LOCK.acquire(blocking=False): return False
    try:
        os.makedirs(PHOTOS, exist_ok=True)
        st = load_json(os.path.join(PHOTOS, "state.json"), {}); st["lastPoll"] = now(); skipped = 0
        try:
            if Image is None: raise PollError("nopillow")
            src = source or pick_source()
            (order, get), info = src[:2], (src[2] if len(src) > 2 else {})
            meta = load_json(os.path.join(PHOTOS, "index.json"), {})
            keep_p, keep_ss = [], []
            f = lambda pre, g: os.path.join(PHOTOS, f"{pre}-{g}.jpg")
            for guid in order[:SCAN_MAX]:
                want_p, m = len(keep_p) < MAX_EACH, meta.get(guid)
                want_ss = len(keep_ss) < MAX_EACH and (m is None or m["ss"])
                if not (want_p or want_ss): continue
                if m is None or (want_p and not os.path.exists(f("p", guid))) or (want_ss and not os.path.exists(f("ss", guid))):
                    try:
                        pb, sb, tb = process(get(guid), guid)
                        if not pb: raise ValueError("too big")
                    except PollError: raise
                    except Exception:  # one bad or odd file never stops the feed; a known photo keeps the files it has
                        want_p = want_p and m is not None and os.path.exists(f("p", guid))
                        want_ss = want_ss and m is not None and os.path.exists(f("ss", guid))
                        if not (want_p or want_ss): skipped += 1; continue
                    else:
                        if sb: atomic_write(f("ss", guid), sb)
                        atomic_write(f("t", guid), tb); atomic_write(f("p", guid), pb)
                        m = meta[guid] = {"ss": sb is not None}
                if want_p: keep_p.append(guid)
                if want_ss and m["ss"]: keep_ss.append(guid)
            if not (keep_p or keep_ss) and current_list() and not info.get("final"):  # nothing usable: keep the last good set
                raise PollError(f"none-usable ({skipped} skipped)")
            names = [n for g in order if g in keep_p or g in keep_ss
                     for n in ((f"p-{g}.jpg",) if g in keep_p else ()) + ((f"ss-{g}.jpg",) if g in keep_ss else ())]
            atomic_write(os.path.join(PHOTOS, "list.txt"), "\n".join(names) + "\n")
            keep = set(names) | {f"t-{g}.jpg" for g in keep_p}
            for n in os.listdir(PHOTOS):
                if n not in keep and re.match(r"^(p|ss|t)-", n): os.remove(os.path.join(PHOTOS, n))
            own = info.get("own", {})
            for g in order[:SCAN_MAX]:  # which album and date each photo came from: carries, counts and "delete photos" use it
                if g in meta: meta[g].update(a=own[g][0], d=own[g][1]) if g in own else meta[g].setdefault("a", "")
            save_json(os.path.join(PHOTOS, "index.json"), {g: meta[g] for g in order[:SCAN_MAX] if g in meta})
            st.update(lastOk=now(), lastError=None, p=len(keep_p), ss=len(keep_ss), skipped=skipped, albums=info.get("errs", {}))
        except PollError as e:
            st.update(lastError=e.code, skipped=skipped, albums=getattr(e, "albums", {})); sys.stderr.write(f"photo poll: {e.code}\n")
        except Exception: st.update(lastError="error", skipped=skipped)
        save_json(os.path.join(PHOTOS, "state.json"), st)
        return True
    finally: REFRESH_LOCK.release()


def current_list():
    try:
        with open(os.path.join(PHOTOS, "list.txt")) as f: return [n for n in f.read().split("\n") if NAME_RE.fullmatch(n)]
    except OSError: return []


WAKE = threading.Event()


def refresher():
    while True:
        refresh()
        try: ha.archive_mail()  # going-forward Informed Delivery archive, even if the Mail tab stayed closed
        except Exception: pass
        WAKE.wait(3600); WAKE.clear()


# ---------- settings + commands + beat ----------
DEFAULTS = {"v": 1, "rev": 0, "theme": "auto", "boost": 0, "quiet": {"start": "22:00", "end": "07:00"},
            "alerts": {"lightningMi": 10, "chime": True, "vol": 0.6}, "countdowns": [],
            "photos": {"idleMin": 5, "mode": "hourly", "secs": 12}}
HHMM = re.compile(r"([01]\d|2[0-3]):[0-5]\d")  # always .fullmatch: ^...$ lets a trailing \n through


def is_date(v):
    if not (isinstance(v, str) and re.fullmatch(r"20\d\d-\d\d-\d\d", v)): return False
    try: datetime.date.fromisoformat(v); return True  # rejects 2026-02-31
    except ValueError: return False


def settings():
    for name in ("settings.json", "settings.good.json"):  # .good = the previous save: a corrupt file never resets rev to 0
        s = load_json(os.path.join(DATA, name), None)
        if isinstance(s, dict) and s.get("v") == 1 and type(s.get("rev")) is int:
            if isinstance(s.get("photos"), dict): s["photos"]["mode"] = "hourly"  # 0.5.0: a slideshow saved earlier reads back as hourly everywhere
            return s
    d = json.loads(json.dumps(DEFAULTS))  # both corrupt: defaults, but rev moves past the last saved one so the frame applies them
    rv = load_json(os.path.join(DATA, "settings.rev"), 0); d["rev"] = rv + 1 if type(rv) is int else 0
    return d


def frame_settings():
    """What the frame reads. The v9 frame's countdowns.js normalize() reads `title`, so the frame copy keeps that key
    (same bytes as before, so the 8 KB cap still holds). Stored settings and the phone API use the {name,date} shape."""
    s = settings(); s.setdefault("photos", {})["mode"] = "hourly"  # 0.5.0: an older stored slideshow never reaches the frame
    s["countdowns"] = [dict({"title": c.get("name", c.get("title")), "date": c.get("date")}, **({"image": c["image"]} if c.get("image") else {}))
                       for c in s.get("countdowns", [])]  # 0.3.2: image passes through (calfix M-C)
    return s


def save_settings(s):
    save_json(os.path.join(DATA, "settings.json"), s); save_json(os.path.join(DATA, "settings.good.json"), s)
    save_json(os.path.join(DATA, "settings.rev"), s["rev"])


def clean_settings(body, cur):
    """Schema v1 (FRAME-MANAGER-FEATURES.md). Known fields only; any bad value raises ValueError(field)."""
    def need(ok, field):
        if not ok: raise ValueError(field)
    def num(v, lo, hi, field, integer=True):
        need(type(v) is int or (not integer and type(v) is float), field); need(lo <= v <= hi, field); return v
    need(isinstance(body, dict) and body, "body")
    out = json.loads(json.dumps(cur))
    if "theme" in body: need(body["theme"] in ("auto", "light", "dark"), "theme"); out["theme"] = body["theme"]
    if "boost" in body: out["boost"] = num(body["boost"], 0, 50, "boost")
    if "layout" in body: need(body["layout"] in ("a", "b"), "layout"); out["layout"] = body["layout"]  # 0.5.0: Display
    if "snow" in body: need(type(body["snow"]) is bool, "snow"); out["snow"] = body["snow"]
    for key, fields in (("quiet", ("start", "end")), ("alerts", ("lightningMi", "chime", "vol")), ("photos", ("idleMin", "mode", "secs"))):
        if key not in body: continue
        need(isinstance(body[key], dict), key)
        for k in fields:
            if k not in body[key]: continue
            v, name = body[key][k], f"{key}.{k}"
            if key == "quiet": need(isinstance(v, str) and HHMM.fullmatch(v), name)
            elif k == "lightningMi": num(v, 1, 50, name)
            elif k == "chime": need(type(v) is bool, name)
            elif k == "vol": v = round(num(v, 0, 1, name, False), 2)
            elif k == "idleMin": num(v, 1, 120, name)
            elif k == "secs": num(v, 5, 120, name)
            elif k == "mode": need(v == "hourly", name)  # 0.5.0: never a slideshow
            out[key][k] = v
    if "countdowns" in body:
        c = body["countdowns"]; need(isinstance(c, list) and len(c) <= 50, "countdowns")
        names = [i.get("name", i.get("title")) if isinstance(i, dict) else None for i in c]  # {name,date}; title = legacy
        for i, n in zip(c, names):
            need(isinstance(n, str) and 0 < len(n) <= 60 and n.isprintable() and is_date(i.get("date")), "countdowns")
            need(i.get("image") in (None, "") or feeds.safe_image(i["image"]), "countdowns")
        out["countdowns"] = [dict({"name": n, "date": i["date"]}, **({"image": feeds.safe_image(i["image"])} if i.get("image") else {}))
                             for i, n in zip(c, names)]
    out["v"], out["rev"] = 1, int(cur.get("rev", 0))
    if out == cur: return out  # nothing changed: rev stays
    out["rev"] += 1
    need(len(json.dumps(out, separators=(",", ":"))) <= 8192, "size")
    return out


def add_command(cmd, user):
    if cmd not in COMMANDS: raise ValueError("cmd")
    path = os.path.join(DATA, "commands.json"); q = load_json(path, [])
    cid = max([c["id"] + 1 for c in q] + [now()])  # unix seconds floor: ids keep rising even if commands.json is lost
    q = (q + [{"id": cid, "cmd": cmd, "t": now(), "by": user}])[-20:]
    save_json(path, q); return cid


BEAT_VAL = re.compile(r"[0-9a-z.-]{1,40}")
BEAT_KEYS = ("v", "sv", "up", "ota", "health", "kiosk", "wifi", "last")


def remove_legacy_auth():
    """0.2.x password login is gone: its users file and sessions are deleted (never read). Returns True if any existed."""
    gone = False
    for name in ("users", "sessions.json"):
        try: os.remove(os.path.join(DATA, name)); gone = True
        except FileNotFoundError: pass
    return gone


# ---------- devices ----------
# 0.5.0: no pairing UI or API any more (the app runs with FRAME_HOME_OPEN=1). A device paired before 0.5.0 still has a
# random 256-bit token in the fh_d cookie; devices.json (0600) holds only its sha256, and that still says who it is.
DEV_LOCK = threading.Lock()
LAN_NETS = [ipaddress.ip_network(n) for n in ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "100.64.0.0/10", "fd7a:115c:a1e0::/48",
                                                "fc00::/7", "fe80::/10")]  # + IPv6 ULA and link-local (umbrel.local over mDNS)
PROXY_HEADERS = ("Tailscale-Funnel-Request", "X-Forwarded-For", "Forwarded", "X-Real-IP")  # never public: anything proxied is refused


def lan_ip(ip):
    """RFC1918, the tailnet (100.64/10, fd7a:115c:a1e0::/48), IPv6 ULA or link-local. Loopback only with
    FRAME_HOME_TRUST_LOOPBACK=1: umbrelOS LAN ingress (nftables -> umbreld -> raw TCP to 127.0.0.1:8706) hands every
    LAN, tailnet and subnet-router connection to the app from loopback with no headers, so docker-compose.yml sets it.
    Tailscale Funnel/Serve over HTTP also come from loopback but always add Tailscale-Funnel-Request/X-Forwarded-For,
    which proxied() refuses before this runs."""
    try: a = ipaddress.ip_address(str(ip).split("%", 1)[0])
    except ValueError: return False
    a = getattr(a, "ipv4_mapped", None) or a
    if a.is_loopback: return os.environ.get("FRAME_HOME_TRUST_LOOPBACK") == "1"
    return any(a in n for n in LAN_NETS if n.version == a.version)


def th(tok): return hashlib.sha256(tok.encode()).hexdigest()


def alex_ip(ip):
    """ip is listed in data/alex-devices (one per line). Never loopback: umbrelOS ingress makes every client 127.0.0.1."""
    try: a = ipaddress.ip_address(str(ip).split("%", 1)[0]); a = getattr(a, "ipv4_mapped", None) or a
    except ValueError: return False
    try:
        with open(os.path.join(DATA, "alex-devices")) as f: return not a.is_loopback and str(a) in f.read().split()
    except OSError: return False


def devices():
    """The paired devices, {} if none were ever paired, or None if devices.json is corrupt: then nobody gets in and
    nothing bootstraps (fail closed) until the CLI unpair-all rewrites it."""
    try:
        with open(os.path.join(DATA, "devices.json")) as f: d = json.load(f)
    except FileNotFoundError: return {}
    except (OSError, ValueError, RecursionError): d = None  # RecursionError: nested too deep to parse
    if isinstance(d, dict) and all(isinstance(v, dict) for v in d.values()): return d
    if time.time() - BROKEN_LOG[0] > 60:  # every request reads it: say it once a minute, not per request
        BROKEN_LOG[0] = time.time()
        print("error: data/devices.json is corrupt; no device can sign in or pair until you run: python3 /app/app.py unpair-all", file=sys.stderr, flush=True)
    return None


BROKEN_LOG = [0.0]


def save_devices(d): save_json(os.path.join(DATA, "devices.json"), d, 0o600)


def cookie(header, name):
    for part in (header or "").split(";"):
        k, _, v = part.strip().partition("=")
        if k == name and v: return v
    return None


def device_user(cookie_header):
    """(person, hash) for a paired device, else (None, None). last_seen is written at most every 5 minutes."""
    tok = cookie(cookie_header, "fh_d")
    if not tok or len(tok) > 100: return None, None
    h = th(tok)
    with DEV_LOCK:
        d = devices(); rec = d.get(h) if d else None
        if not rec or rec.get("person") not in USERS: return None, None
        if now() - rec.get("last_seen", 0) > 300: rec["last_seen"] = now(); save_devices(d)
    return rec["person"], h


# ---------- hub (read-only, optional) ----------
HUB_CACHE = {"t": 0, "v": None}


def hub_status():
    tok = secret("hub.token")
    if not (HUB_URL and tok): return {"configured": False}
    if now() - HUB_CACHE["t"] < 60: return HUB_CACHE["v"]  # the hub's 30 req/min limit is shared with the bots
    v = {"configured": True, "ok": False}
    try:
        req = urllib.request.Request(HUB_URL + "/adb/devices", headers={"Authorization": "Bearer " + tok})
        with NOREDIR.open(req, timeout=8) as r: js = json.loads(r.read(1 << 20))
        fr = (js.get("known") or {}).get("frame") or {}
        ids = {fr.get("serialno"), f"{fr.get('last_ip')}:5555"} - {None, "None:5555"}
        row = next((d for d in js.get("devices", []) if d.get("serial") in ids), None)
        v = {"configured": True, "ok": True, "adb": row["state"] if row else "missing"}
    except Exception: pass
    HUB_CACHE.update(t=now(), v=v); return v


def ensure_live_key():
    """data/live.key: made once (0600) when missing or empty, never overwritten if it already has 16+ chars. Never logs the key."""
    p = os.path.join(DATA, "live.key")
    def read():
        try:
            with open(p) as f: return f.read().strip()
        except (OSError, ValueError):
            return ""
    t = read()
    if len(t) >= 16:
        return t
    try:
        fd = os.open(p, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
        try:
            os.fchmod(fd, 0o600)
            k = secrets.token_hex(16)
            os.write(fd, (k + "\n").encode())
            return k
        finally:
            os.close(fd)
    except FileExistsError:
        t = read()
        if len(t) >= 16:
            return t
        try:
            fd = os.open(p, os.O_RDWR)
            try:
                fcntl.flock(fd, fcntl.LOCK_EX)
                os.lseek(fd, 0, os.SEEK_SET)
                t = os.read(fd, 4096).decode(errors="replace").strip()
                if len(t) >= 16:
                    return t
                k = secrets.token_hex(16)
                os.lseek(fd, 0, os.SEEK_SET)
                os.ftruncate(fd, 0)
                os.write(fd, (k + "\n").encode())
                os.fchmod(fd, 0o600)
                return k
            finally:
                os.close(fd)
        except OSError:
            return read()
    except OSError:
        return read()


def ensure_frame_key():
    """data/frame.key: made once (0600) when missing, never regenerated; an existing one is tightened to 0600.
    Says only 'created', 'present' or a plain warning, never the key."""
    p = os.path.join(DATA, "frame.key")
    try:
        if not os.path.lexists(p): atomic_write(p, secrets.token_urlsafe(32) + "\n", 0o600); return "created"
        if os.path.isfile(p) and not os.path.islink(p): os.chmod(p, 0o600)
        return "present"
    except OSError: return "not writable (warning: data/ is read-only or blocked; frame.key not created or not set to 0600)"


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *a): return None  # a 3xx becomes an HTTPError: hub.token never follows a redirect


NOREDIR = urllib.request.build_opener(NoRedirect)
HUB_ERRS = {401: "token", 403: "token", 429: "busy"}
HUB_409 = (("not replaced", "exists"), ("frame.key exists", "exists"), ("not confirmed", "unconfirmed"), ("not connected", "offline"))  # hub 1.4.2 409 texts -> stable words


def hub_409(e):
    """The hub's 409 {"error": text} -> a stable word; anything else is 'refused'. The text itself is never passed on."""
    try: msg = json.loads(e.read(4096)).get("error")
    except Exception: return "refused"
    return next((w for k, w in HUB_409 if isinstance(msg, str) and k in msg), "refused")
SENDKEY_LOCK = threading.Lock()


def hub_frame_url():
    """The one set_key target: HUB_URL as plain http(s)://host[:port] (no user, path, query or fragment) + /adb/frame; else None."""
    try: u = urllib.parse.urlsplit(HUB_URL); u.port
    except ValueError: return None
    ok = u.scheme in ("http", "https") and u.hostname and not (u.username or u.password or u.path or u.query or u.fragment)
    return f"{u.scheme}://{u.netloc}/adb/frame" if ok else None


def send_key(user, body):
    """Alex only, empty body: POST the hub's /adb/frame {action: set_key, key}. The key goes only in that request body;
    the reply is {ok, sent, err: plain word}, never the key or the hub's body; audit says only 'frame key sent'."""
    if user != "alex": return 403, {"error": "alex only"}
    if body: return 400, {"error": "invalid", "field": "body"}
    key, tok = secret("frame.key"), secret("hub.token")
    url = hub_frame_url()
    if not (url and tok): return 200, {"ok": False, "sent": False, "err": "nohub"}
    if len(key) < 16: return 200, {"ok": False, "sent": False, "err": "nokey"}
    if not SENDKEY_LOCK.acquire(blocking=False): return 200, {"ok": False, "sent": False, "err": "busy"}  # one set_key in flight at a time
    try: err = post_key(url, tok, key)
    finally: SENDKEY_LOCK.release()
    if not err: audit(user, "frame key sent")
    return 200, {"ok": not err, "sent": not err, "err": err}


def post_key(url, tok, key):
    """None when the hub answered 2xx {ok: true, set: true}; else a plain word. Any 3xx or other non-2xx is a failure."""
    req = urllib.request.Request(url, data=json.dumps({"action": "set_key", "key": key}).encode(), method="POST",
                                 headers={"Authorization": "Bearer " + tok, "Content-Type": "application/json"})
    try:
        with NOREDIR.open(req, timeout=60) as r:
            if not 200 <= r.status < 300: return "refused"
            js = json.loads(r.read(4096))
        return None if isinstance(js, dict) and js.get("ok") is True and js.get("set") is True else "refused"
    except urllib.error.HTTPError as e: return hub_409(e) if e.code == 409 else HUB_ERRS.get(e.code, "refused")
    except (ValueError, UnicodeDecodeError): return "refused"
    except Exception: return "unreachable"


def status():
    b = load_json(os.path.join(DATA, "beat.json"), None)
    frame = {"seen": None, "online": False}
    if b: frame = dict(b, seen=b["t"], online=now() - b["t"] < 900)
    ph = load_json(os.path.join(PHOTOS, "state.json"), {})
    return {"frame": frame, "hub": hub_status(), "photos": ph,
            "setup": {"frameKey": len(secret("frame.key")) >= 16, "album": sum(1 for x in load_albums()["albums"] if x["on"]), "location": feeds.home() is not None,
                      "calendar": os.path.exists(feeds.cal_url_path()), "inbox": os.path.isdir(os.path.join(DATA, "inbox"))}}


# ---------- v11: phone-written events and notes, door camera ----------
def today_body():
    ev = store.load(DATA, store.EVENTS)
    with store.LOCKS[store.NOTES]:
        store.load_history(DATA)
        nt = store.load(DATA, store.NOTES)
    return feeds.today(settings().get("countdowns", []), local=ev["items"], notes=None if nt.get("bad") else nt["items"], grocery=grocery_feed())


# ---------- 0.3.5: grocery list pushed by an iOS Shortcut (or Home Assistant), Bearer data/grocery.token ----------
GROCERY_MAX, GROCERY_LEN, GROCERY_BODY, GROCERY_FEED = 200, 120, 32768, 60
GROCERY_RATE, GROCERY_HITS, GROCERY_LOCK = 30, [], threading.Lock()
# scheme URLs only (known schemes, x-*, or any scheme://), after any non-letter; "Size:L", "Dr.Pepper", "2:30" stay
URL_RE = re.compile(r"(?i)(?<![a-z])(?:(?:https?|ftp|file|javascript|vbscript|data|mailto|tel|sms|intent|blob|wss?|about|chrome|x-[a-z0-9+.-]*):|[a-z][a-z0-9+.-]*://)[^\s\[\]{}<>\"'\u201c\u201d\u2018\u2019]*")
EMPTY_PAIR = re.compile("\\(\\s*\\)|\\[\\s*\\]|\\{\\s*\\}|<\\s*>|\"\\s*\"|'\\s*'|\u201c\\s*\u201d|\u2018\\s*\u2019")
CTRL_RE = re.compile("[\x00-\x1f\x7f-\x9f\u200b\u200c\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]")
GROCERY_BYTES = 6144  # the section's own cap in today.json, so a long list can't crowd out calendar events
def grocery_path(): return os.path.join(DATA, "grocery.json")


GROCERY_TOKEN_RE = re.compile(r"[A-Za-z0-9_-]{16,128}")  # what Alex may type as the Shortcut's token


def ensure_grocery_token(reset=False):
    """data/grocery.token (0600), made on first start or on Reset. Never logged."""
    p = os.path.join(DATA, "grocery.token")
    if reset or not os.path.lexists(p): atomic_write(p, secrets.token_urlsafe(32) + "\n", 0o600); return "created"
    os.chmod(p, 0o600); return "ok"


def grocery_auth(header):
    tok = secret("grocery.token")
    given = (header or "")[7:].strip() if (header or "").startswith("Bearer ") else ""
    return len(tok) >= 16 and hmac.compare_digest(given.encode(), tok.encode())


def grocery_rate():
    with GROCERY_LOCK:
        t = time.time(); GROCERY_HITS[:] = [x for x in GROCERY_HITS if t - x < 60]
        if len(GROCERY_HITS) >= GROCERY_RATE: return False
        GROCERY_HITS.append(t); return True


def url_cut(m):  # a link's unmatched trailing ")" belongs to the text around it: give it back, so "(link)" becomes "()" and goes
    u = m.group(0); k = 0
    while u.endswith(")") and u.count(")") > u.count("("): u = u[:-1]; k += 1
    return " " + ")" * k


def grocery_clean(v):
    if not isinstance(v, str): return None
    c = CTRL_RE.sub(" ", v); u = URL_RE.sub(url_cut, c)
    v = EMPTY_PAIR.sub(" ", u) if u != c else u  # only a pair a removed URL left empty
    return " ".join(v.split())[:GROCERY_LEN]


def parse_grocery(raw, ctype):
    """(title, [{"text", "done"}]) or ValueError. JSON {"items":[{"title","done"?}],"list"?} or text, one item per line."""
    title = "Groceries"
    if ctype.split(";")[0].strip().lower() == "application/json":
        b = json.loads(raw)
        if not isinstance(b, dict) or not isinstance(b.get("items"), list): raise ValueError("items")
        if b.get("list") is not None:
            title = grocery_clean(b["list"])
            if title is None: raise ValueError("list")
            title = title[:40] or "Groceries"
        rows, seen = [], False
        for x in b["items"]:
            if not isinstance(x, dict) or not isinstance(x.get("done", False), bool): raise ValueError("items")
            t = grocery_clean(x.get("title"))
            if t is None: raise ValueError("title")
            if t: rows.append({"text": t, "done": x.get("done", False)})
            elif x["title"].strip(): seen = True
    else:
        rows, seen = [], False
        for ln in raw.decode("utf-8").splitlines():
            t = grocery_clean(re.sub(r"^\s*(?:- |\u2022 ?|\* )", "", ln))
            if t: rows.append({"text": t, "done": False})
            elif ln.strip(): seen = True
    if len(rows) > GROCERY_MAX: raise ValueError("count")
    if seen and not rows: raise ValueError("items")  # every item stripped to nothing: keep the old list
    return title, rows


def grocery_feed():
    g = load_json(grocery_path(), None)
    if not isinstance(g, dict) or not isinstance(g.get("items"), list): return None
    out = {"updated": g.get("updated"), "title": g.get("title") or "Groceries", "items": g["items"][:GROCERY_FEED]}
    while out["items"] and len(json.dumps(out, separators=(",", ":"), ensure_ascii=False).encode()) > GROCERY_BYTES: out["items"].pop()
    return out


def events_list():
    s = store.load(DATA, store.EVENTS)
    feed = (feeds.cache_get("calendar")["data"] or {}).get("events") or [] if os.path.exists(feeds.cal_url_path()) else []
    items = sorted(store.live_events(s["items"], now()), key=lambda i: i["start"])
    return {"rev": s["rev"], "items": [dict(store.event_out(i), **({"dup": True} if feeds.dup(i, feed) else {})) for i in items]}


def notes_list():
    with store.LOCKS[store.NOTES]:
        store.load_history(DATA)
        s = store.load(DATA, store.NOTES)
    return {"rev": s["rev"], "items": sorted((store.note_out(n) for n in reversed(store.live_notes(s["items"], now()))), key=lambda n: n["created"], reverse=True)}


def notes_history(q):
    """Past notes, newest first. limit 1..50 (default 20); before + id page to older notes. Includes today's."""
    raw = q.get("limit", "20") or "20"
    limit = int(raw) if re.fullmatch(r"[1-9][0-9]{0,2}", raw) else 20
    before = int(q["before"]) if re.fullmatch(r"[0-9]{1,16}", q.get("before", "")) else None
    bid = q.get("id", "") if store.NOTE_ID.fullmatch(q.get("id", "")) else ""
    with store.LOCKS[store.NOTES]:
        h = store.load_history(DATA)
    page, more = store.page_history(h["items"], limit, before, bid)
    return {"v": 1, "rev": h["rev"], "items": [store.note_out(n) for n in page], "more": more}


def write_event(user, body, delete):
    """-> (code, reply). Create (no id), replace (id), or delete. Bumps rev only on a real change."""
    with store.LOCKS[store.EVENTS]:
        s, t = store.load(DATA, store.EVENTS), now()
        items, iid = store.live_events(s["items"], t), body.get("id")
        old = next((i for i in items if i["id"] == iid), None) if isinstance(iid, str) and store.EVENT_ID.fullmatch(iid) else None
        if (delete or iid is not None) and not old: return 404, {"error": "not found"}
        if delete: items, code, item = [i for i in items if i is not old], 200, None
        else:
            e = store.clean_event(body, t)
            if old and all(old[k] == e[k] for k in e): return 200, {"ok": True, "item": store.event_out(old)}
            if old: item, code = dict(old, **e, by=user, u=t), 200; items = [item if i is old else i for i in items]
            else:
                if len(items) >= store.CAP[store.EVENTS][0]: return 409, {"error": "full"}
                item, code = dict(id=store.new_id(items, "l-"), **e, by=user, c=t, u=t), 201; items.append(item)
        store.save(DATA, store.EVENTS, items, s["rev"] + 1)
    audit(user, f"event.{'del' if delete else 'edit' if old else 'add'} {iid if delete else item['id']}")
    live.EVENTS.add("info", "cal", "")
    return code, {"ok": True} if delete else {"ok": True, "item": store.event_out(item)}


def write_note(user, body, delete):
    with store.LOCKS[store.NOTES]:
        s, t = store.load(DATA, store.NOTES), now()
        hist = store.load_history(DATA)
        items, nid = store.live_notes(s["items"], t), body.get("id")
        if delete:
            if not (isinstance(nid, str) and store.NOTE_ID.fullmatch(nid) and any(n["id"] == nid for n in items)): return 404, {"error": "not found"}
            items = [n for n in items if n["id"] != nid]  # off the frame today; the same note stays in Past notes
        else:
            n = store.clean_note(dict(body, **{"from": user.title()}))  # 0.3.4: the sender is who the app says you are, never the form
            if len(items) >= store.CAP[store.NOTES][0]: return 409, {"error": "full"}
            nid = store.new_id(list(hist["items"]) + list(s["items"]))
            items.append(dict(id=nid, **n, created=t, expires=store.expires(t), by=user))
            store.save(DATA, store.HISTORY, hist["items"] + [items[-1]], hist["rev"] + 1)
        store.save(DATA, store.NOTES, items, s["rev"] + 1)
    audit(user, f"note.{'del' if delete else 'add'} {nid}")
    if delete: live.EVENTS.add("info", "note_del", "", noteId=nid); return 200, {"ok": True}
    note = store.note_out(items[-1]); live.EVENTS.add("info", "note", "", note=note)
    return 201, {"ok": True, "item": note}


def door_status():
    c = door.conf()
    if not c: return {"configured": False, "host": None, "user": None, "ok": None, "err": None}
    return {"configured": True, "host": c["host"], "user": c["user"], "ok": door.CAM.err is None, "err": door.CAM.err}  # never the password


def write_door(user, body):
    """Saves (or clears), then tries one login: a wrong password is still saved (Alex fixes it later) but answers ok:false."""
    with door.SAVE:
        old = door.conf()
        if body.get("clear") is True: door.clear(); what = "clear"
        else:
            try: door.save(body.get("host"), body.get("user"), body.get("password"))
            except ValueError as e: return 400, {"error": "invalid", "field": str(e)}
            what = "set"
        c = door.conf(); new = c != old
        if new: door.CAM.reset()  # forget the old camera's token, frames, ring and backoff; drops in-flight old results
    audit(user, f"door.secret {what}")
    if door.conf() != c: return 200, dict(door_status(), ok=False, err="replaced")  # a newer save won; these creds were never tried
    if c and not door.CAM.login(c, force=new): return 200, dict(door_status(), ok=False, err="login failed")
    return 200, door_status()


# token = after the #: old ones are ~15 chars ("B..."), newer ones ~75 ("D..."). Also .../sharedalbum#tok and a trailing "/".
ALBUM_RE = re.compile(r"(?:https://www\.icloud\.com/sharedalbum(?:/(?:[A-Za-z]{2}(?:[-_][A-Za-z]{2,4})?/)?)?#)?([A-Za-z0-9]{10,200})/?")


def albums_out():
    """Alex's album list: never any part of a link or token, only that one is set (0.5.0: no last 4 any more)."""
    meta, names = load_json(os.path.join(PHOTOS, "index.json"), {}), [n[2:-4] for n in current_list() if n.startswith("p-")]
    errs = load_json(os.path.join(PHOTOS, "state.json"), {}).get("albums") or {}
    return {"max": ALBUMS_MAX, "albums": [{"id": x["id"], "name": x["name"], "on": x["on"], "default": bool(x.get("default")), "link": "set",
                                          "photos": sum(1 for g in names if owner(meta.get(g)) == x["id"]), "err": errs.get(x["id"])}
                                         for x in load_albums()["albums"]]}


def album_name(v):
    v = v.strip() if isinstance(v, str) else ""
    return v if 1 <= len(v) <= 40 and v.isprintable() else None


def write_albums(user, body):
    """Alex adds {link, name}, or changes {id, name?, on?}. The link is write-only: never echoed, logged or audited."""
    if user != "alex": return 403, {"error": "alex only"}
    with ALBUM_LOCK:
        a = load_albums(); al = a["albums"]
        if "default_link" in body:  # 0.5.0: Photos' one write-only link replaces the default album's (kept in default-album.url too)
            m = ALBUM_RE.fullmatch(body["default_link"].strip() if isinstance(body["default_link"], str) else "")
            if not m: return 400, {"error": "invalid", "field": "link"}
            cur = next((x for x in al if x.get("default")), None) or (al[0] if al else None)
            if any(x is not cur and x["token"] == m.group(1) for x in al): return 409, {"error": "exists"}
            if not cur: cur = {"id": f"a{a['next']}", "name": "Family", "on": True}; al.append(cur); a["next"] += 1
            cur.update(token=m.group(1), default=True)
            atomic_write(os.path.join(DATA, "default-album.url"), m.group(1) + "\n", 0o600)
            what = f"album link {cur['id']}"
        elif "id" in body:
            cur = next((x for x in al if x["id"] == body["id"]), None)
            if not cur: return 404, {"error": "not found"}
            if "name" in body:
                if not album_name(body["name"]): return 400, {"error": "invalid", "field": "name"}
                cur["name"] = album_name(body["name"])
            if "on" in body:
                if type(body["on"]) is not bool: return 400, {"error": "invalid", "field": "on"}
                cur["on"] = body["on"]
            what = f"album edit {cur['id']}"
        else:
            link = body.get("link").strip() if isinstance(body.get("link"), str) else ""
            m = ALBUM_RE.fullmatch(link)
            if not m: return 400, {"error": "invalid", "field": "link"}
            name, tok = album_name(body.get("name")), m.group(1)
            if not name: return 400, {"error": "invalid", "field": "name"}
            if len(al) >= ALBUMS_MAX: return 409, {"error": "full"}
            if any(x["token"] == tok for x in al): return 409, {"error": "exists"}
            al.append({"id": f"a{a['next']}", "name": name, "token": tok, "on": True}); a["next"] += 1
            what = f"album add {al[-1]['id']}"
        save_albums(a)
    audit(user, what); WAKE.set()  # one photo poll now
    return 200, albums_out()


def remove_album(user, body):
    """{id, photos: bool}. Without photos, its listed photos stay until newer ones push them out; with it they go now."""
    if user != "alex": return 403, {"error": "alex only"}
    purge = body.get("photos") is True
    if purge and not REFRESH_LOCK.acquire(timeout=20): return 503, {"error": "busy"}
    try:
        with ALBUM_LOCK:
            a = load_albums()
            cur = next((x for x in a["albums"] if x["id"] == body.get("id")), None)
            if not cur: return 404, {"error": "not found"}
            if cur.get("default"): return 409, {"error": "default"}
            a["albums"].remove(cur); save_albums(a)
        if purge:
            meta = load_json(os.path.join(PHOTOS, "index.json"), {})
            gone = {g for g, m in meta.items() if owner(m) == cur["id"]}
            if os.path.exists(os.path.join(PHOTOS, "list.txt")):
                names = [n for n in current_list() if n.split("-", 1)[1][:-4] not in gone]
                atomic_write(os.path.join(PHOTOS, "list.txt"), "\n".join(names) + "\n")
            for g in gone:
                for pre in ("p", "ss", "t"):
                    if os.path.exists(os.path.join(PHOTOS, f"{pre}-{g}.jpg")): os.remove(os.path.join(PHOTOS, f"{pre}-{g}.jpg"))
            save_json(os.path.join(PHOTOS, "index.json"), {g: m for g, m in meta.items() if g not in gone})
    finally:
        if purge: REFRESH_LOCK.release()
    audit(user, f"album remove {cur['id']}" + (" +photos" if purge else "")); WAKE.set()
    return 200, albums_out()


def write_location(user, body):
    """Alex's home spot for weather, alerts and lightning -> data/home.json (0600). The numbers are never echoed, logged or audited."""
    if user != "alex": return 403, {"error": "alex only"}
    p = os.path.join(DATA, "home.json")
    if body.get("clear") is True:
        if os.path.lexists(p): os.remove(p)
        what = "clear"
    else:
        ll = {}
        for k, lim in (("lat", 90), ("lon", 180)):
            v = body.get(k)
            if type(v) not in (int, float) or not -lim <= v <= lim: return 400, {"error": "invalid", "field": k}  # NaN/inf fail the range
            ll[k] = round(v, 4)
        atomic_write(p, json.dumps(ll) + "\n", 0o600); what = "set"
    audit(user, "location " + what); feeds.wake("weather", "nws", "lightning")
    return 200, {"ok": True, "location": "set" if feeds.home() else "unset"}


def write_ha(user, body):
    """Alex pastes HA's long-lived token -> data/ha.token (0600). Never echoed, logged or audited: the answer is set / not set."""
    if user != "alex": return 403, {"error": "alex only"}
    p = os.path.join(DATA, "ha.token")
    if body.get("clear") is True:
        if os.path.lexists(p): os.remove(p)
        what = "clear"
    else:
        tok = body.get("token")
        if not (isinstance(tok, str) and ha.TOKEN_RE.fullmatch(tok.strip())): return 400, {"error": "invalid", "field": "token"}
        atomic_write(p, tok.strip() + "\n", 0o600); what = "set"
    audit(user, "ha.token " + what); ha.reset()
    return 200, {"ok": True, "token": ha.status()["token"]}


def write_calendar(user, body):
    """Alex pastes a public calendar link -> data/calendar.url (0600). Never echoed, logged or audited: the answer is set / not set."""
    if user != "alex": return 403, {"error": "alex only"}
    p = feeds.cal_url_path()
    if body.get("clear") is True:
        if os.path.lexists(p): os.remove(p)
        what = "clear"
    else:
        raw = body.get("url")
        if raw is None or (isinstance(raw, str) and not raw.strip()):  # blank keeps the existing value
            return 200, {"ok": True, "calendar": "set" if os.path.exists(p) else "not set"}
        if not isinstance(raw, str) or not feeds.parse_cal_url(raw): return 400, {"error": "invalid", "field": "url"}
        atomic_write(p, raw.strip() + "\n", 0o600); what = "set"
    audit(user, "calendar " + what); feeds.wake("calendar")
    return 200, {"ok": True, "calendar": "set" if os.path.exists(p) else "not set"}


# ---------- http ----------
STATIC_FILES = {"app.css": "text/css", "app.js": "text/javascript", "figtree.ttf": "font/ttf", "icon.png": "image/png",
                "manifest.webmanifest": "application/manifest+json"}
CSP = "default-src 'self'; img-src 'self'; style-src 'self'; script-src 'self'; font-src 'self'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'"


class Handler(http.server.BaseHTTPRequestHandler):
    server_version, sys_version = "FrameHome", ""

    def log_request(self, code="-", size="-"):
        path = (getattr(self, "path", "") or "").split("?", 1)[0].split("#", 1)[0]  # unset on a 414 / bad request line
        path = "".join(c if c.isprintable() else "?" for c in path)[:200]
        sys.stderr.write(f"{time.strftime('%Y-%m-%dT%H:%M:%S')} {self.client_address[0]} {getattr(self, 'command', '') or '-'} {path} {code}\n")

    def log_message(self, *a): pass  # the stock messages echo the request line, which carries ?k=

    def send(self, code, body=b"", ctype="text/plain; charset=utf-8", headers=()):
        body = body if isinstance(body, bytes) else body.encode()
        self.send_response(code)
        for k, v in (("Content-Type", ctype), ("Content-Length", str(len(body))), ("Cache-Control", "no-store"),
                     ("X-Content-Type-Options", "nosniff"), ("Referrer-Policy", "no-referrer"), ("Content-Security-Policy", CSP)) + tuple(headers):
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def send_error(self, code, message=None, explain=None):  # the stock page has no Cache-Control and echoes input
        self.close_connection = True
        self.send(code, f"{code}\n")

    def js(self, code, obj, headers=()): self.send(code, json.dumps(obj), "application/json", headers)

    def parse(self):
        path, _, qs = self.path.partition("?")
        q = {}
        for part in qs.split("&"):
            k, _, v = part.partition("=")
            if k and k not in q: q[k] = urllib.parse.unquote(v)
        return path.split("#", 1)[0], q

    def frame_ok(self, q):
        key = secret("frame.key")
        if len(key) < 16: return False  # fail closed: no key file (or a toy key) refuses every frame route
        return hmac.compare_digest(q.get("k", "").encode(), key.encode())

    def live_ok(self, q):
        key = secret("live.key")
        if len(key) < 16: return False  # fail closed, as frame.key
        return hmac.compare_digest((self.headers.get("X-Live-Key") or q.get("k", "")).encode(), key.encode())

    def cors(self, preflight=False):
        if self.headers.get("Origin") != LIVE_ORIGIN: return ()
        h = (("Access-Control-Allow-Origin", LIVE_ORIGIN), ("Vary", "Origin"))
        return h + ((("Access-Control-Allow-Methods", "GET, POST"), ("Access-Control-Allow-Headers", "X-Live-Key"), ("Access-Control-Max-Age", "600")) if preflight else ())

    def do_OPTIONS(self):
        path, _ = self.parse()
        if path.startswith(("/live/", "/doorbell/", "/camera/")) or path == "/cameras.json": return self.send(204, b"", headers=self.cors(True))
        self.send(404, "not found\n")

    def live_get(self, path, q):
        h = self.cors()
        if not self.live_ok(q): return self.js(401, {"err": "key"}, h)
        if path == "/live/events":
            since = int(q["since"]) if re.fullmatch(r"\d{1,16}", q.get("since", "")) else 0
            body = live.EVENTS.wait(since, HOLD, lambda: peer_open(self.connection))
            return self.js(200, body, h) if body else self.js(503, {"err": "busy"}, h)
        if path == "/live/today.json": return self.send(200, today_body(), "application/json", h)  # same body as /frame/today.json
        if path in ("/live/door.json", "/live/door.jpg"):
            c = door.conf()
            if not c: return self.js(404, {"err": "not found"}, h)  # not configured: "No camera yet"
            if path == "/live/door.json": return self.js(200, door.CAM.info(), h)
            jpg = door.CAM.ring_jpg(q.get("snap", "")) if q.get("snap") else None
            jpg, at = (jpg, int(door.CAM.ring[2])) if jpg else door.CAM.frame(c)
            if not jpg: return self.js(503, {"err": "camera"}, h)
            return self.send(200, jpg, "image/jpeg", h + (("X-Snap-At", str(at)),))
        if path == "/doorbell/status.json": return self.js(200, ha.status(), h)
        if path == "/doorbell/snapshot.jpg":
            try: jpg, ct = ha.snapshot()
            except ha.Fail as e: return self.js(503, {"err": e.code}, h)
            return self.send(200, jpg, ct, h)
        if path == "/doorbell/live": return self.doorbell_live(h, q)
        if path == "/cameras.json":
            try: return self.js(200, ha.cameras(), h)
            except ha.Fail as e: return self.js(503, {"err": e.code}, h)
        m = re.fullmatch(r"/camera/([a-z0-9_]+)/snapshot\.jpg", path)
        if m:
            try: jpg, ct = ha.camera_snapshot(m.group(1))
            except ha.Fail as e: return self.js(404 if e.code == "not found" else 503, {"err": e.code}, h)
            return self.send(200, jpg, ct, h + (("Cache-Control", "no-store"),))
        if path == "/live/notes.json":
            return self.js(200, notes_history(q), h + (("Cache-Control", "no-store"),))
        if path == "/live/packages.json":
            return self.js(200, ha.packages(), h + (("Cache-Control", "no-store"),))
        if path == "/live/mail/usps.gif":
            got = ha.mail_gif()
            if not got: return self.js(404, {"err": "not found"}, h)
            body, ct = got
            return self.send(200, body, ct, h + (("Cache-Control", "no-store"),))
        if path == "/live/mail/days.json":
            return self.js(200, ha.mail_days(), h + (("Cache-Control", "no-store"),))
        mday = re.fullmatch(r"/live/mail/(20\d{2}-\d{2}-\d{2})\.gif", path)
        if mday:
            got = ha.mail_day_gif(mday.group(1))
            if not got: return self.js(404, {"err": "not found"}, h)
            body, ct = got
            return self.send(200, body, ct, h + (("Cache-Control", "no-store"),))
        if path == "/live/lightning.json":
            code, body = lightning.serve()
            return self.send(code, json.dumps(body, separators=(",", ":")), "application/json", h)  # byte-for-byte the proxy's JSON
        self.js(404, {"err": "not found"}, h)

    def doorbell_live(self, h, q=None):
        """Start on HA fluent so the frame is not blank, then switch this same MJPEG to the restream when a frame is ready.

        ?hd=1 selects the sharper zoom profile (one shared encoder per profile).
        A recent cached still (if any) is sent as the first JPEG so the client is not left blank
        while a cold encoder warms up. Prefixed closes the upstream.
        """
        profile = restream.profile((q or {}).get("hd"))
        rs = restream.join(profile)
        seed = restream.seed_jpeg(profile)
        def wrap(up):
            return restream.Prefixed(restream._part(seed), up) if seed else up
        if rs is not None and restream.ready(profile):
            src = wrap(rs)
            try: return self._live_copy(h, src)
            finally: src.close()
        if ha.SLOTS.acquire(blocking=False):
            try:
                fb = ha.stream()
            except ha.Fail as e:
                ha.SLOTS.release()
                return self._restream_or_fail(h, rs, e.code, profile, seed)
            src = wrap(restream.Hybrid(rs, fb, on_fallback_done=ha.SLOTS.release))
            try: return self._live_copy(h, src)
            finally: src.close()
        if rs is None:
            return self.js(503, {"err": "busy"}, h)
        return self._restream_or_fail(h, rs, "busy", profile, seed)

    def _restream_or_fail(self, h, rs, err, profile="default", seed=None):
        if rs is None:
            return self.js(503, {"err": err}, h)
        if not restream.wait_first(restream.WARM, profile):
            restream.log("no frame")
            rs.close()
            return self.js(503, {"err": err}, h)
        src = restream.Prefixed(restream._part(seed), rs) if seed else rs
        try: return self._live_copy(h, src)
        finally: src.close()

    def _live_copy(self, h, up):
        """Pass MJPEG through as it arrives (no buffering). Closing the upstream when the viewer leaves frees its slot."""
        with up:
            self.send_response(200)
            for k, v in (("Content-Type", up.headers["Content-Type"]), ("Cache-Control", "no-store"), ("X-Content-Type-Options", "nosniff")) + h: self.send_header(k, v)
            self.end_headers(); self.close_connection = True
            self.connection.settimeout(15)  # a viewer that vanished without a FIN can't hold its slot forever
            try:
                while b := up.read1(65536): self.wfile.write(b)
            except OSError: pass  # viewer left, or the source stopped: `with` closes the upstream

    def auth(self):
        """A paired device cookie. With FRAME_HOME_OPEN=1 (Alex's choice: no sign-in at home or on the tailnet) a LAN/tailnet
        client is the hidden picker's fh_who cookie, else Alex if its IP is in data/alex-devices, else Sam."""
        c, ip = self.headers.get("Cookie"), self.client_address[0]
        if os.environ.get("FRAME_HOME_OPEN") != "1" or not lan_ip(ip): return device_user(c)
        if cookie(c, "fh_who") in USERS: return cookie(c, "fh_who"), None
        user, h = device_user(c)
        return (user, h) if user else ("alex" if alex_ip(ip) else "sam", None)

    def stale(self):
        """Set-Cookie headers that clear a device cookie nobody knows any more (unpaired, denied, expired) and a 0.2.x fh_s."""
        c = self.headers.get("Cookie"); tok, d = cookie(c, "fh_d"), devices()
        out = (("Set-Cookie", "fh_d=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict"),) if tok and d is not None and th(tok) not in d else ()
        return out + ((("Set-Cookie", "fh_s=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict"),) if cookie(c, "fh_s") else ())

    def proxied(self):
        if any(self.headers.get(k) is not None for k in PROXY_HEADERS): self.send(403, "forbidden\n"); return True

    def do_GET(self):
        if self.proxied(): return
        path, q = self.parse()
        if path.startswith(("/live/", "/doorbell/", "/camera/")) or path == "/cameras.json": return self.live_get(path, q)
        if path.startswith(("/photos/", "/frame/")):
            if not self.frame_ok(q): return self.send(401, "unauthorized\n")
            return self.frame_get(path, q)
        if path in ("/", "/index.html"):
            user, _ = self.auth()
            return self.file("index.html", "text/html; charset=utf-8") if user else self.send(403, "Frame Home opens on your home network.\n", headers=self.stale())
        if path == "/albums": return self.send(303, "see /#photos\n", headers=(("Location", "/#photos"),))  # 0.5.0: the album link is on Photos
        if path.startswith("/static/") and path[8:] in STATIC_FILES: return self.file(path[8:], STATIC_FILES[path[8:]])
        if path == "/api/grocery":
            if not grocery_auth(self.headers.get("Authorization")): return self.js(401, {"error": "token"})
            return self.js(200, load_json(grocery_path(), {}))
        if path.startswith("/api/"):
            user, me = self.auth()
            if not user: return self.js(401, {"error": "login"}, self.stale())
            if path == "/api/me": return self.js(200, {"user": user})
            if path == "/api/lists": g = load_json(grocery_path(), {}); return self.js(200, {k: g.get(k) for k in ("title", "items", "updated")})
            if path == "/api/status": return self.js(200, status())
            if path == "/api/settings": return self.js(200, settings())
            if path == "/api/events": return self.js(200, events_list())
            if path == "/api/notes": return self.js(200, notes_list())
            if path == "/api/notes/history": return self.js(200, notes_history(q))
            if path == "/api/door": return self.js(200, door_status())
            if path == "/api/ha": return self.js(200, ha.status())
            if path == "/api/grocery/token": return self.js(200, {"token": "set" if len(secret("grocery.token")) >= 16 else "not set"}) if user == "alex" else self.js(403, {"error": "alex only"})  # 0.5.0: write-only
            if path == "/api/albums": return self.js(200, albums_out()) if user == "alex" else self.js(403, {"error": "alex only"})
            if path == "/api/photos":
                return self.js(200, {"list": current_list(), "commands": load_json(os.path.join(DATA, "commands.json"), [])[-5:]})
            m = re.fullmatch(r"/api/img/(t|ss)-([A-Za-z0-9-]{1,64})\.jpg$", path)  # t- thumb for a listed p-, or a listed ss-
            if m and f"{'p' if m[1] == 't' else 'ss'}-{m[2]}.jpg" in current_list(): return self.file(f"{m[1]}-{m[2]}.jpg", "image/jpeg", PHOTOS)
            return self.js(404, {"error": "not found"})
        self.send(404, "not found\n")

    def frame_get(self, path, q):
        if path == "/photos/list":
            return self.send(200, "\n".join(current_list()) + "\n")  # never an empty body: no photos = a single \n
        if path.startswith("/photos/"):
            name = path[8:]
            if NAME_RE.fullmatch(name) and name in current_list(): return self.file(name, "image/jpeg", PHOTOS)
            return self.send(404, "not found\n")
        if path == "/frame/settings.json": return self.send(200, json.dumps(frame_settings(), separators=(",", ":")), "application/json")
        if path == "/frame/today.json": return self.send(200, today_body(), "application/json")
        if path == "/frame/live.json":  # 0.3.2: the frame's sync writes $B/data/live.json from this; no CORS, never logged
            lk = secret("live.key")
            return self.js(200, {"k": lk}) if len(lk) >= 16 else self.send(404, "not found\n")
        if path == "/frame/commands":
            q_ = load_json(os.path.join(DATA, "commands.json"), [])
            return self.send(200, "".join(f"{c['id']} {c['cmd']}\n" for c in q_ if c.get("cmd") in COMMANDS) or "\n")
        if path == "/frame/beat":
            # OTA design §6: v (dash), sv (scripts_version), up, ota (last result), health, kiosk, wifi. No ip= (the frame stopped sending it).
            b = {k: q[k] for k in BEAT_KEYS if BEAT_VAL.fullmatch(q.get(k, ""))}
            save_json(os.path.join(DATA, "beat.json"), dict(b, t=now(), src=self.client_address[0]))
            return self.send(200, "ok\n")
        self.send(404, "not found\n")

    def file(self, name, ctype, base=STATIC, headers=()):
        try:
            with open(os.path.join(base, name), "rb") as f: body = f.read()
        except OSError: return self.send(404, "not found\n")
        self.send(200, body, ctype, headers)

    def do_POST(self):
        if self.proxied(): return
        path, q = self.parse()
        m = re.fullmatch(r"/camera/([a-z0-9_]+)/wake", path)
        if m:
            h = self.cors()
            if not self.live_ok(q): return self.js(401, {"err": "key"}, h)
            try: asked = ha.wake(m.group(1))
            except ha.Fail as e: return self.js(404 if e.code == "not found" else 503, {"err": e.code}, h)
            return self.js(202, {"wait": 0, "shared": not asked}, h)  # 0.5.1: never a 429; "shared" = joined a wake already in flight
        if not path.startswith("/api/"): return self.send(404, "not found\n")
        if path == "/api/grocery": return self.grocery_post()
        if self.headers.get("X-Frame-Admin") != "1": return self.js(403, {"error": "header"})
        if "chunked" in self.headers.get("Transfer-Encoding", "").lower(): return self.js(411, {"error": "length"})
        try: n = int(self.headers.get("Content-Length") or 0)
        except ValueError: n = -1
        origin, site = self.headers.get("Origin"), self.headers.get("Sec-Fetch-Site")
        if (origin is not None and origin not in ("http://" + (self.headers.get("Host") or ""), "https://" + (self.headers.get("Host") or ""))) or site not in (None, "same-origin"):  # https: umbrelOS terminates TLS on :8706
            return self.js(403, {"error": "origin"})
        if not 0 <= n <= (4096 if path in V11_POSTS or path == "/api/grocery/token" else 65536): return self.js(413, {"error": "too big"})
        try: body = json.loads(self.rfile.read(n) or b"{}")
        except (ValueError, RecursionError): return self.js(400, {"error": "json"})
        user, tok = self.auth()
        if not user: return self.js(401, {"error": "login"}, self.stale())
        if path == "/api/settings":
            try: s = clean_settings(body, settings())
            except ValueError as e: return self.js(400, {"error": "invalid", "field": str(e)})
            save_settings(s); audit(user, f"settings rev {s['rev']}")
            return self.js(200, s)
        if path == "/api/command":
            try: cid = add_command(body.get("cmd") if isinstance(body, dict) else None, user)
            except ValueError: return self.js(400, {"error": "invalid", "field": "cmd"})
            audit(user, f"command {cid} {body['cmd']}"); return self.js(200, {"id": cid})
        if path == "/api/test-event":
            kind = body.get("kind") if isinstance(body, dict) else None
            if kind not in TESTS: return self.js(400, {"error": "invalid", "field": "kind"})
            with TEST_LOCK:
                if time.time() - TEST_LAST.get(user, 0) < 3: return self.js(429, {"error": "wait"})
                TEST_LAST[user] = time.time()
            t, title, mi, extra = TESTS[kind]
            ev = live.EVENTS.add(t, "test", title, mi, **extra); audit(user, f"test-event {kind}")
            return self.js(200, {"id": ev["id"]})
        if path in V11_POSTS:
            if not isinstance(body, dict): return self.js(400, {"error": "invalid", "field": "body"})
            with WRITE_LOCK:  # reserve the slot before writing (parallel posts raced past the check); give it back on failure
                prev, mine = WRITE_LAST.get(user, 0), time.time()
                if mine - prev < WRITE_GAP: return self.js(429, {"error": "wait"})
                WRITE_LAST[user] = mine
            code = 500
            try:
                if path == "/api/door/secret": code, out = write_door(user, body)
                elif path == "/api/albums": code, out = write_albums(user, body)
                elif path == "/api/albums/delete": code, out = remove_album(user, body)
                elif path == "/api/frame/sendkey": code, out = send_key(user, body)
                elif path == "/api/location": code, out = write_location(user, body)
                elif path == "/api/ha/token": code, out = write_ha(user, body)
                elif path == "/api/calendar": code, out = write_calendar(user, body)
                elif path.startswith("/api/events"): code, out = write_event(user, body, path.endswith("/delete"))
                else: code, out = write_note(user, body, path.endswith("/delete"))
            except store.Bad as e:
                code, out = (409, {"error": "full"}) if str(e) == "full" else (400, {"error": "invalid", "field": str(e)})
            finally:
                if code >= 300:
                    with WRITE_LOCK:
                        if WRITE_LAST.get(user) == mine: WRITE_LAST[user] = prev
            return self.js(code, out)
        if path == "/api/who" and os.environ.get("FRAME_HOME_OPEN") == "1":  # hidden picker: Alex / Sam / Auto (clears)
            w = body.get("who") if isinstance(body, dict) else None
            if w not in (*USERS, "auto"): return self.js(400, {"error": "invalid", "field": "who"})
            ck = f"fh_who={w}; Path=/; Max-Age={365 * 86400}; HttpOnly; SameSite=Strict" if w != "auto" else "fh_who=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict"
            return self.js(200, {"ok": True}, (("Set-Cookie", ck),))
        if path == "/api/grocery/token":  # 0.5.0: Alex types a new token (the same one goes in the Shortcut); it never comes back
            if user != "alex": return self.js(403, {"error": "alex only"})
            new = body.get("token") if isinstance(body, dict) else None
            if not (isinstance(new, str) and GROCERY_TOKEN_RE.fullmatch(new)): return self.js(400, {"error": "invalid", "field": "token"})
            try: atomic_write(os.path.join(DATA, "grocery.token"), new + "\n", 0o600)
            except OSError: return self.js(500, {"error": "save"})
            audit(user, "grocery token set"); return self.js(200, {"token": "set"})
        if path == "/api/refresh":
            WAKE.set(); audit(user, "refresh"); return self.js(200, {"ok": True})
        self.js(404, {"error": "not found"})

    def grocery_post(self):
        """Bearer data/grocery.token, not the X-Frame-Admin/cookie path (a Shortcut has neither). LAN/tailnet: proxied() ran."""
        if not grocery_auth(self.headers.get("Authorization")): return self.js(401, {"error": "token"})
        if not grocery_rate(): return self.js(429, {"error": "wait"})
        if "chunked" in self.headers.get("Transfer-Encoding", "").lower(): return self.js(411, {"error": "length"})
        try: n = int(self.headers.get("Content-Length") or 0)
        except ValueError: n = -1
        if not 0 <= n <= GROCERY_BODY: return self.js(413, {"error": "too big"})
        try: title, items = parse_grocery(self.rfile.read(n), self.headers.get("Content-Type") or "text/plain")
        except (ValueError, RecursionError, UnicodeDecodeError) as e: return self.js(400, {"error": "invalid", "field": str(e) if str(e) in ("items", "list", "title", "count") else "body"})
        updated = datetime.datetime.now(feeds.TZ).isoformat(timespec="seconds")
        try: save_json(grocery_path(), {"updated": updated, "source": "shortcut", "title": title, "items": items}, 0o600)
        except OSError: return self.js(500, {"error": "save"})
        return self.js(200, {"ok": True, "count": len(items)})


def seed_demo():
    """FRAME_HOME_DEMO=1: write sample notes, events and a grocery list when those files are missing."""
    if os.environ.get("FRAME_HOME_DEMO") != "1":
        return
    t = now()
    today = store.local_now(t)
    d = today.strftime("%Y-%m-%d")
    evp = os.path.join(DATA, "local-events.json")
    if not os.path.exists(evp):
        items = [
            {"id": "l-a1b2c3d4e5f6", "title": "Dinner out", "start": d + "T19:00", "end": d + "T21:00", "allDay": False},
            {"id": "l-b2c3d4e5f607", "title": "Farmers market", "start": d + "T09:00", "end": d + "T11:00", "allDay": False},
        ]
        if all(store.valid(store.EVENTS, i) for i in items):
            store.save(DATA, store.EVENTS, items, 1)
            print("demo: sample events", flush=True)
    npth = os.path.join(DATA, "notes.json")
    if not os.path.exists(npth):
        items = [
            {"id": "c3d4e5f60718", "from": "Alex", "text": "Coffee is on me tomorrow", "created": t - 3600, "expires": t + 86400 * 7},
            {"id": "d4e5f6071829", "from": "Sam", "text": "Leaving a little early today", "created": t - 7200, "expires": t + 86400 * 7},
        ]
        if all(store.valid(store.NOTES, i) for i in items):
            store.save(DATA, store.NOTES, items, 1)
            print("demo: sample notes", flush=True)
    gp = grocery_path()
    if not os.path.exists(gp):
        save_json(gp, {"updated": today.isoformat(), "title": "Groceries",
                       "items": [{"text": "Milk", "done": False}, {"text": "Eggs", "done": False},
                                 {"text": "Sourdough", "done": False}, {"text": "Coffee beans", "done": True}]}, 0o600)
        print("demo: sample grocery list", flush=True)


def main(argv):
    if argv[1:] == ["list-devices"]:  # recovery: hash prefixes only, never a token
        d = devices()
        if d is None: sys.exit(1)
        for k, v in d.items():
            print(f"{k[:8]}  {v['person']:5}  {v.get('label', '')!r}  paired {time.strftime('%Y-%m-%d', time.localtime(v.get('created', 0)))}  seen {time.strftime('%Y-%m-%d %H:%M', time.localtime(v.get('last_seen', 0)))}")
        return
    if argv[1:] == ["unpair-all"]:
        p = os.path.join(DATA, "devices.json")
        with DEV_LOCK:  # never parsed first: a broken file (too deep, bad JSON, even a directory) must not stop the repair
            try:
                if os.path.lexists(p): os.replace(p, p + ".bad")  # L7: the old file is kept aside for a look, never read again
                save_devices({})
            except OSError as e: print(f"error: unpair-all could not rewrite data/devices.json ({e.strerror})", file=sys.stderr); sys.exit(1)
        remove_legacy_auth()
        print("unpaired all devices (old list moved to data/devices.json.bad)"); return
    try: os.makedirs(PHOTOS, exist_ok=True)
    except OSError: print("warning: data/photos could not be created (read-only data/?)", flush=True)
    try: seed_demo()
    except OSError as e: print(f"warning: demo data could not be written ({e})", flush=True)
    print(f"frame key {ensure_frame_key()}", flush=True)
    try:
        if len(ensure_live_key()) < 16:
            print("warning: data/live.key could not be made", flush=True)
        else:
            print("live key present", flush=True)  # never the key
    except OSError:
        print("warning: data/live.key could not be made", flush=True)
    try: print(f"grocery token {ensure_grocery_token()}", flush=True)  # never the token itself
    except OSError: print("warning: data/grocery.token could not be made", flush=True)
    try:
        if remove_legacy_auth(): print("removed legacy auth files", flush=True)
    except OSError: print("warning: legacy auth files could not be removed (read-only data/?); they are never read", flush=True)
    try: print(f"album.token: {migrate_album()}", flush=True)  # never the token itself
    except OSError: print("warning: album.token could not be migrated", flush=True)
    try: print(f"default album: {default_album()}", flush=True)  # an album id, never the link
    except OSError: print("warning: default album could not be saved", flush=True)
    if not os.path.exists(feeds.cal_url_path()): print("calendar: not configured", flush=True)
    if Image is None: print("Pillow missing: print-look off (no new photos or door snapshots; see the deps service log)", flush=True)
    threading.Thread(target=refresher, daemon=True).start()
    if os.environ.get("FRAME_HOME_FEEDS", "1") == "1": threading.Thread(target=feeds.poller, daemon=True).start()
    threading.Thread(target=ha.watcher, daemon=True).start()  # idle until data/ha.token exists
    host, port = os.environ.get("FRAME_HOME_HOST", "0.0.0.0"), int(os.environ.get("FRAME_HOME_PORT", "8706"))
    print(f"Frame Home on {host}:{port}", flush=True)
    http.server.ThreadingHTTPServer((host, port), Handler).serve_forever()


if __name__ == "__main__": main(sys.argv)
