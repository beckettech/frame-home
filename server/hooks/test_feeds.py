"""Tests for the v10 feeds (feeds.py, later live.py/ics.py/glm.py). Offline: recorded fixtures in testdata/, no network.
Run: python3 -B test_feeds.py"""
import contextlib, datetime, io, json, os, shutil, sys, tempfile, unittest
from unittest import mock

os.environ["FRAME_HOME_DATA"] = tempfile.mkdtemp()
os.environ.update(FRAME_HOME_LAT="40.0", FRAME_HOME_LON="-75.0")  # test-only fake location, not a real home
import feeds, live
import threading, time

TD = os.path.join(os.path.dirname(os.path.abspath(__file__)), "testdata")
def raw(n):
    with open(os.path.join(TD, n), "rb") as f: return f.read()


def raw_path(p):
    with open(p) as f: return f.read()


fixture = lambda n: json.loads(raw(n))
ET = feeds.TZ
at = lambda *a: int(datetime.datetime(*a, tzinfo=ET).timestamp())
NOW = at(2026, 10, 28, 18, 30)  # the Open-Meteo fixture's "current" time


class Base(unittest.TestCase):
    def setUp(self):
        shutil.rmtree(feeds.DATA, ignore_errors=True); os.makedirs(feeds.DATA)


class Weather(Base):
    def test_shape_from_recorded_open_meteo(self):
        feeds.cache_put("weather", feeds.reduce_om(fixture("open-meteo.json")), t=NOW - 60)
        w = json.loads(feeds.today([], NOW))["weather"]
        self.assertEqual((w["ok"], w["stale"], w["src"], w["unit"]), (True, False, "open-meteo", "F"))
        self.assertEqual(w["now"], {"temp": 79, "code": 2, "feels": 85, "hum": 78, "wind": 10, "dir": "NE"})  # 84.5 rounds up, as JS
        self.assertEqual(len(w["hours"]), 12); self.assertEqual(w["hours"][0]["h"], "2026-10-28T19:00")
        self.assertEqual(set(w["hours"][0]), {"h", "temp", "code", "pop"})
        self.assertEqual([d["d"] for d in w["days"]][:2], ["2026-10-28", "2026-10-29"]); self.assertEqual(len(w["days"]), 7)
        self.assertEqual(w["days"][0], {"d": "2026-10-28", "hi": 83, "lo": 72, "code": 51, "pop": 16, "rise": "07:34", "set": "18:47"})
        self.assertTrue(w["rev"].startswith("w") and len(w["rev"]) == 8)

    def test_on_the_hour_starts_with_this_hour(self):
        feeds.cache_put("weather", feeds.reduce_om(fixture("open-meteo.json")), t=NOW)
        self.assertEqual(json.loads(feeds.today([], at(2026, 10, 28, 19)))["weather"]["hours"][0]["h"], "2026-10-28T19:00")

    def test_stale_and_failure_keep_last_good(self):
        good = feeds.reduce_om(fixture("open-meteo.json"))
        feeds.cache_put("weather", good, t=NOW - 3 * 3600 - 1)
        w = json.loads(feeds.today([], NOW))["weather"]
        self.assertEqual((w["ok"], w["stale"]), (True, True))
        feeds.cache_put("weather", err="upstream")
        w = json.loads(feeds.today([], NOW))["weather"]
        self.assertEqual((w["ok"], w["stale"], w["t"], w["err"]), (False, True, NOW - 3 * 3600 - 1, "upstream"))
        self.assertEqual(w["now"]["temp"], 79)  # last good data rides along

    def test_never_fetched(self):
        self.assertEqual(json.loads(feeds.today([], NOW))["weather"], {"ok": False, "stale": True, "t": 0, "err": "upstream"})
        feeds.cache_put("weather", err="parse")
        self.assertEqual(json.loads(feeds.today([], NOW))["weather"], {"ok": False, "stale": True, "t": 0, "err": "parse"})

    def test_rev_changes_only_with_content(self):
        feeds.cache_put("weather", feeds.reduce_om(fixture("open-meteo.json")), t=NOW)
        a = json.loads(feeds.today([], NOW))["weather"]["rev"]
        feeds.cache_put("weather", feeds.reduce_om(fixture("open-meteo.json")), t=NOW + 60)
        self.assertEqual(json.loads(feeds.today([], NOW + 60))["weather"]["rev"], a)  # new t, same body
        j = fixture("open-meteo.json"); j["current"]["temperature_2m"] = 90
        feeds.cache_put("weather", feeds.reduce_om(j), t=NOW)
        self.assertNotEqual(json.loads(feeds.today([], NOW))["weather"]["rev"], a)

    def test_bad_upstream_json_is_parse(self):
        for bad in ({}, {"current": {}}, {"current": None, "hourly": [], "daily": {}}):
            with self.assertRaises(feeds.Upstream) as e: feeds.reduce_om(bad)
            self.assertEqual(e.exception.code, "parse")

    def test_nws_alerts_drop_expired_and_cap(self):
        feeds.cache_put("nws", feeds.reduce_nws(fixture("nws.json")), t=NOW)
        feeds.cache_put("weather", feeds.reduce_om(fixture("open-meteo.json")), t=NOW)
        a = json.loads(feeds.today([], NOW))["weather"]["alerts"]
        self.assertEqual(a, [{"id": "nws:urn:oid:2.49.0.1.840.0.test1", "event": "Severe Thunderstorm Warning", "sev": "severe", "until": at(2026, 10, 28, 19, 15)}])
        self.assertEqual(json.loads(feeds.today([], at(2026, 10, 28, 19, 16)))["weather"]["alerts"], [])
        many = [dict(a[0], id=f"nws:{i}", until=NOW + 100 + i) for i in range(6)]
        feeds.cache_put("nws", many, t=NOW)
        self.assertEqual(len(json.loads(feeds.today([], NOW))["weather"]["alerts"]), 3)

    def test_thunder_gate(self):
        feeds.cache_put("weather", feeds.reduce_om(fixture("open-meteo.json")), t=NOW)
        self.assertFalse(feeds.thunder_near(NOW))  # fixture has no 95-99 codes
        feeds.cache_put("nws", feeds.reduce_nws(fixture("nws.json")), t=NOW)
        self.assertTrue(feeds.thunder_near(NOW)); self.assertFalse(feeds.thunder_near(at(2026, 10, 28, 19, 16)))
        j = fixture("open-meteo.json"); i = j["hourly"]["time"].index("2026-10-28T21:00"); j["hourly"]["weather_code"][i] = 95
        feeds.cache_put("weather", feeds.reduce_om(j), t=NOW)
        self.assertTrue(feeds.thunder_near(at(2026, 10, 28, 20, 30))); self.assertFalse(feeds.thunder_near(at(2026, 10, 28, 23, 30)))

    def test_no_coordinates_in_output(self):
        feeds.cache_put("weather", feeds.reduce_om(fixture("open-meteo.json")), t=NOW)
        body = feeds.today([], NOW)
        for s in ("40.0", "75.0", "latitude", "open-meteo.com"): self.assertNotIn(s, body)


