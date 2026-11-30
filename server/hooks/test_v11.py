"""Tests for v11: phone events and notes (store.py + app routes), the today.json merge, long-poll kinds and the door camera
(door.py) against a fake Reolink on 127.0.0.1. Offline. Run: python3 -B test_v11.py"""
import contextlib, datetime, http.server, io, json, os, shutil, subprocess, sys, tempfile, threading, time, unittest
from unittest import mock
from test_app import Srv, put, get, KEY, app  # sets FRAME_HOME_DATA to a temp dir first
from PIL import Image
import door, feeds, live, store

ET = feeds.TZ
at = lambda *a: int(datetime.datetime(*a, tzinfo=ET).timestamp())
LK = "L" * 20
day = lambda n=0: (datetime.datetime.now(ET).date() + datetime.timedelta(days=n)).isoformat()


def wipe():
    for n in os.listdir(app.DATA):
        if n.startswith(("local-events", "notes", "store.rev", "reolink", "calendar.url")) or n == "audit.log": os.remove(os.path.join(app.DATA, n))
    if os.path.exists(feeds.cache_path("calendar")): os.remove(feeds.cache_path("calendar"))


def write(path, text):
    with open(path, "w") as f: f.write(text)


class V11(Srv):
    @classmethod
    def setUpClass(cls):
        super().setUpClass(); put("live.key", LK + "\n")
        cls.p = [mock.patch.object(app, "WRITE_GAP", 0), mock.patch.object(app, "HOLD", 0.3)]
        for p in cls.p: p.start()

    @classmethod
    def tearDownClass(cls):
        for p in cls.p: p.stop()
        super().tearDownClass()

    def setUp(self):
        super().setUp(); wipe(); app.WRITE_LAST.clear(); app.live.EVENTS = live.Events(); door.CAM.__init__()
        if not hasattr(self, "ck"): V11.ck = self.login(); V11.ce = self.login("sam", "sam-test-pw")

    def post(self, path, body, who=None, **h): return self.req(path, body, dict(who or self.ck, **h))
    def j(self, r): return r[0], json.loads(r[1] or b"null")
    def events(self): return self.j(self.req("/api/events", headers=self.ck))[1]
    def today(self): return json.loads(self.req("/frame/today.json?k=" + KEY)[1])
    def polled(self): return json.loads(self.req("/live/events?since=0", headers={"X-Live-Key": LK})[1])["events"]


class Auth(V11):
    def test_guards(self):
        for path in app.V11_POSTS:
            self.assertEqual(self.req(path, {})[0], 401, path)
            self.assertEqual(self.req(path, {}, {"X-Frame-Admin": "", **self.ck})[0], 403, path)
            self.assertEqual(self.j(self.post(path, {}, Origin="http://evil.example")), (403, {"error": "origin"}))
            self.assertEqual(self.post(path, {}, **{"Sec-Fetch-Site": "cross-site"})[0], 403)
            self.assertEqual(self.req(path, {}, {"X-Live-Key": LK})[0], 401)
            self.assertEqual(self.req(path + "?k=" + KEY, {})[0], 401)
        same = {"Origin": self.base, "Sec-Fetch-Site": "same-origin"}
        self.assertEqual(self.post("/api/notes", {"from": "Alex", "text": "hi"}, **same)[0], 201)
        for path in ("/api/events", "/api/notes", "/api/door"): self.assertEqual(self.req(path)[0], 401)
        self.assertEqual(self.req("/api/events", method="OPTIONS")[0], 404)
        self.assertEqual(self.req("/api/events", {}, self.ck, method="PUT")[0], 501)
        self.assertEqual(self.j(self.req("/api/events", {"title": "x" * 5000}, self.ck)), (413, {"error": "too big"}))
        self.assertEqual(self.j(self.req("/api/notes", "[", self.ck)), (400, {"error": "invalid", "field": "body"}))

    def test_throttle_per_user(self):
        with mock.patch.object(app, "WRITE_GAP", 2):
            self.assertEqual(self.post("/api/notes", {"from": "Alex", "text": "a"})[0], 201)
            self.assertEqual(self.j(self.post("/api/notes", {"from": "Alex", "text": "b"})), (429, {"error": "wait"}))
            self.assertEqual(self.post("/api/events", {"title": "x", "start": day(), "allDay": True})[0], 429)  # one budget for every write
            self.assertEqual(self.post("/api/notes", {"from": "Sam", "text": "c"}, self.ce)[0], 201)  # Alex's wait doesn't block Sam
            app.WRITE_LAST.clear()
            self.assertEqual(self.post("/api/notes", {"from": "Alex", "text": ""})[0], 400)
            self.assertEqual(self.post("/api/notes", {"from": "Alex", "text": "ok"})[0], 201)  # a rejected write costs no wait


class Events(V11):
    def test_crud_and_rev(self):
        st, r = self.j(self.post("/api/events", {"title": " Vet ", "start": day(2) + "T09:00", "allDay": False, "junk": 1}))
        self.assertEqual(st, 201); e = r["item"]; self.assertRegex(e["id"], r"^l-[0-9a-f]{12}$")
        self.assertEqual(e, {"id": e["id"], "title": "Vet", "start": day(2) + "T09:00", "end": day(2) + "T10:00", "allDay": False, "local": True})
        L = self.events(); self.assertEqual(L["items"], [e]); rev = L["rev"]
        st, r = self.j(self.post("/api/events", {"id": e["id"], "title": "Vet", "start": day(2) + "T09:00", "end": day(2) + "T10:00", "allDay": False}))
        self.assertEqual((st, self.events()["rev"]), (200, rev))  # identical edit: no change
        st, r = self.j(self.post("/api/events", {"id": e["id"], "title": "Vet 2", "start": day(3), "allDay": True}))
        self.assertEqual((st, r["item"]["end"], self.events()["rev"]), (200, day(4), rev + 1))
        for bad in ("l-000000000000", "x", 5, None, "../x"):
            self.assertEqual(self.j(self.post("/api/events/delete", {"id": bad})), (404, {"error": "not found"}))
        self.assertEqual(self.post("/api/events", {"id": "l-000000000000", "title": "x", "start": day(), "allDay": True})[0], 404)
        self.assertEqual(self.j(self.post("/api/events/delete", {"id": e["id"]})), (200, {"ok": True}))
        self.assertEqual(self.events()["items"], [])

    def test_validation(self):
        base = {"title": "x", "start": day(1) + "T09:00", "allDay": False}
        for patch, field in (({"title": ""}, "title"), ({"title": "  "}, "title"), ({"title": "a" * 61}, "title"), ({"title": "a\nb"}, "title"),
                             ({"title": "a\u202eb"}, "title"), ({"title": "a\u200bb"}, "title"), ({"title": 5}, "title"),
                             ({"start": "2026-02-31T09:00"}, "start"), ({"start": day(1)}, "start"), ({"end": day(1) + "T09:00"}, "end"),
                             ({"end": day(9) + "T09:01"}, "end"), ({"start": day(370) + "T09:00"}, "start"), ({"start": day(-8) + "T09:00"}, "start"),
                             ({"allDay": "true"}, "allDay"), ({"allDay": True, "start": day(1), "end": day(33)}, "end"),
                             ({"allDay": True, "start": day(1), "end": day(1)}, "end"), ({"title": "a\u2028b"}, "title"), ({"title": "a\u2029b"}, "title"),
                             ({"allDay": True, "start": "9999-12-31"}, "start"), ({"start": "9999-12-31T23:30"}, "start"),  # B6: overflowed, dropped the connection
                             ({"allDay": True, "start": "9999-12-31", "end": "9999-12-31"}, "start")):
            self.assertEqual(self.j(self.post("/api/events", dict(base, **patch))), (400, {"error": "invalid", "field": field}), patch)
        ok = lambda b: self.j(self.post("/api/events", b))[1]["item"]
        self.assertEqual(ok({"title": "a" * 60 + "  ", "start": day(1), "allDay": True})["end"], day(2))
        self.assertEqual(ok({"title": "👨‍👩‍👧 <3", "start": day(-7) + "T23:30", "allDay": False})["end"], day(-6) + "T00:30")
        self.assertEqual(ok({"title": "😀" * 30, "start": day(1), "end": day(32), "allDay": True})["title"], "😀" * 30)
        self.assertEqual(self.post("/api/events", ["x"])[0], 400)

    def test_cap(self):
        s = [dict(id=f"l-{i:012x}", title="x", start=day(1), end=day(2), allDay=True) for i in range(200)]
        store.save(app.DATA, store.EVENTS, s, 1)
        self.assertEqual(self.j(self.post("/api/events", {"title": "y", "start": day(), "allDay": True})), (409, {"error": "full"}))
        with mock.patch.dict(store.CAP, {store.EVENTS: (500, 2000)}):  # the byte cap
            self.assertEqual(self.post("/api/events", {"title": "y", "start": day(), "allDay": True})[0], 409)


class Notes(V11):
    def test_add_list_delete(self):
        for frm in ("alex", "Sam", "", None, "Guest"):  # 0.3.4: a sender in the body is ignored; Alex's device posts as Alex
            st, r = self.j(self.post("/api/notes", {"from": frm, "text": "x"})); self.assertEqual((st, r["item"]["from"]), (201, "Alex"), frm); app.WRITE_LAST.clear()
        for frm in ("Alex", None):
            st, r = self.j(self.post("/api/notes", {"from": frm, "text": "x"}, self.ce)); self.assertEqual((st, r["item"]["from"]), (201, "Sam"), frm); app.WRITE_LAST.clear()
        store.save(app.DATA, store.NOTES, [], 99)
        for t in ("", "a" * 121, "a\nb", "a\u2066b", ["x"]):
            self.assertEqual(self.post("/api/notes", {"from": "Alex", "text": t})[0], 400, t)
        st, r = self.j(self.post("/api/notes", {"from": "Sam", "text": "😀" * 60, "color": "red", "expires": 1}))
        self.assertEqual(st, 201); n = r["item"]; self.assertEqual(n["from"], "Alex")
        self.assertEqual(set(n), {"id", "from", "text", "created", "expires"}); self.assertRegex(n["id"], r"^[0-9a-f]{12}$")
        self.assertEqual(n["expires"], store.expires(n["created"]))
        mid = datetime.datetime.fromtimestamp(n["expires"], ET); self.assertEqual((mid.hour, mid.minute), (0, 0))
        n2 = self.j(self.post("/api/notes", {"from": "Alex", "text": "second"}))[1]["item"]
        L = self.j(self.req("/api/notes", headers=self.ck))[1]; self.assertEqual([x["id"] for x in L["items"]], [n2["id"], n["id"]])
        self.assertEqual(self.post("/api/notes/delete", {"id": n["id"]}, self.ce)[0], 200)  # either person deletes any note
        self.assertEqual(self.post("/api/notes/delete", {"id": n["id"]})[0], 404)
        self.assertEqual(self.post("/api/notes/delete", {"id": "zz"})[0], 404)

    def test_cap_counts_live_notes_only(self):
        t = int(time.time())
        old = [dict(id=f"{i:012x}", **{"from": "Alex"}, text="x", created=t - 99999, expires=t - 1) for i in range(30)]
        store.save(app.DATA, store.NOTES, old, 1)
        for i in range(20): self.assertEqual(self.post("/api/notes", {"from": "Alex", "text": str(i)})[0], 201, i)
        self.assertEqual(self.j(self.post("/api/notes", {"from": "Alex", "text": "21"})), (409, {"error": "full"}))
        self.assertEqual(len(store.load(app.DATA, store.NOTES)["items"]), 20)  # live file still caps at 20
        self.assertEqual(len(store.load(app.DATA, store.HISTORY)["items"]), 50)  # the 30 expired notes stay in history



