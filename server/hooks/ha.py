"""0.4.2 doorbell + Cameras tile through Home Assistant: snapshot, MJPEG, press/motion events, and Blink stills.

Off until Alex pastes a long-lived token in Setup -> data/ha.token (0600). The token is never logged, echoed, returned or sent
to the frame; errors are short codes only. HA_URL is HA on the Umbrel host (both apps use the host network, so loopback).
HA_CAMERA / HA_VISITOR: entity ids; empty = the first camera.*_fluent / binary_sensor.*_visitor in HA's /api/states.
HA_MOTION: comma list of binary_sensor entity ids; empty = same-prefix *_motion / *_person / *_vehicle / *_pet / *_animal.
HA_MOTION_COOLDOWN: seconds (default 60, clamped 10–600): drop motion within that window of the last motion or ring.
HA_DRIVEWAY_MOTION: the Driveway Blink's motion binary_sensor (default binary_sensor.driveway_motion; empty = off). off->on emits
  camera/driveway_motion on /live/events with the snapshot path, cooldown HA_MOTION_COOLDOWN; a ring or door motion wins.
HA_DRIVEWAY_CAMERA: its /cameras.json id (default driveway) for that snapshot path.
HA_BLINK: comma list of Blink camera entity ids (or bare ids); empty = brand/attribution auto-detect.
HA_BLINK_WIRED: comma list of plugged-in Blink ids (default empty): their stills refresh as before (trigger then proxy),
  and since 0.5.1 (Alex 1:31 PM) they can be woken too, like the battery ones.
  Every other Blink is on battery: snapshots are HA's cached thumbnail only; only wake(id) (a tap or a view opening) triggers it.
  0.5.1: every Blink (wired too) has wake: true in /cameras.json; wake(id) has no limit, and a wake in flight is shared.
CAM_CACHE_SECONDS: snapshot cache (default 10, clamped 5–300) so battery cams aren't hammered.
  HA_MAIL_*: optional Mail and Packages entity ids (defaults: sensor.mail_usps_mail, …, camera.mail_usps_camera).
  If a default id is missing, a unique 0.6.9 mailbox-prefixed id (sensor.<mailbox>_mail_usps_mail) is used.
  HA_MAIL_CACHE_SECONDS: packages/mail cache (default 30, clamped 10–120).
  snapshot() / stream()  doorbell still (restream first, HA fallback) and HA MJPEG
  cameras() / camera_snapshot(id)  Cameras tile: doorbell still from the restream (HA fallback), then Blink stills
  packages() / mail_gif()  Packages tab: counts JSON + Informed Delivery GIF proxy (never HA URLs or tokens)
  mail_days() / mail_day_gif(day)  Last 30 days of archived scans in data/mail-archive/ (scans only; notes are never pruned)
  watcher()   thread: /api/websocket, state_changed; visitor off->on = door/ring, motion off->on = door/motion (src "ha")
"""
import datetime, hashlib, json, os, re, select, socket, threading, time, base64, urllib.error, urllib.parse, urllib.request
from zoneinfo import ZoneInfo
import live
import restream

DATA = os.environ.get("FRAME_HOME_DATA", "/data")  # app.py sets this to its own DATA
URL = os.environ.get("HA_URL", "http://127.0.0.1:8123").rstrip("/")
CAMERA, VISITOR = os.environ.get("HA_CAMERA", ""), os.environ.get("HA_VISITOR", "")
MOTION = [e.strip() for e in os.environ.get("HA_MOTION", "").split(",") if e.strip()]
try: COOLDOWN = max(10, min(600, int(os.environ.get("HA_MOTION_COOLDOWN", "60"))))
except ValueError: COOLDOWN = 60
TIMEOUT, CAP, PING, BACKOFF, BACKOFF_MAX = 5, 4 << 20, 30, 5, 300
TOKEN_RE = re.compile(r"[A-Za-z0-9._-]{20,1024}")  # HA long-lived tokens are JWTs (~180 chars)
PICK = {"camera": re.compile(r"camera\.[a-z0-9_]+_fluent"), "visitor": re.compile(r"binary_sensor\.[a-z0-9_]+_visitor")}
ENTITY_RE = re.compile(r"(camera|binary_sensor)\.[a-z0-9_]{1,120}")
MOTION_KINDS = ("motion", "person", "vehicle", "pet", "animal")
BLINK = [e.strip() for e in os.environ.get("HA_BLINK", "").split(",") if e.strip()]
DRIVEWAY = os.environ.get("HA_DRIVEWAY_MOTION", "binary_sensor.driveway_motion").strip()
DRIVEWAY_CAM = os.environ.get("HA_DRIVEWAY_CAMERA", "driveway").strip()
try: CAM_CACHE = max(5, min(300, int(os.environ.get("CAM_CACHE_SECONDS", "10"))))
except ValueError: CAM_CACHE = 10
CAM_ID_RE = re.compile(r"[a-z0-9_]{1,120}")
WIRED = [e.strip() for e in os.environ.get("HA_BLINK_WIRED", "").split(",") if e.strip()]