class Poll(Base):
    def test_failure_logs_name_and_code_only(self):
        err = io.StringIO()
        with mock.patch.object(feeds.OPENER, "open", side_effect=OSError("boom https://api.open-meteo.com/v1/forecast?latitude=40.0000")), contextlib.redirect_stderr(err):
            feeds.run_job("weather"); feeds.run_job("nws")
        self.assertRegex(err.getvalue(), r"poll weather: upstream\n.*poll nws: upstream\n$")
        for s in ("http", "40.0", "boom"): self.assertNotIn(s, err.getvalue())
        self.assertEqual(feeds.cache_get("weather")["err"], "upstream")

    def test_bug_logs_type_only(self):
        err = io.StringIO()
        with mock.patch.dict(feeds.JOBS, {"weather": (lambda: 1 / 0, 1, 0)}), contextlib.redirect_stderr(err): feeds.run_job("weather")
        self.assertIn("poll weather: error ZeroDivisionError", err.getvalue()); self.assertNotIn("division", err.getvalue())

    def test_success_clears_error(self):
        class R(io.BytesIO):
            def __enter__(self): return self
            def __exit__(self, *a): pass
        feeds.cache_put("weather", err="upstream")
        with mock.patch.object(feeds.OPENER, "open", return_value=R(raw("open-meteo.json"))) as u:
            feeds.run_job("weather")
        self.assertEqual(u.call_args[0][0].get_header("User-agent"), feeds.UA)
        c = feeds.cache_get("weather"); self.assertIsNone(c["err"]); self.assertEqual(c["data"]["now"]["temp"], 79)

    def test_size_cap(self):
        class R(io.BytesIO):
            def __enter__(self): return self
            def __exit__(self, *a): pass
        with mock.patch.object(feeds.OPENER, "open", return_value=R(b"x" * 101)):
            with self.assertRaises(feeds.Upstream): feeds.fetch("https://example.invalid/", cap=100)

    def test_home_has_no_default(self):  # test-only fake coordinates; there is no built-in place
        p = os.path.join(feeds.DATA, "home.json")
        self.assertEqual(feeds.home(), (40.0, -75.0))  # the env pair
        with open(p, "w") as f: json.dump({"lat": 0.0, "lon": 0.0}, f)
        self.assertEqual(feeds.home(), (0.0, 0.0))  # home.json wins
        with mock.patch.dict(os.environ):
            del os.environ["FRAME_HOME_LON"]  # half a pair is no location
            for bad in ({"lat": 270, "lon": 0}, {"lat": 1}, {"lat": "x", "lon": 1}, [1, 2], "x"):
                with open(p, "w") as f: json.dump(bad, f)
                self.assertIsNone(feeds.home(), bad)
            os.remove(p); self.assertIsNone(feeds.home())
            err = io.StringIO()
            with mock.patch.object(feeds.OPENER, "open") as u, contextlib.redirect_stderr(err):
                feeds.run_job("weather"); feeds.run_job("nws")
            u.assert_not_called(); self.assertEqual(feeds.cache_get("weather")["err"], "no_location")
            self.assertRegex(err.getvalue(), r"poll weather: no_location\n.*poll nws: no_location\n$")
            self.assertEqual(json.loads(feeds.today([], NOW))["weather"], {"ok": False, "stale": True, "t": 0, "err": "no_location", "msg": "Set your location in Setup"})

    def test_wake_polls_now(self):  # Setup > Location wakes weather, alerts and lightning instead of waiting up to 30 min
        runs, stop = [], threading.Event()
        with mock.patch.dict(feeds.JOBS, {"zz": (None, 3600, 0)}), mock.patch.object(feeds, "run_job", runs.append):
            t = threading.Thread(target=feeds.job_loop, args=("zz", stop), daemon=True); t.start()
            for _ in range(30):
                if runs: break
                time.sleep(0.1)
            feeds.wake("other"); time.sleep(1.5); self.assertEqual(runs, ["zz"])
            feeds.wake("zz"); time.sleep(1.5); self.assertEqual(runs, ["zz", "zz"])
            time.sleep(1.2); self.assertEqual(len(runs), 2)  # one wake, one poll
            stop.set(); t.join(3)
        feeds.NUDGE.clear()


