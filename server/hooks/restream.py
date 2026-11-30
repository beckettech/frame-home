"""0.5.13: sharper doorbell MJPEG from Doorbell Restream (go2rtc on this Umbrel).

One ffmpeg process per profile (default and hd) is shared by every /doorbell/live
viewer of that profile and is stopped after IDLE seconds with no viewers. The TV
restream login is read at start from the read-only tv-login bind (two lines, user
then pass). It is never put on the ffmpeg command line, into a log, or sent to
the frame. /doorbell/live can start on the Home Assistant fluent stream and
switch the same MJPEG to restream JPEGs once a frame arrives, so the frame is
not left blank. join() starts the encoder without waiting; attach() still waits
FIRST_WAIT for tests and restream-only callers. Never points ffmpeg at the
doorbell (192.168.0.30, was 192.168.0.190) itself.

Default is about 1280x960 at q 2, 8 fps. ?hd=1 is about 1920x1440 at q 3, 5 fps
(the frame asks for this when the user zooms). The scale filter never upscales:
if the restream source is smaller (the go2rtc default is the sub stream), output
stays native. probesize stays large enough for a 2560x1920 keyframe in case the
live go2rtc config was pointed at main.

0.5.11: snapshot() returns one JPEG from the same restream for /doorbell/snapshot.jpg
and the doorbell entry in /camera/<id>/snapshot.jpg. go2rtc's HTTP frame API stays
inside its container on 127.0.0.1:1984 and is not published, so Frame Home (host
network) cannot use it unless DOORBELL_SNAP_API is set to a reachable loopback or
private http base. The default path is one ffmpeg frame from 127.0.0.1:8554, or a
recent live JPEG if the shared encoder is already running. Same host/port block.
"""
import ipaddress, os, queue, re, select, stat, subprocess, threading, time
import urllib.error, urllib.parse, urllib.request
from urllib.parse import quote

LOGIN = os.environ.get("TV_LOGIN_FILE", "/run/tv-login/tv-rtsp.login")
HOST = os.environ.get("DOORBELL_RTSP_HOST", "127.0.0.1")  # this Umbrel; Frame Home uses the host network
try: PORT = int(os.environ.get("DOORBELL_RTSP_PORT", "8554"))
except ValueError: PORT = 8554
PATH = os.environ.get("DOORBELL_RTSP_PATH", "doorbell").lstrip("/")
IDLE = 10          # seconds after the last viewer leaves before ffmpeg is stopped
FIRST_WAIT = 3     # attach() still waits this long; the live handler no longer blocks on it
WARM = 10          # seconds to wait for a first restream frame when HA is not available
# Default target (1x on the 1024x600 frame). HD is ?hd=1 (zoom). Actual filter is vf() (never upscales).
PROFILES = {
    "default": {"w": 1280, "h": 960, "fps": "8", "q": "2"},
    "hd": {"w": 1920, "h": 1440, "fps": "5", "q": "3"},
}
SCALE, FPS, Q = "1280:960", "8", "2"
# concat option lines apply these to the inner RTSP, not the concat demuxer.
# probesize is large enough for a 2560x1920 keyframe; 64 KiB was too small on the real feed.
INNER = (
    ("fflags", "nobuffer"),
    ("analyzeduration", "1000000"),
    ("probesize", "1048576"),
    ("rtsp_transport", "tcp"),
)
CAMERA_HOSTS = ("192.168.0.30", "192.168.0.190")  # the doorbell's current and old IPs
CAMERA_HOST, CAMERA_PORT = CAMERA_HOSTS[0], 554  # the doorbell's own RTSP: never open a second connection
SAFE = re.compile(r"^[A-Za-z0-9._~\-]{1,64}$")
PATH_RE = re.compile(r"^[A-Za-z0-9_\-]{1,40}$")
CONTENT_TYPE = "multipart/x-mixed-replace;boundary=frame"
# tests may set INPUT to extra ffmpeg input args (e.g. lavfi testsrc) to skip RTSP; production leaves it None
INPUT = None
# Optional go2rtc API base, e.g. http://127.0.0.1:1984. Empty: do not probe (1984 is not published).
SNAP_API = os.environ.get("DOORBELL_SNAP_API", "").strip().rstrip("/")
SNAP_WAIT = 8          # seconds for one ffmpeg still
SNAP_TTL = 5           # reuse a just-grabbed still
SNAP_LIVE = 2          # reuse a live JPEG this fresh, without starting ffmpeg again
SEED_TTL = 60          # a recent still is fine as the first live MJPEG part (never starts ffmpeg)
SNAP_API_WAIT = 0.4    # only used when SNAP_API is set