MAIL_ENTITY_RE = re.compile(r"(sensor|camera)\.[a-z0-9_]{1,120}")
# Documented Mail and Packages 0.6.9 defaults; env overrides if an install renamed an entity.
MAIL_KEYS = (
    ("usps_mail", "HA_MAIL_USPS_MAIL", "sensor.mail_usps_mail"),
    ("usps_delivering", "HA_MAIL_USPS_DELIVERING", "sensor.mail_usps_delivering"),
    ("usps_delivered", "HA_MAIL_USPS_DELIVERED", "sensor.mail_usps_delivered"),
    ("usps_packages", "HA_MAIL_USPS_PACKAGES", "sensor.mail_usps_packages"),
    ("usps_exception", "HA_MAIL_USPS_EXCEPTION", "sensor.mail_usps_exception"),
    ("usps_camera", "HA_MAIL_USPS_CAMERA", "camera.mail_usps_camera"),
    ("updated", "HA_MAIL_UPDATED", "sensor.mail_updated"),
    ("ups_delivering", "HA_MAIL_UPS_DELIVERING", "sensor.mail_ups_delivering"),
    ("ups_delivered", "HA_MAIL_UPS_DELIVERED", "sensor.mail_ups_delivered"),
    ("fedex_delivering", "HA_MAIL_FEDEX_DELIVERING", "sensor.mail_fedex_delivering"),
    ("fedex_delivered", "HA_MAIL_FEDEX_DELIVERED", "sensor.mail_fedex_delivered"),
    ("amazon_packages", "HA_MAIL_AMAZON_PACKAGES", "sensor.mail_amazon_packages"),
    ("amazon_delivered", "HA_MAIL_AMAZON_DELIVERED", "sensor.mail_amazon_packages_delivered"),
    ("in_transit", "HA_MAIL_IN_TRANSIT", "sensor.mail_packages_in_transit"),
    ("all_delivered", "HA_MAIL_ALL_DELIVERED", "sensor.mail_packages_delivered"),
)
def _mail_eids():
    out = {}
    for key, env, default in MAIL_KEYS:
        v = (os.environ.get(env) or default).strip()
        out[key] = v if MAIL_ENTITY_RE.fullmatch(v) else default
    return out
MAIL_EID = _mail_eids()


def _resolve_mail_eids(ids):
    """Env and exact defaults win; otherwise a unique 0.6.9 mailbox-prefixed id."""
    want = {i for i in ids if isinstance(i, str) and MAIL_ENTITY_RE.fullmatch(i)}
    eids = dict(MAIL_EID)
    for key, env, default in MAIL_KEYS:
        if (os.environ.get(env) or "").strip():
            continue
        current = eids.get(key) or default
        if current in want:
            continue
        if current != default:
            continue
        suffix = default.split(".", 1)[1]
        domain = default.split(".", 1)[0]
        hits = [i for i in want if i.startswith(domain + ".") and i.endswith("_" + suffix)]
        if len(hits) == 1:
            eids[key] = hits[0]
    return eids
try: MAIL_CACHE_SECONDS = max(10, min(120, int(os.environ.get("HA_MAIL_CACHE_SECONDS", "30"))))
except ValueError: MAIL_CACHE_SECONDS = 30
MAIL_CAP = 8 << 20  # Informed Delivery GIFs can be larger than a camera still
MAIL = {"at": 0, "body": None, "img_at": 0, "img_rev": None, "img": None}  # packages JSON + GIF cache; never stores tokens
MAIL_ARCHIVE_KEEP = 30  # calendar days, America/New_York; GIF files only, never notes
MAIL_ARCHIVE_DIR = "mail-archive"
MAIL_TZ = ZoneInfo("America/New_York")
MAIL_DAY_RE = re.compile(r"20\d{2}-\d{2}-\d{2}")
ARCHIVE_LOCK = threading.Lock()

# 0.5.1 fast loop (TV split view): HA's trigger_camera snaps but re-reads the OLD thumbnail URL, so the new still only
# shows after a Blink refresh (HA polls every 300 s; blinkpy gates refreshes to 30 s). So after a wake, ask HA once for
# homeassistant.update_entity on that camera BLINK_REFRESH_AFTER s later (default 8, 0 = off), and for FRESH_FOR s after
# a wake serve snapshots from a 1 s cache, so a 1 s poller sees the new still within a second of HA having it.
try: REFRESH_AFTER = max(0.0, min(60.0, float(os.environ.get("BLINK_REFRESH_AFTER", "8"))))
except ValueError: REFRESH_AFTER = 8.0
FRESH_FOR, FRESH_CACHE, REFRESHING = 60, 1, set()
WAKE_DEDUPE, WOKE, WAKING = 5, {}, set()  # 0.5.1: no wake limit; a wake in flight or < 5 s old is shared. id -> start, guarded by CACHE_MU
SLOTS = threading.BoundedSemaphore(2)  # live viewers at once
STATE = {"ws": "off", "err": None, "lastPress": None, "lastMotion": None, "lastDriveway": None, "camera": None, "visitor": None, "motion": None, "sock": None}
WAKE = threading.Event()
CACHE, LOCKS, CACHE_MU = {}, {}, threading.Lock()  # id -> (at, jpg, ct); one trigger+fetch lock per camera


class Fail(Exception):
    def __init__(self, code): self.code = code


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *a): return None  # the token never follows a redirect


OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect)


def token():
    try:
        with open(os.path.join(DATA, "ha.token")) as f: t = f.read().strip()
    except (OSError, ValueError): return ""
    return t if TOKEN_RE.fullmatch(t) else ""


def get(path, timeout=TIMEOUT):
    """-> the open response; raises Fail(code). The token rides in the header only, never in a URL or an error."""
    req = urllib.request.Request(URL + path, headers={"Authorization": "Bearer " + token()})
    try: return OPENER.open(req, timeout=timeout)
    except urllib.error.HTTPError as e: e.close(); raise Fail(f"http-{e.code}") from None
    except (OSError, ValueError): raise Fail("net") from None


