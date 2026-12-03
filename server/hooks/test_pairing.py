"""Devices: 0.5.0 has no pairing UI or API; a device paired before 0.5.0 still says who it is. LAN/tailnet only,
proxied requests refused, guests get nothing. Run: python3 -B test_pairing.py"""
import io, json, os, re, secrets, unittest
os.environ["FRAME_HOME_TRUST_LOOPBACK"] = "1"  # the test server is on 127.0.0.1, like umbrelOS LAN ingress in production
from unittest import mock
from test_v11 import V11, get, app, KEY, write

NOPE = "Frame Home opens on your home network.\n".encode()


class Pair(V11):
    def setUp(self):
        super().setUp(); app.save_devices({})
        self.err, self.out = io.StringIO(), io.StringIO()
        self.p = [mock.patch.object(app.sys, "stderr", self.err), mock.patch.object(app.sys, "stdout", self.out)]
        for p in self.p: p.start()
        self.secrets = []

    def tearDown(self):
        for p in self.p: p.stop()
        logs = self.err.getvalue() + self.out.getvalue() + (get(os.path.join(app.DATA, "audit.log")) if os.path.exists(os.path.join(app.DATA, "audit.log")) else "")
        for t in self.secrets: self.assertNotIn(t, logs)  # never a device token in a log

    def device(self, person, label=""):  # a device paired before 0.5.0: only its sha256 is on disk
        tok = secrets.token_urlsafe(32); self.secrets.append(tok)
        d = app.devices() or {}; d[app.th(tok)] = {"person": person, "label": label, "created": app.now(), "last_seen": app.now()}; app.save_devices(d)
        return {"Cookie": "fh_d=" + tok}

    def me(self, c): return self.j(self.req("/api/me", headers=c))


class Gone(Pair):
    def test_no_pairing_ui_or_api(self):
        b = self.device("alex")
        self.assertFalse(os.path.exists(os.path.join(app.STATIC, "pair.html")))
        for name in ("SETUP", "PENDING", "pair_request", "pair_decide", "pair_state", "setup_code", "can_approve", "write_device"): self.assertFalse(hasattr(app, name), name)
        for path in ("/api/pair", "/api/devices"): self.assertEqual(self.req(path, headers=b)[0], 404, path)
        for path in ("/api/pair/request", "/api/pair/decide", "/api/devices", "/api/devices/delete"):
            self.assertEqual(self.req(path, {"person": "alex", "id": "x"}, b)[0], 404, path)
            self.assertEqual(self.req(path, {"person": "alex"})[0], 401, path)  # a guest can't pair itself in any more
        self.assertEqual(len(app.devices()), 1)
        with mock.patch.object(app.threading, "Thread"), mock.patch.object(app.http.server, "ThreadingHTTPServer"): app.save_devices({}); app.main(["app.py"])
        self.assertNotIn("setup code", self.out.getvalue())

    def test_paired_device_still_works(self):
        b, e = self.device("alex", "Alex phone"), self.device("sam", "Sam phone")
        self.assertEqual(self.me(b), (200, {"user": "alex"})); self.assertEqual(self.me(e), (200, {"user": "sam"}))
        st, body, _ = self.req("/", headers=b); self.assertEqual(st, 200); self.assertIn(b'id="settings"', body)
        self.assertEqual(self.me({"Cookie": "fh_d=" + "x" * 101})[0], 401)
        d = app.devices(); rec = next(iter(d.values())); rec["person"] = "mallory"; app.save_devices({k: rec for k in list(d)[:1]})
        self.assertEqual(self.me(b)[0], 401)