class Countdowns(Base):
    def items(self, settings, now=NOW, extra=None):
        if extra is not None:
            with open(os.path.join(feeds.DATA, "countdowns.json"), "w") as f: json.dump(extra, f)
        return json.loads(feeds.today(settings, now))["countdowns"]

    def test_settings_and_file_merge_sorted(self):
        c = self.items([{"name": "Trip", "date": "2026-12-01"}], extra={"countdowns": [
            {"title": "New car", "date": "2026-11-19", "emoji": "🚗🚗🚗", "pin": True},
            {"title": "Anniversary", "date": "2026-10-18", "yearly": True, "anniversary": True, "emoji": "💍"}]})
        self.assertEqual((c["ok"], c["asOf"]), (True, "2026-10-28")); self.assertTrue(c["rev"].startswith("d"))
        self.assertEqual([(i["title"], i["days"]) for i in c["items"]], [("New car", 22), ("Trip", 34), ("Anniversary", 355)])
        self.assertEqual(c["items"][0]["emoji"], "🚗🚗"); self.assertTrue(c["items"][0]["pin"])  # 4 UTF-16 units, as JS slice
        self.assertEqual(c["items"][2]["years"], 1); self.assertNotIn("pin", c["items"][1])

    def test_rules(self):
        c = self.items([{"name": "x" * 80, "date": "2026-10-27"}, {"name": "old", "date": "2026-10-26"}, {"name": "bad", "date": "2026-02-30"},
                        {"name": "", "date": "2026-11-01"}, {"name": "Leap", "date": "2024-02-29", "yearly": True},
                        {"title": "One pin", "date": "2026-11-02", "pin": True}, {"title": "Two pin", "date": "2026-11-03", "pin": True}])["items"]
        self.assertEqual([i["title"] for i in c], ["x" * 60, "One pin", "Two pin", "Leap"])  # yesterday kept, older one-off dropped
        self.assertEqual(c[0]["days"], -1); self.assertEqual(sum(1 for i in c if i.get("pin")), 1)
        self.assertEqual(c[3]["days"], (datetime.date(2027, 2, 28) - datetime.date(2026, 10, 28)).days); self.assertEqual(c[3]["years"], 3)

    def test_today_yearly_and_midnight_in_eastern(self):
        c = self.items([{"title": "Bday", "date": "1990-10-29", "yearly": True}], now=at(2026, 10, 29, 0, 5))["items"]
        self.assertEqual((c[0]["days"], c[0]["years"]), (0, 36))
        c = self.items([{"title": "Bday", "date": "1990-10-29", "yearly": True}], now=at(2026, 10, 28, 23, 55))["items"]
        self.assertEqual(c[0]["days"], 1)

    def test_image_passes_through(self):  # 0.3.2 (calfix M-C): the frame shows the countdown's image, yearly ones too
        c = self.items([{"name": "Trip", "date": "2026-12-01", "image": " img/countdowns/trip.png "}], extra=[
            {"title": "Anniversary", "date": "2025-10-18", "yearly": True, "image": "img/countdowns/anniversary.png"},
            {"title": "Bad1", "date": "2026-11-01", "image": "javascript:alert(1)"}, {"title": "Bad2", "date": "2026-11-02", "image": "../etc/x.png"},
            {"title": "Bad3", "date": "2026-11-03", "image": "a b.png"}, {"title": "Bad4", "date": "2026-11-04", "image": "x" * 200},
            {"title": "Bad5", "date": "2026-11-05", "image": 7}, {"title": "Bad6", "date": "2026-11-06", "image": "DATA:image/png,x"}])["items"]
        img = {i["title"]: i.get("image") for i in c}
        self.assertEqual(img, {"Trip": "img/countdowns/trip.png", "Anniversary": "img/countdowns/anniversary.png",
                               "Bad1": None, "Bad2": None, "Bad3": None, "Bad4": None, "Bad5": None, "Bad6": None})

    def test_bad_file_is_ignored(self):
        with open(os.path.join(feeds.DATA, "countdowns.json"), "w") as f: f.write("{not json")
        self.assertEqual(self.items([{"name": "Trip", "date": "2026-12-01"}])["items"][0]["title"], "Trip")


