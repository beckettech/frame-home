"""Tests for 0.4.x ha.py: doorbell + Cameras tile (Setup token, snapshot/MJPEG, press/motion, Blink stills) against a fake HA
(HTTP + websocket + services) on 127.0.0.1. Offline. Run: python3 -B test_ha.py"""
import base64, contextlib, datetime, hashlib, http.server, io, json, os, socket, sys, threading, time, unittest, urllib.parse, urllib.request
from unittest import mock
from test_app import get
from test_v11 import V11, LK, app  # sets FRAME_HOME_DATA to a temp dir first
import ha

TOK = "eyJhbGciOiJIUzI1NiJ9.SECRETha-token-PAYLOAD.sig_" + "x" * 40
JPG = b"\xff\xd8\xff\xe0fake-jpeg\xff\xd9"
STATES = [
    {"entity_id": "camera.front_door_clear", "attributes": {"friendly_name": "Front Door Clear"}},
    {"entity_id": "camera.front_door_fluent", "attributes": {"friendly_name": "Front Door"}},
    {"entity_id": "camera.blink_kitchen", "attributes": {"friendly_name": "Kitchen", "brand": "Blink",
                                                         "attribution": "Data provided by immedia-semi.com"}},
    {"entity_id": "camera.yard_cam", "attributes": {"friendly_name": "Yard", "brand": "Reolink"}},
    {"entity_id": "binary_sensor.front_door_visitor"}, {"entity_id": "binary_sensor.front_door_motion"},
    {"entity_id": "binary_sensor.front_door_person"}, {"entity_id": "binary_sensor.other_motion"},
]
BLINK_JPG = b"\xff\xd8\xff\xe0blink-jpeg\xff\xd9"
MAIL_GIF = b"GIF89a-fake-informed-delivery"


def ws_frame(obj):  # server -> client: unmasked text
    d = json.dumps(obj).encode(); n = len(d)
    return bytes([0x81]) + (bytes([n]) if n < 126 else bytes([126]) + n.to_bytes(2, "big")) + d


def ws_read(f):  # client -> server: masked
    h = f.read(2); n = h[1] & 0x7F
    if n == 126: n = int.from_bytes(f.read(2), "big")
    m = f.read(4); d = bytes(b ^ m[i % 4] for i, b in enumerate(f.read(n)))
    return h[0] & 0x0F, d