class Network(Pair):
    def test_lan_only(self):
        ok = ("192.168.100.10", "172.16.100.3", "172.16.100.4", "192.168.100.22", "100.64.0.1", "100.127.255.254", "fd7a:115c:a1e0::1", "fd7a:115c:a1e0:ab12::9", "::ffff:192.168.100.10",
              "fc00::1", "fdab:cd::5", "fe80::1", "fe80::1c2b:3aff:fe4d:5e6f%en0", "febf::1")
        bad = ("8.8.8.8", "172.32.0.1", "100.128.0.1", "100.63.255.255", "169.254.100.1", "fec0::1", "2601:6c1:c82:75c0::68e1", "2001:db8::1", "ff02::1", "::ffff:8.8.8.8", "", "nope")
        for ip in ok: self.assertTrue(app.lan_ip(ip), ip)
        for ip in bad: self.assertFalse(app.lan_ip(ip), ip)
        for flag, want in (("1", True), ("0", False), ("", False)):
            with mock.patch.dict(os.environ, {"FRAME_HOME_TRUST_LOOPBACK": flag}):
                self.assertEqual((app.lan_ip("127.0.0.1"), app.lan_ip("::1")), (want, want), flag)
        with mock.patch.dict(os.environ): os.environ.pop("FRAME_HOME_TRUST_LOOPBACK"); self.assertFalse(app.lan_ip("127.0.0.1"))

    def test_proxied_requests_refused(self):
        c = self.device("alex")
        for hdr in ({"Tailscale-Funnel-Request": "?1"}, {"X-Forwarded-For": "192.168.100.16"}, {"Forwarded": "for=192.168.100.16"}, {"X-Real-IP": "192.168.100.16"}):
            self.assertEqual(self.req("/", headers=dict(c, **hdr))[0], 403, hdr)
            self.assertEqual(self.req("/api/status", headers=dict(c, **hdr))[0], 403, hdr)
            self.assertEqual(self.req("/photos/list?k=" + KEY, headers=hdr)[0], 403, hdr)
            self.assertEqual(self.req("/api/notes", {"text": "x"}, dict(c, **hdr))[0], 403, hdr)
        self.assertEqual(self.req("/photos/list?k=" + KEY)[0], 200)  # the frame's ?k= endpoints are unchanged

    def test_guests_get_nothing(self):
        self.device("alex")
        for c in ({}, {"Cookie": "fh_d=" + "A" * 43}):
            for path in ("/api/me", "/api/status", "/api/settings", "/api/events", "/api/notes", "/api/door", "/api/albums", "/api/photos", "/api/lists", "/api/grocery/token", "/api/img/t-x.jpg"):
                self.assertEqual(self.req(path, headers=c)[0], 401, path)
            for path in ("/api/settings", "/api/command", "/api/test-event", "/api/refresh", "/api/logout", "/api/grocery/token") + app.V11_POSTS:
                self.assertEqual(self.req(path, {"id": "x"}, c)[0], 401, path)
            st, body, _ = self.req("/", headers=c); self.assertEqual((st, body), (403, NOPE))
            self.assertEqual(self.req("/albums", headers=c)[0], 403)  # 303 to /#photos, then the same plain page


class Devices(Pair):
    def test_cli(self):
        b = self.device("alex", "Alex phone"); tok = b["Cookie"].split("=", 1)[1]; self.device("sam", "Sam phone")
        out = io.StringIO()
        with mock.patch.object(app.sys, "stdout", out): app.main(["app.py", "list-devices"])
        lines = out.getvalue().splitlines()
        self.assertEqual(len(lines), 2); self.assertTrue(lines[0].startswith(app.th(tok)[:8])); self.assertNotIn(tok, out.getvalue())
        self.assertIn("sam", lines[1]); self.assertIn("'Sam phone'", lines[1])
        with mock.patch.object(app.sys, "stdout", io.StringIO()) as o: app.main(["app.py", "unpair-all"])
        self.assertEqual(o.getvalue(), "unpaired all devices (old list moved to data/devices.json.bad)\n"); self.assertEqual(app.devices(), {}); self.assertEqual(self.me(b)[0], 401)
        write(os.path.join(app.DATA, "sessions.json"), "{}")
        with mock.patch.object(app.sys, "stdout", io.StringIO()): app.main(["app.py", "unpair-all"])
        self.assertFalse(os.path.exists(os.path.join(app.DATA, "sessions.json")))  # unpair-all clears session state too

    def test_unpaired_cookie_is_cleared(self):  # a cookie nobody knows any more is cleared on its next request
        b = self.device("alex"); e = self.device("sam")
        d = app.devices(); d.pop(app.th(e["Cookie"].split("=", 1)[1])); app.save_devices(d)
        for st, _, h in (self.req("/api/me", headers=e), self.req("/", headers=e), self.req("/api/notes", {}, e)):
            self.assertEqual(h.get("Set-Cookie"), "fh_d=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict")
        self.assertNotIn("Set-Cookie", self.req("/api/me", headers=b)[2])


