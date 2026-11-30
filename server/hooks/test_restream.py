"""Tests for 0.5.13 restream.py: URL building with no leaked secrets, HA first then
restream switch, one shared ffmpeg per profile, idle stop, and ~1280x960 (or ?hd=1
~1920x1440) MJPEG from a test pattern, never upscaled.
0.5.11: one-frame snapshot from the restream (ffmpeg or optional go2rtc API), used
for /doorbell/snapshot.jpg and /camera/front_door_fluent/snapshot.jpg. Offline.
Run: python3 -B test_restream.py
"""
import http.server, io, os, socket, struct, sys, tempfile, threading, time, unittest
from pathlib import Path
import unittest
from unittest import mock

import restream

# Obvious fixtures: never a real login. Used to assert they do not appear in argv or logs.
USER, PW = "tvtestusr", "tvtestpw8"


def write_login(dirpath, user=USER, pw=PW):
    p = Path(dirpath) / "tv-login" / "tv-rtsp.login"
    p.parent.mkdir(mode=0o700, exist_ok=True)
    fd = os.open(str(p), os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    try: os.write(fd, (user + "\n" + pw + "\n").encode())
    finally: os.close(fd)
    return str(p)


def jpeg_size(jpg):
    """SOF0/2 width x height, or None."""
    j = 2
    while j + 9 <= len(jpg):
        if jpg[j] != 0xff:
            j += 1
            continue
        m = jpg[j + 1]
        if m == 0xd8:
            j += 2
            continue
        if m == 0xd9:
            break
        if m in (0xc0, 0xc1, 0xc2):
            h, w = struct.unpack(">HH", jpg[j + 5:j + 9])
            return w, h
        seglen = struct.unpack(">H", jpg[j + 2:j + 4])[0]
        j += 2 + seglen
    return None


def collect_jpegs(stream, n=3, timeout=8):
    buf, out, end = b"", [], time.monotonic() + timeout
    while len(out) < n and time.monotonic() < end:
        chunk = stream.read1(65536)
        if not chunk:
            time.sleep(0.02)
            continue
        buf, frames = restream._jpeg_split(buf, chunk)
        out.extend(frames)
    return out


class FakeProc:
    """A stand-in for ffmpeg: writes one JPEG in a loop on stdout until terminated."""

    JPG = b"\xff\xd8\xff\x00fake-hd\xff\xd9"

    def __init__(self, argv, stdin=None, stdout=None, stderr=None, bufsize=0, delay=0):
        self.argv = argv
        self.pid = 4242
        self._dead = threading.Event()
        self._delay = delay
        r, w = os.pipe()
        self.stdout = open(r, "rb", buffering=0)
        self._w = open(w, "wb", buffering=0)
        self._t = threading.Thread(target=self._run, daemon=True)
        self._t.start()

    def _run(self):
        try:
            if self._delay and self._dead.wait(self._delay):
                return
            while not self._dead.is_set():
                try: self._w.write(self.JPG)
                except OSError: return
                self._dead.wait(0.05)
        finally:
            try: self._w.close()
            except OSError: pass

    def poll(self):
        return 0 if self._dead.is_set() else None

    def terminate(self):
        self._dead.set()
        try: self._w.close()
        except OSError: pass
        try: self.stdout.close()
        except OSError: pass

    def kill(self):
        self.terminate()

    def wait(self, timeout=None):
        self._dead.set()
        self._t.join(timeout or 1)


class UrlAndLogin(unittest.TestCase):
    def test_url_shape_and_refusals(self):
        u = restream.rtsp_url(USER, PW, host="127.0.0.1", port=8554, path="doorbell")
        self.assertEqual(u, "rtsp://%s:%s@127.0.0.1:8554/doorbell" % (USER, PW))
        u2 = restream.rtsp_url(USER, PW, host="192.168.0.10", port=8554, path="doorbell")
        self.assertTrue(u2.startswith("rtsp://") and u2.endswith("@192.168.0.10:8554/doorbell"))
        self.assertIsNone(restream.rtsp_url(USER, PW, host="192.168.0.30", port=8554, path="doorbell"))
        self.assertIsNone(restream.rtsp_url(USER, PW, host="192.168.0.190", port=8554, path="doorbell"))
        self.assertIsNone(restream.rtsp_url(USER, PW, host="127.0.0.1", port=554, path="doorbell"))
        self.assertIsNone(restream.rtsp_url(USER, PW, host="8.8.8.8", port=8554, path="doorbell"))
        self.assertIsNone(restream.rtsp_url(USER, PW, host="umbrel.local", port=8554, path="doorbell"))
        self.assertIsNone(restream.rtsp_url(USER, PW, host="127.0.0.1", port=8554, path="../x"))
        self.assertIsNone(restream.rtsp_url("-bad", PW))
        self.assertIsNone(restream.rtsp_url(USER, "short"))

    def test_login_file_and_bad_inputs(self):
        with tempfile.TemporaryDirectory() as d:
            path = write_login(d)
            self.assertEqual(restream.read_login(path), (USER, PW))
            # symlink is refused
            link = str(Path(d) / "link")
            os.symlink(path, link)
            self.assertIsNone(restream.read_login(link))
            # missing
            self.assertIsNone(restream.read_login(str(Path(d) / "nope")))
            # one line
            bad = str(Path(d) / "one")
            with open(bad, "w") as f: f.write(USER + "\n")
            self.assertIsNone(restream.read_login(bad))

    def test_argv_has_no_secrets(self):
        args = restream.argv("/tmp/fh-restream-fake.ffconcat")
        joined = " ".join(args)
        self.assertNotIn(USER, joined)
        self.assertNotIn(PW, joined)
        self.assertNotIn("rtsp://", joined)
        self.assertIn("min(1280,iw)", joined)
        self.assertIn("min(960,ih)", joined)
        self.assertIn("-r", args)
        self.assertIn("8", args)
        self.assertIn("-q:v", args)
        self.assertEqual(args[args.index("-q:v") + 1], "2")
        self.assertIn("/tmp/fh-restream-fake.ffconcat", args)
        self.assertNotIn("-rtsp_transport", args)  # lives in the concat file, not argv
        for flag in ("-analyzeduration", "-probesize", "-fflags"):
            self.assertNotIn(flag, args)
        self.assertIn("-flags", args)
        self.assertIn("low_delay", args)
        wl = args[args.index("-protocol_whitelist") + 1]
        for proto in ("file", "rtsp", "tcp", "udp", "rtp"):
            self.assertIn(proto, wl.split(","))

    def test_hd_argv_and_profile(self):
        self.assertEqual(restream.profile(), "default")
        self.assertEqual(restream.profile("1"), "hd")
        self.assertEqual(restream.profile("hd"), "hd")
        self.assertEqual(restream.profile(True), "hd")
        self.assertEqual(restream.profile("0"), "default")
        self.assertEqual(restream.profile("yes"), "default")
        args = restream.argv("/tmp/fh-restream-fake.ffconcat", "hd")
        joined = " ".join(args)
        self.assertNotIn(USER, joined)
        self.assertNotIn(PW, joined)
        self.assertNotIn("rtsp://", joined)
        self.assertIn("min(1920,iw)", joined)
        self.assertIn("min(1440,ih)", joined)
        self.assertEqual(args[args.index("-r") + 1], "5")
        self.assertEqual(args[args.index("-q:v") + 1], "3")
        snap = restream.snap_argv("/tmp/fh-restream-fake.ffconcat", "hd")
        self.assertIn("min(1920,iw)", " ".join(snap))
        self.assertEqual(snap[snap.index("-q:v") + 1], "3")
        self.assertIn("-frames:v", snap)

    def test_ffconcat_has_inner_options(self):
        url = restream.rtsp_url(USER, PW, host="127.0.0.1", port=8554, path="doorbell")
        path = restream._ffconcat(url)
        try:
            self.assertEqual(os.stat(path).st_mode & 0o777, 0o600)
            text = Path(path).read_text()
            self.assertTrue(text.startswith("ffconcat version 1.0\n"))
            for line in (
                "option fflags nobuffer",
                "option analyzeduration 1000000",
                "option probesize 1048576",
                "option rtsp_transport tcp",
            ):
                self.assertIn(line + "\n", text)
            self.assertNotIn("option flags ", text)
            self.assertNotIn("-rtsp_transport", restream.argv(path))
        finally:
            restream._unlink(path)

    def test_compose_binds_the_directory_not_the_file(self):
        compose = (Path(__file__).resolve().parents[1] / "docker-compose.yml").read_text()
        self.assertIn("TV_LOGIN_FILE: /run/tv-login/tv-rtsp.login", compose)
        self.assertIn("/run/tv-login:ro", compose)
        self.assertNotIn("tv-rtsp.login:/run/", compose)
        self.assertIn("TV_LOGIN_FILE: /run/tv-login/tv-rtsp.login", compose)
        self.assertNotIn(USER, compose)
        self.assertNotIn(PW, compose)
        self.assertNotIn("DOORBELL_SNAP_API", compose)
        self.assertIn('DOORBELL_RTSP_HOST: "127.0.0.1"', compose)
        self.assertIn('DOORBELL_RTSP_PORT: "8554"', compose)
        self.assertNotIn("1984", compose)

    def test_snap_argv_has_no_secrets(self):
        args = restream.snap_argv("/tmp/fh-restream-fake.ffconcat")
        joined = " ".join(args)
        self.assertNotIn(USER, joined)
        self.assertNotIn(PW, joined)
        self.assertNotIn("rtsp://", joined)
        self.assertIn("-frames:v", args)
        self.assertIn("1", args)
        self.assertIn("min(1280,iw)", joined)
        self.assertIn("min(960,ih)", joined)
        self.assertIn("/tmp/fh-restream-fake.ffconcat", args)

    def test_api_url_off_or_refused(self):
        self.assertEqual(restream.SNAP_API, "")
        self.assertIsNone(restream._api_url())
        with mock.patch.object(restream, "SNAP_API", "http://192.168.0.30:1984"):
            self.assertIsNone(restream._api_url())
        with mock.patch.object(restream, "SNAP_API", "http://192.168.0.190:1984"):
            self.assertIsNone(restream._api_url())
        with mock.patch.object(restream, "SNAP_API", "https://127.0.0.1:1984"):
            self.assertIsNone(restream._api_url())
        with mock.patch.object(restream, "SNAP_API", "http://user:pass@127.0.0.1:1984"):
            self.assertIsNone(restream._api_url())
        with mock.patch.object(restream, "SNAP_API", "http://127.0.0.1:1984"):
            self.assertEqual(restream._api_url(), "http://127.0.0.1:1984/api/frame.jpeg?src=doorbell")
            self.assertNotIn(USER, restream._api_url())
            self.assertNotIn(PW, restream._api_url())

    @unittest.skip("bek-go2rtc is not part of this public tree")
    def test_go2rtc_compose_keeps_api_inside_the_container(self):
        compose = (Path(__file__).resolve().parents[1].parent / "bek-go2rtc" / "docker-compose.yml").read_text()
        self.assertIn('"8554:8554"', compose)
        self.assertNotIn("1984:1984", compose)
        self.assertNotIn("1984:", compose)


class Pump(unittest.TestCase):
    def setUp(self):
        restream.reset()
        self.td = tempfile.TemporaryDirectory()
        self.login = write_login(self.td.name)
        self.popens = []

        def fake_popen(argv, **kw):
            p = FakeProc(argv, **kw)
            self.popens.append(p)
            return p

        self.patches = [
            mock.patch.object(restream, "LOGIN", self.login),
            mock.patch.object(restream, "HOST", "127.0.0.1"),
            mock.patch.object(restream, "IDLE", 0.4),
            mock.patch.object(restream, "FIRST_WAIT", 2),
            mock.patch.object(restream.subprocess, "Popen", fake_popen),
        ]
        for p in self.patches: p.start()

    def tearDown(self):
        restream.reset()
        for p in self.patches: p.stop()
        self.td.cleanup()

    def test_shared_process_two_viewers(self):
        a = restream.attach()
        b = restream.attach()
        self.assertIsNotNone(a)
        self.assertIsNotNone(b)
        self.assertEqual(len(self.popens), 1)
        self.assertEqual(restream.viewers(), 2)
        self.assertTrue(restream.running())
        fa, fb = collect_jpegs(a, 2), collect_jpegs(b, 2)
        self.assertGreaterEqual(len(fa), 2)
        self.assertGreaterEqual(len(fb), 2)
        a.close(); b.close()

    def test_default_and_hd_are_separate_encoders(self):
        a = restream.attach()
        b = restream.attach("hd")
        self.assertIsNotNone(a)
        self.assertIsNotNone(b)
        self.assertEqual(len(self.popens), 2)
        self.assertEqual(restream.viewers(), 1)
        self.assertEqual(restream.viewers("hd"), 1)
        self.assertTrue(restream.running())
        self.assertTrue(restream.running("hd"))
        da, dh = " ".join(self.popens[0].argv), " ".join(self.popens[1].argv)
        self.assertIn("min(1280,iw)", da)
        self.assertIn("min(1920,iw)", dh)
        self.assertEqual(self.popens[0].argv[self.popens[0].argv.index("-r") + 1], "8")
        self.assertEqual(self.popens[1].argv[self.popens[1].argv.index("-r") + 1], "5")
        a.close()
        self.assertEqual(restream.viewers(), 0)
        self.assertEqual(restream.viewers("hd"), 1)
        self.assertTrue(restream.running("hd"))
        b.close()

    def test_idle_stop(self):
        a = restream.attach()
        self.assertTrue(restream.running())
        a.close()
        self.assertEqual(restream.viewers(), 0)
        deadline = time.time() + 3
        while time.time() < deadline and restream.running():
            time.sleep(0.05)
        self.assertFalse(restream.running())
        self.assertTrue(self.popens[0].poll() is not None or self.popens[0]._dead.is_set())

    def test_no_secrets_in_argv_or_logs(self):
        out, err = io.StringIO(), io.StringIO()
        with mock.patch.object(sys, "stdout", out), mock.patch.object(sys, "stderr", err):
            a = restream.attach()
            self.assertIsNotNone(a)
            a.close()
        logs = out.getvalue() + err.getvalue()
        argv = self.popens[0].argv
        blob = logs + " ".join(argv)
        self.assertNotIn(USER, blob)
        self.assertNotIn(PW, blob)
        self.assertNotIn("rtsp://", " ".join(argv))
        self.assertTrue(any(isinstance(x, str) and x.endswith(".ffconcat") for x in argv))

    def test_fallback_when_unconfigured(self):
        restream.reset()
        with mock.patch.object(restream, "LOGIN", str(Path(self.td.name) / "missing")):
            self.assertIsNone(restream.attach())
        self.assertEqual(self.popens, [])  # ffmpeg never started
        self.assertFalse(restream.running())

    def test_fallback_when_ffmpeg_dies(self):
        def boom(*a, **k): raise OSError("no bin")
        with mock.patch.object(restream.subprocess, "Popen", boom):
            out = io.StringIO()
            with mock.patch.object(sys, "stdout", out):
                self.assertIsNone(restream.attach())
            self.assertNotIn(PW, out.getvalue())
            self.assertNotIn(USER, out.getvalue())

    def test_fallback_refuses_doorbell_host(self):
        with mock.patch.object(restream, "HOST", "192.168.0.190"):
            out = io.StringIO()
            with mock.patch.object(sys, "stdout", out):
                self.assertIsNone(restream.attach())
            logs = out.getvalue()
            self.assertIn("restream: refused", logs)
            self.assertNotIn(PW, logs)
            self.assertEqual(self.popens, [])

    def test_snapshot_one_ffmpeg_and_cache(self):
        jpg = restream.snapshot()
        self.assertEqual(jpg, FakeProc.JPG)
        self.assertEqual(len(self.popens), 1)
        args = " ".join(self.popens[0].argv)
        self.assertIn("-frames:v", args)
        self.assertNotIn(USER, args)
        self.assertNotIn(PW, args)
        self.assertNotIn("rtsp://", args)
        self.assertEqual(restream.snapshot(), FakeProc.JPG)
        self.assertEqual(len(self.popens), 1)  # cached

    def test_snapshot_reuses_live_frame(self):
        a = restream.attach()
        self.assertIsNotNone(a)
        self.assertTrue(restream.wait_first(2))
        self.assertEqual(len(self.popens), 1)
        self.assertEqual(restream.snapshot(), FakeProc.JPG)
        self.assertEqual(len(self.popens), 1)  # no second ffmpeg
        a.close()

    def test_snapshot_refuses_camera_host(self):
        with mock.patch.object(restream, "HOST", "192.168.0.30"):
            out = io.StringIO()
            with mock.patch.object(sys, "stdout", out):
                self.assertIsNone(restream.snapshot())
            logs = out.getvalue()
            self.assertIn("restream: refused", logs)
            self.assertNotIn(PW, logs)
            self.assertNotIn(USER, logs)
        self.assertEqual(self.popens, [])
        with mock.patch.object(restream, "HOST", "192.168.0.190"):
            self.assertIsNone(restream.snapshot())
        self.assertEqual(self.popens, [])

    def test_snapshot_unconfigured_is_none(self):
        restream.reset()
        with mock.patch.object(restream, "LOGIN", str(Path(self.td.name) / "missing")):
            self.assertIsNone(restream.snapshot())
        self.assertEqual(self.popens, [])


class RealFfmpeg(unittest.TestCase):
    def setUp(self):
        restream.reset()
        self._idle = restream.IDLE
        restream.IDLE = 0.4

    def tearDown(self):
        restream.reset()
        restream.IDLE = self._idle

    @unittest.skipUnless(os.path.isfile("/usr/bin/ffmpeg") and os.access("/usr/bin/ffmpeg", os.X_OK), "no ffmpeg")
    def test_testpattern_is_about_1280x960(self):
        restream.INPUT = ["-f", "lavfi", "-i", "testsrc=size=2560x1920:rate=8"]
        with mock.patch.dict(os.environ, {"FFMPEG": "/usr/bin/ffmpeg"}):
            s = restream.attach()
            self.assertIsNotNone(s, "ffmpeg testsrc did not produce a frame")
            try:
                frames = collect_jpegs(s, 3, timeout=8)
                self.assertGreaterEqual(len(frames), 1)
                for jpg in frames:
                    self.assertEqual(jpeg_size(jpg), (1280, 960), jpeg_size(jpg))
            finally:
                s.close()

    @unittest.skipUnless(os.path.isfile("/usr/bin/ffmpeg") and os.access("/usr/bin/ffmpeg", os.X_OK), "no ffmpeg")
    def test_snapshot_testpattern_is_about_1280x960(self):
        restream.INPUT = ["-f", "lavfi", "-i", "testsrc=size=2560x1920:rate=8"]
        with mock.patch.dict(os.environ, {"FFMPEG": "/usr/bin/ffmpeg"}):
            jpg = restream.snapshot()
        self.assertIsNotNone(jpg)
        self.assertTrue(jpg.startswith(b"\xff\xd8") and jpg.endswith(b"\xff\xd9"))
        self.assertEqual(jpeg_size(jpg), (1280, 960), jpeg_size(jpg))

    @unittest.skipUnless(os.path.isfile("/usr/bin/ffmpeg") and os.access("/usr/bin/ffmpeg", os.X_OK), "no ffmpeg")
    def test_hd_testpattern_is_about_1920x1440(self):
        restream.INPUT = ["-f", "lavfi", "-i", "testsrc=size=2560x1920:rate=8"]
        with mock.patch.dict(os.environ, {"FFMPEG": "/usr/bin/ffmpeg"}):
            s = restream.attach("hd")
            self.assertIsNotNone(s, "hd ffmpeg testsrc did not produce a frame")
            try:
                frames = collect_jpegs(s, 3, timeout=8)
                self.assertGreaterEqual(len(frames), 1)
                for jpg in frames:
                    self.assertEqual(jpeg_size(jpg), (1920, 1440), jpeg_size(jpg))
            finally:
                s.close()
            jpg = restream.snapshot("hd")
        self.assertIsNotNone(jpg)
        self.assertEqual(jpeg_size(jpg), (1920, 1440), jpeg_size(jpg))

    @unittest.skipUnless(os.path.isfile("/usr/bin/ffmpeg") and os.access("/usr/bin/ffmpeg", os.X_OK), "no ffmpeg")
    def test_small_source_is_not_upscaled(self):
        restream.INPUT = ["-f", "lavfi", "-i", "testsrc=size=640x480:rate=8"]
        with mock.patch.dict(os.environ, {"FFMPEG": "/usr/bin/ffmpeg"}):
            s = restream.attach()
            self.assertIsNotNone(s)
            try:
                frames = collect_jpegs(s, 2, timeout=8)
                self.assertGreaterEqual(len(frames), 1)
                for jpg in frames:
                    self.assertEqual(jpeg_size(jpg), (640, 480), jpeg_size(jpg))
            finally:
                s.close()
            s = restream.attach("hd")
            try:
                frames = collect_jpegs(s, 2, timeout=8)
                self.assertGreaterEqual(len(frames), 1)
                for jpg in frames:
                    self.assertEqual(jpeg_size(jpg), (640, 480), jpeg_size(jpg))
            finally:
                s.close()


from test_ha import HA, JPG, FakeHA, BLINK_JPG, TOK
import ha


class HttpFallback(HA):
    """Live view falls back to the existing HA fluent stream when the restream is down."""

    def setUp(self):
        super().setUp()
        restream.reset()

    def tearDown(self):
        restream.reset()
        super().tearDown()

    def test_unconfigured_restream_uses_ha(self):
        self.configure()
        with mock.patch.object(restream, "LOGIN", "/no/such/tv-rtsp.login"):
            s = self.open_live()
            f = s.makefile("rb")
            self.assertIn(b" 200 ", f.readline())
            hdr = b""
            while (l := f.readline()) != b"\r\n":
                hdr += l
            self.assertIn(b"multipart/x-mixed-replace;boundary=frame", hdr)
            got = b""
            while got.count(JPG) < 2:
                got += f.read1(4096)
            s.close()
            self.assertGreaterEqual(FakeHA.S["streams"], 1)

    def test_failed_restream_falls_back_to_ha(self):
        self.configure()
        with tempfile.TemporaryDirectory() as d:
            path = write_login(d)
            def boom(*a, **k): raise OSError("no bin")
            with mock.patch.object(restream, "LOGIN", path), mock.patch.object(restream.subprocess, "Popen", boom):
                s = self.open_live()
                f = s.makefile("rb")
                self.assertIn(b" 200 ", f.readline())
                s.close()



    def test_ha_first_then_restream(self):
        self.configure()
        with tempfile.TemporaryDirectory() as d:
            path = write_login(d)
            popens = []
            def fake_popen(argv, **kw):
                p = FakeProc(argv, delay=0.6, **kw)
                popens.append(p)
                return p
            with mock.patch.object(restream, "LOGIN", path), mock.patch.object(restream, "HOST", "127.0.0.1"), \
                 mock.patch.object(restream, "IDLE", 0.4), mock.patch.object(restream.subprocess, "Popen", fake_popen):
                t0 = time.monotonic()
                s = self.open_live()
                f = s.makefile("rb")
                self.assertIn(b" 200 ", f.readline())
                self.assertLess(time.monotonic() - t0, 0.8, "live view should not wait for the restream")
                hdr = b""
                while (l := f.readline()) != b"\r\n":
                    hdr += l
                self.assertIn(b"multipart/x-mixed-replace;boundary=frame", hdr)
                got, end, saw_ha, saw_rs = b"", time.monotonic() + 4, False, False
                while time.monotonic() < end and not (saw_ha and saw_rs):
                    chunk = f.read1(4096)
                    if not chunk:
                        time.sleep(0.02)
                        continue
                    got += chunk
                    if JPG in got: saw_ha = True
                    if FakeProc.JPG in got: saw_rs = True
                self.assertTrue(saw_ha)
                self.assertTrue(saw_rs)
                self.assertTrue(ha.SLOTS.acquire(blocking=False))
                self.assertTrue(ha.SLOTS.acquire(blocking=False))
                ha.SLOTS.release(); ha.SLOTS.release()
                s.close()
                self.assertEqual(len(popens), 1)
                self.assertGreaterEqual(FakeHA.S["streams"], 1)

    def test_warm_restream_skips_ha(self):
        self.configure()
        with tempfile.TemporaryDirectory() as d:
            path = write_login(d)
            def fake_popen(argv, **kw):
                return FakeProc(argv, **kw)
            with mock.patch.object(restream, "LOGIN", path), mock.patch.object(restream, "HOST", "127.0.0.1"), \
                 mock.patch.object(restream, "IDLE", 0.4), mock.patch.object(restream.subprocess, "Popen", fake_popen):
                a = restream.attach()
                self.assertIsNotNone(a)
                self.assertTrue(restream.ready())
                streams0 = FakeHA.S["streams"]
                s = self.open_live()
                f = s.makefile("rb")
                self.assertIn(b" 200 ", f.readline())
                got, end = b"", time.monotonic() + 2
                while time.monotonic() < end and FakeProc.JPG not in got:
                    chunk = f.read1(4096)
                    if not chunk:
                        time.sleep(0.02)
                        continue
                    got += chunk
                s.close(); a.close()
                self.assertIn(FakeProc.JPG, got)
                self.assertEqual(FakeHA.S["streams"], streams0)


    def test_hd_query_starts_hd_encoder(self):
        self.configure()
        with tempfile.TemporaryDirectory() as d:
            path = write_login(d)
            popens = []
            def fake_popen(argv, **kw):
                p = FakeProc(argv, **kw)
                popens.append(p)
                return p
            with mock.patch.object(restream, "LOGIN", path), mock.patch.object(restream, "HOST", "127.0.0.1"), \
                 mock.patch.object(restream, "IDLE", 0.4), mock.patch.object(restream.subprocess, "Popen", fake_popen):
                a = restream.attach()
                self.assertIsNotNone(a)
                self.assertTrue(restream.ready())
                s = self.open_live("?hd=1")
                f = s.makefile("rb")
                self.assertIn(b" 200 ", f.readline())
                got, end = b"", time.monotonic() + 2
                while time.monotonic() < end and FakeProc.JPG not in got:
                    chunk = f.read1(4096)
                    if not chunk:
                        time.sleep(0.02)
                        continue
                    got += chunk
                s.close(); a.close()
                self.assertIn(FakeProc.JPG, got)
                self.assertEqual(len(popens), 2)
                args = popens[1].argv
                self.assertIn("min(1920,iw)", " ".join(args))
                self.assertEqual(args[args.index("-r") + 1], "5")
                self.assertEqual(args[args.index("-q:v") + 1], "3")
                self.assertNotIn(USER, " ".join(args))
                self.assertNotIn(PW, " ".join(args))
                self.assertNotIn("rtsp://", " ".join(args))

    def test_hybrid_waits_for_restream_after_empty_fallback(self):
        # HA ending immediately used to wait only 0.2s, then close the MJPEG with no JPEG.
        jpg = b"\xff\xd8\xff\x00hi\xff\xd9"
        class EmptyFB:
            def read(self, n=65536): return b""
            def close(self): pass
        class FakeRS:
            def __init__(self):
                self.enc = restream.enc()
                self.closed = False
            def read1(self, n=65536):
                return restream._part(jpg)
            def close(self):
                self.closed = True
        delayed = []
        def wait(seconds, profile=None):
            delayed.append(seconds)
            time.sleep(0.45)
            return True
        t0 = time.monotonic()
        with mock.patch.object(restream, "wait_first", wait), mock.patch.object(restream, "ready", return_value=False):
            h = restream.Hybrid(FakeRS(), EmptyFB())
            chunk = h.read1()
            h.close()
        self.assertGreaterEqual(time.monotonic() - t0, 0.4)
        self.assertTrue(delayed)
        self.assertGreaterEqual(delayed[0], 0.5)
        self.assertIn(jpg, chunk)

    def test_seed_jpeg_uses_cache_and_starts_no_ffmpeg(self):
        restream.reset()
        self.assertIsNone(restream.seed_jpeg())
        jpg = b"\xff\xd8\xff\x00seed\xff\xd9"
        with restream._SNAP_MU:
            restream._SNAP["default"] = (time.monotonic(), jpg)
        with mock.patch.object(restream, "_grab_ffmpeg", side_effect=AssertionError("must not start ffmpeg")):
            self.assertEqual(restream.seed_jpeg(), jpg)
        # expired cache is ignored
        with restream._SNAP_MU:
            restream._SNAP["default"] = (time.monotonic() - restream.SEED_TTL - 1, jpg)
        self.assertIsNone(restream.seed_jpeg())

    def test_prefixed_emits_still_then_upstream(self):
        still = b"\xff\xd8\xff\x00a\xff\xd9"
        later = b"\xff\xd8\xff\x00b\xff\xd9"
        class Up:
            headers = {"Content-Type": restream.CONTENT_TYPE}
            def __init__(self): self.closed = False; self.buf = restream._part(later)
            def read1(self, n=65536):
                out, self.buf = self.buf[:n], self.buf[n:]; return out
            def close(self): self.closed = True
        up = Up()
        p = restream.Prefixed(restream._part(still), up)
        data = b""
        while True:
            c = p.read1(32)
            if not c: break
            data += c
        p.close()
        self.assertIn(still, data)
        self.assertIn(later, data)
        self.assertLess(data.index(still), data.index(later))
        self.assertTrue(up.closed)


class FakeSnapAPI(http.server.BaseHTTPRequestHandler):
    JPG = b"\xff\xd8\xff\x00api-frame\xff\xd9"
    S = {"paths": []}

    def log_message(self, *a): pass

    def do_GET(self):
        FakeSnapAPI.S["paths"].append(self.path)
        if self.path.startswith("/api/frame.jpeg"):
            body = self.JPG
            self.send_response(200)
            self.send_header("Content-Type", "image/jpeg")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        self.send_response(404)
        self.end_headers()


class ApiSnap(unittest.TestCase):
    def setUp(self):
        restream.reset()
        FakeSnapAPI.S["paths"] = []
        self.httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), FakeSnapAPI)
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()
        self.base = "http://127.0.0.1:%d" % self.httpd.server_address[1]

    def tearDown(self):
        restream.reset()
        self.httpd.shutdown()
        self.httpd.server_close()

    def test_snapshot_uses_go2rtc_api_when_set(self):
        out = io.StringIO()
        with mock.patch.object(restream, "SNAP_API", self.base), mock.patch.object(sys, "stdout", out), \
             mock.patch.object(restream.subprocess, "Popen") as popen:
            jpg = restream.snapshot()
        self.assertEqual(jpg, FakeSnapAPI.JPG)
        popen.assert_not_called()
        self.assertTrue(any(p.startswith("/api/frame.jpeg?src=doorbell") for p in FakeSnapAPI.S["paths"]))
        logs = out.getvalue()
        self.assertNotIn(USER, logs)
        self.assertNotIn(PW, logs)

    def test_api_camera_host_never_contacted(self):
        with mock.patch.object(restream, "SNAP_API", "http://192.168.0.30:1984"), \
             mock.patch.object(restream, "LOGIN", "/no/such/login"):
            self.assertIsNone(restream.snapshot())
        self.assertEqual(FakeSnapAPI.S["paths"], [])