class Today(Base):
    def test_envelope_and_calendar_placeholder(self):
        body = feeds.today([], NOW)
        self.assertTrue(body.startswith('{"v":1'))
        t = json.loads(body)
        self.assertEqual((t["gen"], t["tz"]), (NOW, "America/New_York"))
        self.assertEqual(t["calendar"], dict(feeds.NOT_CONFIGURED, feed="off", reason="not_configured", trimmed=0, **{"from": "2026-08-25", "to": "2026-12-14", "events": [],
                                             "rev": feeds.rev("c", {"from": "2026-08-25", "to": "2026-12-14", "events": []})}))  # v11: + window, feed

    def test_budget(self):
        big = {"ok": True, "stale": False, "t": NOW, "rev": "c0", "from": "a", "to": "b",
               "events": [{"id": "%08x" % i, "s": "2026-10-28T18:30", "e": "2026-10-28T20:00", "all": False, "title": "é" * 60, "who": "be"} for i in range(400)]}
        with mock.patch.object(feeds, "calendar_section", lambda now, local=(): json.loads(json.dumps(big))):
            body = feeds.today([{"title": "y" * 60, "date": "2026-12-01"}] * 50, NOW)
        self.assertLessEqual(len(body.encode()), feeds.BUDGET); self.assertTrue(body.startswith('{"v":1'))
        t = json.loads(body); self.assertGreater(len(t["calendar"]["events"]), 200); self.assertNotEqual(t["calendar"]["rev"], "c0")
        self.assertEqual(t["calendar"]["events"][0]["id"], "00000000")  # the nearest are kept