_MU = threading.Lock()
_STDIN_DEVNULL = subprocess.DEVNULL
_SNAP_MU = threading.Lock()
_SNAP = {}  # profile -> (monotonic, jpeg)


class Enc:
    """One shared ffmpeg for a live profile. All mutable fields are under _MU."""

    def __init__(self, name):
        self.name = name
        self.proc = None
        self.concat = None
        self.viewers = set()
        self.timer = None
        self.first = threading.Event()
        self.reader = None
        self.last_jpg = None
        self.last_at = 0.0

    def spec(self):
        return PROFILES[self.name]


_ENC = {name: Enc(name) for name in PROFILES}


def profile(name=None):
    """-> 'hd' or 'default'. Accepts 'hd', True, or the ?hd= query value '1'."""
    if name in (True, "hd", "1"): return "hd"
    return "default"


def enc(name=None):
    return _ENC[profile(name)]


def vf(name=None):
    """scale filter for a profile: downscale to the target, never upscale."""
    s = enc(name).spec()
    return "scale=w='min(%d,iw)':h='min(%d,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2" % (s["w"], s["h"])


def log(msg):
    print(f"restream: {msg}", flush=True)  # short codes only: never a user, password, URL or file body


def ffmpeg_bin():
    p = (os.environ.get("FFMPEG") or "").strip()
    if p: return p
    try:
        import imageio_ffmpeg
        return imageio_ffmpeg.get_ffmpeg_exe()
    except Exception:
        return "ffmpeg"


def host_ok(host):
    """Loopback or private IP only, and never the doorbell itself. No hostnames."""
    if not host or host in CAMERA_HOSTS: return False
    try: ip = ipaddress.ip_address(host)
    except ValueError: return False
    return ip.is_loopback or ip.is_private


def port_ok(port):
    return isinstance(port, int) and 1 <= port <= 65535 and port != CAMERA_PORT


def rtsp_url(user, password, host=None, port=None, path=None):
    """-> rtsp URL, or None if the target is refused. The return value is a secret (it embeds the login)."""
    host = HOST if host is None else host
    port = PORT if port is None else port
    path = PATH if path is None else path.lstrip("/")
    if not (SAFE.fullmatch(user or "") and SAFE.fullmatch(password or "")): return None
    if user.startswith("-") or password.startswith("-"): return None
    if not 1 <= len(user) <= 32 or not 8 <= len(password) <= 64: return None
    if not host_ok(host) or not port_ok(port) or not PATH_RE.fullmatch(path): return None
    return "rtsp://%s:%s@%s:%d/%s" % (quote(user, safe=""), quote(password, safe=""), host, port, path)


def read_login(path=None):
    """-> (user, pass) from the two-line 0600 file, or None. Never logs the values."""
    path = LOGIN if path is None else path
    try: st = os.lstat(path)
    except OSError: return None
    if stat.S_ISLNK(st.st_mode) or not stat.S_ISREG(st.st_mode): return None
    try:
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW)
        try: raw = os.read(fd, 256)
        finally: os.close(fd)
    except OSError: return None
    try: text = raw.decode("ascii")
    except UnicodeDecodeError: return None
    lines = [ln.strip() for ln in text.splitlines() if ln.strip()]
    if len(lines) != 2: return None
    user, pw = lines
    if not SAFE.fullmatch(user) or not SAFE.fullmatch(pw): return None
    if user.startswith("-") or pw.startswith("-"): return None
    if not 1 <= len(user) <= 32 or not 8 <= len(pw) <= 64: return None
    return user, pw