def entity(kind):
    """The configured entity id, else the first match in /api/states (kept until the token changes)."""
    want = CAMERA if kind == "camera" else VISITOR
    if want: return want if ENTITY_RE.fullmatch(want) else None
    if not STATE[kind]:
        with get("/api/states") as r: raw = r.read(4 * CAP + 1)
        try: ids = [s.get("entity_id") for s in json.loads(raw) if isinstance(s, dict)] if len(raw) <= 4 * CAP else []
        except ValueError: raise Fail("bad") from None
        STATE[kind] = next((i for i in ids if isinstance(i, str) and PICK[kind].fullmatch(i)), None)
    return STATE[kind]


def states_list():
    with get("/api/states") as r: raw = r.read(4 * CAP + 1)
    try: return [s for s in json.loads(raw) if isinstance(s, dict)] if len(raw) <= 4 * CAP else []
    except ValueError: raise Fail("bad") from None


def states_ids():
    return [s.get("entity_id") for s in states_list()]


def motion_entities(vis):
    """HA_MOTION override, else same-prefix *_motion / *_person / *_vehicle / *_pet / *_animal present in /api/states."""
    if MOTION: return [e for e in MOTION if ENTITY_RE.fullmatch(e)]
    if STATE["motion"] is not None: return STATE["motion"]
    if not vis or not vis.endswith("_visitor"): STATE["motion"] = []; return STATE["motion"]
    prefix, ids = vis[:-len("visitor")], states_ids()
    want = {prefix + k for k in MOTION_KINDS}
    STATE["motion"] = [i for i in ids if isinstance(i, str) and i in want]
    return STATE["motion"]


def camera():
    if not token(): raise Fail("not configured")
    cam = entity("camera")
    if not cam: raise Fail("no camera")
    return urllib.parse.quote(cam)


def doorbell_id():
    """Bare camera id the frame already requests for the front door, or the HA entity if known."""
    cam = CAMERA or STATE.get("camera") or ""
    if isinstance(cam, str) and cam.startswith("camera.") and CAM_ID_RE.fullmatch(cam[7:]):
        return cam[7:]
    return "front_door_fluent"


def is_doorbell_cam(cam_id):
    return isinstance(cam_id, str) and CAM_ID_RE.fullmatch(cam_id) and cam_id == doorbell_id()


def snapshot():
    """-> (jpeg bytes, content type); raises Fail(code). Restream first; HA only if that misses."""
    jpg = restream.snapshot()
    if jpg: return jpg, "image/jpeg"
    with get("/api/camera_proxy/" + camera()) as r:
        try: body, ct = r.read(CAP + 1), r.headers.get("Content-Type", "")
        except OSError: raise Fail("net") from None
    if len(body) > CAP or not ct.startswith("image/"): raise Fail("bad")
    return body, ct


def stream():
    """-> the open MJPEG response (the caller closes it); raises Fail(code)."""
    r = get("/api/camera_proxy_stream/" + camera(), timeout=15)
    if not r.headers.get("Content-Type", "").startswith("multipart/x-mixed-replace"): r.close(); raise Fail("bad")
    return r


def status():  # no secrets: only whether the token is there
    mail = (MAIL["body"] or {}).get("ready")
    return {"token": "set" if token() else "not set", "url": URL, "camera": CAMERA or STATE["camera"], "visitor": VISITOR or STATE["visitor"],
            "motion": MOTION or STATE["motion"], "cooldown": COOLDOWN, "ws": STATE["ws"], "err": STATE["err"],
            "lastPress": STATE["lastPress"], "lastMotion": STATE["lastMotion"],
            "driveway": DRIVEWAY if ENTITY_RE.fullmatch(DRIVEWAY) else None, "lastDriveway": STATE["lastDriveway"],
            "mail": "ready" if mail else "not ready"}


def reset():
    """Setup saved or cleared the token: forget the picked entities and reconnect now."""
    STATE.update(camera=None, visitor=None, motion=None); CACHE.clear(); _mail_clear(); WAKE.set()
    s = STATE["sock"]
    if s:
        try: s.shutdown(socket.SHUT_RDWR)
        except OSError: pass


def press():
    STATE["lastPress"] = int(time.time())
    live.EVENTS.add("door", "ring", "Someone is at the door", src="ha")


def motion():
    now = int(time.time())
    if STATE["lastMotion"] is not None and now - STATE["lastMotion"] < COOLDOWN: return
    if STATE["lastPress"] is not None and now - STATE["lastPress"] < COOLDOWN: return
    STATE["lastMotion"] = now
    live.EVENTS.add("door", "motion", "Motion at the front door", src="ha", ttl=45)


def driveway():
    """0.5.1: Driveway Blink motion pops that camera on the frame, unless the door (ring or door motion) is recent: the door wins."""
    now = int(time.time())
    for k in ("lastDriveway", "lastPress", "lastMotion"):
        if STATE[k] is not None and now - STATE[k] < COOLDOWN: return
    STATE["lastDriveway"] = now
    cam = DRIVEWAY_CAM if CAM_ID_RE.fullmatch(DRIVEWAY_CAM) else "driveway"
    live.EVENTS.add("camera", "driveway_motion", "Motion in the driveway", src="ha", ttl=45, cam=cam,
                    snapshot=f"/camera/{cam}/snapshot.jpg?t={now}")



def post(path, body, timeout=TIMEOUT):
    """POST JSON to HA; raises Fail(code). Token in header only."""
    req = urllib.request.Request(URL + path, data=json.dumps(body).encode(), method="POST",
                                 headers={"Authorization": "Bearer " + token(), "Content-Type": "application/json"})
    try:
        with OPENER.open(req, timeout=timeout) as r: r.read(CAP + 1)
    except urllib.error.HTTPError as e: e.close(); raise Fail(f"http-{e.code}") from None
    except (OSError, ValueError): raise Fail("net") from None


