"""v11 door snapshot: a Reolink camera on the LAN, local HTTP API only (no ffmpeg, cloud or Home Assistant).

Off until Alex saves data/reolink.json (0600) from the phone Setup: {"host": RFC1918 IPv4, "user", "password"}.
The password is never returned, logged or put in an error. Errors are short codes only.
  frame()    the latest 640x360 JPEG (EXIF stripped, <= 60 KB). One camera fetch per 0.5 s at most, shared by every caller;
             while a fetch is in flight everyone else gets the last frame at once (None before the first one).
Backoff, 5 s doubling to 10 min, in three lanes so one can't starve another:
  login  any failed Login (wrong password, garbage, http-N, timeout, dropped connection): a real Reolink locks out after
         repeated bad logins, so full credentials never go out faster than this. Shared: snaps and polls both need the token.
  snap   Snap garbage, a bad image or http-N.          poll   GetEvents garbage, an api error or http-N.
Network errors on snap/poll don't back off (a rebooting camera comes back on the next poll). Success resets that lane;
new credentials reset everything (reset() bumps gen, so a result from the old ones in flight is dropped) and the save's
login always tries them once.
  poll()     feeds.JOBS, about once a second: GetEvents; visitor.alarm_state 0 -> 1 = a ring -> live door/ring event with snap=<rev>.
  ring_jpg() the still taken at that ring, for /live/door.jpg?snap=<rev> (120 s).
"""
import hashlib, io, ipaddress, json, os, re, threading, time, urllib.error, urllib.parse, urllib.request
try: from PIL import Image, ImageOps
except ImportError: Image = ImageOps = None  # no Pillow: shrink() fails as "image"
import live

DATA = os.environ.get("FRAME_HOME_DATA", "/data")  # app.py sets this to its own DATA
W, H, MAX_JPG, CAP, TIMEOUT, GAP, RING_SECS = 640, 360, 60 * 1024, 4 << 20, 5, 0.5, 120
BACKOFF, BACKOFF_MAX, SLOW = 5, 600, ("auth", "bad", "api", "snap", "image")  # + any http-N
SAVE = threading.Lock()  # one reolink.json writer at a time (app.write_door)
LANS = [ipaddress.ip_network(n) for n in ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16")]
USER_RE = re.compile(r"[A-Za-z0-9_.@-]{1,32}")


class Fail(Exception):
    def __init__(self, code, login=False): self.code, self.login = code, login  # login: already counted in the login lane


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *a): return None  # a camera never sends us anywhere else


OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect)


def path(): return os.path.join(DATA, "reolink.json")


def check(host, user, password):
    """Raises ValueError(field). host: a dotted RFC1918 IPv4 literal (no names, no ports)."""
    try: ok = isinstance(host, str) and re.fullmatch(r"[0-9.]{7,15}", host) and any(ipaddress.IPv4Address(host) in n for n in LANS)
    except ValueError: ok = False
    if not ok: raise ValueError("host")
    if not (isinstance(user, str) and USER_RE.fullmatch(user)): raise ValueError("user")
    if not (isinstance(password, str) and 1 <= len(password) <= 64 and password.isprintable()): raise ValueError("password")


def conf():
    try:
        with open(path()) as f: c = json.load(f)
        check(c.get("host"), c.get("user"), c.get("password")); return c
    except (OSError, ValueError, AttributeError): return None


def save(host, user, password):
    check(host, user, password)
    tmp = f"{path()}.tmp{os.getpid()}-{threading.get_ident()}"
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w") as f: json.dump({"host": host, "user": user, "password": password}, f); f.flush(); os.fsync(f.fileno())
    os.chmod(tmp, 0o600); os.replace(tmp, path())


def clear():
    try: os.remove(path())
    except OSError: pass


def base(c): return "http://" + c["host"]  # tests point this at a local fake camera


def shrink(raw):
    """Any camera JPEG -> 640x360 (cropped to 16:9), re-encoded without EXIF, <= 60 KB."""
    try:
        im = Image.open(io.BytesIO(raw)); im.draft("RGB", (W, H)); im = ImageOps.fit(im.convert("RGB"), (W, H), Image.BILINEAR)
    except Exception: raise Fail("image")
    for q in (70, 60, 50, 40, 30):
        b = io.BytesIO(); im.save(b, "JPEG", quality=q)  # no exif= argument: nothing from the camera survives
        if b.tell() <= MAX_JPG: return b.getvalue()
    raise Fail("image")