def _ffconcat(url):
    """0600 tmpfs file. The URL (with login) lives only here, never in argv."""
    path = os.path.join("/tmp", "fh-restream-%d-%d.ffconcat" % (os.getpid(), time.time_ns()))
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    try:
        body = "ffconcat version 1.0\nfile '%s'\n" % url
        for k, v in INNER:
            body += "option %s %s\n" % (k, v)
        os.write(fd, body.encode("ascii"))
    finally:
        os.close(fd)
    return path


def argv(concat_path=None, profile=None):
    """ffmpeg argv: no login, no URL. concat_path is the ffconcat file (RTSP) or unused when INPUT is set."""
    e = enc(profile)
    s = e.spec()
    head = [ffmpeg_bin(), "-hide_banner", "-loglevel", "panic", "-nostdin"]
    out = ["-an", "-sn", "-vf", vf(e.name), "-r", s["fps"], "-f", "mjpeg", "-q:v", s["q"], "pipe:1"]
    if INPUT is not None: return head + list(INPUT) + out
    # protocol_whitelist stays on the command line (concat copies it inward).
    # Low-delay / TCP options go in the concat file so they apply to the RTSP
    # open; they are not concat demuxer options. -flags low_delay is an encoder flag.
    return head + ["-flags", "low_delay",
                   "-safe", "0", "-protocol_whitelist", "file,pipe,fd,crypto,data,rtsp,tcp,udp,rtp",
                   "-i", concat_path] + out


def _jpeg_split(buf, data, cap=4 << 20):
    """-> (leftover, [complete JPEGs]). Same SOI/EOI split the frame already uses."""
    b = buf + data
    out, s, i = [], -1, 0
    while i + 1 < len(b):
        if s < 0:
            j = b.find(b"\xff\xd8", i)
            if j < 0: break
            s, i = j, j + 2
        else:
            j = b.find(b"\xff\xd9", i)
            if j < 0: break
            out.append(b[s:j + 2]); s, i = -1, j + 2
    leftover = b[s:] if s >= 0 else b[-1:] if b[-1:] == b"\xff" else b""
    if len(leftover) > cap: leftover = b""
    return leftover, out


def _part(jpeg):
    return b"--frame\r\nContent-Type: image/jpeg\r\nContent-Length: %d\r\n\r\n" % len(jpeg) + jpeg + b"\r\n"


def _offer(q, item):
    if q.full():
        try: q.get_nowait()
        except queue.Empty: pass
    try: q.put_nowait(item)
    except queue.Full: pass


def _broadcast(e, item):
    for v in list(e.viewers): _offer(v.q, item)


def _unlink(path):
    if not path: return
    try: os.remove(path)
    except OSError: pass


def _stop_locked(e):
    """Call with _MU held. Kills this profile's ffmpeg, unlinks the concat file, wakes its viewers."""
    if e.timer is not None:
        e.timer.cancel(); e.timer = None
    proc, e.proc = e.proc, None
    path, e.concat = e.concat, None
    e.first.clear()
    if proc and proc.poll() is None:
        try: proc.terminate()
        except OSError: pass
        try: proc.wait(timeout=2)
        except Exception:
            try: proc.kill()
            except OSError: pass
            try: proc.wait(timeout=1)
            except Exception: pass
    _unlink(path)
    _broadcast(e, None)


def _idle_stop(e):
    with _MU:
        if e.viewers: return
        if e.proc is not None:
            log("idle")
            _stop_locked(e)


def _cancel_idle(e):
    if e.timer is not None:
        e.timer.cancel(); e.timer = None


def _schedule_idle(e):
    _cancel_idle(e)
    e.timer = threading.Timer(IDLE, _idle_stop, args=(e,))
    e.timer.daemon = True
    e.timer.start()