class Calendar(Base):
    URL = "webcal://p01-caldav.icloud.com/published/2/SECRETTOKEN123?x=1"

    def put_url(self, u=None):
        with open(os.path.join(feeds.DATA, "calendar.url"), "w") as f: f.write((u or self.URL) + "\n")

    def poll(self, body, now=NOW):
        class R(io.BytesIO):
            def __enter__(self): return self
            def __exit__(self, *a): pass
        err = io.StringIO()
        with mock.patch.object(feeds.OPENER, "open", return_value=R(body)) as u, mock.patch("time.time", return_value=now), contextlib.redirect_stderr(err):
            feeds.run_job("calendar")
        return u, err.getvalue()

    def cal(self, now=NOW, v10=True):
        c = json.loads(feeds.today([], now))["calendar"]
        if v10 and c["ok"] is False and not c["events"]: [c.pop(k) for k in ("from", "to", "events", "rev", "feed", "trimmed")]  # v11 adds these
        return c

    def test_not_configured_never_fetches(self):
        err = io.StringIO()
        with mock.patch.object(feeds.OPENER, "open") as u, contextlib.redirect_stderr(err): feeds.run_job("calendar")
        u.assert_not_called(); self.assertEqual(self.cal(), dict(feeds.NOT_CONFIGURED, reason="not_configured"))
        self.assertRegex(err.getvalue(), r"calendar: not configured\n$")
        self.assertNotIn("http", err.getvalue()); self.assertNotIn("://", err.getvalue())
        for bad in ("file:///etc/passwd", "ftp://x/y.ics", "https://a b/c"):
            self.put_url(bad)
            err = io.StringIO()
            with mock.patch.object(feeds.OPENER, "open") as u, contextlib.redirect_stderr(err): feeds.run_job("calendar")
            u.assert_not_called(); self.assertEqual(self.cal()["err"], "not_configured")
            self.assertRegex(err.getvalue(), r"poll calendar: not_configured\n$")
            for s in ("passwd", "ftp://", "https://", "file:", bad): self.assertNotIn(s, err.getvalue())

    def test_shape_window_and_privacy(self):
        self.put_url(); self.assertEqual(self.cal(), {"ok": False, "stale": True, "t": 0, "err": "upstream"})  # first poll pending
        u, log = self.poll(raw("sample.ics"))
        self.assertEqual(u.call_args[0][0].full_url, "https://p01-caldav.icloud.com/published/2/SECRETTOKEN123?x=1")  # webcal -> https
        c = self.cal(NOW + 60)
        self.assertEqual((c["ok"], c["stale"], c["t"], c["from"], c["to"]), (True, False, NOW, "2026-08-25", "2026-12-14"))
        self.assertRegex(c["rev"], r"^c[0-9a-f]{7}$")
        for e in c["events"]:
            self.assertEqual(set(e), {"id", "s", "e", "all", "title", "who"}); self.assertRegex(e["id"], r"^[0-9a-f]{8}$")
            self.assertRegex(e["s"], r"^\d{4}-\d\d-\d\d$" if e["all"] else r"^\d{4}-\d\d-\d\dT\d\d:\d\d$")
            self.assertTrue("2026-08-25" <= e["s"][:10] <= "2026-12-14" or e["e"] > "2026-08-25")
        by = {e["title"]: e for e in c["events"]}
        self.assertEqual((by["Appointment, checkup"]["s"], by["Appointment, checkup"]["e"]), ("2026-10-15T14:00", "2026-10-15T15:00"))  # Eastern wall time
        self.assertEqual((by["Trash day"]["s"], by["Trash day"]["e"], by["Trash day"]["all"]), ("2026-10-16", "2026-10-17", True))
        self.assertEqual(by["Vacation"]["e"], "2026-12-08")  # exclusive
        self.assertEqual([e["s"] for e in c["events"] if e["title"] == "Weekly dinner (DST crossing)"], ["2026-10-29T19:00", "2026-11-05T19:00", "2026-11-12T19:00"])
        self.assertEqual(len({e["id"] for e in c["events"]}), len(c["events"]))
        dump = feeds.today([], NOW) + raw_path(feeds.cache_path("calendar")) + log
        for s in ("SECRETTOKEN", "icloud", "webcal", "123 Main St", "Suite 4"): self.assertNotIn(s, dump)
        self.poll(raw("sample.ics")); self.assertEqual(self.cal()["rev"], c["rev"])  # same feed, same rev

    def test_who_ids_titles(self):
        self.put_url()
        ev = lambda uid, title, desc: f"BEGIN:VEVENT\nUID:{uid}\nSUMMARY:{title}\nDESCRIPTION:{desc}\nDTSTART:20261029T120000Z\nEND:VEVENT\n"
        body = ("BEGIN:VCALENDAR\n" + ev("a", "A", "Alex") + ev("b", "B", "with SAM.") + ev("c", "C", "alex & sam") + ev("d", "D", "Alexett, Sams")
                + ev("e", "😀" * 40, "") + "END:VCALENDAR\n").encode()
        self.poll(body); c = self.cal()
        self.assertEqual([e["who"] for e in c["events"]], ["b", "e", "be", "be", "be"])
        self.assertEqual(len(c["events"][4]["title"].encode("utf-16-le")) // 2, 60)  # 60 UTF-16 units, as the frame's slice
        self.assertEqual(c["events"][0]["id"], __import__("hashlib").sha256(b"a|" + str(1793275200000).encode()).hexdigest()[:8])

    def test_failures_keep_last_good_and_stale(self):
        self.put_url(); self.poll(raw("sample.ics")); n = len(self.cal()["events"])
        self.assertTrue(self.cal(NOW + 6 * 3600 + 1)["stale"]); self.assertTrue(self.cal(NOW + 6 * 3600 + 1)["ok"])
        _, log = self.poll(b"<html>login</html>", NOW + 900)
        c = self.cal(NOW + 900); self.assertEqual((c["ok"], c["stale"], c["t"], c["err"], len(c["events"])), (False, True, NOW, "parse", n))
        self.assertRegex(log, r"poll calendar: parse\n$")
        err = io.StringIO()
        with mock.patch.object(feeds.OPENER, "open", side_effect=OSError("404 " + self.URL)), contextlib.redirect_stderr(err): feeds.run_job("calendar")
        self.assertEqual(self.cal()["err"], "upstream"); self.assertNotIn("SECRET", err.getvalue()); self.assertNotIn("http", err.getvalue())
        self.poll(raw("sample.ics"), NOW + 1800); self.assertEqual((self.cal(NOW + 1800)["ok"], self.cal(NOW + 1800)["t"]), (True, NOW + 1800))
        os.remove(os.path.join(feeds.DATA, "calendar.url")); self.assertEqual(self.cal(), dict(feeds.NOT_CONFIGURED, reason="not_configured"))  # removed: off at once

    def test_cap_keeps_nearest(self):
        self.put_url()
        body = b"BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:h\nSUMMARY:Hourly-ish\nDTSTART:20260801T000000Z\nDURATION:PT10M\nRRULE:FREQ=DAILY\nEND:VEVENT\n"
        body += b"".join(b"BEGIN:VEVENT\nUID:x%d\nSUMMARY:x\nDTSTART:20261028T%02d0000Z\nEND:VEVENT\n" % (i, i % 24) for i in range(500)) + b"END:VCALENDAR\n"
        self.poll(body); c = self.cal()
        self.assertEqual(len(c["events"]), feeds.CAL_MAX); self.assertEqual(c["events"], sorted(c["events"], key=lambda e: e["s"]))
        self.assertTrue(all("2026-10-27" <= e["s"] <= "2026-10-29" for e in c["events"]))
        self.assertLessEqual(len(feeds.today([], NOW).encode()), feeds.BUDGET)


class QA(Base):  # Tester round 2 regressions
    @classmethod
    def setUpClass(cls):
        import http.server
        class H(http.server.BaseHTTPRequestHandler):
            def log_message(self, *a): pass
            def do_GET(self):
                if self.path == "/drip":
                    self.send_response(200); self.end_headers()
                    try:
                        for _ in range(40): self.wfile.write(b"X:1\r\n"); self.wfile.flush(); time.sleep(0.1)
                    except OSError: pass
                    return
                self.send_response(302); self.send_header("Location", self.path[3:] if self.path.startswith("/r/") else "/"); self.end_headers()
        cls.srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), H); threading.Thread(target=cls.srv.serve_forever, daemon=True).start()
        cls.base = "http://127.0.0.1:%d" % cls.srv.server_port

    @classmethod
    def tearDownClass(cls): cls.srv.shutdown(); cls.srv.server_close()

    def test_fetch_whole_download_deadline(self):  # a server dripping bytes used to hold the poller forever
        t0 = time.time()
        with self.assertRaises(feeds.Upstream): feeds.fetch(self.base + "/drip", timeout=1)
        self.assertLess(time.time() - t0, 2.5)

    def test_redirects_only_to_public_http(self):
        for to in ("file:///etc/passwd", "ftp://127.0.0.1:1/x", "http://127.0.0.1:1/internal", "http://192.168.100.14/", "http://169.254.100.2/"):
            with self.assertRaises(feeds.Upstream, msg=to): feeds.fetch(self.base + "/r/" + to, timeout=3)
        with self.assertRaises(ValueError): feeds.public("http://localhost/")
        with self.assertRaises(feeds.Upstream): feeds.fetch("ftp://127.0.0.1:1/x")
        self.assertIsNone(feeds.public("http://93.184.215.14/"))  # a public literal passes (no DNS)
        for a in ("[64:ff9b::a00:1]", "224.0.0.1", "[ff0e::1]", "[::a00:1]"):  # NAT64 and ::/96 (wrap 192.168.100.11), multicast
            with self.assertRaises(ValueError, msg=a): feeds.public(f"http://{a}/")

    def test_bad_year_event_is_skipped(self):
        body = ("BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:ok\nDTSTART:20261030T100000\nSUMMARY:Good\nEND:VEVENT\n"
                "BEGIN:VEVENT\nUID:x\nDTSTART:99991231T000000\nRRULE:FREQ=YEARLY\nSUMMARY:y9999\nEND:VEVENT\n"
                "BEGIN:VEVENT\nUID:y\nDTSTART:00000101T000000\nSUMMARY:y0\nEND:VEVENT\nEND:VCALENDAR\n")
        self.assertEqual([e["title"] for e in feeds.shape_calendar(body, NOW)["events"]], ["Good"])

    def test_rrule_jumps_ahead(self):  # DAILY from 1900 used to walk ~46k periods with tz math each
        import ics
        rule = lambda extra: ics.parse("BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:r\nDTSTART:19000101T090000\nRRULE:FREQ=DAILY" + extra + "\nSUMMARY:T\nEND:VEVENT\nEND:VCALENDAR\n")
        a, b = at(2026, 10, 1) * 1000, at(2026, 11, 1) * 1000
        t0 = time.time(); got = ics.expand(rule(""), a, b); self.assertLess(time.time() - t0, 0.2)
        self.assertEqual(len(got), 31); self.assertEqual(datetime.datetime.fromtimestamp(got[0]["start"] / 1000, ET).hour, 9)
        self.assertEqual(ics.expand(rule(";COUNT=10"), a, b), [])  # COUNT still counts from DTSTART
        n = (datetime.date(2026, 10, 1) - datetime.date(1900, 1, 1)).days  # instances before Oct 1
        self.assertEqual(len(ics.expand(rule(";COUNT=%d" % (n + 5)), a, b)), 5)
        for f in ("WEEKLY;INTERVAL=3", "MONTHLY;INTERVAL=5", "YEARLY;INTERVAL=2"):
            p = ics.parse("BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:r\nDTSTART:19000105T090000\nRRULE:FREQ=" + f + "\nSUMMARY:T\nEND:VEVENT\nEND:VCALENDAR\n")
            p2 = json.loads(json.dumps(p)); p2["events"][0]["rule"]["count"] = 10 ** 9  # same rule, forced to walk from DTSTART
            lo, hi = at(2025, 1, 1) * 1000, at(2027, 12, 31) * 1000
            self.assertEqual(ics.expand(p, lo, hi), ics.expand(p2, lo, hi), f)

    def test_end_past_9999_skips_only_that_event(self):  # round 3: wall() of the end used to fail the whole calendar
        body = ("BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:ok\nDTSTART:20261030T100000\nSUMMARY:Good\nEND:VEVENT\n"
                "BEGIN:VEVENT\nUID:a\nDTSTART:20261029T100000\nDTEND:99991231T235959\nSUMMARY:end\nEND:VEVENT\n"
                "BEGIN:VEVENT\nUID:b\nDTSTART:20261029T100000\nDURATION:P99999999D\nSUMMARY:dur\nEND:VEVENT\nEND:VCALENDAR\n")
        self.assertEqual([e["title"] for e in feeds.shape_calendar(body, NOW)["events"]], ["Good"])

    def test_count_rules_jump_and_work_is_capped(self):  # round 3: COUNT walked from DTSTART (75 s/poll), >50k periods back vanished
        import ics
        cal = lambda evs: ics.parse("BEGIN:VCALENDAR\n" + "".join("BEGIN:VEVENT\nUID:u%d\nDTSTART:%s\nRRULE:%s\nSUMMARY:T\nEND:VEVENT\n" % (i, s, r)
                                                                  for i, (s, r) in enumerate(evs)) + "BEGIN:VEVENT\nUID:one\nDTSTART:20261015T090000\nSUMMARY:One\nEND:VEVENT\nEND:VCALENDAR\n")
        a, b = at(2026, 10, 1) * 1000, at(2026, 11, 1) * 1000
        t0 = time.time(); got = ics.expand(cal([("11000101T090000", "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR,SA,SU;COUNT=100000000")] * 30), a, b)
        self.assertLess(time.time() - t0, 1); self.assertEqual(len(got), 30 * 31 + 1)
        n = (datetime.date(2026, 10, 1) - datetime.date(1850, 1, 1)).days  # instances before Oct 1
        for count, want in ((10 ** 6, 31), (n + 5, 5), (50, 0)):  # still running / ends mid-window / ended long ago
            self.assertEqual(len(ics.expand(cal([("18500101T090000", "FREQ=DAILY;COUNT=%d" % count)]), a, b)), want + 1, count)
        t0 = time.time(); got = ics.expand(cal([("00010101T090000", "FREQ=MONTHLY;BYDAY=MO;COUNT=100000000")] * 50), a, b)  # round 4: jumps too
        self.assertLess(time.time() - t0, 1.5); self.assertEqual(len(got), 50 * 4 + 1)
        with mock.patch.object(ics, "WORK", 20_000):  # whole-calendar backstop (thousands of hostile rules): later ones go, One survives
            got = ics.expand(cal([("00010101T090000", "FREQ=DAILY;BYDAY=MO;COUNT=100000000")] * 50), a, b); self.assertIn("One", [e["title"] for e in got])

    def test_budget_sheds_furthest_first_and_ends(self):
        ev = [{"id": "%08x" % i, "s": "2026-%02d-15T12:00" % m, "e": "2026-%02d-15T13:00" % m, "all": False, "title": "x" * 60, "who": "be"}
              for i, m in enumerate([8, 9, 10, 11, 12] * 200)]
        feeds.cache_put("calendar", {"from": "2026-08-25", "to": "2026-12-14", "events": ev}, t=NOW)
        with open(os.path.join(feeds.DATA, "calendar.url"), "w") as f: f.write("https://example.invalid/x.ics\n")
        c = json.loads(feeds.today([], NOW))["calendar"]; months = {e["s"][5:7] for e in c["events"]}
        self.assertIn("10", months); self.assertNotIn("08", months)  # Oct (now) kept, Aug (furthest) shed
        feeds.cache_put("calendar", {"from": "2026-08-25", "to": "2026-12-14", "events": [dict(ev[0], title="x" * 70000)]}, t=NOW)
        body = feeds.today([], NOW); self.assertLessEqual(len(body.encode()), feeds.BUDGET)  # one huge event: dropped, loop ends

    def test_each_job_has_its_own_thread(self):  # a stuck calendar used to starve lightning
        ticks, stop, gate = [], threading.Event(), threading.Event()
        jobs = {"calendar": (lambda: gate.wait(10) and None, 900, 0), "lightning": (lambda: ticks.append(1), 1, 0)}
        with mock.patch.dict(feeds.JOBS, jobs, clear=True), mock.patch.object(feeds, "cache_put"):
            t = threading.Thread(target=feeds.poller, args=(stop,), daemon=True); t.start(); time.sleep(2.5)
            stop.set(); gate.set(); t.join(5)
        self.assertGreaterEqual(len(ticks), 2)