class Cam:
    def __init__(self):
        self.io, self.lock = threading.Lock(), threading.Lock()  # io: one camera request at a time; lock: the frame gate (held briefly)
        self.reset()

    def reset(self):
        self.key = self.token = None; self.token_exp = 0
        self.jpg, self.at, self.tried, self.busy = None, 0, 0, False
        self.errs = {"login": None, "poll": None, "snap": None}  # per lane: one lane's success can't hide another's failure
        self.ring, self.visitor = None, None  # ring = (rev, jpg, at)
        self.lanes = {k: [0, 0, None] for k in ("login", "snap", "poll")}  # backoff s, retry_at, code
        self.gen = getattr(self, "gen", 0) + 1; self.cur = None

    @property
    def err(self):  # the most important failing lane: login, then poll (rings), then snap (pictures)
        return next((e for e in self.errs.values() if e), None)

    @err.setter
    def err(self, code): self.errs["poll"] = code  # poll() wrapper's last resort ("bad")

    def _hold(self, lane, login=False):
        b = self.lanes[lane]
        if time.time() < b[1]: raise Fail(b[2], login)  # no camera contact while backing off

    def _hit(self, lane, code):
        if self.cur != self.gen: return  # started with old credentials
        b = self.lanes[lane]; b[0] = min(BACKOFF_MAX, b[0] * 2 or BACKOFF); b[1], b[2] = time.time() + b[0], code

    def _try(self, lane, fn, force=False):
        """Runs one camera exchange under io, honoring that lane's backoff; err follows the result unless the credentials changed meanwhile."""
        with self.io:
            self.cur = gen = self.gen
            if not force: self._hold(lane, lane == "login")  # held: no camera contact, so no backoff, err or retry_at change
            try: v = fn()
            except Fail as e:
                if not e.login and (e.code in SLOW or e.code.startswith("http-")): self._hit(lane, e.code)
                if gen == self.gen: self.errs["login" if e.login else lane] = e.code
                raise
            if gen == self.gen: self.lanes[lane][:2] = [0, 0]; self.errs[lane] = None
            return v, gen == self.gen

    def login(self, c, force=False):
        """One login now (the Setup save; force = new credentials: try them even if backing off). -> bool; the reason stays in self.err."""
        try: self.token = None; return self._try("login", lambda: self._token(c, force), force)[1]
        except Fail: return False

    def _call(self, c, query, body=None):
        url = base(c) + "/cgi-bin/api.cgi?" + urllib.parse.urlencode(query)  # the token rides here: never logged
        req = urllib.request.Request(url, data=None if body is None else json.dumps(body).encode(),
                                     headers={"Content-Type": "application/json"} if body is not None else {})
        try:
            with OPENER.open(req, timeout=TIMEOUT) as r:
                out = r.read(CAP + 1)
        except urllib.error.HTTPError as e: raise Fail(f"http-{e.code}") from None
        except (urllib.error.URLError, OSError, ValueError): raise Fail("net") from None
        if len(out) > CAP: raise Fail("big")
        return out

    def _api(self, c, cmd, param, token=True):
        q = {"cmd": cmd}
        if token: q["token"] = self._token(c)
        try: v = json.loads(self._call(c, q, [{"cmd": cmd, "action": 0, "param": param}]))[0]
        except (ValueError, KeyError, IndexError, TypeError): raise Fail("bad") from None
        if not isinstance(v, dict) or v.get("code") != 0:
            if token: self.token = None  # expired or revoked: log in again next time
            raise Fail("auth" if cmd == "Login" else "api")
        return v.get("value") or {}

    def _token(self, c, force=False):
        k = (c["host"], c["user"], c["password"])
        if self.token and self.key == k and time.time() < self.token_exp: return self.token
        if not force: self._hold("login", True)
        self.key, self.token = k, None
        try:
            v = self._api(c, "Login", {"User": {"Version": "0", "userName": c["user"], "password": c["password"]}}, token=False)
            try: t = v["Token"]; self.token, self.token_exp = str(t["name"]), time.time() + max(60, int(t.get("leaseTime", 3600))) - 60
            except (KeyError, TypeError, ValueError): raise Fail("auth") from None
        except Fail as e:  # every failed attempt counts, whatever the reason: credentials went out
            self._hit("login", e.code); raise Fail(e.code, True) from None
        if self.cur == self.gen: self.lanes["login"][:2] = [0, 0]; self.errs["login"] = None
        return self.token

    def _snap(self, c):
        for retry in (True, False):
            raw = self._call(c, {"cmd": "Snap", "channel": 0, "rs": os.urandom(4).hex(), "token": self._token(c), "width": W, "height": H})
            if raw[:2] == b"\xff\xd8": return shrink(raw)
            try: auth = json.loads(raw)[0]["error"]["rspCode"] == -6  # "please login first": the token expired
            except Exception: auth = False
            if not (retry and auth): raise Fail("snap")  # any other error keeps the token
            self.token = None

    def _fetch(self, c):
        try: jpg, now = self._try("snap", lambda: self._snap(c))
        except Fail: return None
        if now: self.jpg, self.at = jpg, int(time.time())
        return jpg if now else None

    def frame(self, c=None):
        """-> (jpg or None, at). Single-flight: fetches only when the last try is >= 0.5 s old and no fetch is running;
        everyone else gets the last good frame at once."""
        c = c or conf()
        if not c: return None, 0
        with self.lock:
            if self.busy or time.monotonic() - self.tried < GAP: return self.jpg, self.at
            self.busy, self.tried = True, time.monotonic()  # monotonic: a clock step back must not freeze frames
        try: self._fetch(c)
        finally: self.busy = False
        return self.jpg, self.at

    def poll(self):
        c = conf()
        if not c: self.visitor = None; return None
        try: v, now = self._try("poll", lambda: self._api(c, "GetEvents", {"channel": 0}))  # success clears an old err
        except Fail: return None
        if not now: return None  # old credentials' answer
        st = v["visitor"].get("alarm_state") if isinstance(v, dict) and isinstance(v.get("visitor"), dict) else None
        was, self.visitor = self.visitor, st
        if was == 0 and st == 1: self.rang(c)
        return None

    def rang(self, c):
        jpg = self._fetch(c)  # the ring's own picture (waits for io), not one from up to 0.5 s ago
        snap = {}
        if jpg:
            rev = hashlib.sha256(jpg).hexdigest()[:8]; self.ring = (rev, jpg, time.time()); snap = {"snap": rev}
        live.EVENTS.add("door", "ring", "Someone is at the door", **snap)

    def ring_jpg(self, rev):
        r = self.ring
        return r[1] if r and r[0] == rev and time.time() - r[2] <= RING_SECS else None

    def info(self):
        return {"v": 1, "ok": self.err is None, "src": "reolink", "at": self.at, "age": int(time.time()) - self.at if self.at else None,
                "live": False, "configured": True, "err": self.err}


CAM = Cam()


def poll():  # never raises: run_job would cache a "parse" error each second
    try: return CAM.poll()
    except Exception: CAM.err = "bad"