def _reader(e, proc):
    buf = b""
    try:
        while True:
            try: data = proc.stdout.read(65536)
            except OSError: break
            if not data: break
            buf, frames = _jpeg_split(buf, data)
            if not frames: continue
            with _MU:
                if proc is not e.proc: return
                for jpeg in frames:
                    e.last_jpg, e.last_at = jpeg, time.monotonic()
                    _broadcast(e, _part(jpeg))
                e.first.set()
    finally:
        with _MU:
            if proc is e.proc:
                log("ffmpeg-exit")
                _stop_locked(e)


def _start_locked(e):
    """Start this profile's ffmpeg. Call with _MU held. -> True if the process started (first frame is still pending)."""
    concat = None
    if INPUT is None:
        creds = read_login()
        if not creds: return False
        url = rtsp_url(*creds)
        if not url: log("refused"); return False
        try: concat = _ffconcat(url)
        except OSError: log("tmp"); return False
        url = None  # drop the secret from this frame as soon as it is on disk
    try:
        proc = subprocess.Popen(argv(concat, e.name), stdin=_STDIN_DEVNULL, stdout=subprocess.PIPE,
                                stderr=subprocess.DEVNULL, bufsize=0)
    except OSError:
        _unlink(concat); log("no ffmpeg"); return False
    e.proc, e.concat = proc, concat
    e.first.clear()
    t = threading.Thread(target=_reader, args=(e, proc), daemon=True, name="restream-ffmpeg-" + e.name)
    e.reader = t; t.start()
    return True


class Stream:
    """File-like MJPEG for the HTTP handler: headers, read1, close, context manager."""

    def __init__(self, enc=None):
        self.enc, self.q, self.buf, self.closed = enc, queue.Queue(maxsize=2), b"", False
        self.headers = {"Content-Type": CONTENT_TYPE}

    def read1(self, n=65536):
        if self.closed: return b""
        if not self.buf:
            try: item = self.q.get(timeout=15)
            except queue.Empty: return b""
            if item is None: return b""
            self.buf = item
        out, self.buf = self.buf[:n], self.buf[n:]
        return out

    def close(self):
        if self.closed: return
        self.closed = True
        drop(self)

    def __enter__(self): return self
    def __exit__(self, *a): self.close()


def join(profile=None):
    """Start or join the shared ffmpeg for this profile and return a Stream immediately, or None if it cannot start.

    Does not wait for a first frame. The live handler may show HA until ready().
    """
    e = enc(profile)
    s = Stream(e)
    with _MU:
        e.viewers.add(s)
        if e.proc is None or e.proc.poll() is not None:
            if e.proc is not None: _stop_locked(e)
            if not _start_locked(e):
                e.viewers.discard(s)
                return None
        _cancel_idle(e)
    return s


def ready(profile=None):
    return enc(profile).first.is_set()


def wait_first(seconds, profile=None):
    """True if a restream JPEG arrives within seconds (or already has)."""
    e = enc(profile)
    end = time.monotonic() + seconds
    while not e.first.is_set():
        left = end - time.monotonic()
        if left <= 0 or not running(e.name):
            return False
        e.first.wait(min(0.1, left))
    return True