def _blink_match(state):
    """True when this camera state is a Blink cam (brand/attribution) or listed in HA_BLINK."""
    eid = state.get("entity_id") if isinstance(state.get("entity_id"), str) else ""
    if not eid.startswith("camera.") or not CAM_ID_RE.fullmatch(eid[7:]): return False
    if BLINK:
        return eid in BLINK or eid[7:] in BLINK
    attrs = state.get("attributes") if isinstance(state.get("attributes"), dict) else {}
    brand, attr = str(attrs.get("brand") or ""), str(attrs.get("attribution") or "")
    return "blink" in brand.lower() or "blink" in attr.lower() or "immedia-semi" in attr.lower()


def cameras():
    """-> [{id, name, kind, live}]: doorbell first (live), then Blink cams (still). Raises Fail."""
    if not token(): raise Fail("not configured")
    states, out, seen = states_list(), [], set()
    by_id = {s.get("entity_id"): s for s in states if isinstance(s.get("entity_id"), str)}
    door = entity("camera")
    if door and door.startswith("camera.") and CAM_ID_RE.fullmatch(door[7:]):
        attrs = (by_id.get(door) or {}).get("attributes") if isinstance((by_id.get(door) or {}).get("attributes"), dict) else {}
        name = attrs.get("friendly_name") if isinstance(attrs.get("friendly_name"), str) and attrs.get("friendly_name") else door[7:]
        out.append({"id": door[7:], "name": name[:60], "kind": "doorbell", "live": True}); seen.add(door)
    for s in states:
        if not _blink_match(s) or s.get("entity_id") in seen: continue
        eid, attrs = s["entity_id"], s.get("attributes") if isinstance(s.get("attributes"), dict) else {}
        name = attrs.get("friendly_name") if isinstance(attrs.get("friendly_name"), str) and attrs.get("friendly_name") else eid[7:]
        out.append({"id": eid[7:], "name": name[:60], "kind": "blink", "live": False, "wake": True}); seen.add(eid)  # 0.5.1: wired too
    return out


def trigger_blink(entity_id):
    """Ask HA for a fresh Blink still: blink.trigger_camera, else button.*_(take_snapshot|snap|snapshot)."""
    try: post("/api/services/blink/trigger_camera", {"entity_id": entity_id}); return True
    except Fail: pass
    sid = entity_id[7:]
    for btn in (f"button.{sid}_take_snapshot", f"button.{sid}_snap", f"button.{sid}_snapshot"):
        try: post("/api/services/button/press", {"entity_id": btn}); return True
        except Fail: continue
    return False


def _ttl(cam_id):  # call with CACHE_MU held
    return FRESH_CACHE if time.time() - WOKE.get(cam_id, 0) < FRESH_FOR else CAM_CACHE


def refresh_later(cam_id, delay):
    """One pending homeassistant.update_entity per camera, best effort; then the next snapshot goes to HA."""
    with CACHE_MU:
        if cam_id in REFRESHING: return False
        REFRESHING.add(cam_id)
    def run():
        try:
            time.sleep(delay)
            try: post("/api/services/homeassistant/update_entity", {"entity_id": "camera." + cam_id})
            except Fail: pass
            with CACHE_MU: CACHE.pop(cam_id, None)
        finally:
            with CACHE_MU: REFRESHING.discard(cam_id)
    threading.Thread(target=run, daemon=True).start()
    return True


def camera_snapshot(cam_id):
    """-> (jpeg, ct) for an id from cameras(); raises Fail('not found') or another short code.

    The doorbell still comes from Doorbell Restream when it is up, even if HA is down or unset.
    """
    if not isinstance(cam_id, str) or not CAM_ID_RE.fullmatch(cam_id): raise Fail("not found")
    if is_doorbell_cam(cam_id):
        jpg = restream.snapshot()
        if jpg: return jpg, "image/jpeg"
        if not token(): raise Fail("not configured")
    elif not token():
        raise Fail("not configured")
    with CACHE_MU:
        hit = CACHE.get(cam_id)
        if hit and time.time() - hit[0] < _ttl(cam_id): return hit[1], hit[2]
        lock = LOCKS.setdefault(cam_id, threading.Lock())
    with lock:
        with CACHE_MU:
            hit = CACHE.get(cam_id)
            if hit and time.time() - hit[0] < _ttl(cam_id): return hit[1], hit[2]
        known = {c["id"]: c for c in cameras()}
        if cam_id not in known: raise Fail("not found")
        eid, kind = "camera." + cam_id, known[cam_id]["kind"]
        if kind == "blink" and (eid in WIRED or cam_id in WIRED): trigger_blink(eid)  # wired only; failure: still try the cached proxy image below
        try:
            with get("/api/camera_proxy/" + urllib.parse.quote(eid, safe=".")) as r:
                try: body, ct = r.read(CAP + 1), r.headers.get("Content-Type", "")
                except OSError: raise Fail("net") from None
        except Fail:
            with CACHE_MU:
                if cam_id in CACHE: return CACHE[cam_id][1], CACHE[cam_id][2]
            raise
        if len(body) > CAP or not ct.startswith("image/"): raise Fail("bad")
        with CACHE_MU: CACHE[cam_id] = (time.time(), body, ct)
        return body, ct