class History(V11):
    def _note(self, i, created, expires, who="Alex", text="x"):
        return dict(id=f"{i:012x}", **{"from": who}, text=text, created=created, expires=expires)

    def test_migrates_existing_notes_including_expired(self):
        t = int(time.time())
        old = [self._note(i, t - 200 + i, t - 1 if i < 3 else t + 3600, "Sam" if i % 2 else "Alex") for i in range(5)]
        store.save(app.DATA, store.NOTES, old, 4)
        self.assertFalse(os.path.exists(os.path.join(app.DATA, "notes-history.json")))
        st, r = self.j(self.req("/api/notes/history", headers=self.ck))
        self.assertEqual(st, 200)
        self.assertEqual(len(r["items"]), 5)
        self.assertEqual([n["id"] for n in r["items"]], [n["id"] for n in sorted(old, key=lambda n: (n["created"], n["id"]), reverse=True)])
        self.assertFalse(r["more"])
        self.assertEqual({n["id"] for n in store.load(app.DATA, store.HISTORY)["items"]}, {n["id"] for n in old})
        # a second read does not duplicate or drop them
        st2, r2 = self.j(self.req("/api/notes/history", headers=self.ck))
        self.assertEqual((st2, [n["id"] for n in r2["items"]]), (200, [n["id"] for n in r["items"]]))
        self.assertEqual(len(store.load(app.DATA, store.HISTORY)["items"]), 5)
        live = self.j(self.req("/api/notes", headers=self.ck))[1]["items"]
        self.assertEqual(len(live), 2)  # only the unexpired ones

    def test_append_keeps_expired_and_pages_newest_first(self):
        t0 = int(time.time())
        expired = [self._note(i, t0 - 1000 + i, t0 - 10) for i in range(3)]
        store.save(app.DATA, store.NOTES, expired, 1)
        a = self.j(self.post("/api/notes", {"text": "one"}))[1]["item"]
        b = self.j(self.post("/api/notes", {"text": "two"}, self.ce))[1]["item"]
        self.assertEqual((a["from"], b["from"]), ("Alex", "Sam"))
        live = self.j(self.req("/api/notes", headers=self.ck))[1]["items"]
        self.assertEqual({n["id"] for n in live}, {a["id"], b["id"]})
        alln = expired + [a, b]
        want = [n["id"] for n in sorted(alln, key=lambda n: (n["created"], n["id"]), reverse=True)]
        st, r = self.j(self.req("/api/notes/history?limit=2", headers=self.ck))
        self.assertEqual(st, 200)
        self.assertEqual([n["id"] for n in r["items"]], want[:2])
        self.assertTrue(r["more"])
        st, r2 = self.j(self.req("/api/notes/history?limit=2&before=%d&id=%s" % (r["items"][-1]["created"], r["items"][-1]["id"]), headers=self.ck))
        self.assertEqual(st, 200)
        self.assertEqual(len(r2["items"]), 2)
        self.assertTrue(r2["more"])
        st, r3 = self.j(self.req("/api/notes/history?limit=2&before=%d&id=%s" % (r2["items"][-1]["created"], r2["items"][-1]["id"]), headers=self.ck))
        self.assertEqual((st, len(r3["items"]), r3["more"]), (200, 1, False))
        ids = [n["id"] for n in r["items"] + r2["items"] + r3["items"]]
        self.assertEqual(len(ids), len(set(ids)))  # no overlap across pages
        self.assertEqual(set(ids), {a["id"], b["id"]} | {n["id"] for n in expired})
        # taking a note off the frame does not drop it from history
        self.assertEqual(self.post("/api/notes/delete", {"id": a["id"]})[0], 200)
        self.assertEqual([n["id"] for n in self.j(self.req("/api/notes", headers=self.ck))[1]["items"]], [b["id"]])
        hist_ids = {n["id"] for n in self.j(self.req("/api/notes/history?limit=50", headers=self.ck))[1]["items"]}
        self.assertIn(a["id"], hist_ids)
        self.assertEqual(len(hist_ids), 5)

    def test_keyed_history_endpoint(self):
        self.j(self.post("/api/notes", {"text": "hi"}))
        self.assertEqual(self.req("/live/notes.json")[0], 401)
        self.assertEqual(self.req("/live/notes.json", headers={"X-Live-Key": "x" * 20})[0], 401)
        self.assertEqual(self.req("/live/notes.json", headers=self.ck)[0], 401)  # a phone cookie isn't a live key
        self.assertEqual(self.req("/live/notes.json", headers={"X-Live-Key": LK, "X-Forwarded-For": "1.2.3.4"})[0], 403)
        st, r = self.j(self.req("/live/notes.json?limit=20", headers={"X-Live-Key": LK}))
        self.assertEqual(st, 200)
        self.assertEqual(r["v"], 1)
        self.assertEqual(len(r["items"]), 1)
        self.assertEqual(set(r["items"][0]), {"id", "from", "text", "created", "expires"})
        self.assertEqual(r["items"][0]["from"], "Alex")
        self.assertFalse(r["more"])

class Midnight(unittest.TestCase):
    def test_rules(self):
        cases = {at(2026, 10, 28, 23, 59, 30): at(2026, 10, 30), at(2026, 10, 28, 19, 59, 59): at(2026, 10, 29),
                 at(2026, 10, 28, 20): at(2026, 10, 30), at(2026, 10, 28, 0, 0): at(2026, 10, 29),
                 at(2026, 3, 8, 12): at(2026, 3, 9), at(2026, 3, 7, 21): at(2026, 3, 9), at(2026, 11, 1, 12): at(2026, 11, 2),
                 at(2026, 10, 31, 22): at(2026, 11, 2), at(2026, 3, 8, 1, 30): at(2026, 3, 9)}
        for now, want in cases.items(): self.assertEqual(store.expires(now), want, datetime.datetime.fromtimestamp(now, ET))
        self.assertEqual(at(2026, 11, 2) - at(2026, 10, 31, 22), 26 * 3600 + 3600)  # 25 h day crossed: the instant, not +48 h
        self.assertEqual(at(2026, 3, 9) - at(2026, 3, 8, 1, 30), 21.5 * 3600)

    def test_event_prune_7_days_after_end(self):
        now = at(2026, 10, 28, 12)
        L = [{"id": "l-%012x" % i, "start": s, "end": e, "allDay": a, "title": "x"} for i, (s, e, a) in
             enumerate((("2026-10-20", "2026-10-21", True), ("2026-10-20", "2026-10-22", True), ("2026-10-21T11:00", "2026-10-21T11:59", False), ("2026-10-21T11:00", "2026-10-21T12:00", False)))]
        self.assertEqual([i["id"][-1] for i in store.live_events(L, now)], ["1", "3"])

    def test_tz_env_has_no_effect(self):
        code = "import store;print(store.expires(%d))" % at(2026, 11, 1, 20, 30)
        for tz in ("UTC", "Asia/Tokyo"):
            out = subprocess.run([sys.executable, "-B", "-c", code], env=dict(os.environ, TZ=tz), capture_output=True, text=True, cwd=os.path.dirname(__file__) or ".")
            self.assertEqual(int(out.stdout), at(2026, 11, 3), out.stderr)

    def test_today_drops_at_midnight(self):
        n = {"id": "a" * 12, "from": "Alex", "text": "x", "created": at(2026, 10, 28, 9), "expires": at(2026, 10, 29), "by": "alex"}
        self.assertEqual(len(json.loads(feeds.today([], at(2026, 10, 28, 23, 59, 59), notes=[n]))["notes"]["items"]), 1)
        self.assertEqual(json.loads(feeds.today([], at(2026, 10, 29), notes=[n]))["notes"]["items"], [])


class Store(unittest.TestCase):
    def setUp(self): wipe()

    def test_recovery(self):
        d = app.DATA; it = [{"id": "a" * 12, "from": "Alex", "text": "x", "created": 1, "expires": 2}]
        store.save(d, store.NOTES, it, 5)
        write(os.path.join(d, "notes.json.tmp123-4"), "{half")  # a crash's leftover: ignored
        write(os.path.join(d, "notes.json"), "{bad")
        self.assertEqual(store.load(d, store.NOTES), {"v": 1, "rev": 5, "items": it})  # .good
        write(os.path.join(d, "notes.good.json"), '{"v":1,"rev":9,"items":[{"id":1}]}')  # right shape, every record rejected
        self.assertEqual(store.load(d, store.NOTES), {"v": 1, "rev": 6, "items": [], "bad": True})
        write(os.path.join(d, "notes.good.json"), '{"v":1,"rev":9,"items":{}}')  # valid JSON, wrong shape
        self.assertEqual(store.load(d, store.NOTES), {"v": 1, "rev": 6, "items": [], "bad": True})  # rev above the floor
        t = json.loads(feeds.today([], 100, notes=None))["notes"]
        self.assertEqual((t["ok"], t["err"], t["items"]), (False, "parse", []))
        self.assertEqual(store.load(d, store.EVENTS), {"v": 1, "rev": 0, "items": []})
        self.assertEqual(oct(os.stat(os.path.join(d, "store.rev")).st_mode & 0o777), "0o600")