class Events(unittest.TestCase):
    def test_sounds(self):
        self.assertEqual(live.sounds("door", "ring"), ("door", "soft")); self.assertEqual(live.sounds("door", "test"), ("door", "soft"))
        self.assertEqual(live.sounds("door", "package"), ("soft", "none"))
        self.assertEqual(live.sounds("lightning", "near", 3.0), ("lightning", "lightning"))
        self.assertEqual(live.sounds("lightning", "near", 3.1), ("lightning", "none"))
        self.assertEqual(live.sounds("lightning", "clear"), ("none", "none")); self.assertEqual(live.sounds("info", "x"), ("soft", "none"))

    def test_ids_monotonic_and_shape(self):
        e = live.Events()
        a, b = e.add("door", "test", "x" * 99), e.add("lightning", "near", "L", mi=6.2, dir="SW")
        self.assertGreater(b["id"], a["id"]); self.assertEqual(a["id"] // 1000, a["at"]); self.assertEqual(len(a["title"]), 60)
        self.assertEqual(set(a), {"id", "type", "kind", "at", "ttl", "chime", "quiet", "title"})
        self.assertEqual((b["ttl"], b["mi"], b["dir"], b["quiet"]), (900, 6.2, "SW", "none"))
        with mock.patch("time.time", return_value=a["at"] - 5):  # clock stepped back: ids still go up
            self.assertGreater(e.add("door", "ring", "d")["id"], b["id"])

    def test_since_and_ttl(self):
        e = live.Events()
        a = e.add("door", "ring", "d"); b = e.add("lightning", "near", "L", mi=9)
        self.assertEqual([x["id"] for x in e.wait(0, 0)["events"]], [a["id"], b["id"]])
        self.assertEqual([x["id"] for x in e.wait(a["id"], 0)["events"]], [b["id"]])
        with mock.patch("time.time", return_value=a["at"] + 121):  # door ttl 120 s passed, lightning 900 s not
            body = e.wait(0, 0)
        self.assertEqual([x["id"] for x in body["events"]], [b["id"]]); self.assertEqual(body["last"], b["id"])

    def test_ring_and_output_caps(self):
        e = live.Events()
        for i in range(60): e.add("door", "ring", str(i))
        self.assertEqual(len(e.ring), 50); body = e.wait(0, 0)
        self.assertEqual([x["title"] for x in body["events"]], [str(i) for i in range(50, 60)])
        self.assertLessEqual(len(json.dumps(body, separators=(",", ":"))), 2048)

    def test_long_poll_wakes_and_times_out(self):
        e = live.Events(); out = []
        t = threading.Thread(target=lambda: out.append(e.wait(0, 5))); t.start(); time.sleep(0.2)
        e.add("door", "ring", "d"); t.join(2)
        self.assertEqual(out[0]["events"][0]["title"], "d")
        self.assertGreater(live.Events().wait(0, 0)["last"], 0)  # never 0: the frame treats since=0 as "learn last, no replay"
        t0 = time.time(); self.assertEqual(e.wait(e.last, 0.3)["events"], []); self.assertGreaterEqual(time.time() - t0, 0.3)

    def test_waiter_cap(self):
        e = live.Events(); ts = [threading.Thread(target=e.wait, args=(0, 1)) for _ in range(4)]
        for t in ts: t.start()
        time.sleep(0.2)
        self.assertIsNone(e.wait(0, 1)); self.assertEqual(e.waiters, 4)
        for t in ts: t.join(3)
        self.assertEqual(e.waiters, 0); self.assertIsNotNone(e.wait(0, 0))


if __name__ == "__main__": unittest.main()