class Hybrid:
    """One MJPEG response: fallback parts first, then restream parts once ready().

    fallback is a file-like with read(n)/close() (HA's camera_proxy_stream).
    on_fallback_done is called once when fallback is closed (switch or close).
    """

    def __init__(self, rs, fallback, on_fallback_done=None):
        self.rs, self.fb, self.done = rs, fallback, on_fallback_done
        self.switched, self.closed, self.buf, self.fb_buf = False, False, b"", b""
        self.headers = {"Content-Type": CONTENT_TYPE}

    def _end_fallback(self):
        fb, self.fb = self.fb, None
        if fb is not None:
            try: fb.close()
            except Exception: pass
        cb, self.done = self.done, None
        if cb:
            try: cb()
            except Exception: pass

    def _switch(self):
        if self.switched: return
        self.switched = True
        self.buf, self.fb_buf = b"", b""
        self._end_fallback()
        log("switch")

    def read1(self, n=65536):
        if self.closed: return b""
        if not self.switched and self.rs is not None and ready(self.rs.enc.name if self.rs.enc else None):
            self._switch()
        if self.switched:
            return self.rs.read1(n) if self.rs else b""
        if not self.buf:
            if self.fb is None: return b""
            try:
                fn = getattr(self.fb, "read1", self.fb.read)
                chunk = fn(65536)
            except OSError:
                chunk = b""
            if not chunk:
                # fallback ended; keep the connection open if restream may still arrive
                prof = self.rs.enc.name if self.rs and self.rs.enc else None
                # Wait up to WARM (not 0.2s): a cold encoder often needs several seconds.
                # Returning b"" here ends the HTTP response, which made the frame fall off live video.
                if self.rs is not None and wait_first(WARM, prof):
                    self._switch()
                    return self.rs.read1(n) if self.rs else b""
                return b""
            self.fb_buf, frames = _jpeg_split(self.fb_buf, chunk)
            for jpeg in frames:
                self.buf += _part(jpeg)
        out, self.buf = self.buf[:n], self.buf[n:]
        return out

    def close(self):
        if self.closed: return
        self.closed = True
        self._end_fallback()
        if self.rs is not None:
            self.rs.close(); self.rs = None

    def __enter__(self): return self
    def __exit__(self, *a): self.close()



class Prefixed:
    """Emit prefix bytes first, then another MJPEG source. Same Content-Type."""

    def __init__(self, prefix, up):
        self.buf, self.up = prefix or b"", up
        self.headers = getattr(up, "headers", None) or {"Content-Type": CONTENT_TYPE}
        self.closed = False

    def read1(self, n=65536):
        if self.buf:
            out, self.buf = self.buf[:n], self.buf[n:]
            return out
        return self.up.read1(n) if self.up else b""

    def close(self):
        if self.closed: return
        self.closed = True
        up, self.up = self.up, None
        if up is not None:
            try: up.close()
            except Exception: pass

    def __enter__(self): return self
    def __exit__(self, *a): self.close()


def seed_jpeg(profile=None):
    """A recent cached still, or None. Never starts ffmpeg. Never logs secrets."""
    name = enc(profile).name
    now = time.monotonic()
    with _SNAP_MU:
        at, jpg = _SNAP.get(name, (0.0, None))
        if jpg and now - at < SEED_TTL: return jpg
    e = enc(name)
    with _MU:
        if e.last_jpg and now - e.last_at < SEED_TTL:
            return e.last_jpg
    return None


def attach(profile=None):
    """Join the shared ffmpeg MJPEG and wait FIRST_WAIT for a first frame. -> Stream, or None."""
    s = join(profile)
    if s is None: return None
    if wait_first(FIRST_WAIT, profile):
        if s.closed: return None
        return s
    log("no frame")
    s.close()
    return None


def drop(s):
    e = getattr(s, "enc", None) or enc()
    with _MU:
        e.viewers.discard(s)
        if not e.viewers and e.proc is not None: _schedule_idle(e)


def reset():
    """Tests: stop ffmpeg, drop viewers, clear INPUT-side effects."""
    global INPUT, _SNAP
    with _MU:
        for e in _ENC.values():
            e.viewers.clear()
            _stop_locked(e)
            e.last_jpg, e.last_at = None, 0.0
    with _SNAP_MU:
        _SNAP = {}
    INPUT = None


def running(profile=None):
    e = enc(profile)
    with _MU:
        return e.proc is not None and e.proc.poll() is None


def viewers(profile=None):
    e = enc(profile)
    with _MU:
        return len(e.viewers)

class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *a): return None  # never follow a camera or a surprise hop


_SNAP_OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}), _NoRedirect)