class Upgrade(unittest.TestCase):  # lows: a rejected file never costs good records
    def setUp(self): wipe()

    def test_all_bad_main_falls_back_to_good_and_is_kept(self):
        d = app.DATA; it = [{"id": "a" * 12, "from": "Alex", "text": "keep me", "created": 1, "expires": 2}]
        store.save(d, store.NOTES, it, 5)
        bad = '{"v":1,"rev":6,"items":[{"id":"zz","from":"Alex","text":"x","created":1,"expires":2}]}'
        write(os.path.join(d, "notes.json"), bad)
        s = store.load(d, store.NOTES); self.assertEqual(s, {"v": 1, "rev": 5, "items": it})
        store.save(d, store.NOTES, s["items"] + [dict(it[0], id="b" * 12)], s["rev"] + 1)
        self.assertEqual([n["id"] for n in store.load(d, store.NOTES)["items"]], ["a" * 12, "b" * 12])
        self.assertEqual(get(os.path.join(d, "notes.rejected.json")), bad)  # the hand-edited file, kept for fixing
        self.assertEqual(oct(os.stat(os.path.join(d, "notes.rejected.json")).st_mode & 0o777), "0o600")
        write(os.path.join(d, "notes.json"), '{"v":1,"rev":7,"ite')  # truncated: also kept, but the first kept copy wins
        store.save(d, store.NOTES, it, 8); self.assertEqual(get(os.path.join(d, "notes.rejected.json")), bad)
        os.remove(os.path.join(d, "notes.rejected.json")); write(os.path.join(d, "notes.json"), '{"v":1,"rev":9,"ite')
        store.save(d, store.NOTES, it, 10); self.assertEqual(get(os.path.join(d, "notes.rejected.json")), '{"v":1,"rev":9,"ite')

    def test_old_separators_sanitized_on_load(self):
        d = app.DATA
        write(os.path.join(d, "notes.json"), json.dumps({"v": 1, "rev": 3, "items": [{"id": "c" * 12, "from": "Sam", "text": "milk\u2028eggs\u2029", "created": 1, "expires": 2}]}))
        write(os.path.join(d, "local-events.json"), json.dumps({"v": 1, "rev": 2, "items": [{"id": "l-" + "d" * 12, "title": "A\u2029B", "start": "2026-11-01", "end": "2026-11-02", "allDay": True}]}))
        self.assertEqual(store.load(d, store.NOTES)["items"][0]["text"], "milk eggs")
        self.assertEqual(store.load(d, store.EVENTS)["items"][0]["title"], "A B")
        with self.assertRaises(store.Bad): store.clean_note({"from": "Alex", "text": "a\u2028b"})  # new writes still refuse them


class Push(V11):
    def test_kinds(self):
        n = self.j(self.post("/api/notes", {"from": "Alex", "text": "pizza"}))[1]["item"]
        self.post("/api/notes/delete", {"id": n["id"]})
        e = self.j(self.post("/api/events", {"title": "x", "start": day(), "allDay": True}))[1]["item"]
        self.post("/api/events/delete", {"id": e["id"]})
        ev = self.polled()
        self.assertEqual([(x["type"], x["kind"], x["title"], x["chime"], x["quiet"]) for x in ev],
                         [("info", "note", "", "none", "none"), ("info", "note_del", "", "none", "none")] + [("info", "cal", "", "none", "none")] * 2)
        self.assertEqual((ev[0]["note"], ev[1]["noteId"], ev[0]["ttl"]), (n, n["id"], 300))
        self.assertNotIn("note", ev[2])

    def test_second_cal_reaches_a_frame_that_saw_the_first(self):  # B3: the 2 s merge swallowed the second change
        E = live.Events()
        with mock.patch("time.time", return_value=1000.0):
            a = E.add("info", "cal", ""); seen = E.wait(0, 0)["events"][-1]["id"]
            b = E.add("info", "cal", "")
            self.assertIsNot(b, a); self.assertEqual([x["id"] for x in E.wait(seen, 0)["events"]], [b["id"]])

    def test_ring_room(self):
        E = live.Events()
        for i in range(9): E.add("info", "note", "", note={"id": str(i)})
        E.add("door", "ring", "Someone is at the door", snap="abcd1234")
        out = E.wait(0, 0)["events"]; self.assertEqual(len(out), 10); self.assertEqual(out[-1]["kind"], "ring")

    def test_audit_ids_only(self):
        n = self.j(self.post("/api/notes", {"from": "Alex", "text": "SECRET-NOTE"}))[1]["item"]
        e = self.j(self.post("/api/events", {"title": "SECRET-TITLE", "start": day(), "allDay": True}, self.ce))[1]["item"]
        self.post("/api/events/delete", {"id": e["id"]})
        log = get(os.path.join(app.DATA, "audit.log"))
        self.assertIn(f"alex note.add {n['id']}", log); self.assertIn(f"sam event.add {e['id']}", log); self.assertIn(f"alex event.del {e['id']}", log)
        self.assertNotIn("SECRET", log)
        self.assertEqual(oct(os.stat(os.path.join(app.DATA, "audit.log")).st_mode & 0o777), "0o600")

    def test_parallel_writes_one_per_gap(self):  # B1: 12 parallel posts gave 9 x 201
        with mock.patch.object(app, "WRITE_GAP", 2):
            out = []
            ts = [threading.Thread(target=lambda i=i: out.append(self.post("/api/notes", {"from": "Alex", "text": "n%d" % i})[0])) for i in range(12)]
            for t in ts: t.start()
            for t in ts: t.join()
            self.assertEqual(sorted(out), [201] + [429] * 11)

    def test_parallel_door_saves(self):  # B1: concurrent saves shared reolink.json.tmp
        errs = []
        def go(i):
            try:
                for _ in range(20): door.save("10.255.255.20", "frame", "pw%d" % i)
            except Exception as e: errs.append(e)
        ts = [threading.Thread(target=go, args=(i,)) for i in range(6)]
        for t in ts: t.start()
        for t in ts: t.join()
        self.assertEqual(errs, []); self.assertIsNotNone(door.conf())
        self.assertEqual([n for n in os.listdir(app.DATA) if n.startswith("reolink.json.tmp")], [])


class Tamper(V11):  # B8: a hand-edited store must not 500
    def test_bad_records_skipped(self):
        good = {"id": "a" * 12, "from": "Alex", "text": "ok", "created": int(time.time()), "expires": int(time.time()) + 3600}
        bad = [dict(good, id="b" * 12, text=5), dict(good, id="c" * 12, created="x"), dict(good, id="d" * 12, **{"from": None}), dict(good, id="nope")]
        write(os.path.join(app.DATA, "notes.json"), json.dumps({"v": 1, "rev": 3, "items": [good] + bad}))
        ev = {"id": "l-" + "e" * 12, "title": "ok", "start": day(1), "end": day(2), "allDay": True}
        write(os.path.join(app.DATA, "local-events.json"), json.dumps({"v": 1, "rev": 2, "items": [ev, dict(ev, id="l-" + "f" * 12, allDay="yes"),
                                                                                                    dict(ev, id="l-" + "0" * 12, title=["x"]), dict(ev, id="l-" + "1" * 12, end=7)]}))
        st, r = self.j(self.req("/api/notes", headers=self.ck)); self.assertEqual((st, [n["id"] for n in r["items"]]), (200, ["a" * 12]))
        st, r = self.j(self.req("/api/events", headers=self.ck)); self.assertEqual((st, [e["id"] for e in r["items"]]), (200, [ev["id"]]))
        t = self.today(); self.assertEqual(([n["id"] for n in t["notes"]["items"]], [e["title"] for e in t["calendar"]["events"] if e.get("local")]), (["a" * 12], ["ok"]))
        self.assertEqual(self.post("/api/events", {"title": "new", "start": day(), "allDay": True})[0], 201)
        self.assertEqual(len(self.events()["items"]), 2)


UI_JS = r"""
const vm = require('vm'), fs = require('fs');
const els = {}, posted = [];
const el = id => els[id] || (els[id] = { id, value: '', checked: false, hidden: false, textContent: '', on: {}, addEventListener(t, f) { this.on[t] = f; }, replaceChildren() {} });
const ctx = { document: { getElementById: el, querySelector: () => ({ checked: true, value: 'Alex' }), querySelectorAll: () => [], addEventListener() {} },
  localStorage: { getItem: () => null, setItem() {} }, location: {}, console,
  fetch: (p, o) => { if (o && o.body) posted.push(JSON.parse(o.body)); return new Promise(() => {}); } };
vm.createContext(ctx); vm.runInContext(fs.readFileSync(process.argv[1], 'utf8') + ';this.evForm = evForm; this.v11 = v11;', ctx);
ctx.v11();
for (const c of JSON.parse(process.argv[2])) {
  ctx.evForm(c.edit);
  for (const k in c.set || {}) el(k)[k === 'ev-all' ? 'checked' : 'value'] = c.set[k];
  for (const [id, t] of c.fire || []) el(id).on[t]({});
  if (!c.keep) el('ev-form').on.submit({ preventDefault() {} });
}
console.log(JSON.stringify({ posted, vals: Object.fromEntries(['ev-until', 'ev-start', 'ev-end', 'ev-title'].map(k => [k, el(k).value])) }));
"""


@unittest.skipUnless(shutil.which("node"), "needs node")
class UI(unittest.TestCase):  # B9: editing a multi-day all-day event re-saved it without its end
    def posts(self, cases):
        out = subprocess.run(["node", "-e", UI_JS, os.path.join(os.path.dirname(os.path.abspath(__file__)), "static", "app.js"), json.dumps(cases)],
                             capture_output=True, text=True, timeout=20)
        self.assertEqual(out.returncode, 0, out.stderr); r = json.loads(out.stdout); self.vals = r["vals"]; return r["posted"]

    def test_edit_keeps_end_and_overnight(self):
        multi = {"id": "l-" + "a" * 12, "title": "Trip", "start": "2026-11-02", "end": "2026-11-06", "allDay": True}
        timed = {"id": "l-" + "b" * 12, "title": "Late", "start": "2026-11-02T22:00", "end": "2026-11-03T01:00", "allDay": False}
        got = self.posts([{"edit": multi}, {"edit": timed}, {"edit": None, "set": {"ev-title": "Party", "ev-date": "2026-11-07", "ev-all": False, "ev-start": "21:00", "ev-end": "00:30"}},
                          {"edit": None, "set": {"ev-title": "Day", "ev-date": "2026-11-08"}}])
        self.assertEqual([(b.get("id"), b["start"], b["end"]) for b in got],
                         [(multi["id"], "2026-11-02", "2026-11-06"), (timed["id"], "2026-11-02T22:00", "2026-11-03T01:00"),
                          (None, "2026-11-07T21:00", "2026-11-08T00:30"), (None, "2026-11-08", "2026-11-09")])


class UIInfo(UI):  # info items: same From/To, all-day -> timed, Cancel
    def test_same_times_not_a_day_and_resets(self):
        got = self.posts([{"edit": None, "set": {"ev-title": "Oops", "ev-date": "2026-11-07", "ev-all": False, "ev-start": "10:00", "ev-end": "10:00"}}])
        self.assertEqual(got[0]["end"], got[0]["start"])  # the server answers 400 end, not a 24 h event
        multi = {"id": "l-" + "a" * 12, "title": "Trip", "start": "2026-11-02", "end": "2026-11-06", "allDay": True}
        self.posts([{"edit": multi, "set": {"ev-all": False}, "fire": [["ev-all", "change"]], "keep": True}])
        self.assertEqual(self.vals["ev-until"], "")
        timed = {"id": "l-" + "b" * 12, "title": "Late", "start": "2026-11-02T22:00", "end": "2026-11-03T01:00", "allDay": False}
        self.posts([{"edit": timed, "fire": [["ev-cancel", "click"]], "keep": True}])
        self.assertEqual(self.vals, {"ev-until": "", "ev-start": "09:00", "ev-end": "10:00", "ev-title": ""})
        self.assertIn("[hidden] { display: none !important; }", get(os.path.join(os.path.dirname(os.path.abspath(__file__)), "static", "app.css")))  # beats .row.field