def wake(cam_id):
    """A tap (or a camera view opening) on a battery Blink: blink.trigger_camera, as often as asked (0.5.1). A wake for the
    same camera already in flight or started < WAKE_DEDUPE s ago is shared instead of asking HA again.
    -> True if this call asked HA, False if it joined one. Raises Fail."""
    if not token(): raise Fail("not configured")
    if not isinstance(cam_id, str) or not CAM_ID_RE.fullmatch(cam_id): raise Fail("not found")
    c = {c["id"]: c for c in cameras()}.get(cam_id)
    if not c or c.get("kind") != "blink": raise Fail("not found")  # the [REDACTED] and wired cams have nothing to wake
    with CACHE_MU:
        if cam_id in WAKING or time.time() - WOKE.get(cam_id, 0) < WAKE_DEDUPE: return False
        WAKING.add(cam_id); WOKE[cam_id] = time.time(); CACHE.pop(cam_id, None)  # the next snapshot goes to HA for the fresh thumbnail
    ok = False
    try: ok = trigger_blink("camera." + cam_id)
    finally:
        with CACHE_MU:
            WAKING.discard(cam_id)
            if not ok: WOKE.pop(cam_id, None)  # a failed ask can be retried at once
    if not ok: raise Fail("ha")
    if REFRESH_AFTER: refresh_later(cam_id, REFRESH_AFTER)
    return True


# ---------- minimal websocket client (RFC 6455, text frames, client-masked) ----------
class WS:
    def __init__(self):
        u = urllib.parse.urlsplit(URL)  # shortcut: ws:// only (HA on the LAN or loopback), no TLS
        if u.scheme != "http": raise Fail("url")
        self.s, self.buf, self.pinged = socket.create_connection((u.hostname, u.port or 80), timeout=TIMEOUT), b"", False
        try: self.handshake(u)
        except BaseException: self.s.close(); raise

    def handshake(self, u):
        self.s.sendall((f"GET /api/websocket HTTP/1.1\r\nHost: {u.netloc}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
                        f"Sec-WebSocket-Key: {base64.b64encode(os.urandom(16)).decode()}\r\nSec-WebSocket-Version: 13\r\n\r\n").encode())
        while b"\r\n\r\n" not in self.buf:
            if len(self.buf) > 16384: raise Fail("handshake")
            self.more()
        head, self.buf = self.buf.split(b"\r\n\r\n", 1)
        if head.split(b" ", 2)[1:2] != [b"101"]: raise Fail("handshake")
        self.s.settimeout(PING)

    def more(self):
        b = self.s.recv(65536)
        if not b: raise Fail("closed")
        self.buf += b

    def read(self, n):
        while len(self.buf) < n: self.more()
        out, self.buf = self.buf[:n], self.buf[n:]; return out

    def send(self, obj, op=1):
        data = obj if isinstance(obj, bytes) else json.dumps(obj).encode()
        n, mask = len(data), os.urandom(4)
        hdr = bytes([0x80 | op]) + (bytes([0x80 | n]) if n < 126 else bytes([0xFE]) + n.to_bytes(2, "big"))  # ours are < 64 KB
        self.s.sendall(hdr + mask + bytes(b ^ mask[i % 4] for i, b in enumerate(data)))

    def msg(self):
        """-> the next JSON message. Answers pings; pings HA after PING s of silence and gives up after 2 x PING."""
        data = b""
        while True:
            if not self.buf and not select.select([self.s], [], [], PING)[0]:
                if self.pinged: raise Fail("timeout")
                self.pinged = True; self.send({"id": 2, "type": "ping"}); continue
            self.pinged = False
            h = self.read(2); op, n = h[0] & 0x0F, h[1] & 0x7F
            if n >= 126: n = int.from_bytes(self.read(2 if n == 126 else 8), "big")
            if n > 4 * CAP: raise Fail("big")
            if h[1] & 0x80: self.read(4)  # servers don't mask; skip one if it does
            part = self.read(n)
            if op == 8: raise Fail("closed")
            if op == 9: self.send(part, 0xA); continue
            if op in (0, 1): data += part
            if op in (0, 1) and h[0] & 0x80:
                try: return json.loads(data)
                except ValueError: raise Fail("bad") from None


def watch_once(ok):
    """One connection: auth, subscribe, watch visitor + motion sensors until it drops. ok() runs once authenticated."""
    tok, vis = token(), entity("visitor")
    if not vis: raise Fail("no visitor")
    motions = set(motion_entities(vis))
    ws = WS(); STATE["sock"] = ws.s
    try:
        if ws.msg().get("type") != "auth_required": raise Fail("bad")
        ws.send({"type": "auth", "access_token": tok})
        if ws.msg().get("type") != "auth_ok": raise Fail("auth")
        ws.send({"id": 1, "type": "subscribe_events", "event_type": "state_changed"})
        ok()
        while True:
            m = ws.msg()
            if m.get("type") == "result" and m.get("id") == 1 and not m.get("success"): raise Fail("subscribe")
            d = (m.get("event") or {}).get("data") if m.get("type") == "event" else None
            if not isinstance(d, dict): continue
            if ((d.get("new_state") or {}).get("state"), (d.get("old_state") or {}).get("state")) != ("on", "off"): continue
            eid = d.get("entity_id")
            if eid == vis: press()  # off -> on only: unavailable -> on (an HA or camera restart) is not a ring
            elif eid in motions: motion()
            elif eid == DRIVEWAY and ENTITY_RE.fullmatch(DRIVEWAY): driveway()
    finally:
        STATE["sock"] = None
        try: ws.s.close()
        except OSError: pass


def watcher():
    """Thread: reconnects with backoff (5 s doubling to 5 min; reset once authenticated). Logs short codes only."""
    wait = 0
    while True:
        WAKE.clear()
        if not token(): STATE.update(ws="off", err=None); WAKE.wait(60); continue
        def ok():
            nonlocal wait
            wait = 0; STATE.update(ws="connected", err=None); print("ha: connected", flush=True)
        try: watch_once(ok)
        except Fail as e: code = e.code
        except (OSError, ValueError, AttributeError, TypeError): code = "net"
        if WAKE.is_set(): wait = 0; continue  # new token: try it now
        wait = min(BACKOFF_MAX, wait * 2 or BACKOFF)
        if STATE["err"] != code: print(f"ha: {code}, retrying in {wait} s", flush=True)
        STATE.update(ws="retrying", err=code); WAKE.wait(wait)