class FakeHA(http.server.BaseHTTPRequestHandler):
    S = {}

    def log_message(self, *a): pass

    def do_GET(self):
        S = FakeHA.S; S["paths"].append(self.path)
        if self.path == "/api/websocket": return self.ws()
        if self.headers.get("Authorization") != "Bearer " + TOK: self.send_response(401); self.end_headers(); return
        states = S.get("mail_states") or STATES
        if self.path == "/api/states": body, ct = json.dumps(states).encode(), "application/json"
        elif self.path.startswith("/api/states/"):
            eid = urllib.parse.unquote(self.path[len("/api/states/"):])
            st = next((s for s in states if isinstance(s, dict) and s.get("entity_id") == eid), None)
            if not st: self.send_response(404); self.end_headers(); return
            body, ct = json.dumps(st).encode(), "application/json"
        elif self.path == "/api/camera_proxy/camera.front_door_fluent": body, ct = JPG, "image/jpeg"
        elif self.path == "/api/camera_proxy/camera.blink_kitchen": body, ct = BLINK_JPG, "image/jpeg"
        elif (self.path == "/api/camera_proxy/camera.mail_usps_camera"
              or self.path.startswith("/api/camera_proxy/camera.") and self.path.endswith("_mail_usps_camera")):
            body, ct = S.get("mail_gif", (MAIL_GIF, "image/gif"))
        elif self.path == "/api/camera_proxy_stream/camera.front_door_fluent": return self.mjpeg()
        else: self.send_response(404); self.end_headers(); return
        self.send_response(200); self.send_header("Content-Type", ct); self.send_header("Content-Length", str(len(body))); self.end_headers(); self.wfile.write(body)

    def do_POST(self):
        S = FakeHA.S; S.setdefault("posts", []).append(self.path)
        n = int(self.headers.get("Content-Length") or 0); body = self.rfile.read(n) if n else b""
        S.setdefault("bodies", []).append(body)
        if self.headers.get("Authorization") != "Bearer " + TOK: self.send_response(401); self.end_headers(); return
        if self.path == "/api/services/blink/trigger_camera":
            S["triggers"] = S.get("triggers", 0) + 1
            self.send_response(200); self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", "2"); self.end_headers(); self.wfile.write(b"[]"); return
        if self.path == "/api/services/button/press":
            S["buttons"] = S.get("buttons", 0) + 1
            self.send_response(200); self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", "2"); self.end_headers(); self.wfile.write(b"[]"); return
        self.send_response(404); self.end_headers()

    def mjpeg(self):
        self.send_response(200); self.send_header("Content-Type", "multipart/x-mixed-replace;boundary=frame"); self.end_headers()
        FakeHA.S["streams"] += 1
        try:
            for i in range(2000):  # until the viewer (our proxy) hangs up
                self.wfile.write(b"--frame\r\nContent-Type: image/jpeg\r\nContent-Length: %d\r\n\r\n" % len(JPG) + JPG + b"\r\n"); time.sleep(0.02)
        except OSError: FakeHA.S["closed"].set()

    def ws(self):
        acc = base64.b64encode(hashlib.sha1((self.headers["Sec-WebSocket-Key"] + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").encode()).digest()).decode()
        self.wfile.write(f"HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: {acc}\r\n\r\n".encode())
        self.close_connection = True
        self.wfile.write(ws_frame({"type": "auth_required", "ha_version": "2026.11.0"}))
        auth = json.loads(ws_read(self.rfile)[1])
        if auth.get("access_token") != TOK: self.wfile.write(ws_frame({"type": "auth_invalid", "message": "Invalid access token or password"})); return
        self.wfile.write(ws_frame({"type": "auth_ok"}))
        sub = json.loads(ws_read(self.rfile)[1]); FakeHA.S["sub"] = sub
        self.wfile.write(ws_frame({"id": sub["id"], "type": "result", "success": True, "result": None}))
        FakeHA.S["ws"] = self.wfile; FakeHA.S["up"].set()
        try:
            while True:
                op, d = ws_read(self.rfile)
                if op == 8 or not d and op != 9: break
        except Exception: pass


def change(eid, old, new):
    return {"id": 1, "type": "event", "event": {"event_type": "state_changed", "data": {"entity_id": eid, "old_state": old and {"state": old}, "new_state": {"state": new}}}}


class HA(V11):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.fake = http.server.ThreadingHTTPServer(("127.0.0.1", 0), FakeHA); threading.Thread(target=cls.fake.serve_forever, daemon=True).start()
        cls.pu = mock.patch.object(ha, "URL", "http://127.0.0.1:%d" % cls.fake.server_address[1]); cls.pu.start()
        cls.pr = mock.patch.object(ha, "REFRESH_AFTER", 0); cls.pr.start()  # the delayed refresh has its own test

    @classmethod
    def tearDownClass(cls):
        with contextlib.suppress(OSError): os.remove(os.path.join(app.DATA, "ha.token"))
        ha.reset(); cls.pr.stop(); cls.pu.stop(); cls.fake.shutdown(); cls.fake.server_close(); super().tearDownClass()

    _watcher = False

    def setUp(self):
        super().setUp()
        with contextlib.suppress(OSError): os.remove(os.path.join(app.DATA, "ha.token"))
        ha.reset(); ha.STATE.update(lastPress=None, lastMotion=None)
        if HA._watcher:  # shared watcher parks on no token; wait so status tests see ws=off
            deadline = time.time() + 5  # a watcher still mid-connect with the old token can come up after reset(): kick it again
            while time.time() < deadline and (ha.STATE["ws"] != "off" or ha.WAKE.is_set()):
                if ha.STATE["ws"] == "connected": ha.reset()
                time.sleep(0.05)
        ha.CACHE.clear()
        FakeHA.S.clear(); FakeHA.S.update(paths=[], posts=[], bodies=[], triggers=0, buttons=0,
                                          streams=0, closed=threading.Event(), up=threading.Event(), ws=None)

    def lk(self, path): return self.req(path, headers={"X-Live-Key": LK})
    def configure(self):
        r = self.j(self.post("/api/ha/token", {"token": TOK})); app.WRITE_LAST.clear(); self.assertEqual(r, (200, {"ok": True, "token": "set"}))

    def ensure_watcher(self):
        self.configure()
        if not HA._watcher:
            threading.Thread(target=ha.watcher, daemon=True).start(); HA._watcher = True
        self.assertTrue(FakeHA.S["up"].wait(10), "watcher never subscribed")

    def open_live(self, query=""):
        q = query if (not query or query.startswith("?")) else "?" + query
        s = socket.create_connection(("127.0.0.1", self.srv.server_address[1]), timeout=5)
        s.sendall(f"GET /doorbell/live{q} HTTP/1.1\r\nHost: x\r\nX-Live-Key: {LK}\r\n\r\n".encode()); return s


class Setup(HA):
    def test_unconfigured(self):
        for p in ("/doorbell/snapshot.jpg", "/doorbell/live"): self.assertEqual(self.j(self.lk(p)), (503, {"err": "not configured"}), p)
        st, s = self.j(self.lk("/doorbell/status.json")); self.assertEqual((st, s["token"], s["ws"], s["lastPress"]), (200, "not set", "off", None))
        self.assertEqual(FakeHA.S["paths"], [])  # HA never contacted without a token

    def test_frame_route_rules(self):  # same key, CORS and proxy rules as /live/*
        self.configure()
        for p in ("/doorbell/snapshot.jpg", "/doorbell/live", "/doorbell/status.json"):
            self.assertEqual(self.req(p)[0], 401, p); self.assertEqual(self.req(p, headers={"X-Live-Key": "x" * 20})[0], 401, p)
            self.assertEqual(self.req(p + "?k=" + app.secret("frame.key"))[0], 401, p)  # the frame.key lane is not this lane
            self.assertEqual(self.req(p, headers={"X-Live-Key": LK, "X-Forwarded-For": "1.2.3.4"})[0], 403, p)
            self.assertEqual(self.req(p, headers=self.ck)[0], 401, p)  # a phone cookie isn't a live key
        st, _, h = self.req("/doorbell/snapshot.jpg", headers={"X-Live-Key": LK, "Origin": app.LIVE_ORIGIN})
        self.assertEqual((st, h["Access-Control-Allow-Origin"]), (200, app.LIVE_ORIGIN))
        self.assertEqual(self.req("/doorbell/snapshot.jpg?k=" + LK)[0], 200)  # ?k= for an <img> or curl, as /live/door.jpg

    def test_token_setup(self):
        self.assertEqual(self.j(self.post("/api/ha/token", {"token": TOK}, self.ce)), (403, {"error": "alex only"})); app.WRITE_LAST.clear()
        self.assertEqual(self.req("/api/ha/token", {"token": TOK})[0], 401)  # no device
        self.assertEqual(self.req("/api/ha/token", {"token": TOK}, {"X-Frame-Admin": "", **self.ck})[0], 403)
        for bad in ("short", "has space " * 5, 5, None, "x" * 1025):
            self.assertEqual(self.j(self.post("/api/ha/token", {"token": bad})), (400, {"error": "invalid", "field": "token"}), bad); app.WRITE_LAST.clear()
        self.assertFalse(os.path.exists(os.path.join(app.DATA, "ha.token")))
        self.configure(); p = os.path.join(app.DATA, "ha.token")
        self.assertEqual(os.stat(p).st_mode & 0o777, 0o600); self.assertEqual(get(p), TOK + "\n")
        self.assertEqual(self.j(self.req("/api/ha", headers=self.ce))[1]["token"], "set")  # Sam sees set / not set only
        self.assertEqual(self.j(self.post("/api/ha/token", {"clear": True})), (200, {"ok": True, "token": "not set"})); self.assertFalse(os.path.exists(p))


class Proxy(HA):
    def test_snapshot(self):
        self.configure()
        st, body, h = self.lk("/doorbell/snapshot.jpg")
        self.assertEqual((st, body, h["Content-Type"], h["Cache-Control"]), (200, JPG, "image/jpeg", "no-store"))
        self.assertIn("/api/camera_proxy/camera.front_door_fluent", FakeHA.S["paths"])  # auto-picked the fluent (sub) camera
        self.assertEqual(self.j(self.lk("/doorbell/status.json"))[1]["camera"], "camera.front_door_fluent")
        with mock.patch.object(ha, "CAMERA", "camera.nope"): self.assertEqual(self.j(self.lk("/doorbell/snapshot.jpg")), (503, {"err": "http-404"}))
        with mock.patch.object(ha, "CAMERA", "camera.x/../../api/states"): self.assertEqual(self.j(self.lk("/doorbell/snapshot.jpg")), (503, {"err": "no camera"}))
        with open(os.path.join(app.DATA, "ha.token"), "w") as f: f.write("w" * 40)  # HA refuses it
        self.assertEqual(self.j(self.lk("/doorbell/snapshot.jpg")), (503, {"err": "http-401"}))

    def test_ha_down(self):
        self.configure()
        with mock.patch.object(ha, "URL", "http://127.0.0.1:9"): self.assertEqual(self.j(self.lk("/doorbell/snapshot.jpg")), (503, {"err": "net"}))

    def test_mjpeg_passthrough_and_close(self):
        self.configure(); s = self.open_live(); f = s.makefile("rb")
        self.assertIn(b" 200 ", f.readline()); hdr = b""
        while (l := f.readline()) != b"\r\n": hdr += l
        self.assertIn(b"multipart/x-mixed-replace;boundary=frame", hdr); self.assertNotIn(b"Content-Length", hdr)
        got = b""
        while got.count(JPG) < 3: got += f.read1(4096)  # frames arrive one by one, not buffered to the end
        s2 = self.open_live(); time.sleep(0.3)
        self.assertEqual(self.j(self.lk("/doorbell/live")), (503, {"err": "busy"}))  # 2 viewers at most
        f.close(); s.close(); s2.close()
        self.assertTrue(FakeHA.S["closed"].wait(5), "upstream still open after the viewer left")
        self.assertEqual(FakeHA.S["streams"], 2)
        s3 = self.open_live(); self.assertIn(b" 200 ", s3.makefile("rb").readline()); s3.close()  # the slots came back


class Press(HA):
    def test_press_reaches_check_in_and_no_token_leaks(self):
        out, err = io.StringIO(), io.StringIO()
        with mock.patch.object(sys, "stdout", out), mock.patch.object(sys, "stderr", err):
            self.ensure_watcher()
            self.assertEqual(FakeHA.S["sub"], {"id": 1, "type": "subscribe_events", "event_type": "state_changed"})
            ws = FakeHA.S["ws"]
            for m in (change("binary_sensor.other_visitor", "off", "on"), change("binary_sensor.front_door_visitor", "unavailable", "on"),
                      change("binary_sensor.front_door_visitor", "on", "on"), change("binary_sensor.front_door_visitor", "off", "on")):
                ws.write(ws_frame(m))
            deadline = time.time() + 5
            while time.time() < deadline and not self.polled(): time.sleep(0.1)
            evs = self.polled()
            self.assertEqual(len(evs), 1, evs); e = evs[0]
            self.assertEqual({k: e[k] for k in ("type", "kind", "chime", "quiet", "title", "src", "ttl")},
                             {"type": "door", "kind": "ring", "chime": "door", "quiet": "soft", "title": "Someone is at the door", "src": "ha", "ttl": 120})
            st = self.j(self.lk("/doorbell/status.json"))[1]
            self.assertEqual((st["ws"], st["visitor"]), ("connected", "binary_sensor.front_door_visitor")); self.assertAlmostEqual(st["lastPress"], time.time(), delta=5)
            # HA drops the socket: the watcher comes back by itself
            FakeHA.S["up"].clear(); ws.write(b"\x88\x00")
            self.assertTrue(FakeHA.S["up"].wait(15), "no reconnect")
            ws = FakeHA.S["ws"]; ws.write(ws_frame(change("binary_sensor.front_door_visitor", "off", "on")))
            deadline = time.time() + 5
            while time.time() < deadline and len(self.polled()) < 2: time.sleep(0.1)
            self.assertEqual(len(self.polled()), 2)
            # a wrong token: auth fails, short code only
            FakeHA.S["up"].clear()
            with open(os.path.join(app.DATA, "ha.token"), "w") as f: f.write("w" * 40)
            ha.reset(); time.sleep(1)
            self.assertEqual(self.j(self.lk("/doorbell/status.json"))[1]["err"], "http-401")  # /api/states refused it first
            self.lk("/doorbell/snapshot.jpg"); self.lk("/doorbell/live")
            with open(os.path.join(app.DATA, "ha.token"), "w") as f: f.write(TOK)
            ha.reset(); self.assertTrue(FakeHA.S["up"].wait(10))
            self.lk("/doorbell/snapshot.jpg")
            bodies = b"".join(self.req(p, headers=dict(self.ck, **{"X-Live-Key": LK}))[1] for p in
                              ("/api/ha", "/api/door", "/api/status", "/doorbell/status.json", "/live/events?since=0", "/frame/today.json?k=" + app.secret("frame.key")))
        logs = out.getvalue() + err.getvalue()
        self.assertIn("ha: connected", logs); self.assertIn("ha: http-401", logs)
        for secret in (TOK, "SECRETha", "w" * 40):
            self.assertNotIn(secret, logs); self.assertNotIn(secret.encode(), bodies)
            self.assertNotIn(secret, get(os.path.join(app.DATA, "audit.log")))
        self.assertFalse(any(TOK in p for p in FakeHA.S["paths"]))  # never in a URL



class Motion(HA):
    def test_motion_events_and_cooldown(self):
        with mock.patch.object(ha, "COOLDOWN", 60):
            self.ensure_watcher()
            ws = FakeHA.S["ws"]
            st = self.j(self.lk("/doorbell/status.json"))[1]
            self.assertEqual(sorted(st["motion"]), ["binary_sensor.front_door_motion", "binary_sensor.front_door_person"])
            self.assertEqual((st["cooldown"], st["lastMotion"]), (60, None))

            def kinds(): return [e["kind"] for e in self.polled() if e["type"] == "door" and e.get("src") == "ha"]
            def wait_kinds(n, timeout=5):
                deadline = time.time() + timeout
                while time.time() < deadline and len(kinds()) < n: time.sleep(0.05)
                return kinds()

            # motion emits
            ws.write(ws_frame(change("binary_sensor.front_door_motion", "off", "on")))
            self.assertEqual(wait_kinds(1), ["motion"])
            ev = next(e for e in self.polled() if e["kind"] == "motion")
            self.assertEqual({k: ev[k] for k in ("type", "kind", "title", "src", "ttl")},
                             {"type": "door", "kind": "motion", "title": "Motion at the front door", "src": "ha", "ttl": 45})
            self.assertIn("id", ev); self.assertIn("at", ev); self.assertNotIn("snap", ev)
            self.assertAlmostEqual(self.j(self.lk("/doorbell/status.json"))[1]["lastMotion"], time.time(), delta=5)

            # second motion inside cooldown dropped; on->on ignored; other device's motion ignored
            before = len(kinds())
            for m in (change("binary_sensor.front_door_motion", "off", "on"),
                      change("binary_sensor.front_door_motion", "on", "on"),
                      change("binary_sensor.other_motion", "off", "on")):
                ws.write(ws_frame(m))
            time.sleep(0.3); self.assertEqual(len(kinds()), before)

            # ring right after motion still emits (ring is never suppressed)
            ws.write(ws_frame(change("binary_sensor.front_door_visitor", "off", "on")))
            self.assertEqual(wait_kinds(before + 1)[-1], "ring")

            # motion right after a ring is dropped
            before = len(kinds())
            ws.write(ws_frame(change("binary_sensor.front_door_motion", "off", "on")))
            time.sleep(0.3); self.assertEqual(len(kinds()), before)

            # after cooldown, motion emits again; AI person sensor counts
            ha.STATE["lastMotion"] = int(time.time()) - 61
            ha.STATE["lastPress"] = int(time.time()) - 61
            ws.write(ws_frame(change("binary_sensor.front_door_person", "off", "on")))
            self.assertEqual(wait_kinds(before + 1)[-1], "motion")


    def test_driveway_motion_pops_the_driveway_and_the_door_wins(self):  # 0.5.1: Alex 1:25 PM
        with mock.patch.object(ha, "COOLDOWN", 60):
            self.ensure_watcher(); ws = FakeHA.S["ws"]; ha.STATE.update(lastDriveway=None)
            st = self.j(self.lk("/doorbell/status.json"))[1]; self.assertEqual((st["driveway"], st["lastDriveway"]), ("binary_sensor.driveway_motion", None))
            def evs(): return [e for e in self.polled() if e.get("src") == "ha"]
            def wait_n(n, timeout=5):
                deadline = time.time() + timeout
                while time.time() < deadline and len(evs()) < n: time.sleep(0.05)
                return evs()
            n0 = len(evs())
            ws.write(ws_frame(change("binary_sensor.driveway_motion", "off", "on")))
            ev = wait_n(n0 + 1)[-1]
            self.assertEqual({k: ev[k] for k in ("type", "kind", "title", "src", "ttl", "cam", "chime", "quiet")},
                             {"type": "camera", "kind": "driveway_motion", "title": "Motion in the driveway", "src": "ha", "ttl": 45, "cam": "driveway", "chime": "soft", "quiet": "none"})
            self.assertEqual(ev["snapshot"], "/camera/driveway/snapshot.jpg?t=%d" % ev["at"])
            self.assertEqual((FakeHA.S["triggers"], FakeHA.S["posts"]), (0, []))  # never a wake or any HA service call
            # inside the cooldown: a second driveway motion and on->on are dropped
            for m in (change("binary_sensor.driveway_motion", "off", "on"), change("binary_sensor.driveway_motion", "on", "on")): ws.write(ws_frame(m))
            time.sleep(0.3); self.assertEqual(len(evs()), n0 + 1)
            # the door wins: a ring and door motion still emit right after driveway motion...
            ws.write(ws_frame(change("binary_sensor.front_door_visitor", "off", "on"))); self.assertEqual(wait_n(n0 + 2)[-1]["kind"], "ring")
            # ...and driveway motion right after a ring (or door motion) is dropped, even past its own cooldown
            ha.STATE["lastDriveway"] = int(time.time()) - 61
            ws.write(ws_frame(change("binary_sensor.driveway_motion", "off", "on"))); time.sleep(0.3); self.assertEqual(len(evs()), n0 + 2)
            ha.STATE.update(lastPress=int(time.time()) - 61, lastMotion=int(time.time()) - 5, lastDriveway=int(time.time()) - 61)
            ws.write(ws_frame(change("binary_sensor.driveway_motion", "off", "on"))); time.sleep(0.3); self.assertEqual(len(evs()), n0 + 2)
            ha.STATE.update(lastMotion=int(time.time()) - 61)
            ws.write(ws_frame(change("binary_sensor.driveway_motion", "off", "on"))); self.assertEqual(wait_n(n0 + 3)[-1]["kind"], "driveway_motion")
        with mock.patch.object(ha, "DRIVEWAY", ""):  # configurable: empty turns it off
            ha.STATE.update(lastDriveway=None, lastPress=None, lastMotion=None); n = len(evs())
            ws.write(ws_frame(change("binary_sensor.driveway_motion", "off", "on"))); time.sleep(0.3); self.assertEqual(len(evs()), n)
        with mock.patch.object(ha, "DRIVEWAY", "binary_sensor.drive_cam_motion"), mock.patch.object(ha, "DRIVEWAY_CAM", "drive_cam"):
            ws.write(ws_frame(change("binary_sensor.drive_cam_motion", "off", "on")))
            self.assertEqual(wait_n(n + 1)[-1]["snapshot"][:30], "/camera/drive_cam/snapshot.jpg")


class Cameras(HA):
    def test_list_shape_and_order(self):
        self.configure()
        st, body = self.j(self.lk("/cameras.json"))
        self.assertEqual(st, 200)
        self.assertEqual(body, [
            {"id": "front_door_fluent", "name": "Front Door", "kind": "doorbell", "live": True},
            {"id": "blink_kitchen", "name": "Kitchen", "kind": "blink", "live": False, "wake": True},
        ])  # Reolink yard_cam is not Blink; clear/fluent non-doorbell fluent is the doorbell pick

    def test_battery_blink_snapshot_never_wakes(self):  # Alex 10:38: cached thumbnail only, on every tile / grid / page-load pull
        self.configure()
        for _ in range(3):
            ha.CACHE.clear(); st, body, _ = self.lk("/camera/blink_kitchen/snapshot.jpg")
            self.assertEqual((st, body), (200, BLINK_JPG))
        self.assertEqual((FakeHA.S["triggers"], FakeHA.S["buttons"], FakeHA.S["posts"]), (0, 0, []))
        self.assertEqual(FakeHA.S["paths"].count("/api/camera_proxy/camera.blink_kitchen"), 3)

    def wake(self, cid, **h): return self.j(self.req("/camera/%s/wake" % cid, headers=dict({"X-Live-Key": LK}, **h), method="POST"))

    def test_wake_unlimited_with_inflight_dedupe(self):  # 0.5.1: Alex 1:23 PM, no wake limit; one HA call per wake in flight
        self.configure(); ha.WOKE.clear(); ha.WAKING.clear()
        self.lk("/camera/blink_kitchen/snapshot.jpg"); self.assertIn("blink_kitchen", ha.CACHE)
        self.assertEqual(self.wake("blink_kitchen"), (202, {"wait": 0, "shared": False}))
        self.assertEqual(FakeHA.S["triggers"], 1); self.assertIn(b'"camera.blink_kitchen"', FakeHA.S["bodies"][0])
        self.assertNotIn("blink_kitchen", ha.CACHE)  # the next snapshot is the fresh thumbnail
        self.assertEqual(self.wake("blink_kitchen"), (202, {"wait": 0, "shared": True}))  # < 5 s later: joins it, no second HA call
        self.assertEqual(FakeHA.S["triggers"], 1)
        ha.WAKING.add("blink_kitchen"); ha.WOKE["blink_kitchen"] -= 60  # still in flight (slow HA): still shared
        self.assertEqual(self.wake("blink_kitchen"), (202, {"wait": 0, "shared": True})); self.assertEqual(FakeHA.S["triggers"], 1)
        ha.WAKING.clear()
        for n in (2, 3, 4):  # no 60 s gap any more: every wake after the 5 s window asks HA
            ha.WOKE["blink_kitchen"] -= 6
            st, body = self.wake("blink_kitchen"); self.assertEqual((st, body), (202, {"wait": 0, "shared": False})); self.assertEqual(FakeHA.S["triggers"], n)
        self.assertEqual(set(FakeHA.S["posts"]), {"/api/services/blink/trigger_camera"})  # no PTZ / move / any other service
        self.assertFalse(hasattr(ha, "WAKE_GAP")); self.assertEqual(ha.WAKING, set())

    def test_fast_loop_refresh_after_wake_and_1s_cache(self):  # 0.5.1: TV split view polls the Driveway every 1 s
        self.configure(); ha.WOKE.clear(); ha.WAKING.clear(); ha.REFRESHING.clear()
        self.lk("/camera/blink_kitchen/snapshot.jpg"); n = FakeHA.S["paths"].count("/api/camera_proxy/camera.blink_kitchen")
        with mock.patch.object(ha, "REFRESH_AFTER", 0.2):
            self.assertEqual(self.wake("blink_kitchen")[0], 202)
            self.assertEqual(self.wake("blink_kitchen")[1]["shared"], True)  # deduped: one trigger, one refresh
            self.assertEqual(ha.REFRESHING, {"blink_kitchen"})
            for _ in range(50):
                if not ha.REFRESHING: break
                time.sleep(0.05)
        self.assertEqual(ha.REFRESHING, set())
        self.assertEqual(FakeHA.S["posts"], ["/api/services/blink/trigger_camera", "/api/services/homeassistant/update_entity"])
        self.assertIn(b'"camera.blink_kitchen"', FakeHA.S["bodies"][1])
        self.assertNotIn("blink_kitchen", ha.CACHE)  # after the refresh, the next snapshot goes to HA
        self.lk("/camera/blink_kitchen/snapshot.jpg"); self.lk("/camera/blink_kitchen/snapshot.jpg")
        self.assertEqual(FakeHA.S["paths"].count("/api/camera_proxy/camera.blink_kitchen"), n + 1)  # still cached within 1 s
        with ha.CACHE_MU: ha.CACHE["blink_kitchen"] = (time.time() - 1.5,) + ha.CACHE["blink_kitchen"][1:]
        self.lk("/camera/blink_kitchen/snapshot.jpg")
        self.assertEqual(FakeHA.S["paths"].count("/api/camera_proxy/camera.blink_kitchen"), n + 2)  # 1 s cache right after a wake
        ha.WOKE["blink_kitchen"] -= 120
        with ha.CACHE_MU: ha.CACHE["blink_kitchen"] = (time.time() - 1.5,) + ha.CACHE["blink_kitchen"][1:]
        self.lk("/camera/blink_kitchen/snapshot.jpg")
        self.assertEqual(FakeHA.S["paths"].count("/api/camera_proxy/camera.blink_kitchen"), n + 2)  # later: normal 10 s cache
        self.assertNotIn("/api/services/blink/save_video", FakeHA.S["posts"])

    def test_wake_failure_can_retry_at_once(self):
        self.configure(); ha.WOKE.clear(); ha.WAKING.clear()
        with mock.patch.object(ha, "trigger_blink", return_value=False):
            self.assertEqual(self.wake("blink_kitchen"), (503, {"err": "ha"}))
        self.assertEqual((ha.WOKE, ha.WAKING), ({}, set()))
        self.assertEqual(self.wake("blink_kitchen"), (202, {"wait": 0, "shared": False}))

    def test_wake_refuses_doorbell_wired_unknown_and_strangers(self):
        self.configure(); ha.WOKE.clear()
        for cid in ("front_door_fluent", "yard_cam", "nope", "Blink_Kitchen", "blink_kitchen%2F..%2Fx"):
            self.assertEqual(self.req("/camera/%s/wake" % cid, headers={"X-Live-Key": LK}, method="POST")[0], 404, cid)
        self.assertEqual(self.req("/camera/blink_kitchen/wake", method="POST")[0], 401)
        self.assertEqual(self.req("/camera/blink_kitchen/wake", headers={"X-Live-Key": LK, "X-Forwarded-For": "1.2.3.4"}, method="POST")[0], 403)
        st, _, h = self.req("/camera/blink_kitchen/wake", headers={"Origin": app.LIVE_ORIGIN}, method="OPTIONS")
        self.assertEqual(st, 204); self.assertIn("POST", h["Access-Control-Allow-Methods"])
        self.assertEqual(FakeHA.S["triggers"], 0)

    def test_wired_blink_wakes_too(self):  # 0.5.1: Alex 1:31 PM, Indoor Cam included, same path, no limit, same dedupe
        self.configure(); ha.WOKE.clear(); ha.WAKING.clear()
        with mock.patch.object(ha, "WIRED", ["blink_kitchen"]):
            self.assertTrue(self.j(self.lk("/cameras.json"))[1][1]["wake"])
            self.assertEqual(self.wake("blink_kitchen"), (202, {"wait": 0, "shared": False}))
            self.assertEqual(self.wake("blink_kitchen"), (202, {"wait": 0, "shared": True}))
            ha.WOKE["blink_kitchen"] -= 6; self.assertEqual(self.wake("blink_kitchen"), (202, {"wait": 0, "shared": False}))
        self.assertEqual(FakeHA.S["triggers"], 2); self.assertEqual(set(FakeHA.S["posts"]), {"/api/services/blink/trigger_camera"})
        for p in FakeHA.S["posts"]:
            for word in ("pan", "tilt", "move", "ptz", "rotate"): self.assertNotIn(word, p)

    def test_wired_blink_snapshot_triggers_then_caches(self):  # Indoor Cam (plugged in) refreshes normally
        self.configure()
        with mock.patch.object(ha, "CAM_CACHE", 60), mock.patch.object(ha, "WIRED", ["camera.blink_kitchen"]):
            self.assertTrue(self.j(self.lk("/cameras.json"))[1][1]["wake"])  # 0.5.1: wakeable too
            st, body, h = self.lk("/camera/blink_kitchen/snapshot.jpg")
            self.assertEqual((st, body, h["Content-Type"]), (200, BLINK_JPG, "image/jpeg"))
            self.assertEqual(FakeHA.S["triggers"], 1)
            self.assertIn("/api/services/blink/trigger_camera", FakeHA.S["posts"])
            self.assertIn(b"camera.blink_kitchen", FakeHA.S["bodies"][0])
            self.assertEqual(FakeHA.S["paths"].count("/api/camera_proxy/camera.blink_kitchen"), 1)
            # within cache: no re-trigger, no second proxy
            trig_before = FakeHA.S["triggers"]
            st2, body2, _ = self.lk("/camera/blink_kitchen/snapshot.jpg")
            self.assertEqual((st2, body2), (200, BLINK_JPG))
            self.assertEqual(FakeHA.S["triggers"], trig_before)
            self.assertEqual(FakeHA.S["paths"].count("/api/camera_proxy/camera.blink_kitchen"), 1)

    def test_unknown_and_auth(self):
        self.configure()
        for bad in ("/camera/nope/snapshot.jpg", "/camera/yard_cam/snapshot.jpg", "/camera/Front_Door/snapshot.jpg",
                    "/camera/front_door_fluent%2F../x/snapshot.jpg"):
            self.assertEqual(self.j(self.lk(bad))[0], 404, bad)
        self.assertEqual(self.req("/cameras.json")[0], 401)
        self.assertEqual(self.req("/camera/blink_kitchen/snapshot.jpg")[0], 401)
        self.assertEqual(self.req("/cameras.json", headers={"X-Live-Key": LK, "X-Forwarded-For": "1.2.3.4"})[0], 403)
        self.assertEqual(self.req("/camera/blink_kitchen/snapshot.jpg", headers={"X-Live-Key": LK, "X-Forwarded-For": "1.2.3.4"})[0], 403)
        # token never in responses
        st, body, _ = self.lk("/camera/blink_kitchen/snapshot.jpg")
        self.assertEqual(st, 200); self.assertNotIn(TOK.encode(), body)
        self.assertNotIn(TOK, json.dumps(self.j(self.lk("/cameras.json"))[1]))




MAIL_OK = [
    {"entity_id": "sensor.mail_usps_mail", "state": "3", "attributes": {"image": "mail_today.gif",
        "image_url": "https://ha.example/api/mail_and_packages/image/abc/?authSig=SECRETTOKEN"}},
    {"entity_id": "sensor.mail_usps_delivering", "state": "1", "attributes": {"tracking_#": ["9400111122223333444455556666"]}},
    {"entity_id": "sensor.mail_usps_delivered", "state": "0"},
    {"entity_id": "sensor.mail_usps_packages", "state": "1"},
    {"entity_id": "sensor.mail_usps_exception", "state": "0"},
    {"entity_id": "sensor.mail_updated", "state": "2026-11-11T07:12:00-05:00"},
    {"entity_id": "camera.mail_usps_camera", "state": "idle", "attributes": {"file_path": "/config/mail_and_packages/x/mail_today.gif"}},
    {"entity_id": "sensor.mail_ups_delivering", "state": "0"},
    {"entity_id": "sensor.mail_ups_delivered", "state": "0"},
    {"entity_id": "sensor.mail_fedex_delivering", "state": "2"},
    {"entity_id": "sensor.mail_fedex_delivered", "state": "0"},
    {"entity_id": "sensor.mail_amazon_packages", "state": "1", "attributes": {"order": ["111-1234567-1234567"]}},
    {"entity_id": "sensor.mail_amazon_packages_delivered", "state": "0"},
    {"entity_id": "sensor.mail_packages_in_transit", "state": "4"},
    {"entity_id": "sensor.mail_packages_delivered", "state": "0"},
]


class Mail(HA):
    def setUp(self):
        super().setUp(); ha._mail_clear()
        root = os.path.join(app.DATA, "mail-archive")
        if os.path.isdir(root) and not os.path.islink(root):
            for name in os.listdir(root):
                path = os.path.join(root, name)
                if os.path.isfile(path) and not os.path.islink(path):
                    try: os.remove(path)
                    except OSError: pass

    def test_unconfigured_is_quiet(self):
        st, j = self.j(self.lk("/live/packages.json"))
        self.assertEqual(st, 200)
        self.assertEqual(j["ok"], True)
        self.assertEqual(j["ready"], False)
        self.assertEqual(j["mail"], {"count": 0, "image": False})
        self.assertEqual(j["usps"]["delivering"], 0)
        self.assertEqual(j["on_the_way"], [])
        self.assertNotIn("err", j)
        blob = json.dumps(j)
        self.assertNotRegex(blob, r"token|authSig|file_path|8123|/api/")
        self.assertEqual(self.lk("/live/mail/usps.gif")[0], 404)
        self.assertEqual(FakeHA.S["paths"], [])  # HA never contacted without a token

    def test_missing_entities_are_quiet(self):
        self.configure()
        st, j = self.j(self.lk("/live/packages.json"))
        self.assertEqual((st, j["ok"], j["ready"], j["mail"]["count"], j["mail"]["image"]), (200, True, False, 0, False))
        self.assertNotIn("err", j)
        self.assertEqual(self.lk("/live/mail/usps.gif")[0], 404)
        self.assertTrue(any(p == "/api/states" or p.startswith("/api/states/") for p in FakeHA.S["paths"]))
        self.assertNotIn("/api/camera_proxy/camera.mail_usps_camera", FakeHA.S["paths"])

    def test_unavailable_is_quiet(self):
        self.configure()
        FakeHA.S["mail_states"] = STATES + [
            {"entity_id": "sensor.mail_usps_mail", "state": "unavailable"},
            {"entity_id": "sensor.mail_usps_delivering", "state": "unknown"},
            {"entity_id": "sensor.mail_usps_delivered", "state": "unavailable"},
        ]
        st, j = self.j(self.lk("/live/packages.json"))
        self.assertEqual((st, j["ok"], j["ready"]), (200, True, False))
        self.assertNotIn("err", j)
        self.assertEqual(self.lk("/live/mail/usps.gif")[0], 404)

    def test_counts_and_no_secrets(self):
        self.configure()
        FakeHA.S["mail_states"] = STATES + MAIL_OK
        st, j = self.j(self.lk("/live/packages.json"))
        self.assertEqual(st, 200)
        self.assertEqual(j["ok"], True)
        self.assertEqual(j["ready"], True)
        self.assertEqual(j["mail"]["count"], 3)
        self.assertEqual(j["mail"]["image"], True)
        self.assertRegex(j["mail"]["rev"], r"^[0-9a-f]{7}$")
        self.assertEqual(j["usps"]["delivering"], 1)
        self.assertEqual(j["usps"]["delivered"], 0)
        self.assertEqual(j["usps"]["packages"], 1)
        self.assertEqual(j["usps"]["tracking"], ["6666"])
        self.assertEqual(j["on_the_way"], [{"id": "usps-on_the_way-6666", "carrier": "USPS", "status": "on_the_way", "tracking": "6666"}])
        self.assertEqual(j["fedex"]["delivering"], 2)
        self.assertEqual(j["amazon"]["packages"], 1)
        self.assertEqual(j["amazon"]["orders"], ["111-1234567-1234567"])
        self.assertEqual(j["totals"]["in_transit"], 4)
        blob = json.dumps(j)
        self.assertNotIn("9400111122223333444455556666", blob)
        for bad in ("SECRETTOKEN", "authSig", "file_path", "/config/", "ha.example", "Bearer", TOK, "image_url"):
            self.assertNotIn(bad, blob, bad)
        self.assertNotIn("mail_usps_camera", [c["id"] for c in json.loads(self.lk("/cameras.json")[1])])

    def test_gif_proxy_and_auth(self):
        self.configure()
        FakeHA.S["mail_states"] = STATES + MAIL_OK
        self.assertEqual(self.req("/live/packages.json")[0], 401)
        self.assertEqual(self.req("/live/mail/usps.gif")[0], 401)
        self.assertEqual(self.req("/live/packages.json", headers={"X-Live-Key": "x" * 20})[0], 401)
        st, body, h = self.lk("/live/mail/usps.gif")
        self.assertEqual((st, body, h["Content-Type"], h["Cache-Control"]), (200, MAIL_GIF, "image/gif", "no-store"))
        self.assertIn("/api/camera_proxy/camera.mail_usps_camera", FakeHA.S["paths"])
        st, _, h = self.req("/live/packages.json", headers={"X-Live-Key": LK, "Origin": app.LIVE_ORIGIN})
        self.assertEqual((st, h["Access-Control-Allow-Origin"]), (200, app.LIVE_ORIGIN))
        self.assertEqual(self.req("/live/packages.json?k=" + LK)[0], 200)
        self.assertNotIn("mail_usps_camera", [c["id"] for c in json.loads(self.lk("/cameras.json")[1])])

    def test_no_image_when_count_is_zero(self):
        self.configure()
        zero = []
        for s in MAIL_OK:
            s = dict(s)
            if s["entity_id"] == "sensor.mail_usps_mail": s = {**s, "state": "0"}
            zero.append(s)
        FakeHA.S["mail_states"] = STATES + zero
        st, j = self.j(self.lk("/live/packages.json"))
        self.assertEqual((st, j["ready"], j["mail"]["count"], j["mail"]["image"]), (200, True, 0, False))
        self.assertEqual(self.lk("/live/mail/usps.gif")[0], 404)
        self.assertNotIn("/api/camera_proxy/camera.mail_usps_camera", FakeHA.S["paths"])

    def test_mailbox_prefixed_ids(self):
        """Mail and Packages 0.6.9 scopes entity ids with the mailbox slug."""
        self.configure()
        prefix = "example_user_"
        prefixed = []
        for s in MAIL_OK:
            s = dict(s)
            domain, _, name = s["entity_id"].partition(".")
            s["entity_id"] = f"{domain}.{prefix}{name}"
            prefixed.append(s)
        FakeHA.S["mail_states"] = STATES + prefixed
        st, j = self.j(self.lk("/live/packages.json"))
        self.assertEqual((st, j["ok"], j["ready"], j["mail"]["count"], j["mail"]["image"]), (200, True, True, 3, True))
        self.assertEqual(j["usps"]["delivering"], 1)
        self.assertEqual(j["usps"]["packages"], 1)
        self.assertEqual(j["usps"]["tracking"], ["6666"])
        self.assertEqual(j["on_the_way"][0]["tracking"], "6666")
        self.assertNotIn("9400111122223333444455556666", json.dumps(j))
        st, body, h = self.lk("/live/mail/usps.gif")
        self.assertEqual((st, body, h["Content-Type"]), (200, MAIL_GIF, "image/gif"))
        self.assertIn("/api/camera_proxy/camera.example_user_mail_usps_camera", FakeHA.S["paths"])
        blob = json.dumps(j)
        for bad in ("SECRETTOKEN", "authSig", "file_path", "/config/", "ha.example", "Bearer", TOK, "image_url"):
            self.assertNotIn(bad, blob, bad)

    def test_on_the_way_pads_when_count_exceeds_tracking(self):
        self.configure()
        states = []
        for s0 in MAIL_OK:
            s0 = dict(s0)
            if s0["entity_id"] == "sensor.mail_usps_delivering":
                s0 = {**s0, "state": "2", "attributes": {"tracking_#": ["9400111122223333444455556666"]}}
            states.append(s0)
        FakeHA.S["mail_states"] = STATES + states
        st, j = self.j(self.lk("/live/packages.json"))
        self.assertEqual(st, 200)
        self.assertEqual(j["usps"]["delivering"], 2)
        self.assertEqual(j["usps"]["tracking"], ["6666"])
        self.assertEqual(len(j["on_the_way"]), 2)
        self.assertEqual(j["on_the_way"][0]["tracking"], "6666")
        self.assertNotIn("tracking", j["on_the_way"][1])
        self.assertNotIn("9400111122223333444455556666", json.dumps(j))

    def test_image_type_sniff(self):
        self.assertEqual(ha._image_type(b"GIF89a-fake", "image/jpeg"), "image/gif")
        self.assertEqual(ha._image_type(b"GIF87a-fake", "image/png"), "image/gif")
        self.assertEqual(ha._image_type(b"\x89PNG\r\n\x1a\nrest", "image/jpeg"), "image/png")
        self.assertEqual(ha._image_type(b"\xff\xd8\xffrest", "image/gif"), "image/jpeg")
        self.assertEqual(ha._image_type(b"RIFF....WEBP....", "image/jpeg"), "image/webp")
        self.assertEqual(ha._image_type(b"not-an-image", "image/jpeg; charset=binary"), "image/jpeg")
        self.assertIsNone(ha._image_type(b"not-an-image", ""))
        self.assertIsNone(ha._image_type(None, "image/gif"))

    def test_gif_proxy_sniffs_wrong_ha_content_type(self):
        """HA camera_proxy labeled today's 4-frame Informed Delivery GIF as image/jpeg."""
        self.configure()
        FakeHA.S["mail_states"] = STATES + MAIL_OK
        FakeHA.S["mail_gif"] = (MAIL_GIF, "image/jpeg")
        st, body, h = self.lk("/live/mail/usps.gif")
        self.assertEqual((st, body, h["Content-Type"], h["Cache-Control"]), (200, MAIL_GIF, "image/gif", "no-store"))
        st, body, h = self.lk("/live/mail/usps.gif")
        self.assertEqual((st, body, h["Content-Type"]), (200, MAIL_GIF, "image/gif"))

    def test_cache_and_ha_down(self):
        self.configure()
        FakeHA.S["mail_states"] = STATES + MAIL_OK
        with mock.patch.object(ha, "MAIL_CACHE_SECONDS", 60):
            self.j(self.lk("/live/packages.json"))
            n = FakeHA.S["paths"].count("/api/states")
            self.j(self.lk("/live/packages.json"))
            self.assertEqual(FakeHA.S["paths"].count("/api/states"), n)
            self.lk("/live/mail/usps.gif")
            snaps = FakeHA.S["paths"].count("/api/camera_proxy/camera.mail_usps_camera")
            self.lk("/live/mail/usps.gif")
            self.assertEqual(FakeHA.S["paths"].count("/api/camera_proxy/camera.mail_usps_camera"), snaps)
        ha._mail_clear()
        with mock.patch.object(ha, "URL", "http://127.0.0.1:1"):
            st, j = self.j(self.lk("/live/packages.json"))
            self.assertEqual((st, j["ok"], j["ready"]), (200, True, False))
            self.assertNotIn("err", j)

    def test_mail_archive_days_and_auth(self):
        self.configure()
        FakeHA.S["mail_states"] = STATES + MAIL_OK
        self.assertEqual(self.req("/live/mail/days.json")[0], 401)
        today = ha.mail_today()
        self.assertEqual(self.req("/live/mail/" + today + ".gif")[0], 401)
        self.assertEqual(self.req("/live/mail/days.json", headers={"X-Live-Key": "x" * 20})[0], 401)
        st, j = self.j(self.lk("/live/packages.json"))
        self.assertEqual((st, j["ready"], j["mail"]["count"]), (200, True, 3))
        st, days, _ = self.lk("/live/mail/days.json")
        body = json.loads(days)
        self.assertEqual(st, 200)
        self.assertEqual((body["v"], body["ok"], body["today"]), (1, True, today))
        self.assertTrue(any(d["date"] == today and d["count"] == 3 and d["image"] is True for d in body["days"]))
        blob = json.dumps(body)
        for bad in ("SECRETTOKEN", "authSig", "file_path", "/config/", "ha.example", "Bearer", TOK, "mail-archive", "image_url"):
            self.assertNotIn(bad, blob, bad)
        st, raw, h = self.lk("/live/mail/" + today + ".gif")
        self.assertEqual((st, raw, h["Content-Type"], h["Cache-Control"]), (200, MAIL_GIF, "image/gif", "no-store"))
        self.assertEqual(self.lk("/live/mail/1999-01-01.gif")[0], 404)
        self.assertEqual(self.lk("/live/mail/2026-02-31.gif")[0], 404)
        # unkeyed still 401 after a good fetch
        self.assertEqual(self.req("/live/mail/" + today + ".gif")[0], 401)

    def test_mail_archive_zero_and_prune(self):
        self.configure()
        zero = []
        for s in MAIL_OK:
            s = dict(s)
            if s["entity_id"] == "sensor.mail_usps_mail": s = {**s, "state": "0"}
            zero.append(s)
        FakeHA.S["mail_states"] = STATES + zero
        st, j = self.j(self.lk("/live/packages.json"))
        self.assertEqual((st, j["mail"]["count"], j["mail"]["image"]), (200, 0, False))
        today = ha.mail_today()
        body = json.loads(self.lk("/live/mail/days.json")[1])
        self.assertTrue(any(d["date"] == today and d["count"] == 0 and d["image"] is False for d in body["days"]))
        self.assertEqual(self.lk("/live/mail/" + today + ".gif")[0], 404)
        self.assertNotIn("/api/camera_proxy/camera.mail_usps_camera", FakeHA.S["paths"])

        root = os.path.join(app.DATA, "mail-archive")
        notes = os.path.join(app.DATA, "notes-history.json")
        with open(notes, "w") as f: f.write('{"v":1,"items":[]}')
        stray = os.path.join(root, "notes.json")
        os.makedirs(root, exist_ok=True)
        with open(stray, "w") as f: f.write("leave-me")
        old = (datetime.date.fromisoformat(today) - datetime.timedelta(days=40)).isoformat()
        keep = (datetime.date.fromisoformat(today) - datetime.timedelta(days=10)).isoformat()
        for day, payload in ((old, b"GIF89a-old"), (keep, b"GIF89a-keep")):
            with open(os.path.join(root, day + ".gif"), "wb") as f: f.write(payload)
        # index mentions both so prune has them
        with open(os.path.join(root, "index.json"), "w") as f:
            json.dump({"v": 1, "days": [
                {"date": today, "count": 0, "image": False},
                {"date": keep, "count": 2, "image": True},
                {"date": old, "count": 1, "image": True},
            ]}, f)
        ha.archive_mail()
        body = json.loads(self.lk("/live/mail/days.json")[1])
        dates = [d["date"] for d in body["days"]]
        self.assertIn(today, dates)
        self.assertIn(keep, dates)
        self.assertNotIn(old, dates)
        self.assertFalse(os.path.exists(os.path.join(root, old + ".gif")))
        self.assertTrue(os.path.exists(os.path.join(root, keep + ".gif")))
        with open(stray) as f: self.assertEqual(f.read(), "leave-me")
        with open(notes) as f: self.assertEqual(f.read(), '{"v":1,"items":[]}')
        st, raw, h = self.lk("/live/mail/" + keep + ".gif")
        self.assertEqual((st, raw, h["Content-Type"]), (200, b"GIF89a-keep", "image/gif"))

    def test_mail_archive_going_forward_only(self):
        """HA's camera is today only; missing past days stay 404. No backfill."""
        self.configure()
        FakeHA.S["mail_states"] = STATES + MAIL_OK
        self.lk("/live/packages.json")
        yesterday = (datetime.date.fromisoformat(ha.mail_today()) - datetime.timedelta(days=1)).isoformat()
        self.assertEqual(self.lk("/live/mail/" + yesterday + ".gif")[0], 404)
        days = json.loads(self.lk("/live/mail/days.json")[1])["days"]
        self.assertFalse(any(d["date"] == yesterday for d in days))

if __name__ == "__main__": unittest.main()