class Album(V11):  # secrets files
    def test_atomic_write_born_0600(self):  # never world-readable, even between create and rename
        seen, real = [], os.replace
        def spy(src, dst): seen.append((os.path.basename(dst), oct(os.stat(src).st_mode & 0o777))); real(src, dst)
        d = os.path.join(app.DATA, "aw"); os.makedirs(d, exist_ok=True)
        with mock.patch.object(app.os, "replace", spy), mock.patch.object(app.os, "chmod", lambda *a: None):  # the mode at creation, before any chmod
            app.atomic_write(os.path.join(d, "albums.json"), "x", 0o600); app.atomic_write(os.path.join(d, "list.txt"), "x")
        self.assertEqual(seen, [("albums.json", "0o600"), ("list.txt", "0o600")])
        app.atomic_write(os.path.join(d, "list.txt"), "y"); self.assertEqual(oct(os.stat(os.path.join(d, "list.txt")).st_mode & 0o777), "0o644")  # widened only when asked
        shutil.rmtree(d)


class Today(V11):
    def test_end_to_end(self):
        r0 = self.today()["calendar"]["rev"]
        e = self.j(self.post("/api/events", {"title": "Vet", "start": day(1) + "T09:00", "allDay": False}))[1]["item"]
        t = self.today(); c = t["calendar"]
        self.assertEqual((c["feed"], c["ok"]), ("off", False)); self.assertNotEqual(c["rev"], r0)
        self.assertEqual(c["events"], [{"id": e["id"], "s": day(1) + "T09:00", "e": day(1) + "T10:00", "all": False, "title": "Vet", "who": "", "local": True}])
        self.post("/api/notes", {"from": "Alex", "text": "one"}); self.post("/api/notes", {"from": "Sam", "text": "two"})
        t = self.today(); self.assertEqual([x["text"] for x in t["notes"]["items"]], ["two", "one"]); self.assertTrue(t["notes"]["ok"])
        self.assertRegex(t["notes"]["rev"], r"^n[0-9a-f]{7}$")
        now = datetime.datetime.fromisoformat(t["now"]); self.assertEqual(int(now.timestamp()), t["gen"])
        self.assertEqual(now.utcoffset(), datetime.datetime.fromtimestamp(t["gen"], ET).utcoffset())
        self.assertEqual(self.req("/live/today.json")[0], 401)
        st, body, h = self.req("/live/today.json", headers={"X-Live-Key": LK, "Origin": "http://127.0.0.1:8081"})
        self.assertEqual((st, h["Access-Control-Allow-Origin"], h["Cache-Control"]), (200, "http://127.0.0.1:8081", "no-store"))
        a = json.loads(body); a.pop("gen"); a.pop("now"); b = self.today(); b.pop("gen"); b.pop("now"); self.assertEqual(a, b)


class Merge(unittest.TestCase):
    NOW = at(2026, 10, 28, 18, 30)
    L = lambda self, i, s, e, all_, title: {"id": "l-%012x" % i, "start": s, "end": e, "allDay": all_, "title": title, "by": "alex"}

    def setUp(self): wipe()

    def feed(self, events, err=None):
        write(os.path.join(feeds.DATA, "calendar.url"), "https://example.invalid/x.ics\n")
        feeds.cache_put("calendar", {"from": "2026-08-25", "to": "2026-12-14", "events": events}, t=self.NOW - 60)
        if err: feeds.cache_put("calendar", err=err)

    def test_append_sort_window_dedupe(self):
        fe = [{"id": "aaaaaaaa", "s": "2026-10-30T09:00", "e": "2026-10-30T10:00", "all": False, "title": "Vet  Visit", "who": "b"}]
        self.feed(fe)
        loc = [self.L(1, "2026-11-02", "2026-11-03", True, "Z"), self.L(2, "2026-10-29T08:00", "2026-10-29T09:00", False, "A"),
               self.L(3, "2026-10-30T09:00", "2026-10-30T10:00", False, "VET visit"), self.L(4, "2026-10-30T09:30", "2026-10-30T10:00", False, "vet visit"),
               self.L(5, "2026-08-20", "2026-08-25", True, "before"), self.L(6, "2026-08-24T23:00", "2026-08-25T00:30", False, "edge"),
               self.L(7, "2026-12-15", "2026-12-16", True, "after"), self.L(8, "2026-12-14T23:00", "2026-12-15T01:00", False, "last")]
        c = json.loads(feeds.today([], self.NOW, local=loc))["calendar"]
        self.assertEqual(c["feed"], "ok"); self.assertEqual(c["events"][0], fe[0])
        self.assertEqual([e["title"] for e in c["events"][1:]], ["edge", "A", "vet visit", "Z", "last"])  # dup #3 hidden, others sorted
        self.assertTrue(all(e["local"] and e["who"] == "" for e in c["events"][1:])); self.assertNotIn("local", c["events"][0])
        self.assertEqual(c["rev"], feeds.rev("c", {k: c[k] for k in ("from", "to", "events")}))
        with mock.patch.object(app, "now", return_value=self.NOW), mock.patch("time.time", return_value=self.NOW):
            store.save(app.DATA, store.EVENTS, loc[1:4], 1)
            self.assertEqual([i.get("dup", False) for i in app.events_list()["items"]], [False, True, False])

    def test_feed_states_keep_local(self):
        loc = [self.L(1, "2026-10-29", "2026-10-30", True, "Mine")]
        c = json.loads(feeds.today([], self.NOW, local=loc))["calendar"]
        self.assertEqual((c["ok"], c["err"], c["feed"], [e["title"] for e in c["events"]]), (False, "not_configured", "off", ["Mine"]))
        self.feed([{"id": "bbbbbbbb", "s": "2026-10-29", "e": "2026-10-30", "all": True, "title": "Feed", "who": "be"}], err="upstream")
        c = json.loads(feeds.today([], self.NOW, local=loc))["calendar"]
        self.assertEqual((c["ok"], c["stale"], c["feed"], [e["title"] for e in c["events"]]), (False, True, "error", ["Feed", "Mine"]))
        os.remove(feeds.cache_path("calendar"))
        c = json.loads(feeds.today([], self.NOW, local=loc))["calendar"]  # url set, first poll pending
        self.assertEqual((c["err"], c["feed"], [e["title"] for e in c["events"]]), ("upstream", "error", ["Mine"]))

    def test_shed_by_distance_from_now(self):  # L4: today's feed events went before local ones a month ahead
        self.feed([{"id": "%08x" % i, "s": "2026-10-28T18:30", "e": "2026-10-28T20:00", "all": False, "title": "é" * 60, "who": "be"} for i in range(200)])
        loc = [self.L(i, "2026-12-%02dT10:00" % (1 + i % 14), "2026-12-%02dT11:00" % (1 + i % 14), False, "ü" * 60) for i in range(200)]
        body = feeds.today([], self.NOW, local=loc); c = json.loads(body)["calendar"]
        self.assertLessEqual(len(body.encode()), feeds.BUDGET)
        self.assertEqual(sum(1 for e in c["events"] if not e.get("local")), 200); self.assertLess(sum(1 for e in c["events"] if e.get("local")), 200)
        self.assertEqual(c["trimmed"], 400 - len(c["events"])); self.assertEqual(json.loads(feeds.today([], self.NOW, local=loc[:3]))["calendar"]["trimmed"], 0)
        kept = [e["s"] for e in c["events"] if e.get("local")]; self.assertTrue(kept); self.assertLessEqual(max(kept), min(e["start"] for e in loc if e["start"] not in kept))
        self.assertEqual(c["rev"], feeds.rev("c", {k: c[k] for k in ("from", "to", "events")}))

    def test_max_local_and_notes_fit_budget(self):  # B2: 200 x 60 '€' events + 20 x 120 '€' notes gave 68,386 B
        loc = [self.L(i, "2026-11-%02dT10:00" % (1 + i % 30), "2026-11-%02dT11:00" % (1 + i % 30), False, "€" * 60) for i in range(200)]
        notes = [{"id": "%012x" % i, "from": "Alex", "text": "€" * 120, "created": self.NOW - i, "expires": self.NOW + 3600} for i in range(20)]
        self.feed([{"id": "%08x" % i, "s": "2026-10-28T18:30", "e": "2026-10-28T20:00", "all": False, "title": "é" * 60, "who": "be"} for i in range(50)])
        body = feeds.today([], self.NOW, local=loc, notes=notes); t = json.loads(body); ev = t["calendar"]["events"]
        self.assertLessEqual(len(body.encode()), feeds.BUDGET)
        self.assertEqual(len(t["notes"]["items"]), 20); self.assertEqual(sum(1 for e in ev if not e.get("local")), 50)  # today's feed events are nearest: kept
        kept = [e["s"] for e in ev if e.get("local")]; self.assertGreater(len(kept), 80)
        self.assertLessEqual(max(kept), min(e["start"] for e in loc if e["start"] not in kept))  # the dropped ones are the furthest ahead


# ---------- door: a fake Reolink on 127.0.0.1 ----------
def cam_jpeg(w=1920, h=1080):
    im = Image.effect_noise((w, h), 80).convert("RGB"); ex = Image.Exif(); ex[0x010F] = "Reolink"; ex[0x0112] = 6
    b = io.BytesIO(); im.save(b, "JPEG", quality=95, exif=ex); return b.getvalue()


class FakeCam(http.server.BaseHTTPRequestHandler):
    S = {}
    def log_message(self, *a): pass

    def reply(self, body, ctype="application/json"):
        body = body if isinstance(body, bytes) else json.dumps(body).encode()
        self.send_response(200); self.send_header("Content-Type", ctype); self.send_header("Content-Length", str(len(body))); self.end_headers()
        try: self.wfile.write(body)
        except OSError: pass  # the client hung up at its size cap

    def handle_cmd(self, body):
        S, q = self.S, dict(p.split("=", 1) for p in self.path.split("?", 1)[1].split("&"))
        S["urls"].append(self.path); S["bodies"].append(body)
        if S.get("down"): self.send_response(500); self.end_headers(); return
        if S.get("garbage"): return self.reply(b"<html>busy</html>", "text/html")
        cmd = q["cmd"]
        if cmd == "Snap" and S.get("delay"): time.sleep(S["delay"])
        if cmd == "Snap" and S.get("snaperr"): return self.reply([{"cmd": cmd, "code": 1, "error": {"rspCode": -1}}])
        if cmd == "GetEvents" and S.get("events_http"): self.send_response(S["events_http"]); self.end_headers(); return
        if cmd == "Login" and S.get("login") == "drop": self.close_connection = True; return  # no reply at all
        if cmd == "Login" and S.get("login") == "slow": time.sleep(0.6)  # > the patched 0.3 s timeout
        if cmd == "Login" and S.get("login_delay") and json.loads(body)[0]["param"]["User"]["password"] != S["pw"]: time.sleep(S["login_delay"])
        if cmd == "Login":
            u = json.loads(body)[0]["param"]["User"]
            ok = (u["userName"], u["password"]) == ("frame", S["pw"]); S["logins"] += 1; S["token"] = "tok%d" % S["logins"]
            return self.reply([{"cmd": "Login", "code": 0, "value": {"Token": {"name": S["token"], "leaseTime": 3600}}}] if ok else [{"cmd": "Login", "code": 1, "error": {"rspCode": -7}}])
        if q.get("token") != S["token"]: return self.reply([{"cmd": cmd, "code": 1, "error": {"rspCode": -6, "detail": "please login first"}}])
        if cmd == "Snap": S["snaps"] += 1; return self.reply(S["jpg"], "image/jpeg")
        if cmd == "GetEvents": return self.reply([{"cmd": cmd, "code": 0, "value": {"channel": 0, "visitor": {"support": 1, "alarm_state": S["visitor"]}}}])

    def do_GET(self): self.handle_cmd(b"")
    def do_POST(self): self.handle_cmd(self.rfile.read(int(self.headers["Content-Length"])))