def _mail_clear():
    MAIL.update(at=0, body=None, img_at=0, img_rev=None, img=None, eids=None)


def _mail_empty(now, ready=False):
    return {"v": 1, "ok": True, "ready": ready, "t": now,
            "mail": {"count": 0, "image": False},
            "usps": {"delivering": 0, "delivered": 0, "packages": 0, "exception": 0},
            "ups": {"delivering": 0, "delivered": 0},
            "fedex": {"delivering": 0, "delivered": 0},
            "amazon": {"packages": 0, "delivered": 0, "orders": []},
            "on_the_way": [],
            "totals": {"in_transit": 0, "delivered": 0}}


def _state(eid):
    """One HA state dict, or None if missing / refused / bad. Never raises; never logs the body."""
    if not MAIL_ENTITY_RE.fullmatch(eid): return None
    try:
        with get("/api/states/" + urllib.parse.quote(eid, safe=".")) as r:
            raw = r.read(CAP + 1)
    except Fail:
        return None
    if len(raw) > CAP: return None
    try: s = json.loads(raw)
    except ValueError: return None
    return s if isinstance(s, dict) and s.get("entity_id") == eid else None


def _usable(s):
    if not isinstance(s, dict): return False
    return s.get("state") not in (None, "", "unknown", "unavailable", "none")


def _count(s):
    if not _usable(s): return 0
    try: n = int(float(s.get("state")))
    except (TypeError, ValueError): return 0
    return max(0, min(n, 9999))


def _attrs(s):
    a = s.get("attributes") if isinstance(s, dict) else None
    return a if isinstance(a, dict) else {}


def _codes(val, pat):
    if isinstance(val, str): val = [val]
    if not isinstance(val, list): return []
    out = []
    for x in val:
        if isinstance(x, str) and pat.fullmatch(x) and x not in out and len(out) < 20: out.append(x)
    return out


def _last4(codes):
    """Last four characters of each tracking code, never the full number."""
    out = []
    for x in codes:
        if not isinstance(x, str):
            continue
        t = x[-4:] if len(x) >= 4 else x
        if t and t not in out and len(out) < 20:
            out.append(t)
    return out


def _way_cards(carrier, status, last4s, count):
    cards, seen = [], list(last4s or [])
    for t in seen:
        card = {"id": f"{carrier.lower()}-{status}-{t}", "carrier": carrier, "status": status, "tracking": t}
        cards.append(card)
    n = max(0, int(count or 0) - len(cards))
    for i in range(n):
        cards.append({"id": f"{carrier.lower()}-{status}-{i}", "carrier": carrier, "status": status})
    return cards


_TRACK = re.compile(r"[A-Za-z0-9]{4,40}")
_ORDER = re.compile(r"[A-Za-z0-9-]{4,40}")


def _rev(count, updated, image_name):
    raw = f"{count}|{updated or ''}|{image_name or ''}"
    return hashlib.sha256(raw.encode()).hexdigest()[:7]


def packages():
    """Small mail/packages JSON for the frame. Always ok: True; ready is False until a USPS sensor exists.
    Tracking numbers are last 4 digits only. Never includes HA URLs, tokens, file paths or signed image links."""
    now = int(time.time())
    hit = MAIL["body"]
    if hit and now - MAIL["at"] < MAIL_CACHE_SECONDS: return hit
    if not token():
        body = _mail_empty(now, False); MAIL.update(at=now, body=body); return body
    try:
        listed = states_list()
    except Fail:
        body = _mail_empty(now, False); MAIL.update(at=now, body=body); return body
    by_id = {s["entity_id"]: s for s in listed if isinstance(s.get("entity_id"), str)}
    eids = _resolve_mail_eids(by_id)
    MAIL["eids"] = eids
    core = ("usps_mail", "usps_delivering", "usps_delivered")
    states = {k: by_id.get(eids[k]) for k in (
        "usps_mail", "usps_delivering", "usps_delivered", "usps_packages", "usps_exception", "usps_camera",
        "updated", "ups_delivering", "ups_delivered", "fedex_delivering", "fedex_delivered",
        "amazon_packages", "amazon_delivered", "in_transit", "all_delivered")}
    ready = any(_usable(states[k]) for k in core)
    body = _mail_empty(now, ready)
    if not ready:
        MAIL.update(at=now, body=body); return body
    mail_n = _count(states["usps_mail"])
    cam_ok = _usable(states["usps_camera"])
    image_name = _attrs(states["usps_mail"]).get("image")
    if not isinstance(image_name, str) or not re.fullmatch(r"[A-Za-z0-9._-]{1,80}", image_name): image_name = ""
    updated = states["updated"].get("state") if _usable(states["updated"]) else None
    if not isinstance(updated, str) or len(updated) > 64: updated = None
    body["mail"] = {"count": mail_n, "image": bool(mail_n and cam_ok), "rev": _rev(mail_n, updated, image_name)}
    if updated: body["updated"] = updated
    usps = body["usps"]
    usps["delivering"] = _count(states["usps_delivering"])
    usps["delivered"] = _count(states["usps_delivered"])
    usps["packages"] = _count(states["usps_packages"]) if _usable(states["usps_packages"]) else usps["delivering"] + usps["delivered"]
    usps["exception"] = _count(states["usps_exception"])
    delivering_tr = _codes(_attrs(states["usps_delivering"]).get("tracking_#"), _TRACK)
    delivered_tr = [x for x in _codes(_attrs(states["usps_delivered"]).get("tracking_#"), _TRACK) if x not in delivering_tr]
    last4 = _last4(delivering_tr + delivered_tr)
    if last4: usps["tracking"] = last4
    body["on_the_way"] = _way_cards("USPS", "on_the_way", _last4(delivering_tr), usps["delivering"])
    body["ups"]["delivering"] = _count(states["ups_delivering"])
    body["ups"]["delivered"] = _count(states["ups_delivered"])
    body["fedex"]["delivering"] = _count(states["fedex_delivering"])
    body["fedex"]["delivered"] = _count(states["fedex_delivered"])
    body["amazon"]["packages"] = _count(states["amazon_packages"])
    body["amazon"]["delivered"] = _count(states["amazon_delivered"])
    orders = _codes(_attrs(states["amazon_packages"]).get("order"), _ORDER)
    if orders: body["amazon"]["orders"] = orders
    body["totals"]["in_transit"] = _count(states["in_transit"]) if _usable(states["in_transit"]) else (
        usps["delivering"] + body["ups"]["delivering"] + body["fedex"]["delivering"] + body["amazon"]["packages"])
    body["totals"]["delivered"] = _count(states["all_delivered"]) if _usable(states["all_delivered"]) else (
        usps["delivered"] + body["ups"]["delivered"] + body["fedex"]["delivered"] + body["amazon"]["delivered"])
    MAIL.update(at=now, body=body)
    _archive_from_body(body)
    return body


