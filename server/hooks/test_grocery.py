"""0.3.5 grocery push: token, /api/grocery, today.json section. Offline. Run: python3 -B test_grocery.py"""
import json, os, stat, unittest, urllib.request, urllib.error
from unittest import mock
from test_v11 import V11, KEY, app


class Grocery(V11):
    def setUp(self):
        super().setUp(); app.GROCERY_HITS.clear()
        for n in ("grocery.json", "grocery.token"):
            if os.path.exists(os.path.join(app.DATA, n)): os.remove(os.path.join(app.DATA, n))
        app.ensure_grocery_token(); self.tok = app.secret("grocery.token")

    def raw(self, data, ctype="text/plain", tok=None, method="POST"):
        h = {"Content-Type": ctype, "Authorization": "Bearer " + (self.tok if tok is None else tok)}
        r = urllib.request.Request(self.base + "/api/grocery", data=data, headers=h, method=method)
        try:
            with urllib.request.urlopen(r, timeout=10) as resp: return resp.status, json.loads(resp.read())
        except urllib.error.HTTPError as e: return e.code, json.loads(e.read())

    def test_token(self):
        p = os.path.join(app.DATA, "grocery.token")
        self.assertEqual(stat.S_IMODE(os.stat(p).st_mode), 0o600); self.assertGreaterEqual(len(self.tok), 40)
        self.assertEqual(app.ensure_grocery_token(), "ok"); self.assertEqual(app.secret("grocery.token"), self.tok)
        # 0.5.0: write-only. Alex sees only set / not set; a new token is typed in and never comes back
        self.assertEqual(self.j(self.req("/api/grocery/token", headers=self.ck)), (200, {"token": "set"}))
        self.assertEqual(self.req("/api/grocery/token", headers=self.ce)[0], 403)
        new = "Shortcut_Token-0123456789"
        for bad in ({}, {"token": "short"}, {"token": "bad token with spaces"}, {"token": "x" * 129}, {"token": 12345678901234567}):
            self.assertEqual(self.post("/api/grocery/token", bad)[0], 400)
        self.assertEqual(self.post("/api/grocery/token", {"token": new}, self.ce)[0], 403)
        self.assertEqual(self.req("/api/grocery/token", {"token": new}, {"X-Frame-Admin": "", **self.ck})[0], 403)
        self.assertEqual(self.post("/api/grocery/token", {"token": new}, Origin="http://evil.example")[0], 403)
        self.assertEqual(self.post("/api/grocery/token/reset", {"sure": True})[0], 404)  # the old reset that echoed a token is gone
        self.assertEqual(app.secret("grocery.token"), self.tok)
        st, b, _ = self.post("/api/grocery/token", {"token": new})
        self.assertEqual((st, json.loads(b)), (200, {"token": "set"})); self.assertNotIn(new.encode(), b)
        self.assertEqual(app.secret("grocery.token"), new); self.assertEqual(stat.S_IMODE(os.stat(p).st_mode), 0o600)
        self.assertEqual(self.raw(b"a")[0], 401); self.assertEqual(self.raw(b"a", tok=new)[0], 200)
        for path in ("/api/grocery/token", "/api/status", "/api/lists", "/api/settings", "/"):  # never shown back anywhere
            self.assertNotIn(new.encode(), self.req(path, headers=self.ck)[1])
        log = os.path.join(app.DATA, "audit.log"); self.assertNotIn(new, open(log).read() if os.path.exists(log) else "")
        lists = self.j(self.req("/api/lists", headers=self.ce))
        self.assertEqual(lists[0], 200); self.assertEqual(lists[1]["items"], [{"text": "a", "done": False}])

    def test_401(self):
        for t in ("", "wrong", self.tok + "x"): self.assertEqual(self.raw(b"Milk", tok=t), (401, {"error": "token"}))
        self.assertEqual(self.raw(None, tok="nope", method="GET")[0], 401)
        self.assertFalse(os.path.exists(app.grocery_path()))

    def test_text_and_json(self):
        self.assertEqual(self.raw("Milk\n\n- Eggs\n\u2022 Bread see https://x.example/a\n  \n".encode()), (200, {"ok": True, "count": 3}))
        g = json.load(open(app.grocery_path()))
        self.assertEqual(g["items"], [{"text": "Milk", "done": False}, {"text": "Eggs", "done": False}, {"text": "Bread see", "done": False}])
        self.assertEqual((g["source"], g["title"]), ("shortcut", "Groceries")); self.assertRegex(g["updated"], r"[-+]\d\d:\d\d$")
        body = {"list": "Costco", "items": [{"title": "Apples", "done": True}, {"title": "Kale"}, {"title": " "}]}
        self.assertEqual(self.raw(json.dumps(body).encode(), "application/json"), (200, {"ok": True, "count": 2}))
        self.assertEqual(self.raw(None, method="GET")[1]["items"], [{"text": "Apples", "done": True}, {"text": "Kale", "done": False}])

    def test_limits(self):
        self.assertEqual(self.raw(("x\n" * 201).encode())[0], 400)
        self.assertEqual(self.raw(b"x" * 40000)[0], 413)
        self.assertEqual(self.raw(b"{", "application/json")[0], 400)
        self.assertEqual(self.raw(b'{"items":[{"title":1}]}', "application/json")[0], 400)
        self.assertEqual(self.raw(b'{"items":[{"title":"a","done":"y"}]}', "application/json")[0], 400)
        self.assertEqual(self.raw(b"\xff\xfe")[0], 400)
        self.assertFalse(os.path.exists(app.grocery_path()))
        self.raw(("y" * 300).encode()); self.assertEqual(len(json.load(open(app.grocery_path()))["items"][0]["text"]), 120)
        app.GROCERY_HITS.clear()
        with mock.patch.object(app, "GROCERY_RATE", 2):
            self.assertEqual(self.raw(b"a")[0], 200); self.assertEqual(self.raw(b"a")[0], 200); self.assertEqual(self.raw(b"a")[0], 429)

    def test_atomic(self):
        self.raw(b"Milk")
        with mock.patch.object(app.os, "replace", side_effect=OSError("boom")):
            try: app.save_json(app.grocery_path(), {"items": []})
            except OSError: pass
        self.assertEqual(json.load(open(app.grocery_path()))["items"], [{"text": "Milk", "done": False}])

    def test_strip(self):
        c = app.grocery_clean
        for bad in ("javascript:alert(1)", "JaVaScRiPt:x", "data:text/html;base64,AAA", "mailto:a@b.c", "vbscript:x", "file:///etc/passwd",
                    "ftp://h/x", "tel:123", "x-foo:bar", "xhttps://evil.example", "weird+s://x", "http://"):
            self.assertEqual(c("Milk " + bad + " now"), "Milk now", bad)
        self.assertEqual(c("a _javascript:x b"), "a _ b"); self.assertEqual(c("1javascript:x"), "1")  # N1: after any non-letter
        for w in ("(https://a.example)", "[https://a.example]", "{javascript:x}", "<https://a.b>", '"javascript:x"', "'javascript:x'", "(javascript:alert(1))"):
            self.assertEqual(c("Eggs " + w + " big"), "Eggs big", w)  # N3
        self.assertEqual(c("a\x00b\x85c\u202ed\ufeff\te\u200bf"), "a b c d e f")
        fam = "\U0001f468\u200d\U0001f469\u200d\U0001f467 snacks \u2764\ufe0f"; self.assertEqual(c(fam), fam)  # N4
        for ok in ("2:30 pickup", "Ben & Jerry's", "Note: buy 2.5 lb", "Eggs (dozen)", "Caf\u00e9 au lait", "e.g. oats", "3:1 ratio",
                   "Size:L", "Time:2:30", "Dr.Pepper", "Mt.Dew", "St.Louis ribs", "co.op milk", "example.com", "192.168.100.19/x", 'say "hi"', "Eggs ()", "Hotel:x"):
            self.assertEqual(c(ok), ok)

    def test_all_stripped(self):  # N6: a push of only links is refused and keeps the list; a truly empty push clears it
        self.raw(b"Milk")
        self.assertEqual(self.raw(b"javascript:x\nhttps://a.b")[0], 400)
        self.assertEqual(self.raw(b'{"items":[{"title":"data:x"}]}', "application/json")[0], 400)
        self.assertEqual(json.load(open(app.grocery_path()))["items"], [{"text": "Milk", "done": False}])
        self.assertEqual(self.raw(b"\n \n"), (200, {"ok": True, "count": 0}))
        self.assertEqual(self.raw(b'{"items":[]}', "application/json"), (200, {"ok": True, "count": 0}))

    def test_save_fails(self):
        with mock.patch.object(app.os, "replace", side_effect=OSError("boom")):
            self.assertEqual(self.raw(b"Milk"), (500, {"error": "save"}))
            self.assertEqual(self.j(self.post("/api/grocery/token", {"token": "Another_Token_0123456789"})), (500, {"error": "save"}))
        self.assertEqual([n for n in os.listdir(app.DATA) if ".tmp" in n and n.startswith("grocery")], [])
        self.assertEqual(self.raw(b"Milk")[0], 200)  # old token still good

    def test_today_bytes(self):
        self.raw("\n".join("\U0001f34e" * 120 for _ in range(60)).encode())
        g = self.today()["grocery"]
        self.assertLessEqual(len(json.dumps(g, separators=(",", ":"), ensure_ascii=False).encode()), app.GROCERY_BYTES)
        self.assertTrue(0 < len(g["items"]) < 60)

    def test_budget_calendar_first(self):  # N7: at the 64 KB cap the list gives way before calendar events
        ev = [{"id": f"e{n}", "title": "x" * 150, "s": "2026-11-04", "e": "2026-11-05", "allDay": True} for n in range(400)]
        g = {"updated": "u", "title": "Groceries", "items": [{"text": "\U0001f34e" * 50, "done": False} for _ in range(20)]}
        with mock.patch.object(app.feeds, "calendar_section", lambda now, local: {"ok": True, "rev": "r", "events": [dict(e) for e in ev]}):
            base = json.loads(app.feeds.today([], grocery=None)); out = json.loads(app.feeds.today([], grocery=g))
        self.assertEqual(len(out["calendar"]["events"]), len(base["calendar"]["events"]))
        self.assertLess(len(out["grocery"]["items"]), 20); self.assertLessEqual(len(json.dumps(out, separators=(",", ":"), ensure_ascii=False).encode()), app.feeds.BUDGET)

    def test_today(self):
        self.assertNotIn("grocery", self.today())
        self.raw("\n".join(f"i{n}" for n in range(80)).encode())
        g = self.today()["grocery"]
        self.assertEqual(sorted(g), ["items", "title", "updated"]); self.assertEqual(len(g["items"]), 60)
        self.assertEqual(g["items"][0], {"text": "i0", "done": False}); self.assertEqual(g["title"], "Groceries")
        self.raw(b'{"items":[{"title":"a","done":true},{"title":"b"}]}', "application/json")
        self.assertEqual([x["text"] for x in self.today()["grocery"]["items"]], ["a", "b"])  # pushed order kept


if __name__ == "__main__": unittest.main()