class Door(V11):
    PW = "Pa55-w0rd-SECRET"

    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.cam = http.server.ThreadingHTTPServer(("127.0.0.1", 0), FakeCam); threading.Thread(target=cls.cam.serve_forever, daemon=True).start()
        cls.pb = mock.patch.object(door, "base", lambda c: "http://127.0.0.1:%d" % cls.cam.server_address[1]); cls.pb.start()
        cls.jpg = cam_jpeg()

    @classmethod
    def tearDownClass(cls): cls.pb.stop(); cls.cam.shutdown(); cls.cam.server_close(); super().tearDownClass()

    def setUp(self):
        super().setUp(); FakeCam.S.clear(); FakeCam.S.update(pw=self.PW, logins=0, snaps=0, visitor=0, token=None, jpg=self.jpg, urls=[], bodies=[])

    def lk(self, path): return self.req(path, headers={"X-Live-Key": LK})
    def configure(self): self.assertEqual(self.post("/api/door/secret", {"host": "10.255.255.20", "user": "frame", "password": self.PW})[0], 200); app.WRITE_LAST.clear()

    def test_not_configured(self):
        self.assertEqual(self.j(self.req("/api/door", headers=self.ck)), (200, {"configured": False, "host": None, "user": None, "ok": None, "err": None}))
        for p in ("/live/door.json", "/live/door.jpg", "/live/door.jpg?snap=abcd1234", "/live/door.jpg?live=1&n=3"):
            self.assertEqual(self.j(self.lk(p)), (404, {"err": "not found"}), p)
            self.assertEqual(self.req(p)[0], 401)
        door.poll(); self.assertEqual(FakeCam.S["urls"], [])  # nothing touches the network while off

    def test_secret_validation(self):
        for host in ("8.8.8.8", "10.255.255.20:80", "cam.local", "http://10.255.255.20", "127.0.0.1", "169.254.1.1", "172.32.0.1", "010.1.0.1", "", None):
            self.assertEqual(self.j(self.post("/api/door/secret", {"host": host, "user": "frame", "password": "x"})), (400, {"error": "invalid", "field": "host"}), host)
        for good in ("192.168.1.9", "172.16.0.1", "172.31.255.254"): door.check(good, "frame", "x")
        self.assertEqual(self.post("/api/door/secret", {"host": "192.168.0.12", "user": "a b", "password": "x"})[0], 400)
        self.assertEqual(self.post("/api/door/secret", {"host": "192.168.0.12", "user": "frame", "password": ""})[0], 400)
        self.assertFalse(os.path.exists(door.path()))
        st, r = self.j(self.post("/api/door/secret", {"host": "10.255.255.20", "user": "frame", "password": self.PW}))
        self.assertEqual((st, r["configured"], r["host"], r["user"]), (200, True, "10.255.255.20", "frame"))
        self.assertEqual(oct(os.stat(door.path()).st_mode & 0o777), "0o600")
        app.WRITE_LAST.clear()
        self.assertEqual(self.j(self.post("/api/door/secret", {"clear": True}))[1]["configured"], False); self.assertFalse(os.path.exists(door.path()))

    def test_frames_ring_and_no_secrets(self):
        self.configure()
        st, body, h = self.lk("/live/door.jpg?live=1&n=1")
        self.assertEqual((st, h["Content-Type"], h["Cache-Control"]), (200, "image/jpeg", "no-store"))
        im = Image.open(io.BytesIO(body)); self.assertEqual((im.size, im.format), ((640, 360), "JPEG"))
        self.assertLessEqual(len(body), 60 * 1024); self.assertEqual(len(im.getexif()), 0); self.assertNotIn(b"Reolink", body)
        self.assertIn("width=640", FakeCam.S["urls"][-1]); self.assertEqual(FakeCam.S["logins"], 1)
        for i in range(6): self.lk(f"/live/door.jpg?live=1&n={i + 2}")  # inside 0.5 s: all served from the shared frame
        self.assertEqual(FakeCam.S["snaps"], 1)
        time.sleep(0.55); self.lk("/live/door.jpg?w=320"); self.assertEqual(FakeCam.S["snaps"], 2)
        d = self.j(self.lk("/live/door.json"))[1]
        self.assertEqual({k: d[k] for k in ("v", "ok", "src", "live", "configured", "err")}, {"v": 1, "ok": True, "src": "reolink", "live": False, "configured": True, "err": None})
        # ring: 0 -> 1 once, held 1 -> no repeat, 1 -> 0 -> 1 again
        door.poll(); FakeCam.S["visitor"] = 1; door.poll(); door.poll()
        rings = [e for e in self.polled() if e["type"] == "door"]
        self.assertEqual(len(rings), 1); self.assertEqual((rings[0]["kind"], rings[0]["title"], rings[0]["chime"]), ("ring", "Someone is at the door", "door"))
        snap = rings[0]["snap"]; self.assertRegex(snap, r"^[0-9a-f]{8}$")
        ring_jpg = self.lk("/live/door.jpg?snap=" + snap)[1]; self.assertEqual(snap, __import__("hashlib").sha256(ring_jpg).hexdigest()[:8])
        FakeCam.S["jpg"] = cam_jpeg(1280, 720); time.sleep(0.55)
        self.assertNotEqual(self.lk("/live/door.jpg?live=1&n=9")[1], ring_jpg)  # live = the newest frame
        self.assertEqual(self.lk("/live/door.jpg?snap=" + snap)[1], ring_jpg)  # snap = the ring still
        with mock.patch("time.time", return_value=time.time() + 121): self.assertNotEqual(self.lk("/live/door.jpg?snap=" + snap)[1], ring_jpg)
        FakeCam.S["visitor"] = 0; door.poll(); FakeCam.S["visitor"] = 1; door.poll()
        self.assertEqual(len([e for e in self.polled() if e["type"] == "door"]), 2)
        # token expiry: one re-login, then the picture
        FakeCam.S["token"] = "rotated"; time.sleep(0.55); n = FakeCam.S["logins"]
        self.assertEqual(self.lk("/live/door.jpg?live=1&n=10")[0], 200); self.assertEqual(FakeCam.S["logins"], n + 1)
        # camera down: last good frame stays, door.json says ok:false
        FakeCam.S["down"] = True; time.sleep(0.55)
        st, body, _ = self.lk("/live/door.jpg?live=1&n=11"); self.assertEqual(st, 200)
        d = self.j(self.lk("/live/door.json"))[1]; self.assertEqual((d["ok"], d["err"]), (False, "http-500"))
        self.assertEqual(self.j(self.req("/api/door", headers=self.ck))[1]["err"], "http-500")
        door.poll()  # never raises
        # the password never shows up anywhere but the login body
        out = b"".join(self.req(p, headers=dict(self.ck, **{"X-Live-Key": LK}))[1] for p in ("/api/door", "/live/door.json", "/api/status"))
        self.assertNotIn(self.PW.encode(), out)
        self.assertNotIn(self.PW, get(os.path.join(app.DATA, "audit.log")))
        self.assertFalse(any(self.PW in u for u in FakeCam.S["urls"]))  # never in a URL

    def test_bad_password_and_no_frame(self):
        FakeCam.S["pw"] = "other"; self.configure()
        self.assertEqual(self.j(self.lk("/live/door.jpg")), (503, {"err": "camera"}))
        self.assertEqual(self.j(self.lk("/live/door.json"))[1]["err"], "auth")
        door.poll(); self.assertEqual(door.CAM.err, "auth")

    def test_logs_have_no_secrets(self):
        err = io.StringIO()
        with mock.patch.object(sys, "stderr", err):
            self.configure(); self.lk("/live/door.jpg?live=1&n=1"); FakeCam.S["visitor"] = 1; door.poll(); door.poll()
        self.assertNotIn(self.PW, err.getvalue()); self.assertNotIn("tok", err.getvalue()); self.assertNotIn("password", err.getvalue())

    def test_login_backoff(self):  # B4: a wrong password logged in every second (15 in 15 s) and would lock a real camera
        FakeCam.S["pw"] = "other"
        st, r = self.j(self.post("/api/door/secret", {"host": "10.255.255.20", "user": "frame", "password": self.PW})); app.WRITE_LAST.clear()
        self.assertEqual((st, r["configured"], r["ok"], r["err"]), (200, True, False, "login failed")); self.assertTrue(os.path.exists(door.path()))
        self.assertEqual(FakeCam.S["logins"], 1)  # the save tried once
        t0 = time.time()
        for _ in range(15): door.poll(); self.lk("/live/door.jpg")
        self.assertEqual(FakeCam.S["logins"], 1)
        for wait, logins in ((6, 2), (8, 2), (16, 3), (5000, 4)):  # 5 s, then 10 s, ... capped at 10 min
            with mock.patch("time.time", return_value=t0 + wait): door.poll()
            self.assertEqual(FakeCam.S["logins"], logins, wait)
        b = door.CAM.lanes["login"]; self.assertEqual(b[0], 40)
        b[0], b[1] = 600, 0; door.poll(); self.assertEqual(b[0], 600)
        # re-saving the same wrong password doesn't reset the backoff; the right one does, and logs in
        self.assertEqual(self.j(self.post("/api/door/secret", {"host": "10.255.255.20", "user": "frame", "password": self.PW}))[1]["err"], "login failed")
        app.WRITE_LAST.clear(); self.assertEqual(FakeCam.S["logins"], 5)
        FakeCam.S["pw"] = "right-one"
        r = self.j(self.post("/api/door/secret", {"host": "10.255.255.20", "user": "frame", "password": "right-one"}))[1]
        self.assertEqual((r["ok"], r["err"], door.CAM.lanes["login"][0]), (True, None, 0))

    def cmds(self, cmd): return sum(1 for u in FakeCam.S["urls"] if ("cmd=%s&" % cmd) in u + "&")

    def test_snap_errors_dont_stop_rings(self):  # M1: 40 s of failing snaps backed off GetEvents too: the ring was missed
        self.configure(); FakeCam.S["snaperr"] = True
        for _ in range(10): door.CAM.tried = 0; self.lk("/live/door.jpg?live=1"); door.poll()
        self.assertEqual(self.cmds("GetEvents"), 10); self.assertLessEqual(self.cmds("Snap"), 2)  # snaps back off, polls don't
        FakeCam.S["visitor"] = 1; door.poll()
        self.assertEqual([e["kind"] for e in self.polled() if e["type"] == "door"], ["ring"])

    def test_events_http_error_backs_off(self):  # M2: http-N on polls
        self.configure(); FakeCam.S["events_http"] = 503
        for _ in range(10): door.poll()
        self.assertEqual((self.cmds("GetEvents"), door.CAM.err), (1, "http-503"))

    def test_login_net_failures_back_off(self):  # M2: dropped Logins gave 91 in 30 s, 6 s-late replies 14 in 65 s
        FakeCam.S["login"] = "drop"
        r = self.j(self.post("/api/door/secret", {"host": "10.255.255.20", "user": "frame", "password": self.PW}))[1]; app.WRITE_LAST.clear()
        self.assertEqual((r["ok"], r["err"], door.CAM.err), (False, "login failed", "net"))
        for _ in range(15): door.poll(); door.CAM.tried = 0; self.lk("/live/door.jpg?live=1")
        self.assertEqual(self.cmds("Login"), 1)
        FakeCam.S["login"] = "slow"
        with mock.patch.object(door, "TIMEOUT", 0.3):
            r = self.j(self.post("/api/door/secret", {"host": "10.255.255.20", "user": "frame", "password": "second-pw"}))[1]; app.WRITE_LAST.clear()
            self.assertEqual(r["err"], "login failed")  # new credentials: tried once despite the backoff
            for _ in range(5): door.poll(); door.CAM.tried = 0; self.lk("/live/door.jpg?live=1")
        self.assertEqual(self.cmds("Login"), 2); self.assertEqual(door.CAM.lanes["login"][0], 5)

    def test_stale_login_failure_doesnt_poison_save(self):  # a poll's late failure with the old password vs the save of a new one
        FakeCam.S.update(pw="new-pw", login_delay=0.8); door.save("10.255.255.20", "frame", "old-pw")
        t = threading.Thread(target=door.poll); t.start(); time.sleep(0.2)  # Login with old-pw in flight
        r = self.j(self.post("/api/door/secret", {"host": "10.255.255.20", "user": "frame", "password": "new-pw"}))[1]; t.join()
        self.assertEqual((r["ok"], r["err"], door.CAM.err, door.CAM.lanes["login"][0]), (True, None, None, 0))
        door.poll(); self.assertIsNone(door.CAM.err)

    def test_garbage_backoff(self):
        self.configure(); FakeCam.S["garbage"] = True; time.sleep(0.55); n = len(FakeCam.S["urls"])
        for _ in range(10): door.poll(); self.lk("/live/door.jpg?live=1"); time.sleep(0.06)
        self.assertLessEqual(len(FakeCam.S["urls"]) - n, 3); self.assertEqual(door.CAM.err, "bad")  # one GetEvents, one Snap, one Login: each lane backs off

    def test_slow_camera_single_flight(self):  # B5: with a 4 s camera 5 viewers waited 7.8-23.8 s
        self.configure(); first = self.lk("/live/door.jpg")[1]
        FakeCam.S["delay"] = 1.5; time.sleep(0.55)
        slow = threading.Thread(target=self.lk, args=("/live/door.jpg?live=1&n=1",)); slow.start(); time.sleep(0.2)
        took = []
        def view():
            t = time.monotonic(); st, body, _ = self.lk("/live/door.jpg?live=1&n=2"); took.append((time.monotonic() - t, st, body == first))
        vs = [threading.Thread(target=view) for _ in range(5)]
        for v in vs: v.start()
        for v in vs: v.join()
        slow.join()
        self.assertTrue(all(s < 0.5 and st == 200 and same for s, st, same in took), took)
        self.assertEqual(FakeCam.S["snaps"], 2)

    def test_poll_clears_old_error(self):  # B7; a poll clears only its own lane
        self.configure(); door.CAM.errs["poll"] = "http-500"; door.poll(); self.assertIsNone(door.CAM.err)
        self.assertEqual(self.j(self.lk("/live/door.json"))[1]["ok"], True)
        door.CAM.errs["snap"] = "snap"; door.poll(); self.assertEqual((door.CAM.errs["poll"], door.CAM.err), (None, "snap"))

    def test_snap_error_reaches_door_json(self):  # round 9: the 1 s poll's success hid a failing snap (ok:true, `at` frozen)
        self.configure(); self.lk("/live/door.jpg"); at = door.CAM.at; FakeCam.S["snaperr"] = True; n = FakeCam.S["logins"]
        for _ in range(4): door.CAM.tried = 0; self.assertEqual(self.lk("/live/door.jpg?live=1")[0], 200); door.poll()  # last frame still served
        d = self.j(self.lk("/live/door.json"))[1]; self.assertEqual((d["ok"], d["err"], d["at"]), (False, "snap", at))
        self.assertEqual(FakeCam.S["logins"], n)  # a non-auth snap error keeps the token
        FakeCam.S["visitor"] = 1; door.poll(); self.assertEqual([e["kind"] for e in self.polled() if e["type"] == "door"], ["ring"])  # rings still work
        door.CAM.errs["login"] = "auth"; self.assertEqual(door.CAM.err, "auth"); door.CAM.errs["login"] = None  # login outranks the rest
        door.CAM.errs["poll"] = "http-503"; self.assertEqual(door.CAM.err, "http-503"); door.CAM.errs["poll"] = None  # then poll, then snap

    def test_held_attempts_dont_extend_backoff(self):  # round 9 HIGH: each held try doubled the backoff, so a lane never came back
        self.configure(); FakeCam.S["events_http"] = 503; t0 = time.time()
        with mock.patch("time.time", return_value=t0): door.poll()
        for dt in (1, 2, 3, 4):
            with mock.patch("time.time", return_value=t0 + dt): door.poll()
        self.assertEqual((self.cmds("GetEvents"), door.CAM.lanes["poll"][0]), (1, 5))
        del FakeCam.S["events_http"]
        with mock.patch("time.time", return_value=t0 + 5.5): door.poll()
        self.assertEqual((self.cmds("GetEvents"), door.CAM.err), (2, None))
        FakeCam.S["snaperr"] = True; n = self.cmds("Snap")
        for k in range(7):  # a viewer every 0.5 s for 3 s
            with mock.patch("time.time", return_value=t0 + 10 + k / 2): door.CAM.tried = 0; self.lk("/live/door.jpg?live=1")
        self.assertEqual((self.cmds("Snap") - n, door.CAM.lanes["snap"][0]), (1, 5))
        del FakeCam.S["snaperr"]
        with mock.patch("time.time", return_value=t0 + 15.5): door.CAM.tried = 0; self.lk("/live/door.jpg?live=1")
        self.assertEqual((self.cmds("Snap") - n, door.CAM.err), (2, None))

    def test_replaced_save_says_so(self):  # round 9 low: an overwritten save answered "login failed" for creds never tried
        newer = lambda *a: door.save("10.255.255.21", "frame", "newer-pw")  # lands between this save's lock and its login
        with mock.patch.object(app, "audit", side_effect=newer):
            r = self.j(self.post("/api/door/secret", {"host": "10.255.255.20", "user": "frame", "password": self.PW}))[1]
        self.assertEqual((r["ok"], r["err"], self.cmds("Login")), (False, "replaced", 0))

    def test_huge_reply_capped(self):
        self.configure()
        with mock.patch.object(door, "CAP", 1000): self.assertEqual(self.lk("/live/door.jpg")[0], 503)
        self.assertEqual(door.CAM.err, "big")