def _image_type(raw, claimed=""):
    """Content-Type from magic bytes. HA camera_proxy often labels an Informed Delivery GIF as image/jpeg."""
    if not isinstance(raw, (bytes, bytearray)): return None
    if raw.startswith(b"GIF87a") or raw.startswith(b"GIF89a"): return "image/gif"
    if raw.startswith(b"\x89PNG\r\n\x1a\n"): return "image/png"
    if len(raw) >= 3 and raw[0] == 0xFF and raw[1] == 0xD8 and raw[2] == 0xFF: return "image/jpeg"
    if len(raw) >= 12 and raw.startswith(b"RIFF") and raw[8:12] == b"WEBP": return "image/webp"
    if isinstance(claimed, str):
        ct = claimed.split(";", 1)[0].strip().lower()
        if ct.startswith("image/"): return ct
    return None


def mail_gif():
    """-> (bytes, content_type) for today's Informed Delivery GIF, or None if there isn't one to show."""
    body = packages()
    if not body.get("ready") or not body.get("mail", {}).get("image"): return None
    rev, now = body["mail"].get("rev") or "", int(time.time())
    hit = MAIL["img"]
    if hit and MAIL["img_rev"] == rev and now - MAIL["img_at"] < MAIL_CACHE_SECONDS:
        raw, ct = hit
        typ = _image_type(raw, ct)
        got = (raw, typ) if typ else None
    else:
        got = _fetch_mail_image()
        if got:
            MAIL.update(img_at=now, img_rev=rev, img=got)
    if got:
        _archive_from_body(body, raw=got[0], typ=got[1])
    return got


def mail_today(now=None):
    """Civil date in America/New_York."""
    t = time.time() if now is None else now
    return datetime.datetime.fromtimestamp(t, datetime.timezone.utc).astimezone(MAIL_TZ).strftime("%Y-%m-%d")


def mail_day_ok(day):
    if not isinstance(day, str) or not MAIL_DAY_RE.fullmatch(day):
        return False
    try:
        datetime.date.fromisoformat(day)
        return True
    except ValueError:
        return False


def _archive_root():
    root = os.path.join(DATA, MAIL_ARCHIVE_DIR)
    if os.path.islink(root):
        return None
    return root


def _archive_index_path():
    root = _archive_root()
    return None if not root else os.path.join(root, "index.json")


def _archive_gif_path(day):
    root = _archive_root()
    if not root or not mail_day_ok(day):
        return None
    return os.path.join(root, day + ".gif")


def _atomic_bytes(path, data, mode=0o644):
    if os.path.islink(path):
        return
    d = os.path.dirname(path)
    os.makedirs(d, exist_ok=True)
    if os.path.islink(d):
        return
    tmp = path + ".tmp"
    if os.path.islink(tmp):
        return
    raw = data if isinstance(data, (bytes, bytearray)) else data.encode()
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, mode)
    try:
        os.write(fd, raw)
        os.fsync(fd)
    finally:
        os.close(fd)
    os.chmod(tmp, mode)
    os.replace(tmp, path)


def _load_index():
    path = _archive_index_path()
    if not path or not os.path.isfile(path) or os.path.islink(path):
        return []
    try:
        with open(path, "r") as f:
            obj = json.load(f)
    except (OSError, ValueError):
        return []
    days = obj.get("days") if isinstance(obj, dict) else None
    if not isinstance(days, list):
        return []
    out, seen = [], set()
    for row in days:
        if not isinstance(row, dict):
            continue
        day = row.get("date")
        if not mail_day_ok(day) or day in seen:
            continue
        seen.add(day)
        count = row.get("count")
        try:
            n = int(count)
        except (TypeError, ValueError):
            n = 0
        rec = {"date": day, "count": max(0, min(n, 9999)), "image": bool(row.get("image"))}
        rev = row.get("rev")
        if isinstance(rev, str) and re.fullmatch(r"[0-9a-f]{1,16}", rev):
            rec["rev"] = rev
        out.append(rec)
    return out


def _cutoff_day(today):
    d = datetime.date.fromisoformat(today) - datetime.timedelta(days=MAIL_ARCHIVE_KEEP - 1)
    return d.isoformat()


