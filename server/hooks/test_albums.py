"""Tests for 0.3.0 albums: data/albums.json (0600), the Alex-only Albums page and API, the 0.2.x album.token migration and
the merge of every enabled album into the frame's list.txt. Offline: icloud_source is mocked. Run: python3 -B test_albums.py"""
import io, json, os, re, shutil, subprocess, sys, unittest
from unittest import mock
from test_v11 import V11, put, get, KEY, app, write

TOKS = ("B0FakeTestAlbum0001", "B0FakeTestAlbum0002", "B0FakeTestAlbum0003")  # fake: never a real shared-album token
LINK = "https://www.icloud.com/sharedalbum/#"
STATIC = os.path.join(os.path.dirname(os.path.abspath(__file__)), "static")
PIX = {}


def pic(seed):  # small jpegs, cached: process() upscales them to the frame size
    if seed % 4 not in PIX: PIX[seed % 4] = __import__("test_app").jpg(320, 200, seed=seed % 4)
    return PIX[seed % 4]


class Fake:  # token -> [(guid, dateCreated)], newest first; token in BAD -> PollError
    def __init__(self, albums, bad=()): self.albums, self.bad, self.calls = albums, set(bad), []

    def __call__(self, token, dates=None):
        self.calls.append(token)
        if token in self.bad: raise app.PollError("http-404")
        rows = self.albums.get(token, [])
        if dates is not None: dates.update(rows)
        return [g for g, _ in rows], lambda g: pic(int(re.sub(r"\D", "", g) or 0))