class Upgrade(Pair):
    """M1: a 0.2.2 install (users + sessions.json, no devices.json)."""
    def test_022_data(self):
        os.remove(os.path.join(app.DATA, "devices.json"))
        users, sess = os.path.join(app.DATA, "users"), os.path.join(app.DATA, "sessions.json")
        old = "S" * 43
        write(users, json.dumps({"alex": "pbkdf2_sha256$1$salt$hash", "sam": "pbkdf2_sha256$1$salt$hash"}))
        write(sess, json.dumps({app.th(old): {"user": "alex", "exp": app.now() + 86400}}))
        out = io.StringIO()
        with mock.patch.object(app.threading, "Thread"), mock.patch.object(app.http.server, "ThreadingHTTPServer"), mock.patch.object(app.sys, "stdout", out):
            app.main(["app.py"])
        self.assertIn("removed legacy auth files\n", out.getvalue()); self.assertNotIn("pbkdf2", out.getvalue() + self.err.getvalue())
        self.assertFalse(os.path.exists(users)); self.assertFalse(os.path.exists(sess))
        s = {"Cookie": "fh_s=" + old}  # the old password and session get nothing
        self.assertEqual(self.req("/api/login", {"user": "alex", "password": "alex-test-pw"})[0], 401)
        for path in ("/api/me", "/api/status"):
            st, _, h = self.req(path, headers=s); self.assertEqual(st, 401, path)
            self.assertEqual(h.get("Set-Cookie"), "fh_s=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict")
        self.assertEqual(self.req("/", headers=s)[1], NOPE)
        out = io.StringIO()  # a second start finds nothing to remove and says nothing
        with mock.patch.object(app.threading, "Thread"), mock.patch.object(app.http.server, "ThreadingHTTPServer"), mock.patch.object(app.sys, "stdout", out):
            app.main(["app.py"])
        self.assertNotIn("legacy", out.getvalue())


class Corrupt(Pair):
    def test_fails_closed(self):  # L3: a broken devices.json locks every device cookie out until unpair-all
        f = os.path.join(app.DATA, "devices.json")
        for bad in ("{bad", "", "null", "[]", '"x"', '{"a": 1}', '{"a": null}'):
            app.save_devices({}); b = self.device("alex"); write(f, bad); app.BROKEN_LOG[0] = 0; self.err.truncate(0); self.err.seek(0)
            st, _, h = self.req("/api/me", headers=b); self.assertEqual(st, 401, bad); self.assertNotIn("Set-Cookie", h)
            self.assertEqual(self.req("/", headers=b)[1], NOPE)
            self.assertEqual(get(f), bad)  # never overwritten
            self.assertIn("error: data/devices.json is corrupt; no device can sign in or pair until you run: python3 /app/app.py unpair-all", self.err.getvalue())
            with self.assertRaises(SystemExit), mock.patch.object(app.sys, "stdout", io.StringIO()): app.main(["app.py", "list-devices"])
            with mock.patch.object(app.sys, "stdout", io.StringIO()): app.main(["app.py", "unpair-all"])
            self.assertEqual(app.devices(), {}); self.assertEqual(get(f + ".bad"), bad)  # L7: the broken file is kept aside

    def test_deep_nesting(self):  # L7: a 200k-deep devices.json is corrupt, not a crash; unpair-all repairs it without parsing
        f = os.path.join(app.DATA, "devices.json"); b = self.device("alex"); write(f, "[" * 200000 + "]" * 200000); app.BROKEN_LOG[0] = 0
        self.assertIsNone(app.devices()); self.assertIn("devices.json is corrupt", self.err.getvalue())
        self.assertEqual(self.me(b)[0], 401)
        write(f, '{"a":' * 200000 + "1" + "}" * 200000)
        with mock.patch.object(app, "devices", side_effect=AssertionError("parsed")), mock.patch.object(app.sys, "stdout", io.StringIO()) as o:
            app.main(["app.py", "unpair-all"])
        self.assertIn("unpaired all devices", o.getvalue()); self.assertEqual(app.devices(), {})
        self.assertEqual(get(f + ".bad")[:10], '{"a":{"a":')  # L7: moved aside, never parsed

    def test_unpair_all_directory(self):  # Info A: a devices.json directory is moved aside too, not a traceback
        f = os.path.join(app.DATA, "devices.json"); os.remove(f); os.mkdir(f)
        if os.path.exists(f + ".bad"): os.remove(f + ".bad")
        self.assertIsNone(app.devices())
        with mock.patch.object(app.sys, "stdout", io.StringIO()): app.main(["app.py", "unpair-all"])
        self.assertTrue(os.path.isdir(f + ".bad")); self.assertEqual(app.devices(), {}); os.rmdir(f + ".bad")