def _prune_archive(today, days):
    """Drop GIF files (and index rows) older than the last 30 days. Never touches notes."""
    cutoff = _cutoff_day(today)
    kept = [r for r in days if r["date"] >= cutoff]
    root = _archive_root()
    if not root or not os.path.isdir(root) or os.path.islink(root):
        return kept
    try:
        names = os.listdir(root)
    except OSError:
        return kept
    keep_names = {r["date"] + ".gif" for r in kept}
    for name in names:
        if name == "index.json" or name.endswith(".tmp"):
            continue
        path = os.path.join(root, name)
        if os.path.islink(path) or not os.path.isfile(path):
            continue
        day = name[:-4] if name.endswith(".gif") else ""
        if not mail_day_ok(day) or name in keep_names:
            continue
        if day < cutoff or name not in keep_names:
            try:
                os.remove(path)
            except OSError:
                pass
    return kept


def _write_index(days):
    path = _archive_index_path()
    if not path:
        return
    days = sorted(days, key=lambda r: r["date"], reverse=True)
    _atomic_bytes(path, json.dumps({"v": 1, "days": days}, separators=(",", ":")))


def _fetch_mail_image():
    cam = (MAIL.get("eids") or _resolve_mail_eids([]))["usps_camera"]
    if not MAIL_ENTITY_RE.fullmatch(cam):
        return None
    try:
        with get("/api/camera_proxy/" + urllib.parse.quote(cam, safe=".")) as r:
            raw, claimed = r.read(MAIL_CAP + 1), r.headers.get("Content-Type", "")
    except Fail:
        return None
    typ = _image_type(raw, claimed)
    if len(raw) > MAIL_CAP or not typ:
        return None
    return (raw, typ)


def _archive_from_body(body, raw=None, typ=None):
    """Record today's count (and GIF, when we have one) into the private 30-day archive."""
    if not body or not body.get("ready"):
        return
    mail = body.get("mail") if isinstance(body.get("mail"), dict) else {}
    day = mail_today()
    count = mail.get("count") or 0
    try:
        count = max(0, min(int(count), 9999))
    except (TypeError, ValueError):
        count = 0
    image = bool(mail.get("image"))
    rev = mail.get("rev") if isinstance(mail.get("rev"), str) else ""
    try:
        _archive_put(day, count, image, rev, raw=raw, typ=typ, fetch=raw is None and image)
    except OSError:
        pass


def _archive_put(day, count, image, rev, raw=None, typ=None, fetch=False):
    if not mail_day_ok(day):
        return
    with ARCHIVE_LOCK:
        if raw is None and fetch:
            need = True
            existing = [r for r in _load_index() if r["date"] == day]
            path = _archive_gif_path(day)
            if existing and existing[0].get("rev") == rev and existing[0].get("image") and path and os.path.isfile(path) and not os.path.islink(path):
                need = False
            if need:
                got = _fetch_mail_image()
                if got:
                    raw, typ = got
                    MAIL.update(img_at=int(time.time()), img_rev=rev or MAIL.get("img_rev"), img=got)
        if raw is not None:
            typ = _image_type(raw, typ or "")
            path = _archive_gif_path(day)
            if path and typ:
                _atomic_bytes(path, raw)
                image = True
            else:
                image = False
        days = [r for r in _load_index() if r["date"] != day]
        rec = {"date": day, "count": count, "image": bool(image and _archive_gif_path(day) and os.path.isfile(_archive_gif_path(day)) and not os.path.islink(_archive_gif_path(day)))}
        if isinstance(rev, str) and re.fullmatch(r"[0-9a-f]{1,16}", rev):
            rec["rev"] = rev
        days.append(rec)
        days = _prune_archive(mail_today(), days)
        _write_index(days)


def archive_mail():
    """Hourly / on-demand: record today's count and scan if Home Assistant has them. Going forward only."""
    try:
        body = packages()
    except Exception:
        return
    _archive_from_body(body)


def mail_days():
    """Keyed JSON: last 30 days of archived mail (date, count, image). Never includes paths or tokens."""
    today = mail_today()
    days = _prune_archive(today, _load_index())
    # include today's live count even if the write has not landed yet
    body = MAIL.get("body")
    if body and body.get("ready"):
        mail = body.get("mail") if isinstance(body.get("mail"), dict) else {}
        count = mail.get("count") or 0
        try:
            count = max(0, min(int(count), 9999))
        except (TypeError, ValueError):
            count = 0
        image = bool(mail.get("image") or any(r["date"] == today and r.get("image") for r in days))
        if any(r["date"] == today for r in days):
            for r in days:
                if r["date"] == today:
                    r["count"] = count
                    r["image"] = bool(r.get("image") or image)
        else:
            days.append({"date": today, "count": count, "image": image})
    days = [r for r in days if r["date"] >= _cutoff_day(today)]
    days.sort(key=lambda r: r["date"], reverse=True)
    out = []
    for r in days:
        row = {"date": r["date"], "count": r["count"], "image": bool(r.get("image"))}
        out.append(row)
    return {"v": 1, "ok": True, "today": today, "days": out}


def mail_day_gif(day):
    """-> (bytes, content_type) for an archived day, or None."""
    if not mail_day_ok(day):
        return None
    today = mail_today()
    if day < _cutoff_day(today):
        return None
    path = _archive_gif_path(day)
    if not path or os.path.islink(path) or not os.path.isfile(path):
        return None
    try:
        with open(path, "rb") as f:
            raw = f.read(MAIL_CAP + 1)
    except OSError:
        return None
    typ = _image_type(raw, "image/gif")
    if len(raw) > MAIL_CAP or not typ:
        return None
    return (raw, typ)