class FakeHub(http.server.BaseHTTPRequestHandler):
    seen, reply, delay, live, peak = [], (200, b'{"ok":true,"set":true}'), 0, 0, 0

    def do_POST(self):
        FakeHub.seen.append((self.path, dict(self.headers), self.rfile.read(int(self.headers["Content-Length"]))))
        FakeHub.live += 1; FakeHub.peak = max(FakeHub.peak, FakeHub.live); time.sleep(FakeHub.delay); FakeHub.live -= 1
        st, body, *hdr = FakeHub.reply; self.send_response(st)
        for k, v in hdr: self.send_header(k, v)
        self.send_header("Content-Length", str(len(body))); self.end_headers(); self.wfile.write(body)

    def do_GET(self):  # a followed redirect would land here
        FakeHub.seen.append((self.path, dict(self.headers), b"")); self.send_response(200); self.send_header("Content-Length", "22"); self.end_headers()
        self.wfile.write(b'{"ok":true,"set":true}')

    def log_message(self, *a): pass


class FrameKey(V11):  # APPLY-CHECKLIST 9-11: frame.key is made here and handed to the hub server to server
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.hub = http.server.ThreadingHTTPServer(("127.0.0.1", 0), FakeHub); threading.Thread(target=cls.hub.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls): cls.hub.shutdown(); cls.hub.server_close(); super().tearDownClass()

    def send(self, who=None, body=None): return self.j(self.post("/api/frame/sendkey", {} if body is None else body, who))

    def test_created_once_0600_never_logged(self):
        d = tempfile.mkdtemp(); p = os.path.join(d, "frame.key"); out = io.StringIO()
        class Stop(Exception): pass
        with mock.patch.object(app, "DATA", d), mock.patch.object(app, "PHOTOS", os.path.join(d, "photos")), mock.patch.object(app, "refresher", lambda: None), \
                mock.patch.dict(os.environ, FRAME_HOME_FEEDS="0"), mock.patch.object(app.http.server, "ThreadingHTTPServer", side_effect=Stop):
            with contextlib.redirect_stdout(out), contextlib.redirect_stderr(out), self.assertRaises(Stop): app.main(["app.py"])
            key = get(p).strip()
            self.assertEqual((oct(os.stat(p).st_mode & 0o777), len(key) >= 43), ("0o600", True))
            self.assertIn("frame key created\n", out.getvalue()); self.assertNotIn(key, out.getvalue())
            with contextlib.redirect_stdout(out), self.assertRaises(Stop): app.main(["app.py"])
            self.assertEqual((out.getvalue().count("frame key present\n"), get(p).strip()), (1, key))  # never regenerated
            write(p, "short\n"); self.assertEqual((app.ensure_frame_key(), get(p)), ("present", "short\n"))  # an existing file is never replaced
            os.remove(p); self.assertEqual(app.ensure_frame_key(), "created"); self.assertNotEqual(get(p).strip(), key)
            self.assertFalse(os.path.exists(os.path.join(d, "audit.log")))
        shutil.rmtree(d)

    def test_sendkey(self):
        url = "http://127.0.0.1:%d" % self.hub.server_address[1]; FakeHub.seen.clear()
        with mock.patch.object(app, "HUB_URL", url): self.assertEqual(self.send(), (200, {"ok": False, "sent": False, "err": "nohub"}))  # no hub.token
        put("hub.token", "hubtok"); self.addCleanup(os.remove, os.path.join(app.DATA, "hub.token"))
        with mock.patch.object(app, "HUB_URL", ""): self.assertEqual(self.send()[1]["err"], "nohub")
        with mock.patch.object(app, "HUB_URL", url):
            self.assertEqual(self.send(self.ce), (403, {"error": "alex only"}))  # Sam
            self.assertEqual(self.send(body={"key": "x"}), (400, {"error": "invalid", "field": "body"}))  # empty body only
            self.assertEqual(self.post("/api/frame/sendkey", {}, Origin="http://evil.example")[0], 403)
            self.assertEqual(FakeHub.seen, [])
            FakeHub.reply = (200, b'{"ok":true,"set":true}')
            self.assertEqual(self.send(), (200, {"ok": True, "sent": True, "err": None}))
            path, h, b = FakeHub.seen[-1]
            self.assertEqual((path, json.loads(b), h["Authorization"]), ("/adb/frame", {"action": "set_key", "key": KEY}, "Bearer hubtok"))
            for reply, err in (((200, b'{"ok":false,"set":false,"x":"RAW-HUB"}'), "refused"), ((401, b'{"error":"RAW-HUB"}'), "token"), ((429, b"RAW-HUB"), "busy"),
                               ((409, b'{"error":"frame.key exists (a different key); not replaced"}'), "exists"),
                               ((409, b'{"error":"frame.key not confirmed (mode 600 and content); not retried"}'), "unconfirmed"),
                               ((409, b'{"error":"frame 192.168.0.20:5555 not connected/verified (state: offline); run action connect first"}'), "offline"),
                               ((409, b'{"error":"RAW-HUB other"}'), "refused"), ((409, b"RAW-HUB"), "refused"), ((409, b'{"error":5}'), "refused"),
                               ((502, b"RAW-HUB " + KEY.encode()), "refused"), ((200, b"RAW-HUB not json"), "refused"), ((200, b"[1]"), "refused")):
                FakeHub.reply = reply; st, body, _ = self.req("/api/frame/sendkey", {}, self.ck)
                self.assertEqual((st, json.loads(body)), (200, {"ok": False, "sent": False, "err": err}), reply)
                self.assertNotIn(b"RAW-HUB", body); self.assertNotIn(KEY.encode(), body)
            with mock.patch.object(app, "WRITE_GAP", 2):  # 1 send / 2 s
                app.WRITE_LAST.clear(); self.send(); self.assertEqual(self.send(), (429, {"error": "wait"}))
        with mock.patch.object(app, "HUB_URL", "http://127.0.0.1:1"): self.assertEqual(self.send()[1]["err"], "unreachable")
        put("frame.key", "short\n")
        try:
            with mock.patch.object(app, "HUB_URL", url): self.assertEqual(self.send()[1]["err"], "nokey")
        finally: put("frame.key", KEY + "\n")
        for path, h, b in FakeHub.seen: self.assertNotIn(KEY, path + json.dumps(h))  # the key rides only in the hub request body
        log = get(os.path.join(app.DATA, "audit.log"))
        self.assertEqual(log.count("alex frame key sent\n"), 1); self.assertNotIn(KEY, log); self.assertNotIn("hubtok", log); self.assertNotIn("sam frame", log)

    def hubbed(self):
        put("hub.token", "hubtok"); self.addCleanup(os.remove, os.path.join(app.DATA, "hub.token")); FakeHub.seen.clear()
        FakeHub.reply = (200, b'{"ok":true,"set":true}'); self.addCleanup(setattr, FakeHub, "reply", FakeHub.reply)
        return "http://127.0.0.1:%d" % self.hub.server_address[1]

    def test_sendkey_no_redirects(self):  # QA I-2: a 3xx is a failure and is never followed, so hub.token never leaves for another URL
        url = self.hubbed()
        with mock.patch.object(app, "HUB_URL", url):
            for st in (301, 302, 303, 307, 308):
                FakeHub.seen.clear(); FakeHub.reply = (st, b"", ("Location", url + "/x"))
                self.assertEqual(self.send(), (200, {"ok": False, "sent": False, "err": "refused"}), st)
                self.assertEqual([p for p, _, _ in FakeHub.seen], ["/adb/frame"], st)
            FakeHub.reply = (204, b""); self.assertEqual(self.send()[1]["err"], "refused")
        self.assertNotIn("frame key sent", get(os.path.join(app.DATA, "audit.log")) if os.path.exists(os.path.join(app.DATA, "audit.log")) else "")

    def test_sendkey_hub_url_pinned(self):  # only http(s)://host[:port] + /adb/frame; anything else is 'nohub' and nothing is sent
        url = self.hubbed()
        for bad in ("ftp" + url[4:], url.replace("//", "//u:p@"), url + "/evil", url + "?x=1", url + "#f", "http://127.0.0.1:99999", "http://", "127.0.0.1:8703"):
            with mock.patch.object(app, "HUB_URL", bad): self.assertEqual(self.send()[1]["err"], "nohub", bad)
        self.assertEqual(FakeHub.seen, [])
        with mock.patch.object(app, "HUB_URL", url): self.assertEqual(self.send()[1]["err"], None)
        self.assertEqual(FakeHub.seen[-1][0], "/adb/frame")

    def test_sendkey_one_at_a_time(self):  # QA I-3: overlapping sends never reach the hub together; the loser is told 'busy'
        url = self.hubbed(); FakeHub.peak = 0; out = []
        with mock.patch.object(app, "HUB_URL", url), mock.patch.object(FakeHub, "delay", 1):
            ts = [threading.Thread(target=lambda: out.append(self.send()[1]["err"])) for _ in range(2)]
            for t in ts: t.start(); time.sleep(0.2)
            for t in ts: t.join()
        self.assertEqual((sorted(out, key=str), FakeHub.peak, len(FakeHub.seen)), ([None, "busy"], 1, 1))
        with mock.patch.object(app, "HUB_URL", url): self.assertEqual(self.send()[1]["err"], None)  # the lock is released

    def test_binary_key_no_traceback(self):  # QA I-7: undecodable frame.key is treated as missing; no traceback, no key bytes
        url = self.hubbed(); raw = bytes(range(0x80, 0xc0)); err = io.StringIO()
        with open(os.path.join(app.DATA, "frame.key"), "wb") as f: f.write(raw)
        try:
            with contextlib.redirect_stderr(err), mock.patch.object(app, "HUB_URL", url):
                st, body, _ = self.req("/api/status", None, self.ck)
                self.assertEqual((st, json.loads(body)["setup"]["frameKey"]), (200, False))
                self.assertEqual(self.send(), (200, {"ok": False, "sent": False, "err": "nokey"}))
                self.assertEqual(self.req("/frame/commands?k=x")[0], 401)
        finally: put("frame.key", KEY + "\n")
        self.assertNotIn("Traceback", err.getvalue()); self.assertNotIn("\\x8a", err.getvalue()); self.assertNotIn("/adb/frame", [p for p, _, _ in FakeHub.seen])

    def test_key_mode_and_readonly_data(self):  # QA I-6: an existing 0644 key is tightened; a read-only data/ warns instead of crashing
        d = tempfile.mkdtemp(); p = os.path.join(d, "frame.key"); out = io.StringIO()
        self.addCleanup(shutil.rmtree, d); self.addCleanup(os.chmod, d, 0o700)
        write(p, "fake-key-0123456789abcdef\n"); os.chmod(p, 0o644)
        with mock.patch.object(app, "DATA", d): self.assertEqual(app.ensure_frame_key(), "present")
        self.assertEqual(oct(os.stat(p).st_mode & 0o777), "0o600")
        class Stop(Exception): pass
        for keep in (True, False):  # a 0644 key / no key, in a read-only data/
            os.chmod(d, 0o700)
            if keep: os.chmod(p, 0o644)
            else: os.remove(p)
            os.chmod(d, 0o500)
            with mock.patch.object(app, "DATA", d), mock.patch.object(app, "PHOTOS", os.path.join(d, "photos")), mock.patch.object(app, "refresher", lambda: None), \
                    mock.patch.dict(os.environ, FRAME_HOME_FEEDS="0"), mock.patch.object(app.http.server, "ThreadingHTTPServer", side_effect=Stop), \
                    contextlib.redirect_stdout(out), contextlib.redirect_stderr(out), self.assertRaises(Stop): app.main(["app.py"])
            if keep: self.assertEqual(oct(os.stat(p).st_mode & 0o777), "0o600")  # chmod needs only the file, not a writable dir
        self.assertEqual((out.getvalue().count("frame key present\n"), out.getvalue().count("frame key not writable (warning")), (1, 1))
        self.assertIn("warning: data/photos", out.getvalue())
        self.assertNotIn("Traceback", out.getvalue()); self.assertNotIn("fake-key", out.getvalue())