class Open(Pair):  # 0.3.3: FRAME_HOME_OPEN=1 -> Sam by default, Alex by data/alex-devices IP or the hidden fh_who picker
    def setUp(self):
        super().setUp(); self.env = mock.patch.dict(os.environ, {"FRAME_HOME_OPEN": "1"}); self.env.start()
        self.bd = os.path.join(app.DATA, "alex-devices")
        if os.path.exists(self.bd): os.remove(self.bd)

    def tearDown(self):
        self.env.stop(); super().tearDown()

    def who(self, h=None): return self.j(self.req("/api/me", headers=h or {}))

    def ipmatch(self, listed=True):  # the test client is 127.0.0.1; pretend alex_ip saw a listed LAN address
        return mock.patch.object(app, "alex_ip", lambda ip: listed)

    def test_sam_by_default_and_alex_only_refused(self):
        self.assertEqual(self.who(), (200, {"user": "sam"}))
        st, b, _ = self.req("/"); self.assertEqual(st, 200); self.assertIn(b'id="setup"', b)  # the dashboard
        self.assertEqual(self.req("/api/albums")[0], 403)
        self.assertIn(b'id="setup"', self.req("/albums")[1])  # 303 to the dashboard (urllib follows it)
        for path in ("/api/frame/sendkey", "/api/location", "/api/albums"):
            self.assertEqual(self.req(path, {} if path.endswith("sendkey") else {"x": 1})[0], 403, path)

    def test_ip_file(self):
        write(self.bd, "127.0.0.1\n")  # loopback is everyone behind umbrelOS ingress: never Alex
        self.assertEqual(self.who()[1]["user"], "sam")
        write(self.bd, "192.168.100.17\n2001:db8::7\n")
        self.assertTrue(app.alex_ip("192.168.100.17")); self.assertTrue(app.alex_ip("::ffff:192.168.100.17")); self.assertTrue(app.alex_ip("2001:db8::7%eth0")); self.assertFalse(app.alex_ip("192.168.100.18"))
        with self.ipmatch(): self.assertEqual(self.who()[1]["user"], "alex")

    def test_picker_cookie_wins_both_ways_and_auto_clears(self):
        st, b, h = self.req("/api/who", {"who": "alex"}, {"X-Frame-Admin": "1"}); self.assertEqual(st, 200)
        ck = h["Set-Cookie"]
        for flag in ("fh_who=alex", "HttpOnly", "SameSite=Strict", "Path=/", f"Max-Age={365 * 86400}"): self.assertIn(flag, ck)
        self.assertEqual(self.who({"Cookie": "fh_who=alex"})[1]["user"], "alex")
        with self.ipmatch(): self.assertEqual(self.who({"Cookie": "fh_who=sam"})[1]["user"], "sam")
        self.assertEqual(self.who({"Cookie": "fh_who=root"})[1]["user"], "sam")
        st, b, h = self.req("/api/who", {"who": "auto"}, {"X-Frame-Admin": "1"}); self.assertEqual(st, 200); self.assertIn("Max-Age=0", h["Set-Cookie"])
        self.assertEqual(self.req("/api/who", {"who": "root"}, {"X-Frame-Admin": "1"})[0], 400)
        r = self.req("/api/who", {"who": "alex"}, {"X-Frame-Admin": "0"}); self.assertEqual(r[0], 403); self.assertIsNone(r[2].get("Set-Cookie"))  # CSRF header
        self.assertEqual(self.req("/api/who", {"who": "alex"}, {"X-Frame-Admin": "1", "Origin": "http://evil.example"})[0], 403)

    def test_note_sender_is_resolved_user(self):  # 0.3.4: no From picker; a sender in the body is ignored
        def post(h): app.WRITE_LAST.clear(); return self.j(self.req("/api/notes", {"from": "Alex", "text": "hi"}, h))[1]["item"]["from"]
        self.assertEqual(post({}), "Sam")
        self.assertEqual(post({"Cookie": "fh_who=alex"}), "Alex")
        with self.ipmatch(): self.assertEqual(post({"Cookie": "fh_who=sam"}), "Sam")

    def test_frame_key_proxy_and_non_lan_unchanged(self):
        for path in ("/frame/settings.json", "/frame/beat", "/photos/list", "/frame/settings.json?k=wrong"):
            self.assertEqual(self.req(path)[0], 401, path)
        self.assertEqual(self.req("/frame/settings.json?k=" + KEY)[0], 200)
        self.assertEqual(self.req("/api/me", headers={"X-Forwarded-For": "1.2.3.4"})[0], 403)  # proxied/Funnel still refused
        with mock.patch.dict(os.environ, {"FRAME_HOME_TRUST_LOOPBACK": "0"}): self.assertEqual(self.who()[0], 401)

    def test_flag_off_needs_a_paired_device(self):
        for v in ("0", ""):
            with mock.patch.dict(os.environ, {"FRAME_HOME_OPEN": v}):
                self.assertEqual(self.who({"Cookie": "fh_who=alex"})[0], 401)
                st, b, _ = self.req("/"); self.assertEqual(st, 403); self.assertIn(b"home network", b)
                self.assertEqual(self.req("/api/who", {"who": "alex"}, {"X-Frame-Admin": "1"})[0], 401)