def snap_argv(concat_path=None, profile=None):
    """One-frame ffmpeg argv: no login, no URL. Same safety as argv()."""
    e = enc(profile)
    s = e.spec()
    head = [ffmpeg_bin(), "-hide_banner", "-loglevel", "panic", "-nostdin"]
    out = ["-an", "-sn", "-vf", vf(e.name), "-frames:v", "1", "-f", "mjpeg", "-q:v", s["q"], "pipe:1"]
    if INPUT is not None: return head + list(INPUT) + out
    return head + ["-flags", "low_delay",
                   "-safe", "0", "-protocol_whitelist", "file,pipe,fd,crypto,data,rtsp,tcp,udp,rtp",
                   "-i", concat_path] + out


def _api_url():
    """-> go2rtc frame.jpeg URL, or None if SNAP_API is off or refused. No login in the URL."""
    if not SNAP_API: return None
    try: u = urllib.parse.urlsplit(SNAP_API)
    except ValueError: return None
    if u.scheme != "http" or u.username or u.password or u.query or u.fragment: return None
    host, port, path = u.hostname, u.port or 80, u.path or ""
    if path not in ("", "/"): return None
    if not host_ok(host) or not port_ok(port) or not PATH_RE.fullmatch(PATH): return None
    return "http://%s:%d/api/frame.jpeg?src=%s" % (host, port, urllib.parse.quote(PATH, safe=""))


def _api_frame():
    url = _api_url()
    if not url: return None
    try:
        with _SNAP_OPENER.open(urllib.request.Request(url), timeout=SNAP_API_WAIT) as r:
            body = r.read((4 << 20) + 1)
    except (urllib.error.URLError, OSError, ValueError):
        return None
    if not body or len(body) > (4 << 20) or body[:2] != b"\xff\xd8": return None
    return body


def _read_one_jpeg(proc, timeout):
    buf, deadline = b"", time.monotonic() + timeout
    while time.monotonic() < deadline:
        left = deadline - time.monotonic()
        if proc.stdout is None: break
        try:
            if proc.poll() is not None:
                data = proc.stdout.read(65536)
            else:
                r, _, _ = select.select([proc.stdout], [], [], min(0.2, max(0.0, left)))
                if not r: continue
                data = proc.stdout.read(65536)
        except OSError:
            break
        if not data:
            if proc.poll() is not None: break
            continue
        buf, frames = _jpeg_split(buf, data)
        if frames: return frames[0]
    return None


def _stop_proc(proc, concat):
    if proc is not None and proc.poll() is None:
        try: proc.terminate()
        except OSError: pass
        try: proc.wait(timeout=2)
        except Exception:
            try: proc.kill()
            except OSError: pass
            try: proc.wait(timeout=1)
            except Exception: pass
    if proc is not None and proc.stdout is not None:
        try: proc.stdout.close()
        except OSError: pass
    _unlink(concat)


def _grab_ffmpeg(profile=None):
    """One JPEG from a short-lived ffmpeg, or None. Concat file holds the login, never argv."""
    concat = None
    if INPUT is None:
        creds = read_login()
        if not creds: return None
        url = rtsp_url(*creds)
        if not url: log("refused"); return None
        try: concat = _ffconcat(url)
        except OSError: log("tmp"); return None
        url = None
    try:
        proc = subprocess.Popen(snap_argv(concat, profile), stdin=_STDIN_DEVNULL, stdout=subprocess.PIPE,
                                stderr=subprocess.DEVNULL, bufsize=0)
    except OSError:
        _unlink(concat); log("no ffmpeg"); return None
    try:
        return _read_one_jpeg(proc, SNAP_WAIT)
    finally:
        _stop_proc(proc, concat)


def snapshot(profile=None):
    """-> one JPEG from the restream, or None. Never logs secrets. Never points at the doorbell."""
    global _SNAP
    name = enc(profile).name
    now = time.monotonic()
    with _SNAP_MU:
        at, jpg = _SNAP.get(name, (0.0, None))
        if jpg and now - at < SNAP_TTL: return jpg
        e = enc(name)
        with _MU:
            if e.last_jpg and now - e.last_at < SNAP_LIVE:
                _SNAP[name] = (now, e.last_jpg)
                return e.last_jpg
        jpg = _api_frame() or _grab_ffmpeg(name)
        if jpg: _SNAP[name] = (now, jpg)
        return jpg