SENDKEY_JS = r"""
const vm = require('vm'), fs = require('fs');
const els = {}, posted = [], out = [], replies = JSON.parse(process.argv[2]); let i = 0;
const el = id => els[id] || (els[id] = { id, value: '', hidden: false, disabled: false, textContent: '', className: '', on: {}, addEventListener(t, f) { this.on[t] = f; }, replaceChildren() {} });
const res = (status, body) => Promise.resolve({ status, ok: status < 300, json: () => Promise.resolve(body) });
const ctx = { document: { getElementById: el, querySelector: () => ({ checked: true, value: 'Alex' }), querySelectorAll: () => [], addEventListener() {} },
  localStorage: { getItem: () => null, setItem() {} }, location: {}, console, setTimeout() {},
  fetch: (p, o) => { if (p !== '/api/frame/sendkey') return new Promise(() => {}); posted.push(o.body); return res(...replies[i++]); } };
vm.createContext(ctx); vm.runInContext(fs.readFileSync(process.argv[1], 'utf8') + ';this.v11 = v11;', ctx); ctx.v11();
(async () => { for (const _ of replies) { el('send-key').on.click({}); const mid = [el('key-status').textContent, el('send-key').disabled];
  await new Promise(r => setImmediate(r)); out.push([...mid, el('key-status').textContent, el('send-key').disabled]); }
  console.log(JSON.stringify({ posted, out })); })();
"""


@unittest.skipUnless(shutil.which("node"), "needs node")
class UISendKey(unittest.TestCase):
    def test_button_plain_words(self):
        html = get(os.path.join(os.path.dirname(os.path.abspath(__file__)), "static", "index.html"))
        self.assertIn('<button type="button" id="send-key">Send key to frame</button> <span class="meta" id="key-status" aria-live="polite"></span>', html)
        replies = [[200, {"ok": True, "sent": True, "err": None}], [200, {"ok": False, "sent": False, "err": "nohub"}], [200, {"ok": False, "sent": False, "err": "unreachable"}],
                   [200, {"ok": False, "sent": False, "err": "odd"}], [403, {"error": "alex only"}], [429, {"error": "wait"}],
                   [200, {"ok": False, "sent": False, "err": "exists"}], [200, {"ok": False, "sent": False, "err": "unconfirmed"}],
                   [200, {"ok": False, "sent": False, "err": "offline"}], [200, {"ok": False, "sent": False, "err": "busy"}]]
        out = subprocess.run(["node", "-e", SENDKEY_JS, os.path.join(os.path.dirname(os.path.abspath(__file__)), "static", "app.js"), json.dumps(replies)], capture_output=True, text=True, timeout=20)
        self.assertEqual(out.returncode, 0, out.stderr); r = json.loads(out.stdout)
        self.assertEqual(r["posted"], ["{}"] * 10)
        self.assertEqual(r["out"], [["Sending\u2026", True, w, False] for w in ("Sent. The frame has the key.", "The adb hub isn\u2019t set up.", "Couldn\u2019t reach the hub.", "Not sent.",
                                                                              "Only Alex can send the key.", "Wait 2 seconds and try again.",
                                                                              "The frame already has a different key.", "The hub couldn\u2019t confirm the key was set.",
                                                                              "The frame isn\u2019t connected.", "The hub is busy. Try again.")])