class HttpSnap(HA):
    """Front-door stills come from the restream; Blink stills and HA fallback stay as they were."""

    def setUp(self):
        super().setUp()
        restream.reset()
        self.td = tempfile.TemporaryDirectory()
        self.login = write_login(self.td.name)
        self.popens = []

        def fake_popen(argv, **kw):
            p = FakeProc(argv, **kw)
            self.popens.append(p)
            return p

        self.patches = [
            mock.patch.object(restream, "LOGIN", self.login),
            mock.patch.object(restream, "HOST", "127.0.0.1"),
            mock.patch.object(restream, "IDLE", 0.4),
            mock.patch.object(restream, "SNAP_TTL", 5),
            mock.patch.object(restream.subprocess, "Popen", fake_popen),
        ]
        for p in self.patches: p.start()

    def tearDown(self):
        restream.reset()
        for p in self.patches: p.stop()
        self.td.cleanup()
        super().tearDown()

    def test_doorbell_snapshot_from_restream_skips_ha(self):
        self.configure()
        st, body, h = self.lk("/doorbell/snapshot.jpg")
        self.assertEqual((st, body, h["Content-Type"], h["Cache-Control"]), (200, FakeProc.JPG, "image/jpeg", "no-store"))
        self.assertNotIn("/api/camera_proxy/camera.front_door_fluent", FakeHA.S["paths"])
        self.assertTrue(self.popens)

    def test_front_door_camera_path_from_restream(self):
        self.configure()
        st, body, h = self.lk("/camera/front_door_fluent/snapshot.jpg")
        self.assertEqual((st, body, h["Content-Type"]), (200, FakeProc.JPG, "image/jpeg"))
        self.assertNotIn("/api/camera_proxy/camera.front_door_fluent", FakeHA.S["paths"])

    def test_restream_snapshot_works_without_ha_token(self):
        st, body, _ = self.lk("/doorbell/snapshot.jpg")
        self.assertEqual((st, body), (200, FakeProc.JPG))
        st2, body2, _ = self.lk("/camera/front_door_fluent/snapshot.jpg")
        self.assertEqual((st2, body2), (200, FakeProc.JPG))
        self.assertEqual(FakeHA.S["paths"], [])

    def test_blink_still_uses_ha(self):
        self.configure()
        st, body, _ = self.lk("/camera/blink_kitchen/snapshot.jpg")
        self.assertEqual((st, body), (200, BLINK_JPG))
        self.assertIn("/api/camera_proxy/camera.blink_kitchen", FakeHA.S["paths"])
        self.assertNotEqual(body, FakeProc.JPG)

    def test_no_secrets_in_snapshot_logs(self):
        out, err = io.StringIO(), io.StringIO()
        with mock.patch.object(sys, "stdout", out), mock.patch.object(sys, "stderr", err):
            self.assertEqual(self.lk("/doorbell/snapshot.jpg")[1], FakeProc.JPG)
        blob = out.getvalue() + err.getvalue() + " ".join(self.popens[0].argv)
        self.assertNotIn(USER, blob)
        self.assertNotIn(PW, blob)
        self.assertNotIn(TOK, blob)
        self.assertNotIn("rtsp://", " ".join(self.popens[0].argv))


if __name__ == "__main__":
    unittest.main(verbosity=2)