class UI(unittest.TestCase):
    def test_markup(self):
        i = get(os.path.join(app.STATIC, "index.html")); js = get(os.path.join(app.STATIC, "app.js"))
        for s in ("dev-box", "pair", "Approve", "setup code", "This is Alex"): self.assertNotIn(s, i)
        for s in ("/api/pair", "/api/devices", "function pair(", "devicesBox", "/api/login"): self.assertNotIn(s, js)
        self.assertIn("'Hi ' +", js); self.assertIn("who-pick", js); self.assertFalse(os.path.exists(os.path.join(app.STATIC, "login.html")))
        self.assertIn('<h1 class="who" id="who">', i)  # the big Hi header keeps the hidden 5-tap picker
        self.assertEqual(re.findall(r'data-tab="(\w+)"', i), ["home", "photos", "lists", "settings"])
        for s in ("slideshow", 'id="idle"', 'id="secs"', 'name="mode"', "Screensaver after"): self.assertNotIn(s, i)  # never a slideshow or timer
        for s in ('<div class="alex" id="connections" hidden>', 'class="li alex" id="album-form" autocomplete="off" hidden'): self.assertIn(s, i)  # Alex only
        c = i[i.index('id="connections"'):]; c = c[:c.index("</section>")]
        for s in ('id="grocery-form"', 'id="setup"', 'id="send-key"', 'id="loc-box"', 'id="cal-form"', 'id="ha-form"', 'id="door-form"'): self.assertIn(s, c)  # in Alex's Connections
        g = i[i.index('id="grocery-form"'):]; g = g[:g.index("</form>")]
        self.assertIn('type="password" id="grocery-token"', g); self.assertNotIn("value=", g); self.assertNotIn("grocery-copy", js)
        self.assertIn("$('grocery-token').value = ''", js); self.assertNotIn("$('grocery-token').value = j", js)  # write-only: cleared after save, never filled
        self.assertIn("b.hidden = j.user !== 'alex'", js)
        self.assertNotIn('class="bar"', i); self.assertLess(i.index('id="note-form"'), i.index('id="ev-form"'))  # the love note comes first on Home


if __name__ == "__main__": unittest.main()