class Location(V11):  # Setup > Location writes data/home.json; the numbers never come back out
    def setUp(self):
        super().setUp(); self.h = os.path.join(app.DATA, "home.json"); feeds.NUDGE.clear()
        env = mock.patch.dict(os.environ); env.start(); self.addCleanup(env.stop)
        for k in ("FRAME_HOME_LAT", "FRAME_HOME_LON"): os.environ.pop(k, None)
        self.addCleanup(lambda: os.path.exists(self.h) and os.remove(self.h))

    def loc(self, body, who=None): return self.j(self.post("/api/location", body, who))

    def test_set_clear_never_echoed(self):  # test-only fake coordinates
        self.assertEqual(self.loc({"lat": 12.345678, "lon": -45.678912}, self.ce), (403, {"error": "alex only"}))
        for bad, f in (({}, "lat"), ({"lat": 1}, "lon"), ({"lat": "12", "lon": 3}, "lat"), ({"lat": True, "lon": 3}, "lat"), ({"lat": 90.1, "lon": 3}, "lat"),
                       ({"lat": 1, "lon": -180.5}, "lon"), ({"lat": float("nan"), "lon": 3}, "lat"), ({"lat": 1, "lon": float("inf")}, "lon"), ({"lat": [1], "lon": 2}, "lat")):
            self.assertEqual(self.loc(bad), (400, {"error": "invalid", "field": f}), bad)
        self.assertFalse(os.path.exists(self.h)); self.assertEqual(feeds.NUDGE, {})
        st, body, _ = self.req("/api/location", {"lat": 12.345678, "lon": -45.678912}, self.ck)
        self.assertEqual((st, json.loads(body)), (200, {"ok": True, "location": "set"}))
        self.assertEqual((get(self.h), oct(os.stat(self.h).st_mode & 0o777)), ('{"lat": 12.3457, "lon": -45.6789}\n', "0o600"))
        self.assertEqual(feeds.home(), (12.3457, -45.6789)); self.assertEqual(set(feeds.NUDGE), {"weather", "nws", "lightning"})
        stat = self.req("/api/status", headers=self.ck)[1]; self.assertTrue(json.loads(stat)["setup"]["location"])
        self.assertEqual(self.loc({"lat": -90, "lon": 180}), (200, {"ok": True, "location": "set"})); self.assertEqual(feeds.home(), (-90.0, 180.0))
        self.assertEqual(self.loc({"clear": True}), (200, {"ok": True, "location": "unset"})); self.assertFalse(os.path.exists(self.h))
        self.assertFalse(json.loads(self.req("/api/status", headers=self.ck)[1])["setup"]["location"])
        self.assertEqual(self.loc({"clear": True}), (200, {"ok": True, "location": "unset"}))  # twice is fine
        log = get(os.path.join(app.DATA, "audit.log"))
        self.assertEqual((log.count("alex location set\n"), log.count("alex location clear\n")), (2, 2))
        for s in ("12.3", "45.6", "-90", "180", "sam location"): self.assertNotIn(s, log + body.decode() + stat.decode())
        with mock.patch.object(app, "WRITE_GAP", 2):
            app.WRITE_LAST.clear(); self.loc({"clear": True}); self.assertEqual(self.loc({"clear": True}), (429, {"error": "wait"}))

    def test_env_pair_survives_clear(self):
        os.environ.update(FRAME_HOME_LAT="40.0", FRAME_HOME_LON="-75.0")
        self.assertEqual(self.loc({"clear": True}), (200, {"ok": True, "location": "set"}))


class CalendarLink(V11):  # Setup > Calendar writes data/calendar.url; the URL never comes back out
    FAKE = "https://example.invalid/published/2/FAKECALTOKEN123?x=1"

    def setUp(self):
        super().setUp(); self.cf = feeds.cal_url_path(); feeds.NUDGE.clear()
        self.addCleanup(lambda: os.path.exists(self.cf) and os.remove(self.cf))

    def cal(self, body, who=None): return self.j(self.post("/api/calendar", body, who))

    def test_set_clear_never_echoed(self):
        self.assertFalse(json.loads(self.req("/api/status", headers=self.ck)[1])["setup"]["calendar"])
        self.assertEqual(self.cal({"url": self.FAKE}, self.ce), (403, {"error": "alex only"}))
        self.assertEqual(self.req("/api/calendar", {"url": self.FAKE})[0], 401)
        for bad in ("file:///etc/passwd", "ftp://x/y.ics", "https://a b/c", "http://", 5, {"u": self.FAKE}):
            self.assertEqual(self.cal({"url": bad}), (400, {"error": "invalid", "field": "url"}), bad); app.WRITE_LAST.clear()
        self.assertFalse(os.path.exists(self.cf)); self.assertEqual(feeds.NUDGE, {})
        st, body, _ = self.req("/api/calendar", {"url": "  " + self.FAKE + "\n"}, self.ck)
        self.assertEqual((st, json.loads(body)), (200, {"ok": True, "calendar": "set"}))
        self.assertEqual((get(self.cf), oct(os.stat(self.cf).st_mode & 0o777)), (self.FAKE + "\n", "0o600"))
        self.assertEqual(set(feeds.NUDGE), {"calendar"})
        stat = self.req("/api/status", headers=self.ck)[1]; self.assertTrue(json.loads(stat)["setup"]["calendar"])
        # blank submit keeps the existing link
        self.assertEqual(self.cal({"url": ""}), (200, {"ok": True, "calendar": "set"})); self.assertEqual(get(self.cf), self.FAKE + "\n")
        self.assertEqual(self.cal({}), (200, {"ok": True, "calendar": "set"}))
        sam = self.req("/api/status", headers=self.ce)[1]
        self.assertTrue(json.loads(sam)["setup"]["calendar"])
        self.assertEqual(self.cal({"clear": True}), (200, {"ok": True, "calendar": "not set"})); self.assertFalse(os.path.exists(self.cf))
        self.assertFalse(json.loads(self.req("/api/status", headers=self.ck)[1])["setup"]["calendar"])
        self.assertEqual(self.cal({"url": ""}), (200, {"ok": True, "calendar": "not set"}))
        self.assertEqual(self.cal({"clear": True}), (200, {"ok": True, "calendar": "not set"}))
        log = get(os.path.join(app.DATA, "audit.log"))
        self.assertEqual((log.count("alex calendar set\n"), log.count("alex calendar clear\n")), (1, 2))
        dump = body.decode() + stat.decode() + sam.decode() + log
        for s in ("FAKECALTOKEN", "example.invalid", "published", self.FAKE, "sam calendar"): self.assertNotIn(s, dump)

    def test_webcal_and_wakeup(self):
        self.assertEqual(self.cal({"url": "webcal://caldav.example.invalid/public/FAKEWEB1"}), (200, {"ok": True, "calendar": "set"}))
        self.assertEqual(get(self.cf), "webcal://caldav.example.invalid/public/FAKEWEB1\n")
        self.assertEqual(feeds.cal_url(), "https://caldav.example.invalid/public/FAKEWEB1")
        log = get(os.path.join(app.DATA, "audit.log"))
        for s in ("FAKEWEB1", "caldav.example", "webcal"): self.assertNotIn(s, log)

    def test_form_words_no_prefill(self):
        D = os.path.join(os.path.dirname(os.path.abspath(__file__)), "static"); html, js = get(os.path.join(D, "index.html")), get(os.path.join(D, "app.js"))
        box = html[html.index('<form id="cal-form"'):]; box = box[:box.index("</form>")]
        self.assertIn('hidden', box.split(">", 1)[0]); self.assertIn('id="cal-url"', box); self.assertNotIn("value=", box)
        self.assertIn("Calendar link: not set", box); self.assertIn('type="password"', box)
        self.assertIn("calBox()", js); self.assertIn("/api/calendar", js)
        for s in ("icloud.com", "webcal://", "calendar.url"): self.assertNotIn(s, box)


LOC_JS = SENDKEY_JS.replace("p !== '/api/frame/sendkey'", "p !== '/api/location'").replace(
    "for (const _ of replies) { el('send-key').on.click({}); const mid = [el('key-status').textContent, el('send-key').disabled];",
    "for (const [inp, btn] of JSON.parse(process.argv[3])) { el('loc-in').value = inp; el(btn).on.click({}); const mid = [];").replace(
    "out.push([...mid, el('key-status').textContent, el('send-key').disabled]);", "out.push([el('loc-in').value, el('loc-meta').textContent, el('loc-note').textContent]);")


@unittest.skipUnless(shutil.which("node"), "needs node")
class UILocation(unittest.TestCase):
    def test_form_words_no_prefill(self):
        D = os.path.join(os.path.dirname(os.path.abspath(__file__)), "static"); html = get(os.path.join(D, "index.html"))
        box = html[html.index('<div id="loc-box"'):]; box = box[:box.index("</div>")]
        self.assertIn('id="loc-in" inputmode="decimal" autocomplete="off" spellcheck="false" placeholder="lat, lon">', box); self.assertNotIn("value=", box)
        self.assertIn("Location: not set", box)
        steps = [["12.5, -45.25", "loc-save"], ["abc", "loc-save"], ["1 2", "loc-save"], ["", "loc-clear"], ["", "loc-clear"], ["91, 0", "loc-save"], ["3,4", "loc-save"]]
        replies = [[200, {"ok": True, "location": "set"}], [403, {"error": "alex only"}], [200, {"ok": True, "location": "unset"}], [200, {"ok": True, "location": "set"}],
                   [400, {"error": "invalid", "field": "lat"}], [429, {"error": "wait"}]]
        out = subprocess.run(["node", "-e", LOC_JS, os.path.join(D, "app.js"), json.dumps(replies), json.dumps(steps)], capture_output=True, text=True, timeout=20)
        self.assertEqual(out.returncode, 0, out.stderr); r = json.loads(out.stdout)
        self.assertEqual([json.loads(b) for b in r["posted"]], [{"lat": 12.5, "lon": -45.25}, {"lat": 1, "lon": 2}, {"clear": True}, {"clear": True}, {"lat": 91, "lon": 0}, {"lat": 3, "lon": 4}])
        bad = "Use two numbers: latitude, longitude."
        self.assertEqual(r["out"], [["", "Location: set", "Saved."], ["abc", "Location: set", bad], ["1 2", "Location: set", "Only Alex can change the location."],
                                    ["", "Location: not set", "Cleared."], ["", "Location: set", "Cleared. The app\u2019s own setting still applies."],
                                    ["91, 0", "Location: set", bad], ["3,4", "Location: set", "Wait 2 seconds and try again."]])


if __name__ == "__main__": unittest.main()