def ts(i): return "2026-10-%02dT%02d:00:00Z" % (1 + i // 24, i % 24)  # i: higher = newer


def clean():
    for n in ("albums.json", "default-album.url", "album.token", "album.token.migrated", "album.token.migrated.1", "audit.log"):
        if os.path.exists(os.path.join(app.DATA, n)): os.remove(os.path.join(app.DATA, n))
    if os.path.isdir(app.PHOTOS): shutil.rmtree(app.PHOTOS)
    app.WAKE.clear()


def jload(name): return json.loads(get(os.path.join(app.PHOTOS, name)))
def mode(name): return oct(os.stat(os.path.join(app.DATA, name)).st_mode & 0o777)
def listed(): return [n for n in get(os.path.join(app.PHOTOS, "list.txt")).split("\n") if n]


class Api(V11):
    def setUp(self): super().setUp(); clean()
    def tearDown(self): clean()

    def call(self, path, body=None, who=None):
        r = self.j(self.req(path, body, who or self.ck)); app.WRITE_LAST.clear(); return r

    def add(self, name, tok, who=None): return self.call("/api/albums", {"name": name, "link": LINK + tok}, who)

    def test_add_rename_toggle_remove_masked(self):
        err, seen = io.StringIO(), []
        with mock.patch.object(sys, "stderr", err), mock.patch.object(app, "icloud_source", Fake({})):
            st, out = self.add("Family", TOKS[0]); seen.append(out)
            self.assertEqual(st, 200); self.assertTrue(app.WAKE.is_set())
            self.assertEqual(out, {"max": 20, "albums": [{"id": "a1", "name": "Family", "on": True, "default": False, "link": "set", "photos": 0, "err": None}]})
            self.assertEqual(mode("albums.json"), "0o600")
            st, out = self.call("/api/albums", {"name": "  Alex & Sam  ", "link": " https://www.icloud.com/sharedalbum/en-us/#" + TOKS[1] + "\n"}); seen.append(out)
            self.assertEqual((st, [a["name"] for a in out["albums"]], out["albums"][1]["id"]), (200, ["Family", "Alex & Sam"], "a2"))
            self.assertEqual(self.add("Again", TOKS[0]), (409, {"error": "exists"}))
            st, out = self.call("/api/albums", {"id": "a2", "name": "Trips"}); seen.append(out)
            self.assertEqual((st, out["albums"][1]["name"]), (200, "Trips"))
            st, out = self.call("/api/albums", {"id": "a1", "on": False}); seen.append(out)
            self.assertEqual([a["on"] for a in out["albums"]], [False, True])
            self.assertEqual(json.loads(self.req("/api/status", headers=self.ck)[1])["setup"]["album"], 1)
            for bad, field in (({"id": "a1", "name": ""}, "name"), ({"id": "a1", "name": "x" * 41}, "name"), ({"id": "a1", "name": 7}, "name"),
                               ({"id": "a1", "name": "a\nb"}, "name"), ({"id": "a1", "on": "yes"}, "on"), ({"id": "a1", "on": 1}, "on")):
                self.assertEqual(self.call("/api/albums", bad), (400, {"error": "invalid", "field": field}), bad)
            self.assertEqual(self.call("/api/albums", {"id": "a1", "name": "x" * 40})[0], 200)
            self.assertEqual(self.call("/api/albums", {"id": "a9", "on": True}), (404, {"error": "not found"}))
            for bad in ("http://www.icloud.com/sharedalbum/#" + TOKS[2], "https://www.icloud.com.evil.example/sharedalbum/#" + TOKS[2],
                        LINK + TOKS[2] + "/x", "https://www.icloud.com/photos/#" + TOKS[2], LINK, "a" * 201, "a" * 9, LINK + "B0short",
                        LINK + TOKS[2] + "//", "https://www.icloud.com/sharedalbum/" + TOKS[2], LINK + TOKS[2] + "-x", "", None, 7, ["x"]):
                self.assertEqual(self.call("/api/albums", {"name": "X", "link": bad}), (400, {"error": "invalid", "field": "link"}), bad)
            for bad in ("", "   ", "x" * 41, None, 3):
                self.assertEqual(self.call("/api/albums", {"name": bad, "link": LINK + TOKS[2]}), (400, {"error": "invalid", "field": "name"}), bad)
            st, out = self.call("/api/albums/delete", {"id": "a1", "photos": False}); seen.append(out)
            self.assertEqual((st, [a["id"] for a in out["albums"]]), (200, ["a2"]))
            self.assertEqual(self.call("/api/albums/delete", {"id": "a1"}), (404, {"error": "not found"}))
            self.assertEqual(self.add("Family", TOKS[0])[1]["albums"][-1]["id"], "a3")  # ids are never reused
            for path in ("/api/status", "/api/photos", "/api/albums", "/api/settings", "/albums"): seen.append(self.req(path, headers=self.ck)[1])
        log = get(os.path.join(app.DATA, "audit.log"))
        self.assertEqual(re.findall(r"alex (album \w+ a\d)", log), ["album add a1", "album add a2", "album edit a2", "album edit a1", "album edit a1", "album remove a1", "album add a3"])
        for b in [json.dumps(s).encode() if not isinstance(s, bytes) else s for s in seen] + [log.encode(), err.getvalue().encode()]:
            for t in TOKS: self.assertNotIn(t[:-4].encode(), b)
        self.assertEqual(mode("albums.json"), "0o600")

    def test_default_album(self):  # 0.3.4: data/default-album.url (or the first album) is the default; it can't be removed
        two = {"next": 3, "albums": [{"id": "a0", "name": "Family", "token": TOKS[0], "on": True}, {"id": "a2", "name": "Trips", "token": TOKS[1], "on": False}]}
        app.save_albums(json.loads(json.dumps(two)))
        self.assertEqual(app.default_album(), "a0 (set)"); self.assertEqual(app.default_album(), "a0")  # migration, then a no-op
        al = app.load_albums()["albums"]
        self.assertEqual([dict(x, default=False) for x in al], [dict(x, default=False) for x in two["albums"]])  # nothing lost
        self.assertEqual([x.get("default", False) for x in al], [True, False])
        write(os.path.join(app.DATA, "default-album.url"), "https://www.icloud.com/sharedalbum/en-us/#" + TOKS[1] + "\n")
        self.assertEqual(app.default_album(), "a2 (set)"); self.assertEqual([x.get("default", False) for x in app.load_albums()["albums"]], [False, True])
        write(os.path.join(app.DATA, "default-album.url"), LINK + TOKS[2])
        err, out = io.StringIO(), io.StringIO()
        with mock.patch.object(sys, "stderr", err), mock.patch.object(sys, "stdout", out): print(app.default_album())
        a = app.load_albums()
        self.assertEqual((a["next"], [(x["id"], x["token"], x.get("default", False)) for x in a["albums"]]),
                         (4, [("a0", TOKS[0], False), ("a2", TOKS[1], False), ("a3", TOKS[2], True)]))
        self.assertEqual(out.getvalue(), "a3 (set)\n"); self.assertEqual(mode("albums.json"), "0o600")
        got = self.call("/api/albums")[1]["albums"]; self.assertEqual([x["default"] for x in got], [False, False, True])
        self.assertEqual(self.call("/api/albums/delete", {"id": "a3", "photos": True}), (409, {"error": "default"}))
        self.assertEqual(self.call("/api/albums/delete", {"id": "a3"}, self.ce), (403, {"error": "alex only"}))
        self.assertEqual(self.call("/api/albums", {"name": "X", "link": LINK + "B0FakeTestAlbum0009"}, self.ce), (403, {"error": "alex only"}))
        self.assertEqual(self.call("/api/albums/delete", {"id": "a0"}, self.ce), (403, {"error": "alex only"}))
        self.assertEqual([x["id"] for x in self.call("/api/albums/delete", {"id": "a0"})[1]["albums"]], ["a2", "a3"])  # extras still go
        self.assertEqual(self.call("/api/albums", {"id": "a3", "name": "Ours"})[0], 200)  # renaming the default is fine
        seen = [self.req(p, headers=h)[1] for p in ("/api/status", "/api/photos", "/api/albums", "/api/state", "/api/settings", "/") for h in (self.ce, self.ck)]
        for b in seen + [get(os.path.join(app.DATA, "audit.log")).encode(), err.getvalue().encode()]:
            for t in TOKS: self.assertNotIn(t[:-4].encode(), b)

    def test_default_link_write_only(self):  # 0.5.0: Photos' one link replaces the default album's; only set / not set comes back
        self.assertEqual(self.call("/api/albums", {"default_link": LINK + TOKS[0]}, self.ce), (403, {"error": "alex only"}))
        for bad in ("nope", "", 5, None): self.assertEqual(self.call("/api/albums", {"default_link": bad}), (400, {"error": "invalid", "field": "link"}))
        self.assertFalse(os.path.exists(app.albums_path()))
        st, b, _ = self.post("/api/albums", {"default_link": LINK + TOKS[0]}); self.assertEqual(st, 200)  # none yet: adds Family as the default
        a = app.load_albums()["albums"]; self.assertEqual([(x["name"], x["token"], x["default"]) for x in a], [("Family", TOKS[0], True)])
        self.assertEqual(get(os.path.join(app.DATA, "default-album.url")).strip(), TOKS[0]); self.assertEqual(mode("default-album.url"), "0o600")
        self.assertEqual(app.default_album(), a[0]["id"])  # a restart keeps it
        self.assertEqual(self.add("Trips", TOKS[1])[0], 200)
        self.assertEqual(self.call("/api/albums", {"default_link": LINK + TOKS[1]}), (409, {"error": "exists"}))
        canary = "B0FakeCanaryAlbumQZXJ"
        with mock.patch.object(app, "WRITE_GAP", 0):
            st, b, _ = self.post("/api/albums", {"default_link": " https://www.icloud.com/sharedalbum/en-us/#" + canary + "/ "})
        self.assertEqual(st, 200); self.assertEqual(json.loads(b)["albums"][0]["link"], "set")
        a = app.load_albums()["albums"]; self.assertEqual([(x["name"], x["token"], x.get("default", False)) for x in a], [("Family", canary, True), ("Trips", TOKS[1], False)])
        self.assertEqual(app.default_album(), a[0]["id"]); self.assertEqual(len(app.load_albums()["albums"]), 2)
        seen = [b] + [self.req(p, headers=h)[1] for p in ("/api/status", "/api/albums", "/api/photos", "/api/settings", "/api/lists", "/") for h in (self.ce, self.ck)]
        seen += [self.req(p, {"default_link": "nope"}, h)[1] for p in ("/api/albums",) for h in (self.ce, self.ck)]  # errors too
        for x in seen + [get(os.path.join(app.DATA, "audit.log")).encode()]:
            for part in (canary, canary[-4:], TOKS[1][-6:], b"mask".decode()): self.assertNotIn(part.encode(), x)

    def test_link_forms(self):  # 0.3.2: newer ~75-char tokens, "/sharedalbum#" and a trailing "/" (all made-up tokens)
        long_ = "D0" + "FakeLongSharedAlbumToken0123456789" * 2 + "abcde"
        forms = ((LINK + long_, long_), ("https://www.icloud.com/sharedalbum#" + TOKS[0], TOKS[0]), (LINK + TOKS[1] + "/", TOKS[1]),
                 ("https://www.icloud.com/sharedalbum/en-gb/#" + TOKS[2] + "/", TOKS[2]), ("D" + "z" * 199, "D" + "z" * 199), ("B0abcdefgh", "B0abcdefgh"))
        with mock.patch.object(app, "icloud_source", Fake({})):
            for i, (link, tok) in enumerate(forms):
                st, out = self.call("/api/albums", {"name": f"A{i}", "link": link})
                self.assertEqual((st, out["albums"][-1]["link"]), (200, "set"), link); self.assertNotIn(tok[-6:], json.dumps(out))
                self.assertEqual(app.load_albums()["albums"][-1]["token"], tok); self.assertNotIn(long_[:-4], json.dumps(out))
        p = os.path.join(app.DATA, "album.token"); os.remove(app.albums_path()); write(p, LINK + long_ + "/\n")
        app.migrate_album(); self.assertEqual(app.load_albums()["albums"][0]["token"], long_)  # 0.2.x file with a long token

    def test_cap_20(self):
        a = {"next": 21, "albums": [{"id": f"a{i}", "name": f"A{i}", "token": f"Tok{i:04d}", "on": True} for i in range(1, 21)]}
        app.save_albums(a)
        self.assertEqual(self.add("One more", TOKS[0]), (409, {"error": "full"}))
        self.assertEqual(len(app.load_albums()["albums"]), 20)

    def test_alex_only_and_csrf(self):
        for path, body in (("/api/albums", {"name": "X", "link": TOKS[0]}), ("/api/albums/delete", {"id": "a1", "photos": True})):
            self.assertEqual(self.req(path, body)[0], 401)
            self.assertEqual(self.req(path, body, {"X-Frame-Admin": "", **self.ck})[0], 403)
            self.assertEqual(self.post(path, body, Origin="http://evil.example")[0], 403)
            self.assertEqual(self.post(path, body, **{"Sec-Fetch-Site": "cross-site"})[0], 403)
            self.assertEqual(self.call(path, body, self.ce), (403, {"error": "alex only"}))
            self.assertEqual(self.req(path, {"pad": "x" * 5000}, self.ck)[0], 413)
        self.assertFalse(os.path.exists(app.albums_path())); self.assertFalse(app.WAKE.is_set())
        self.assertEqual(self.call("/api/albums", None, self.ce), (403, {"error": "alex only"}))
        self.assertEqual(self.req("/api/albums")[0], 401)
        for h in (self.ce, self.ck):  # 0.5.0: no Albums page; /albums goes to the dashboard (the 303 is followed)
            st, body, _ = self.req("/albums", headers=h); self.assertEqual(st, 200); self.assertIn(b'id="album-box"', body); self.assertNotIn(b"albums-page", body)
        self.assertEqual(self.req("/albums")[0], 403)  # a guest: plain words, no pairing page
        with mock.patch.object(app, "WRITE_GAP", 2):
            self.assertEqual(self.post("/api/albums", {"name": "X", "link": TOKS[0]})[0], 200)
            self.assertEqual(self.post("/api/albums", {"id": "a1", "on": False})[0], 429)


class Merge(V11):
    def setUp(self): super().setUp(); clean()
    def tearDown(self): clean()

    def albums(self, *on):
        app.save_albums({"next": 3, "albums": [{"id": f"a{i}", "name": f"A{i}", "token": TOKS[i], "on": o} for i, o in enumerate(on)]})

    def poll(self, fake):
        with mock.patch.object(app, "icloud_source", fake): self.assertTrue(app.refresh())
        return load()

    def test_merge_newest_first_and_frame_contract(self):
        self.albums(True, True, False)
        fake = Fake({TOKS[0]: [(f"g{i}", ts(i)) for i in range(70, 0, -2)],  # even hours
                     TOKS[1]: [(f"H{i}", ts(i)) for i in range(69, 0, -2)],  # odd hours
                     TOKS[2]: [("Z1", ts(99))]})  # off: never fetched
        names = self.poll(fake)
        self.assertEqual(fake.calls, [TOKS[0], TOKS[1]])
        p = [n for n in names if n.startswith("p-")]; ss = [n for n in names if n.startswith("ss-")]
        self.assertEqual(len(p), 60); self.assertLessEqual(len(ss), 60)
        self.assertEqual(p[:4], ["p-g70.jpg", "p-a1-H69.jpg", "p-g68.jpg", "p-a1-H67.jpg"])  # interleaved by date; a0 keeps bare ids
        self.assertEqual(p[-1], "p-a1-H11.jpg")
        for n in names: self.assertRegex(n, r"^(p|ss)-[A-Za-z0-9-]{1,64}\.jpg$"); self.assertLessEqual(os.path.getsize(os.path.join(app.PHOTOS, n)), 1 << 20)
        raw = get(os.path.join(app.PHOTOS, "list.txt")); self.assertLessEqual(len(raw.encode()), 64 << 10)
        self.assertEqual(len(names), len(set(names)))
        st, body, h = self.req("/photos/list?k=" + KEY)
        self.assertEqual((st, body.decode()), (200, raw)); self.assertTrue(h["Content-Type"].startswith("text/plain"))
        with mock.patch.object(app, "process", side_effect=AssertionError("re-processed")):
            self.assertEqual(self.poll(fake), names)  # ids are stable: same names, no new downloads
        out = app.albums_out()["albums"]
        self.assertEqual([(a["photos"], a["err"]) for a in out], [(30, None), (30, None), (0, None)])

    def test_disable_drops_and_failed_album_keeps(self):
        self.albums(True, True)
        fake = Fake({TOKS[0]: [("g4", ts(4)), ("g2", ts(2))], TOKS[1]: [("H3", ts(3)), ("H1", ts(1))]})
        self.assertEqual([n for n in self.poll(fake) if n[0] == "p"], ["p-g4.jpg", "p-a1-H3.jpg", "p-g2.jpg", "p-a1-H1.jpg"])
        fake.bad = {TOKS[1]}; fake.albums[TOKS[0]].insert(0, ("g6", ts(6)))  # a1 fails this poll: its photos stay, in date order
        self.assertEqual([n for n in self.poll(fake) if n[0] == "p"], ["p-g6.jpg", "p-g4.jpg", "p-a1-H3.jpg", "p-g2.jpg", "p-a1-H1.jpg"])
        self.assertEqual([a["err"] for a in app.albums_out()["albums"]], [None, "http-404"])
        fake.bad = {TOKS[0], TOKS[1]}; before = load()  # every album fails: the last good set stays
        self.assertEqual(self.poll(fake), before)
        self.assertEqual(jload("state.json")["lastError"], "http-404")
        fake.bad = set(); a = app.load_albums(); a["albums"][1]["on"] = False; app.save_albums(a)
        self.assertEqual([n for n in self.poll(fake) if n[0] == "p"], ["p-g6.jpg", "p-g4.jpg", "p-g2.jpg"])  # disabled: drops off
        self.assertFalse([n for n in os.listdir(app.PHOTOS) if "H" in n])
        a["albums"][0]["on"] = False; app.save_albums(a)
        self.assertEqual(self.poll(fake), [])  # nothing on: an empty list, not the last good set

    def test_remove_keeps_or_deletes_photos(self):
        self.albums(True, True); app.save_albums(dict(app.load_albums(), albums=app.load_albums()["albums"] + [{"id": "a2", "name": "A2", "token": TOKS[2], "on": True}]))
        fake = Fake({TOKS[0]: [("g6", ts(6))], TOKS[1]: [("H5", ts(5)), ("H1", ts(1))], TOKS[2]: [("Z4", ts(4))]})
        names = self.poll(fake)
        ck = self.login()
        st, out = self.j(self.post("/api/albums/delete", {"id": "a1", "photos": False}, ck)); app.WRITE_LAST.clear()
        self.assertEqual((st, [a["id"] for a in out["albums"]]), (200, ["a0", "a2"]))
        self.assertEqual(load(), names)  # kept
        self.assertEqual(self.poll(fake), names)  # and still kept after a poll, in date order, though a1 is gone
        st, out = self.j(self.post("/api/albums/delete", {"id": "a2", "photos": True}, ck)); app.WRITE_LAST.clear()
        self.assertEqual(st, 200); self.assertEqual(load(), [n for n in names if "Z4" not in n])
        self.assertFalse([n for n in os.listdir(app.PHOTOS) if "Z4" in n]); self.assertNotIn("a2-Z4", jload("index.json"))
        self.assertIn("alex album remove a2 +photos", get(os.path.join(app.DATA, "audit.log")))
        self.assertEqual(self.poll(fake), [n for n in names if "Z4" not in n])
        st, out = self.j(self.post("/api/albums/delete", {"id": "a0", "photos": True}, ck))
        self.assertEqual((st, out["albums"]), (200, [])); self.assertEqual([n for n in load() if "g6" in n], [])  # a0's bare ids go too
        self.assertEqual(sorted(n for n in load()), sorted(n for n in names if "a1-" in n))  # a1's kept photos aren't a0's

    def test_ids(self):
        long = "x" * 64
        self.assertEqual(app.photo_id("a0", long), long); self.assertEqual(app.photo_id("a3", "AbC-1"), "a3-AbC-1")
        h = app.photo_id("a12", long); self.assertRegex(h, r"^a12-[0-9a-f]{40}$"); self.assertEqual(h, app.photo_id("a12", long))
        self.assertNotEqual(h, app.photo_id("a12", "y" * 64)); self.assertNotEqual(app.photo_id("a1", "2-x"), app.photo_id("a12", "x"))
        for i in ("a0", "a1", "a999"): self.assertTrue(app.GUID_RE.fullmatch(app.photo_id(i, long)))


class Migrate(V11):
    def setUp(self): super().setUp(); clean()
    def tearDown(self): clean()

    def test_token_becomes_family_once(self):
        p = os.path.join(app.DATA, "album.token"); write(p, LINK + TOKS[0] + "\n"); os.chmod(p, 0o644)
        self.assertEqual(app.migrate_album(), "migrated")
        self.assertEqual(app.load_albums(), {"next": 1, "albums": [{"id": "a0", "name": "Family", "token": TOKS[0], "on": True}]})
        self.assertEqual((mode("albums.json"), mode("album.token.migrated"), os.path.exists(p)), ("0o600", "0o600", False))
        before = get(app.albums_path())
        self.assertEqual(app.migrate_album(), "none"); self.assertEqual(get(app.albums_path()), before)  # idempotent
        write(p, TOKS[1])  # albums.json wins; the stray token is put aside, never over the earlier backup (L5)
        self.assertEqual(app.migrate_album(), "warning: not added (albums.json exists), kept as album.token.migrated.1; set the album link on the Photos tab")
        self.assertEqual(get(app.albums_path()), before); self.assertIn(TOKS[0], get(p + ".migrated")); self.assertIn(TOKS[1], get(p + ".migrated.1"))
        os.chmod(app.albums_path(), 0o644); app.migrate_album(); self.assertEqual(mode("albums.json"), "0o600")

    def test_bad_token_left_in_place(self):  # L4: a bad or empty album.token stays, with a warning
        p = os.path.join(app.DATA, "album.token")
        for bad in ("not a token!", "", "  \n", LINK):
            write(p, bad)
            self.assertEqual(app.migrate_album(), "warning: not a shared-album link, left in place (set the album link on the Photos tab)")
            self.assertEqual(get(p), bad); self.assertFalse(os.path.exists(app.albums_path())); self.assertFalse(os.path.exists(p + ".migrated"))

    def test_no_part_of_a_token(self):  # 0.5.0: not even the last 4 characters (the old mask) come back
        app.save_albums({"next": 3, "albums": [{"id": "a1", "name": "A", "token": "Ab3", "on": True}, {"id": "a2", "name": "B", "token": "Ab3De6Gh", "on": True},
                                               {"id": "a0", "name": "C", "token": "Ab3De6Gh9", "on": True}]})
        out = app.albums_out(); self.assertEqual([a["link"] for a in out["albums"]], ["set"] * 3)
        self.assertEqual(set(out["albums"][0]), {"id", "name", "on", "default", "link", "photos", "err"}); self.assertNotIn("Gh9", json.dumps(out))

    def test_legacy_photos_keep_ids(self):  # 0.2.2 files + index.json without "a": the frame downloads nothing new
        os.makedirs(app.PHOTOS)
        old = Fake({TOKS[0]: [("g2", ts(2)), ("g1", ts(1))]})
        with mock.patch.object(app, "icloud_source", old): app.refresh(app.icloud_source(TOKS[0]))  # 0.2.x call shape
        names = load(); meta = jload("index.json")
        write(os.path.join(app.PHOTOS, "index.json"), json.dumps({g: {"ss": m["ss"]} for g, m in meta.items()}))
        write(os.path.join(app.DATA, "album.token"), TOKS[0]); app.migrate_album()
        with mock.patch.object(app, "icloud_source", old), mock.patch.object(app, "process", side_effect=AssertionError("re-processed")): app.refresh()
        self.assertEqual(load(), names); self.assertEqual(names[0], "p-g2.jpg")
        self.assertEqual(app.albums_out()["albums"][0]["photos"], 2)

    def test_main_migrates(self):
        write(os.path.join(app.DATA, "album.token"), TOKS[0]); out = io.StringIO()
        with mock.patch.object(app.threading, "Thread"), mock.patch.object(app.http.server, "ThreadingHTTPServer"), mock.patch.object(sys, "stdout", out):
            app.main(["app.py"])
        self.assertTrue(os.path.exists(app.albums_path())); self.assertNotIn(TOKS[0][:-4], out.getvalue()); self.assertIn("album.token: migrated", out.getvalue())
        os.remove(app.albums_path()); write(os.path.join(app.DATA, "album.token"), ""); out = io.StringIO()
        with mock.patch.object(app.threading, "Thread"), mock.patch.object(app.http.server, "ThreadingHTTPServer"), mock.patch.object(sys, "stdout", out):
            app.main(["app.py"])
        self.assertIn("album.token: warning: not a shared-album link, left in place", out.getvalue()); self.assertFalse(os.path.exists(app.albums_path()))


def load(): return listed() if os.path.exists(os.path.join(app.PHOTOS, "list.txt")) else []


UI_JS = r"""
const vm = require('vm'), fs = require('fs');
const replies = JSON.parse(process.argv[2]), posted = [], ids = {};
class E { constructor() { this.on = {}; this.hidden = false; this.className = ''; this.textContent = ''; this.value = ''; } addEventListener(t, f) { this.on[t] = f; } }
['album-form', 'album-link', 'album-meta', 'album-note'].forEach(id => { ids[id] = new E(); });
const res = (status, body) => Promise.resolve({ status, ok: status < 300, json: () => Promise.resolve(body) });
let i = 0;
const ctx = { document: { getElementById: id => ids[id] || null, addEventListener() {} }, console, setTimeout() {},
  fetch: (p, o) => { posted.push([p, JSON.parse(o.body)]); return res(...replies[i++]); } };
vm.createContext(ctx); vm.runInContext(fs.readFileSync(process.argv[1], 'utf8'), ctx); ctx.albumBox();
const tick = () => new Promise(r => setImmediate(r)), out = [];
(async () => {
  for (const link of ['bad', 'https://www.icloud.com/sharedalbum/#B0FakeTestAlbum0004', 'x', 'y']) {
    ids['album-link'].value = link; ids['album-form'].on.submit({ preventDefault() {} }); await tick(); await tick();
    out.push([ids['album-link'].value, ids['album-meta'].textContent, ids['album-note'].textContent]);
  }
  console.log(JSON.stringify({ posted, out }));
})();
"""


@unittest.skipUnless(shutil.which("node"), "needs node")
class UI(unittest.TestCase):
    def test_album_box(self):  # 0.5.0: Alex's one write-only album link on Photos
        replies = [[400, {"error": "invalid", "field": "link"}], [200, {"album": "set"}], [409, {"error": "exists"}], [429, {"error": "wait"}]]
        r = subprocess.run(["node", "-e", UI_JS, os.path.join(STATIC, "app.js"), json.dumps(replies)], capture_output=True, text=True, timeout=20)
        self.assertEqual(r.returncode, 0, r.stderr); r = json.loads(r.stdout)
        self.assertEqual([b for _, b in r["posted"]], [{"default_link": l} for l in ("bad", "https://www.icloud.com/sharedalbum/#B0FakeTestAlbum0004", "x", "y")])
        self.assertEqual(r["out"], [["bad", "", "That isn\u2019t an iCloud shared-album link. Copy it again from Photos."],
                                    ["", "Set", "Saved. New photos arrive within a few minutes."],
                                    ["x", "Set", "That album is already added."], ["y", "Set", "Wait 2 seconds and try again."]])

    def test_markup(self):
        self.assertFalse(os.path.exists(os.path.join(STATIC, "albums.html")))
        html = get(os.path.join(STATIC, "index.html")); box = html[html.index('<div class="card list" id="album-box"'):]; box = box[:box.index("<h2")]
        self.assertIn('id="refresh">Check now</button>', box); self.assertNotIn("value=", box); self.assertNotIn("href=", box)
        self.assertIn('<form class="li alex" id="album-form" autocomplete="off" hidden>', box)
        self.assertIn('<input type="password" id="album-link" autocomplete="off"', box); self.assertIn('id="album-meta">Not set<', box)
        self.assertNotIn("mask", get(os.path.join(STATIC, "app.js")))


if __name__ == "__main__": unittest.main()
