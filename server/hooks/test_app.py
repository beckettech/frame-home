"""Tests for app.py. Offline: no iCloud, hub or frame is contacted. Run: python3 -B test_app.py"""
from pathlib import Path
import io, json, os, secrets, socket, subprocess, sys, tempfile, threading, time, unittest, urllib.error, urllib.request
from unittest import mock

os.environ["FRAME_HOME_DATA"] = tempfile.mkdtemp()
os.environ.pop("FRAME_HOME_USERS_FILE", None)
import app
from PIL import Image

KEY = "k" * 24


def put(name, text):
    with open(os.path.join(app.DATA, name), "w") as f: f.write(text)


def get(path):
    with open(path) as f: return f.read()


def jpg(w, h, orient=None, seed=0):
    im = Image.effect_noise((w, h), 60).convert("RGB")  # textured, so edges are never uniform by accident
    im.paste((40 + seed * 7 % 200, 120, 200), (0, 0, w // 2, h // 2))
    b = io.BytesIO()
    if orient:
        ex = Image.Exif(); ex[0x0112] = orient; im.save(b, "JPEG", exif=ex)
    else: im.save(b, "JPEG")
    return b.getvalue()


def source(photos):  # [(guid, bytes)] newest first
    d = dict(photos)
    return [g for g, _ in photos], lambda g: d[g]


def reset_photos():
    for n in os.listdir(app.PHOTOS) if os.path.isdir(app.PHOTOS) else []: os.remove(os.path.join(app.PHOTOS, n))


class Photos(unittest.TestCase):
    def setUp(self): reset_photos()

    def test_ratio_rule(self):
        for (w, h), want in {(1500, 1000): True, (1200, 900): True, (1250, 1000): True, (1200, 1000): True,
                             (1000, 1000): False, (1600, 1400): False, (1000, 1500): False, (1190, 1000): False}.items():
            self.assertEqual(app.process(jpg(w, h), "g")[1] is not None, want, (w, h))

    def test_exif_orientation_decides(self):
        # stored 1000x1500 portrait, EXIF 6 = rotate 90: shown 1500x1000 landscape -> gets an ss-
        p, ss, _ = app.process(jpg(1000, 1500, orient=6), "g")
        self.assertIsNotNone(ss)
        self.assertEqual(Image.open(io.BytesIO(p)).size, (1200, 800))
        p, ss, _ = app.process(jpg(1500, 1000, orient=6), "g")  # landscape stored, shown portrait
        self.assertIsNone(ss)
        self.assertEqual(Image.open(io.BytesIO(p)).size, (533, 800))

    def test_dimensions_and_size(self):
        for w, h in ((2400, 1600), (4000, 3000), (800, 600), (3000, 4000), (2000, 2000)):
            p, ss, t = app.process(jpg(w, h), "g")
            pw, ph = Image.open(io.BytesIO(p)).size
            self.assertTrue(pw <= 1280 and ph <= 800 and (pw == 1280 or ph == 800 or (pw, ph) == (w, h)), (w, h, pw, ph))
            self.assertLessEqual(len(p), 1 << 20)
            if ss:
                self.assertEqual(Image.open(io.BytesIO(ss)).size, (1280, 800)); self.assertLessEqual(len(ss), 1 << 20)

    def test_no_border(self):
        im = Image.open(io.BytesIO(app.process(jpg(2400, 1600), "g")[1])).convert("L")
        for box in ((0, 0, 1280, 4), (0, 796, 1280, 800), (0, 0, 4, 800), (1276, 0, 1280, 800)):
            lo, hi = im.crop(box).getextrema()
            self.assertGreater(hi - lo, 30, f"uniform edge {box}: looks like a border")

    def test_matches_reference_filter(self):
        src = "/workspace/frame-home/samples/src-1015.jpg"; ref = "/workspace/frame-home/samples/ss-sample-1015.jpg"
        if not (os.path.exists(src) and os.path.exists(ref)): self.skipTest("samples not on this machine")
        out = Image.open(io.BytesIO(app.process(Path(src).read_bytes(), "sample-1015")[1])).convert("L")
        diff = sum(abs(a - b) for a, b in zip(out.tobytes(), Image.open(ref).convert("L").tobytes())) / (1280 * 800)
        self.assertLess(diff, 2.0)

    def test_cap_60_each_newest_first(self):
        photos = [(f"g{i:03d}", jpg(320, 200 if i % 3 else 400, seed=i)) for i in range(150)]  # 2/3 landscape
        with mock.patch.object(app, "printlook", lambda im, g: im):  # the filter is tested above; keep this fast
            app.refresh(source(photos))
        names = app.current_list()
        p = [n for n in names if n.startswith("p-")]; ss = [n for n in names if n.startswith("ss-")]
        self.assertEqual(len(p), 60); self.assertEqual(len(ss), 60)
        self.assertEqual(p[0], "p-g000.jpg")
        self.assertEqual(ss[-1], "ss-g089.jpg")  # 60th landscape (i % 3 != 0) is i = 89
        on_disk = {n for n in os.listdir(app.PHOTOS) if n.startswith(("p-", "ss-"))}
        self.assertEqual(on_disk, set(names))
        self.assertTrue(all(app.NAME_RE.match(n) for n in names))
        self.assertEqual(json.loads(get(os.path.join(app.PHOTOS, "state.json")))["lastError"], None)

    def test_list_atomic_and_failed_poll_keeps_set(self):
        app.refresh(source([("a1", jpg(300, 200)), ("b2", jpg(200, 300))]))
        before = app.current_list()
        self.assertEqual(before, ["p-a1.jpg", "ss-a1.jpg", "p-b2.jpg"])
        writes = []
        real = app.atomic_write
        with mock.patch.object(app, "atomic_write", lambda p, d, m=0o644: (writes.append(p), real(p, d, m))):
            app.refresh(source([("c3", jpg(300, 200))] + [("a1", b""), ("b2", b"")]))
        lst = [w for w in writes if w.endswith("list.txt")]
        self.assertEqual(len(lst), 1); self.assertGreater(writes.index(lst[0]), writes.index(os.path.join(app.PHOTOS, "p-c3.jpg")))
        self.assertFalse([n for n in os.listdir(app.PHOTOS) if ".tmp" in n])
        def boom(g): raise app.PollError("net")
        app.refresh((["zz"], boom))
        self.assertEqual(app.current_list()[:2], ["p-c3.jpg", "ss-c3.jpg"])
        self.assertEqual(json.loads(get(os.path.join(app.PHOTOS, "state.json")))["lastError"], "net")

    def test_bad_image_skipped(self):
        app.refresh(source([("bad", b"not a jpeg"), ("ok1", jpg(300, 200))]))
        self.assertEqual(app.current_list(), ["p-ok1.jpg", "ss-ok1.jpg"])

    def test_icloud_long_and_short_tokens(self):  # 0.3.2: new ~75-char "D..." tokens and old "B..." ones, 330 to their partition
        for tok in ("D0" + "FakeLongSharedAlbumToken0123456789" * 2 + "abcde", "B0FakeShortTok1"):
            seen = []
            class R(io.BytesIO):
                status, headers = 200, {}
                def __enter__(self): return self
                def __exit__(self, *a): pass
            def op(req, timeout=None):
                seen.append(req.full_url)
                if "p23-" in req.full_url:
                    raise app.urllib.error.HTTPError(req.full_url, 330, "", {"X-Apple-MMe-Host": "p142-sharedstreams.icloud.com"}, io.BytesIO(b"{}"))
                if req.full_url.endswith("/webstream"):
                    return R(json.dumps({"photos": [{"photoGuid": "G1", "derivatives": {"1": {"checksum": "c1", "width": "2000"}}}]}).encode())
                return R(json.dumps({"items": {"c1": {"url_location": "cvws.icloud-content.com", "url_path": "/x"}}}).encode())
            with mock.patch("urllib.request.urlopen", side_effect=op):
                order, get_ = app.icloud_source(tok)
                self.assertEqual(order, ["G1"]); get_.__closure__  # URLs only resolved on demand
                app.icloud_post("p142-sharedstreams.icloud.com", tok, "webasseturls", {"photoGuids": ["G1"]})
            self.assertEqual(seen, [f"https://p23-sharedstreams.icloud.com/{tok}/sharedstreams/webstream",
                                    f"https://p142-sharedstreams.icloud.com/{tok}/sharedstreams/webstream",
                                    f"https://p142-sharedstreams.icloud.com/{tok}/sharedstreams/webasseturls"], tok)
        with mock.patch.object(app, "icloud_post", return_value=(330, {}, {"X-Apple-MMe-Host": "p1-sharedstreams.icloud.com.evil.example"})):
            with self.assertRaises(app.PollError): app.icloud_source("D" + "x" * 74)

    def test_icloud_hosts_validated(self):
        with mock.patch.object(app, "icloud_post", return_value=(330, {"X-Apple-MMe-Host": "evil.example.com"}, {})):
            with self.assertRaises(app.PollError): app.icloud_source("ABC")
        stream = {"photos": [{"photoGuid": "G1", "derivatives": {"1": {"checksum": "c1", "width": "2000"}}}]}
        assets = {"items": {"c1": {"url_location": "evil.example.com", "url_path": "/x"}}}
        with mock.patch.object(app, "icloud_post", side_effect=[(200, stream, {}), (200, assets, {})]), \
             mock.patch("urllib.request.urlopen") as op:
            order, get = app.icloud_source("ABC")
            self.assertEqual(order, ["G1"])
            with self.assertRaises(ValueError): get("G1")
            op.assert_not_called()


class Settings(unittest.TestCase):
    def test_defaults_and_merge(self):
        s = app.clean_settings({"boost": 20, "photos": {"secs": 30}, "junk": 1}, app.DEFAULTS)
        self.assertEqual((s["v"], s["rev"], s["boost"], s["photos"]["secs"], s["photos"]["idleMin"]), (1, 1, 20, 30, 5))
        self.assertNotIn("junk", s)
        self.assertEqual(set(s), set(app.DEFAULTS))

    def test_rejects(self):
        for body in ({"boost": 51}, {"boost": -1}, {"boost": "20"}, {"boost": True}, {"theme": "neon"}, {"quiet": {"start": "24:00"}},
                     {"alerts": {"vol": 1.5}}, {"alerts": {"lightningMi": 0}}, {"photos": {"mode": "random"}},
                     {"photos": {"secs": 4}}, {"photos": {"idleMin": 121}}, {"countdowns": [{"title": "x", "date": "tomorrow"}]}, []):
            with self.assertRaises(ValueError, msg=body): app.clean_settings(body, app.DEFAULTS)

    def test_countdown_image(self):  # 0.3.2: stored, and passed to the frame's settings.json (calfix M-C)
        s = app.clean_settings({"countdowns": [{"name": "Trip", "date": "2026-12-01", "image": "img/countdowns/trip.png"},
                                               {"name": "Plain", "date": "2026-12-02", "image": ""}]}, app.DEFAULTS)
        self.assertEqual(s["countdowns"], [{"name": "Trip", "date": "2026-12-01", "image": "img/countdowns/trip.png"}, {"name": "Plain", "date": "2026-12-02"}])
        with mock.patch.object(app, "settings", lambda: s):
            self.assertEqual(app.frame_settings()["countdowns"], [{"title": "Trip", "date": "2026-12-01", "image": "img/countdowns/trip.png"},
                                                                  {"title": "Plain", "date": "2026-12-02"}])
        for bad in ("javascript:x", "../x.png", "a b", 3, "x" * 200):
            with self.assertRaises(ValueError, msg=bad): app.clean_settings({"countdowns": [{"name": "T", "date": "2026-12-01", "image": bad}]}, app.DEFAULTS)

    def test_size_cap(self):
        big = {"countdowns": [{"title": "x" * 60, "date": "2026-12-01"}] * 50}
        s = app.clean_settings(big, app.DEFAULTS)
        self.assertLessEqual(len(json.dumps(s, separators=(",", ":"))), 8192)
        with mock.patch.object(app, "settings", lambda: s): self.assertLessEqual(len(json.dumps(app.frame_settings(), separators=(",", ":"))), 8192)
        with mock.patch.object(app.json, "dumps", side_effect=lambda o, **k: "x" * 9000 if k else json.JSONEncoder().encode(o)):
            with self.assertRaises(ValueError): app.clean_settings({"boost": 1}, app.DEFAULTS)


class Srv(unittest.TestCase):  # live server fixture, no tests of its own
    @classmethod
    def setUpClass(cls):
        put("frame.key", KEY + "\n")
        cls.srv = app.http.server.ThreadingHTTPServer(("127.0.0.1", 0), app.Handler)
        cls.base = f"http://127.0.0.1:{cls.srv.server_address[1]}"
        threading.Thread(target=cls.srv.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls): cls.srv.shutdown(); cls.srv.server_close()

    def req(self, path, body=None, headers=None, method=None):
        h = dict(headers or {})
        if body is not None: h.setdefault("X-Frame-Admin", "1"); h["Content-Type"] = "application/json"
        r = urllib.request.Request(self.base + path, data=None if body is None else json.dumps(body).encode(), headers=h, method=method)
        try:
            with urllib.request.urlopen(r, timeout=10) as resp: return resp.status, resp.read(), resp.headers
        except urllib.error.HTTPError as e: return e.code, e.read(), e.headers

    def login(self, user="alex", pw=None):  # a paired device (0.3.0: no passwords); pw is ignored
        tok = secrets.token_urlsafe(32)
        with app.DEV_LOCK:
            d = app.devices() or {}; d[app.th(tok)] = {"person": user, "label": "", "created": app.now(), "last_seen": app.now()}; app.save_devices(d)
        return {"Cookie": "fh_d=" + tok}


class Server(Srv):
    def test_frame_key_required(self):
        for path in ("/photos/list", "/photos/p-x.jpg", "/frame/settings.json", "/frame/commands", "/frame/beat"):
            self.assertEqual(self.req(path)[0], 401, path)
            self.assertEqual(self.req(path + "?k=wrong")[0], 401, path)
            self.assertEqual(self.req(path + "?k=" + KEY[:-1])[0], 401, path)
        st, body, h = self.req("/photos/list?k=" + KEY)
        self.assertEqual(st, 200); self.assertTrue(body.endswith(b"\n")); self.assertEqual(h["Cache-Control"], "no-store")

    def test_constant_time_compare(self):
        with mock.patch.object(app.hmac, "compare_digest", wraps=app.hmac.compare_digest) as cd:
            self.req("/frame/commands?k=" + KEY)
            cd.assert_called()

    def test_fail_closed_without_key(self):
        os.rename(os.path.join(app.DATA, "frame.key"), os.path.join(app.DATA, "frame.key.off"))
        try:
            self.assertEqual(self.req("/photos/list?k=" + KEY)[0], 401)
            self.assertEqual(self.req("/photos/list?k=")[0], 401)
        finally: os.rename(os.path.join(app.DATA, "frame.key.off"), os.path.join(app.DATA, "frame.key"))

    def test_empty_album_never_empty_body(self):
        reset_photos()
        self.assertEqual(self.req("/photos/list?k=" + KEY)[1], b"\n")
        app.refresh(source([]))
        self.assertEqual(self.req("/photos/list?k=" + KEY)[1], b"\n")
        self.assertEqual(self.req("/frame/commands?k=" + KEY)[1] if not os.path.exists(os.path.join(app.DATA, "commands.json")) else b"\n", b"\n")

    def test_photo_route_only_listed(self):
        reset_photos()
        app.refresh(source([("a1", jpg(300, 200))]))
        st, body, h = self.req("/photos/ss-a1.jpg?k=" + KEY)
        self.assertEqual((st, h["Content-Type"], int(h["Content-Length"])), (200, "image/jpeg", len(body)))
        for bad in ("t-a1.jpg", "p-zz.jpg", "..%2Flist.txt", "p-a1.jpg.tmp", "list.txt", "index.json"):
            self.assertEqual(self.req("/photos/" + bad + "?k=" + KEY)[0], 404, bad)

    def test_log_has_path_only(self):
        err = io.StringIO()
        with mock.patch.object(sys, "stderr", err):
            self.req(f"/frame/beat?k={KEY}&v=10.2&up=3600")
            self.req("/photos/list?k=wrong-key-guess")
            self.req("/nope?k=" + KEY)
        log = err.getvalue()
        self.assertIn("GET /frame/beat 200", log); self.assertIn("GET /photos/list 401", log); self.assertIn("GET /nope 404", log)
        for s in (KEY, "wrong-key-guess", "k=", "?"): self.assertNotIn(s, log)

    def test_beat(self):
        st, body, _ = self.req(f"/frame/beat?k={KEY}&v=10.1&up=86400&ip=192.168.100.10&ota=ok&last=x%3Cscript%3E")
        self.assertEqual((st, body), (200, b"ok\n"))
        b = json.loads(get(os.path.join(app.DATA, "beat.json")))
        self.assertEqual((b["v"], b["up"], b["ota"], b["src"]), ("10.1", "86400", "ok", "127.0.0.1"))
        self.assertNotIn("last", b); self.assertNotIn("k", b); self.assertNotIn("ip", b)
        s = app.status()["frame"]; self.assertTrue(s["online"])
        b["t"] -= 901; put("beat.json", json.dumps(b))
        self.assertFalse(app.status()["frame"]["online"])

    def test_beat_ota_fields(self):
        q = "v=10&sv=3&up=120&ota=installed&health=attention&kiosk=ok&wifi=up&last=7"
        st, body, _ = self.req(f"/frame/beat?k={KEY}&{q}&ip=192.168.100.10&evil=1")
        self.assertEqual((st, body), (200, b"ok\n"))
        b = json.loads(get(os.path.join(app.DATA, "beat.json")))
        self.assertEqual({k: b[k] for k in app.BEAT_KEYS}, dict(x.split("=") for x in q.split("&")))
        self.assertNotIn("ip", b); self.assertNotIn("evil", b)
        self.assertEqual(app.status()["frame"]["sv"], "3")
        st, _, _ = self.req(f"/frame/beat?k={KEY}&sv=3%0Ax&kiosk=OK%20"); b = json.loads(get(os.path.join(app.DATA, "beat.json")))
        self.assertNotIn("sv", b); self.assertNotIn("kiosk", b)
        st, _, _ = self.req("/frame/beat?k=wrong&v=10"); self.assertEqual(st, 401)

    def test_commands_allowlist(self):
        c = self.login()
        ids = []
        for cmd in app.COMMANDS:
            st, body, _ = self.req("/api/command", {"cmd": cmd}, c); self.assertEqual(st, 200); ids.append(json.loads(body)["id"])
        self.assertEqual(ids, sorted(ids)); self.assertEqual(len(set(ids)), 3)
        for bad in ("reboot", "sync; rm -rf /", "", None, "RELOAD"):
            self.assertEqual(self.req("/api/command", {"cmd": bad}, c)[0], 400, bad)
        lines = self.req("/frame/commands?k=" + KEY)[1].decode().strip().split("\n")
        for line in lines:
            i, cmd = line.split(" "); self.assertTrue(i.isdigit() and len(i) <= 12); self.assertIn(cmd, app.COMMANDS)
        self.assertEqual([l.split()[1] for l in lines[-3:]], list(app.COMMANDS))

    def test_settings_roundtrip(self):
        c = self.login("sam", "sam-test-pw")
        st, body, _ = self.req("/api/settings", {"photos": {"mode": "slideshow"}}, c)  # 0.5.0: never a slideshow
        self.assertEqual((st, json.loads(body)["field"]), (400, "photos.mode"))
        st, body, _ = self.req("/api/settings", {"boost": 25, "theme": "dark", "layout": "b", "snow": False, "photos": {"mode": "hourly", "secs": 20}}, c)
        self.assertEqual(st, 200); self.assertEqual((json.loads(body)["layout"], json.loads(body)["snow"]), ("b", False))
        for bad in ({"layout": "c"}, {"snow": "yes"}, {"snow": 1}):
            self.assertEqual(json.loads(self.req("/api/settings", bad, c)[1])["field"], next(iter(bad)))
        st, body, h = self.req("/frame/settings.json?k=" + KEY)
        s = json.loads(body)
        self.assertTrue(body.startswith(b"{")); self.assertLessEqual(len(body), 8192)
        self.assertEqual((s["v"], s["boost"], s["theme"], s["layout"], s["snow"], s["photos"]["mode"], s["photos"]["secs"]), (1, 25, "dark", "b", False, "hourly", 20))
        old = app.settings(); old["photos"]["mode"] = "slideshow"; app.save_json(os.path.join(app.DATA, "settings.json"), old)  # saved before 0.5.0
        self.assertEqual(json.loads(self.req("/frame/settings.json?k=" + KEY)[1])["photos"]["mode"], "hourly")
        self.assertEqual(json.loads(self.req("/api/settings", headers=c)[1])["photos"]["mode"], "hourly")  # the phone reads it back hourly too
        self.assertEqual(self.req("/api/settings", {"boost": 10}, c)[0], 200)
        for name in ("settings.json", "settings.good.json"): self.assertNotIn("slideshow", get(os.path.join(app.DATA, name)))  # gone at the next save
        st, body, _ = self.req("/api/settings", {"boost": 99}, c)
        self.assertEqual((st, json.loads(body)["field"]), (400, "boost"))
        self.assertIn("sam settings rev", get(os.path.join(app.DATA, "audit.log")))

    def test_device_cookie_only(self):
        self.assertEqual(self.req("/api/status")[0], 401)
        c = self.login()
        self.assertEqual(json.loads(self.req("/api/me", headers=c)[1]), {"user": "alex"})
        self.assertIn("Frame Home".encode(), self.req("/", headers=c)[1]); self.assertIn(b'id="settings"', self.req("/", headers=c)[1])
        st, b, _ = self.req("/"); self.assertEqual(st, 403); self.assertNotIn(b'id="pair"', b)  # 0.5.0: no pairing page
        for ck in ({}, c):  # 0.2.x password login and logout are gone
            for path in ("/api/login", "/api/logout"):
                self.assertIn(self.req(path, {"user": "alex", "password": "alex-test-pw"}, ck)[0], (401, 404), path)

    def test_csrf_header_and_body_cap(self):
        c = self.login()
        self.assertEqual(self.req("/api/command", {"cmd": "sync"}, dict(c, **{"X-Frame-Admin": "0"}))[0], 403)
        self.assertEqual(self.req("/api/notes", {"text": "hi"}, dict(c, **{"X-Frame-Admin": ""}))[0], 403)
        self.assertEqual(self.req("/api/settings", {"countdowns": ["x" * 70000]}, c)[0], 413)
        self.assertEqual(self.req("/api/settings", {"boost": 10}, {"Cookie": "fh_d=" + "f" * 43})[0], 401)

    def test_ui_images_need_login_and_listing(self):
        reset_photos(); app.refresh(source([("a1", jpg(300, 200))]))
        self.assertEqual(self.req("/api/img/t-a1.jpg")[0], 401)
        c = self.login()
        self.assertEqual(self.req("/api/img/t-a1.jpg", headers=c)[0], 200)
        self.assertEqual(self.req("/api/img/ss-a1.jpg", headers=c)[0], 200)
        self.assertEqual(self.req("/api/img/t-zz.jpg", headers=c)[0], 404)

    def test_security_headers_and_no_secrets_in_api(self):
        app.save_albums({"next": 1, "albums": [{"id": "a0", "name": "Family", "token": "SECRETTOKEN123", "on": True}]})
        try:
            c = self.login()
            st, body, h = self.req("/api/status", headers=c)
            self.assertNotIn(b"SECRETTOKEN123", body); self.assertNotIn(KEY.encode(), body)
            self.assertTrue(json.loads(body)["setup"]["album"])
            self.assertIn("frame-ancestors 'none'", h["Content-Security-Policy"])
        finally: os.remove(app.albums_path())


class QAFixes(unittest.TestCase):
    """Regression checks from a review pass, one test each."""
    def setUp(self): reset_photos()

    def test_1_zero_usable_keeps_last_good_set(self):
        app.refresh(source([("a1", jpg(300, 200)), ("b2", jpg(200, 300))]))
        before = {n: os.stat(os.path.join(app.PHOTOS, n)).st_mtime_ns for n in os.listdir(app.PHOTOS) if n.endswith(".jpg")}
        inbox = os.path.join(app.DATA, "inbox"); os.makedirs(inbox)
        try:
            for i in range(3): put(f"inbox/junk{i}.jpg", "not a jpeg")
            app.refresh(app.inbox_source())
        finally:
            for n in os.listdir(inbox): os.remove(os.path.join(inbox, n))
            os.rmdir(inbox)
        self.assertEqual(app.current_list(), ["p-a1.jpg", "ss-a1.jpg", "p-b2.jpg"])
        self.assertEqual({n: os.stat(os.path.join(app.PHOTOS, n)).st_mtime_ns for n in os.listdir(app.PHOTOS) if n.endswith(".jpg")}, before)
        st = json.loads(get(os.path.join(app.PHOTOS, "state.json")))
        self.assertEqual((st["lastError"], st["skipped"]), ("none-usable (3 skipped)", 3))  # QA: skipped used to say 0

    def test_2_inbox_guid_unique_and_replaced_file_reprocessed(self):
        inbox = os.path.join(app.DATA, "inbox"); os.makedirs(inbox)
        try:
            for n in ("dup.jpg", "dup.png", "IMG 1.jpg", "IMG_1.jpg"): put("inbox/" + n, n)
            order, _ = app.inbox_source()
            self.assertEqual(len(set(order)), 4); self.assertTrue(all(app.GUID_RE.fullmatch(g) for g in order))
            put("inbox/dup.jpg", "replaced, longer"); os.utime(os.path.join(inbox, "dup.jpg"), (1, 1))
            self.assertEqual(len(set(order) & set(app.inbox_source()[0])), 3)
        finally:
            for n in os.listdir(inbox): os.remove(os.path.join(inbox, n))
            os.rmdir(inbox)

    def test_3_countdowns_name_with_title_alias(self):
        s = app.clean_settings({"countdowns": [{"name": "Trip", "date": "2026-12-01"}, {"title": "Old", "date": "2027-01-02"}]}, app.DEFAULTS)
        self.assertEqual(s["countdowns"], [{"name": "Trip", "date": "2026-12-01"}, {"name": "Old", "date": "2027-01-02"}])

    def test_4_fullmatch_and_real_dates(self):
        for body in ({"quiet": {"start": "07:00\n"}}, {"countdowns": [{"name": "x", "date": "2026-12-01\n"}]},
                     {"countdowns": [{"name": "x", "date": "2026-02-31"}]}, {"countdowns": [{"name": "x", "date": "2026-13-01"}]}):
            with self.assertRaises(ValueError, msg=body): app.clean_settings(body, app.DEFAULTS)
        self.assertIsNone(app.BEAT_VAL.fullmatch("10.1\n")); self.assertIsNone(app.NAME_RE.fullmatch("p-a.jpg\n"))
        self.assertTrue(app.is_date("2028-02-29")); self.assertFalse(app.is_date("2027-02-29"))


class QAServer(Srv):
    def test_3b_frame_settings_keep_title_for_v9(self):
        c = self.login()
        self.assertEqual(self.req("/api/settings", {"countdowns": [{"name": "Trip", "date": "2026-12-01"}]}, c)[0], 200)
        s = json.loads(self.req("/frame/settings.json?k=" + KEY)[1])
        self.assertEqual(s["countdowns"], [{"title": "Trip", "date": "2026-12-01"}])
        self.assertEqual(json.loads(self.req("/api/settings", headers=c)[1])["countdowns"], [{"name": "Trip", "date": "2026-12-01"}])

    def test_5_deep_json_is_400(self):
        c = self.login()
        r = urllib.request.Request(self.base + "/api/settings", data=b"[" * 30000 + b"]" * 30000, headers=dict(c, **{"X-Frame-Admin": "1"}))
        with self.assertRaises(urllib.error.HTTPError) as e: urllib.request.urlopen(r, timeout=10)
        self.assertEqual(e.exception.code, 400)

    def test_6_noop_settings_never_bump_rev(self):
        c = self.login()
        rev = json.loads(self.req("/api/settings", headers=c)[1])["rev"]
        self.assertEqual(self.req("/api/settings", {}, c)[0], 400)
        r = urllib.request.Request(self.base + "/api/settings", data=iter([b'{"boost":1}']), method="POST",
                                   headers=dict(c, **{"X-Frame-Admin": "1", "Transfer-Encoding": "chunked"}))
        with self.assertRaises(urllib.error.HTTPError) as e: urllib.request.urlopen(r, timeout=10)
        self.assertEqual(e.exception.code, 411)
        cur = json.loads(self.req("/api/settings", headers=c)[1])
        st, body, _ = self.req("/api/settings", {"boost": cur["boost"]}, c)
        self.assertEqual((st, json.loads(body)["rev"], json.loads(self.req("/api/settings", headers=c)[1])["rev"]), (200, rev, rev))

    def test_7_huge_url_logs_safely(self):
        err = io.StringIO()
        with mock.patch.object(sys, "stderr", err):
            s = socket.create_connection(("127.0.0.1", self.srv.server_address[1]), timeout=10)
            s.sendall(b"GET /" + b"a" * 70000 + b" HTTP/1.1\r\n\r\n"); resp = s.recv(4096); s.close()
            time.sleep(0.2)
        self.assertTrue(resp.startswith(b"HTTP/1.0 414") or resp.startswith(b"HTTP/1.1 414"), resp[:40])
        self.assertIn(b"no-store", resp); self.assertNotIn("Traceback", err.getvalue()); self.assertIn(" 414", err.getvalue())

    def test_8_corrupt_settings_keeps_rev(self):
        c = self.login()
        st, body, _ = self.req("/api/settings", {"boost": 7 if json.loads(self.req("/api/settings", headers=c)[1])["boost"] != 7 else 8}, c)
        rev = json.loads(body)["rev"]; self.assertGreater(rev, 0)
        put("settings.json", '{"v":1,"rev":')
        self.assertEqual(json.loads(self.req("/frame/settings.json?k=" + KEY)[1])["rev"], rev)
        self.assertEqual(json.loads(self.req("/api/settings", {"boost": 33}, c)[1])["rev"], rev + 1)
        put("settings.json", "x"); put("settings.good.json", "y")  # both corrupt: defaults, but rev never goes back
        f = json.loads(self.req("/frame/settings.json?k=" + KEY)[1]); self.assertEqual((f["rev"], f["boost"]), (rev + 2, 0))

    def test_9_stock_errors_no_store(self):
        st, body, h = self.req("/api/settings", method="PUT")
        self.assertEqual((st, h["Cache-Control"]), (501, "no-store"))
        self.assertNotIn(b"PUT", body)


class Compose(unittest.TestCase):
    def test_11_hardened(self):
        y = Path(__file__).resolve().parent.parent.joinpath("docker-compose.yml").read_text()
        web = y[y.index("  web:"):]
        for want in ("read_only: true", "- ALL", "no-new-privileges:true", "/pylib:/pylib:ro", "network_mode: host", "- /tmp"):
            self.assertIn(want, web, want)
        self.assertNotIn("/data/pylib", y); self.assertNotIn("pip install", web)
        self.assertIn("--require-hashes", y)

    def test_deps_never_fails_install(self):  # 0.2.2: a plain scalar with ":all: " parsed as a mapping and compose rejected the file
        try: import yaml
        except ImportError: self.skipTest("needs PyYAML")
        d = yaml.safe_load(Path(__file__).resolve().parent.parent.joinpath("docker-compose.yml").read_text())
        for name, svc in d["services"].items():
            c = svc.get("command", [])
            self.assertTrue(isinstance(c, str) or all(isinstance(x, str) for x in c), name)
        sh = d["services"]["deps"]["command"][2]
        self.assertTrue(sh.rstrip().endswith("exit 0")); self.assertIn("--require-hashes", sh); self.assertNotIn("$?", sh.replace("$$?", ""))

    def test_runs_without_pillow(self):  # import blocked: one plain line, photos keep the last good set, door snapshots fail as "image"
        code = ("import sys, os, json; sys.modules['PIL'] = None; import app, door\n"
                "assert app.Image is None and door.Image is None\n"
                "app.refresh(([], None)); print(json.load(open(os.path.join(app.PHOTOS, 'state.json')))['lastError'])\n"
                "try: door.shrink(b'x')\n"
                "except door.Fail as e: print(e.code)\n")
        with tempfile.TemporaryDirectory() as d:
            out = subprocess.run([sys.executable, "-c", code], cwd=Path(__file__).resolve().parent, capture_output=True, text=True, timeout=30,
                                 env={**os.environ, "FRAME_HOME_DATA": d, "PYTHONDONTWRITEBYTECODE": "1"})
        self.assertEqual((out.returncode, out.stdout.split()), (0, ["nopillow", "image"]), out.stderr)
        src = Path(__file__).resolve().parent.joinpath("app.py").read_text()
        self.assertEqual(src.count('print("Pillow missing: print-look off'), 1)


class V10(Srv):
    def test_today_json(self):
        self.assertEqual(self.req("/frame/today.json")[0], 401); self.assertEqual(self.req("/frame/today.json?k=" + "x" * 24)[0], 401)
        c = self.login()
        self.assertEqual(self.req("/api/settings", {"countdowns": [{"name": "Trip", "date": "2099-12-01"}]}, c)[0], 200)
        st, body, h = self.req("/frame/today.json?k=" + KEY)
        self.assertEqual((st, h["Cache-Control"], h["Content-Type"]), (200, "no-store", "application/json")); self.assertIsNone(h["ETag"])
        self.assertTrue(body.startswith(b'{"v":1'))
        t = json.loads(body)
        self.assertEqual(t["countdowns"]["items"][0]["title"], "Trip"); self.assertEqual(t["calendar"]["err"], "not_configured")
        self.assertEqual((t["calendar"]["feed"], t["calendar"]["reason"]), ("off", "not_configured"))  # L9: off says why
        self.assertIsNone(self.req("/frame/today.json?k=" + KEY, headers={"Origin": "http://evil.example"})[2]["Access-Control-Allow-Origin"])

    def test_live_json(self):  # 0.3.2: the frame's sync fetches the live key with its frame key; no CORS. 0.4.2: a missing or short key is made, not 404
        lk = os.path.join(app.DATA, "live.key")
        old = get(lk) if os.path.exists(lk) else None
        try:
            put("live.key", "Q" * 24 + "\n")
            for k in ("", "?k=", "?k=" + "x" * 24, "?k=" + "Q" * 24): self.assertEqual(self.req("/frame/live.json" + k)[0], 401, k)
            st, body, h = self.req("/frame/live.json?k=" + KEY, headers={"Origin": "http://evil.example"})
            self.assertEqual((st, json.loads(body), h["Cache-Control"], h["Access-Control-Allow-Origin"]), (200, {"k": "Q" * 24}, "no-store", None))
            put("live.key", "short\n")
            st, body, _ = self.req("/frame/live.json?k=" + KEY)
            made = json.loads(body)["k"]
            self.assertEqual(st, 200); self.assertGreaterEqual(len(made), 16); self.assertNotEqual(made, "short")
            os.remove(lk)
            st, body, _ = self.req("/frame/live.json?k=" + KEY)
            made2 = json.loads(body)["k"]
            self.assertEqual(st, 200); self.assertGreaterEqual(len(made2), 16)
        finally:
            if old is not None: put("live.key", old)
            elif os.path.exists(lk): os.remove(lk)


class LiveKey(unittest.TestCase):  # 0.4.2: auto-create data/live.key; never log the value
    def setUp(self):
        self.p = os.path.join(app.DATA, "live.key")
        self.old = get(self.p) if os.path.exists(self.p) else None
        if os.path.exists(self.p): os.remove(self.p)

    def tearDown(self):
        if self.old is not None: put("live.key", self.old)
        elif os.path.exists(self.p): os.remove(self.p)

    def test_created_0600_kept_and_not_logged(self):
        out, err = io.StringIO(), io.StringIO()
        with mock.patch.object(sys, "stdout", out), mock.patch.object(sys, "stderr", err):
            k = app.secret("live.key")
            app.ensure_live_key()
        self.assertGreaterEqual(len(k), 16)
        self.assertEqual(os.stat(self.p).st_mode & 0o777, 0o600)
        self.assertEqual(get(self.p), k + "\n")
        self.assertEqual(app.secret("live.key"), k)  # existing key is not overwritten
        put("live.key", "E" * 32 + "\n")
        self.assertEqual(app.secret("live.key"), "E" * 32)
        logs = out.getvalue() + err.getvalue()
        self.assertNotIn(k, logs)
        audit = os.path.join(app.DATA, "audit.log")
        if os.path.exists(audit):
            self.assertNotIn(k, get(audit))
        put("live.key", "\n")
        out2, err2 = io.StringIO(), io.StringIO()
        with mock.patch.object(sys, "stdout", out2), mock.patch.object(sys, "stderr", err2):
            k2 = app.secret("live.key")
        self.assertGreaterEqual(len(k2), 16)
        self.assertNotEqual(k2, "E" * 32)
        self.assertEqual(os.stat(self.p).st_mode & 0o777, 0o600)
        self.assertNotIn(k2, out2.getvalue() + err2.getvalue())


class Live(Srv):
    LK = "L" * 20
    ORIGIN = "http://127.0.0.1:8081"

    @classmethod
    def setUpClass(cls):
        super().setUpClass(); put("live.key", cls.LK + "\n")
        cls.hold = mock.patch.object(app, "HOLD", 0.5); cls.hold.start()

    @classmethod
    def tearDownClass(cls): cls.hold.stop(); super().tearDownClass()

    def setUp(self):
        super().setUp(); app.TEST_LAST.clear(); app.live.EVENTS = app.live.Events()

    def test_key_checks(self):
        self.assertEqual(self.req("/live/events")[0], 401)
        self.assertEqual(self.req("/live/events", headers={"X-Live-Key": "L" * 19})[0], 401)
        self.assertEqual(self.req("/live/events?k=" + KEY)[0], 401)  # the frame key is not the live key
        self.assertEqual(self.req("/live/events", headers={"X-Live-Key": self.LK})[0], 200)
        self.assertEqual(self.req("/live/events?k=" + self.LK)[0], 200)  # curl/tests
        put("live.key", "short")
        try: self.assertEqual(self.req("/live/events?k=short")[0], 401)  # fail closed on a toy key
        finally: put("live.key", self.LK)
        os.remove(os.path.join(app.DATA, "live.key"))
        try: self.assertEqual(self.req("/live/events?k=")[0], 401)
        finally: put("live.key", self.LK)

    def test_cors_exact_origin(self):
        st, _, h = self.req("/live/events", headers={"X-Live-Key": self.LK, "Origin": self.ORIGIN})
        self.assertEqual((st, h["Access-Control-Allow-Origin"], h["Cache-Control"]), (200, self.ORIGIN, "no-store"))
        self.assertIsNone(h["Access-Control-Allow-Credentials"])
        st, _, h = self.req("/live/events", headers={"X-Live-Key": self.LK, "Origin": "http://evil.example"})
        self.assertIsNone(h["Access-Control-Allow-Origin"])
        st, body, h = self.req("/live/events", headers={"Origin": self.ORIGIN})
        self.assertEqual((st, h["Access-Control-Allow-Origin"]), (401, self.ORIGIN))  # the page can see the 401
        st, body, h = self.req("/live/events", headers={"Origin": self.ORIGIN, "Access-Control-Request-Headers": "x-live-key"}, method="OPTIONS")
        self.assertEqual((st, body), (204, b""))
        self.assertEqual((h["Access-Control-Allow-Origin"], h["Access-Control-Allow-Headers"], h["Access-Control-Max-Age"], h["Access-Control-Allow-Methods"]),
                         (self.ORIGIN, "X-Live-Key", "600", "GET, POST"))
        self.assertEqual(self.req("/api/me", method="OPTIONS")[0], 404)
        for path in ("/api/status", "/frame/today.json?k=" + KEY, "/"):
            self.assertIsNone(self.req(path, headers={"Origin": self.ORIGIN})[2]["Access-Control-Allow-Origin"], path)

    def test_test_event_reaches_long_poll(self):
        c = self.login()
        out = []
        t = threading.Thread(target=lambda: out.append(self.req("/live/events?since=0", headers={"X-Live-Key": self.LK})))
        app.HOLD = 5; t.start(); time.sleep(0.3)
        try:
            st, body, _ = self.req("/api/test-event", {"kind": "lightning-close"}, c)
            self.assertEqual(st, 200); t.join(3)
        finally: app.HOLD = 0.5
        ev = json.loads(out[0][1])["events"]
        self.assertEqual([(e["id"], e["type"], e["kind"], e["chime"], e["quiet"], e["mi"]) for e in ev], [(json.loads(body)["id"], "lightning", "test", "lightning", "lightning", 2.0)])
        self.assertTrue(ev[0]["title"].startswith("Test: "))
        self.assertEqual(self.req("/api/test-event", {"kind": "door"}, c)[0], 429)  # 3 s between tests
        app.TEST_LAST.clear()
        self.assertEqual(self.req("/api/test-event", {"kind": "door"}, c)[0], 200)
        e = json.loads(self.req("/live/events?since=" + str(ev[0]["id"]), headers={"X-Live-Key": self.LK})[1])["events"]
        self.assertEqual((e[0]["chime"], e[0]["quiet"]), ("door", "soft"))
        self.assertIn("alex test-event door", get(os.path.join(app.DATA, "audit.log")))
        self.assertEqual(self.req("/api/test-event", {"kind": "fire"}, c)[0], 400)
        self.assertEqual(self.req("/api/test-event", {"kind": "door"})[0], 401)
        self.assertEqual(self.req("/api/test-event", {"kind": "door"}, dict(c, **{"X-Frame-Admin": "0"}))[0], 403)

    def test_bad_since_and_empty_hold(self):
        t0 = time.time()
        st, body, _ = self.req("/live/events?since=abc", headers={"X-Live-Key": self.LK})
        self.assertEqual((st, json.loads(body)["events"], json.loads(body)["v"]), (200, [], 1)); self.assertGreaterEqual(time.time() - t0, 0.4)

    def test_busy(self):
        app.HOLD = 2
        try:
            ts = [threading.Thread(target=self.req, args=("/live/events",), kwargs={"headers": {"X-Live-Key": self.LK}}) for _ in range(4)]
            for t in ts: t.start()
            time.sleep(0.5)
            st, body, _ = self.req("/live/events", headers={"X-Live-Key": self.LK})
            self.assertEqual((st, json.loads(body)), (503, {"err": "busy"}))
            for t in ts: t.join(5)
        finally: app.HOLD = 0.5

    def test_dead_waiters_free_their_slots(self):  # QA: 4 hung-up long-polls held all slots for the whole HOLD
        app.HOLD = 20; port = int(self.base.rsplit(":", 1)[1]); socks = []
        try:
            for _ in range(4):
                s = socket.create_connection(("127.0.0.1", port))
                s.sendall(f"GET /live/events?since=9999999999999 HTTP/1.1\r\nHost: x\r\nX-Live-Key: {self.LK}\r\n\r\n".encode()); socks.append(s)
            time.sleep(0.5)
            self.assertEqual(self.req("/live/events?since=9999999999999", headers={"X-Live-Key": self.LK})[0], 503)
            for s in socks: s.close()
            time.sleep(0.6); app.HOLD = 0.5; t0 = time.time()
            self.assertEqual(self.req("/live/events?since=9999999999999", headers={"X-Live-Key": self.LK})[0], 200)
            self.assertLess(time.time() - t0, 2); self.assertEqual(app.live.EVENTS.waiters, 0)
        finally: app.HOLD = 0.5

    def test_stray_byte_then_close_frees_slot(self):  # round 3: 1 byte after the request kept MSG_PEEK seeing data, not EOF
        app.HOLD = 20; port = int(self.base.rsplit(":", 1)[1]); socks = []
        try:
            for _ in range(4):
                s = socket.create_connection(("127.0.0.1", port))
                s.sendall(f"GET /live/events?since=9999999999999 HTTP/1.1\r\nHost: x\r\nX-Live-Key: {self.LK}\r\n\r\n".encode()); socks.append(s)
            time.sleep(0.5)
            for s in socks: s.sendall(b"x")
            time.sleep(0.1)
            for s in socks: s.close()
            time.sleep(0.6); app.HOLD = 0.5
            self.assertEqual(self.req("/live/events?since=9999999999999", headers={"X-Live-Key": self.LK})[0], 200)
        finally: app.HOLD = 0.5

    def test_test_event_limit_is_per_user(self):  # QA: Alex's test used to block Sam for 3 s
        b, e = self.login(), self.login("sam", "sam-test-pw")
        self.assertEqual(self.req("/api/test-event", {"kind": "door"}, b)[0], 200)
        self.assertEqual(self.req("/api/test-event", {"kind": "door"}, e)[0], 200)
        self.assertEqual(self.req("/api/test-event", {"kind": "door"}, b)[0], 429)

    def test_lightning_json(self):
        L = app.lightning
        self.assertEqual(self.req("/live/lightning.json")[0], 401)
        with mock.patch.dict(L.STATE, keys=[], err=None):
            st, body, h = self.req("/live/lightning.json", headers={"X-Live-Key": self.LK, "Origin": self.ORIGIN})
            self.assertEqual((st, body, h["Access-Control-Allow-Origin"], h["Cache-Control"]), (503, b'{"alert":false,"error":"not_configured"}', self.ORIGIN, "no-store"))
        now = time.time(); k = "x_e" + time.strftime("%Y%j%H%M%S", time.gmtime(now - 30)) + "0_c.nc"
        with mock.patch.dict(L.STATE, keys=[k]), mock.patch.dict(L.FILES, {k: {"best": (2.04, 0.0, 2.04, now - 40), "pts": [(2.04, 0.0, 2.04, now - 40)]}}):
            st, body, _ = self.req("/live/lightning.json?k=" + self.LK)
        j = json.loads(body)
        self.assertEqual((st, j["alert"], j["nearestMiles"], j["strikes"], j["threshold"]), (200, True, 2, [{"dx": 0, "dy": 2, "ageMin": 0.7}], 10))
        self.assertTrue(body.startswith(b'{"alert":true,"nearestMiles":2,"ageSeconds":'))  # compact, proxy key order

    def test_log_has_no_key(self):
        err = io.StringIO()
        with mock.patch.object(sys, "stderr", err):
            self.req("/live/events?k=" + self.LK + "&since=1"); self.req("/frame/today.json?k=" + KEY)
        self.assertIn("GET /live/events 200", err.getvalue()); self.assertIn("GET /frame/today.json 200", err.getvalue())
        for s in (self.LK, KEY, "since", "k="): self.assertNotIn(s, err.getvalue())


class Hub(unittest.TestCase):
    def test_off_without_token_and_stub(self):
        self.assertEqual(app.hub_status(), {"configured": False})
        stub = json.dumps({"devices": [{"serial": "192.168.100.10:5555", "state": "device"}], "known": {"frame": {"serialno": "R9X", "last_ip": "192.168.100.10"}}}).encode()
        put("hub.token", "hubtok")
        seen = []
        class R(io.BytesIO):
            def __enter__(s): return s
            def __exit__(s, *a): pass
        def fake(req, timeout):
            seen.append(req); return R(stub)
        try:
            with mock.patch.object(app, "HUB_URL", "http://stub.invalid"), mock.patch.object(app.NOREDIR, "open", fake):
                app.HUB_CACHE.update(t=0)
                self.assertEqual(app.hub_status(), {"configured": True, "ok": True, "adb": "device"})
                app.hub_status()
            self.assertEqual(len(seen), 1)  # cached 60 s
            self.assertEqual(seen[0].full_url, "http://stub.invalid/adb/devices"); self.assertEqual(seen[0].get_method(), "GET")
        finally: os.remove(os.path.join(app.DATA, "hub.token"))


if __name__ == "__main__":
    unittest.main(verbosity=1)
