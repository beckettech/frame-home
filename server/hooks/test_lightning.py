"""Lightning tests. Recorded GLM files only (testdata/), no network. Parity lines come from lightning-proxy/lib/glm.js evaluate()."""
import datetime, io, json, os, re, sys, unittest
from unittest import mock
import feeds, glm, lightning as L, live

HERE = os.path.dirname(os.path.abspath(__file__))
def raw(n, mode="rb"):
    with open(os.path.join(HERE, "testdata", n), mode) as fh: return fh.read()
SAMPLE, MULTI = raw("glm-sample.nc"), raw("glm-multichunk.h5")
NOW = 1792155300  # 2026-10-16 12:55 UTC, just after the multichunk flashes
HOME = (26.6, -42.0)  # open North Atlantic, inside the fixture storm; the GLM fixtures were moved +40 deg in longitude only (distances and bearings unchanged)


def key(end):
    t = datetime.datetime.fromtimestamp(end, datetime.timezone.utc)
    s = t.strftime("%Y") + f"{t.timetuple().tm_yday:03d}" + t.strftime("%H%M%S") + "0"
    return L.hour_prefix(end) + f"OR_GLM-L2-LCFA_G19_s{s}_e{s}_c{s}.nc"


class S3:
    """Fake bucket: one file every 20 s ending at `newest`; every file body is `body`."""
    def __init__(self, newest, n=200, body=MULTI, down=False):
        self.keys, self.body, self.down, self.urls = [key(newest - 20 * i) for i in range(n)], body, down, []

    def __call__(self, url, timeout=15, cap=0, headers=()):
        self.urls.append(url)
        if self.down: raise feeds.Upstream()
        if "list-type=2" in url:
            p = url.split("prefix=")[1]
            return "".join(f"<Key>{k}</Key>" for k in self.keys if k.startswith(p)).encode()
        return self.body(url) if callable(self.body) else self.body

    lists = property(lambda s: sum("list-type" in u for u in s.urls))
    files = property(lambda s: sum(u.endswith(".nc") for u in s.urls))


class Base(unittest.TestCase):
    def setUp(self):
        L.FILES.clear()
        L.STATE.update(keys=[], err=None, home=None, sampled=0, full=False, storm=False, close=False, last_in=0, last_any=0)
        live.EVENTS = live.Events()
        for p in (mock.patch.object(feeds, "home", return_value=HOME), mock.patch.object(L, "threshold", lambda: 10)):
            p.start(); self.addCleanup(p.stop)

    def run_poll(self, s3, now=NOW, thunder=False):
        with mock.patch.object(feeds, "fetch", s3), mock.patch.object(feeds, "thunder_near", return_value=thunder):
            return L.poll(now)


class Helpers(unittest.TestCase):
    def test_prefix_keys_and_time(self):
        ts = lambda s: datetime.datetime.fromisoformat(s).timestamp()
        self.assertEqual(L.hour_prefix(ts("2026-10-16T12:54:00+00:00")), "GLM-L2-LCFA/2026/289/12/")
        self.assertEqual(L.hour_prefix(ts("2026-10-16T00:05:00+00:00"), 1), "GLM-L2-LCFA/2026/288/23/")
        self.assertEqual(L.hour_prefix(ts("2027-01-01T00:10:00+00:00"), 1), "GLM-L2-LCFA/2026/365/23/")
        self.assertEqual(L.hour_prefix(ts("2028-03-01T00:10:00+00:00"), 1), "GLM-L2-LCFA/2028/060/23/")
        self.assertEqual(L.list_url("P/"), "https://noaa-goes19.s3.amazonaws.com/?list-type=2&prefix=P/")
        self.assertEqual(L.parse_keys("<Key>b/z.nc</Key><Key>a/y.nc</Key><Key>x.txt</Key>"), ["a/y.nc", "b/z.nc"])
        k = "GLM-L2-LCFA/2026/289/12/OR_GLM-L2-LCFA_G19_s20262891254000_e20262891254200_c20262891254218.nc"
        self.assertEqual(L.iso(L.key_end(k)), "2026-10-16T12:54:20.000Z"); self.assertIsNone(L.key_end("junk"))
        self.assertLess(abs(L.hav(0, 0, 0, 1) - 69.09), 0.2)
        dx, dy = L.offset((40.0, -75.0), 40.0 + 1 / 69.093, -75.0); self.assertLess(abs(dy - 1), 1e-3)
        self.assertEqual([L.compass(*v) for v in ((0, 1), (1, 1), (1, 0), (0, -1), (-1, -1), (-1, 0.1))], ["N", "NE", "E", "S", "SW", "W"])
        self.assertEqual((L.r1(-3.45), L.r1(2.0), L.r1(0.05)), (-3.4, 2, 0.1))

    def test_hdf5_reader_fixtures(self):
        f = glm.flashes(SAMPLE)
        self.assertEqual(len(f), 201); self.assertEqual(tuple(round(x, 3) for x in f[0]), (6.381, -36.627, 1792155239.327))
        self.assertEqual(len(glm.flashes(MULTI)), 5000)          # chunked + deflate + shuffle
        self.assertEqual(len(glm.flashes(raw("glm-manylinks.h5"))), 2)  # dense (fractal heap) root links
        for bad in (b"", b"x" * 100, SAMPLE[:5000]): self.assertRaises(Exception, glm.flashes, bad)


class Hostile(unittest.TestCase):  # Tester round 2: crafted from the multichunk fixture, as /tmp/qa-fh2/glm/craft.py
    def msgs(self, d, name):
        import struct
        f = glm.H5(d); a = f.links[name]; fl = d[a + 5]; p = a + 6 + (16 if fl & 0x20 else 0) + (4 if fl & 0x10 else 0)
        w = 1 << (fl & 3); e = p + f.n(p, w) + w; p += w; locs = {}
        while p + 4 <= e:
            t, ml = d[p], struct.unpack_from("<H", d, p + 1)[0]; p += 4 + (2 if fl & 4 else 0); locs.setdefault(t, (p, ml)); p += ml
        return f, a, fl, locs

    def bad(self, d, why):
        with self.assertRaisesRegex(ValueError, why): glm.flashes(bytes(d))

    def test_huge_count_rejected(self):
        import struct
        _, _, _, locs = self.msgs(MULTI, "flash_lat"); ds = locs[1][0]
        for n in (glm.MAX_N + 1, 200_000_000, 1 << 40):
            d = bytearray(MULTI); struct.pack_into("<Q", d, ds + (8 if d[ds] == 1 else 4), n); self.bad(d, "count")

    def test_ochk_self_loop_rejected(self):
        import struct
        _, _, fl, locs = self.msgs(MULTI, "flash_lat"); end = len(MULTI); h = 4 + (2 if fl & 4 else 0)
        blk = bytearray(b"OCHK" + bytes([0x10]) + struct.pack("<H", 16) + b"\0" * (h - 3) + struct.pack("<QQ", end, 4 + h + 16 + 4) + b"\0" * 4)
        t = next(t for t, (_, ml) in locs.items() if t not in (1, 3, 8, 0x0B) and ml >= 16); s0 = locs[t][0]
        d = bytearray(MULTI) + blk; d[s0 - h] = 0x10; struct.pack_into("<QQ", d, s0, end, len(blk)); self.bad(d, "ochk")

    def test_zlib_bomb_capped(self):
        import struct, zlib
        f, a, _, _ = self.msgs(MULTI, "flash_lat"); tree = struct.unpack_from("<QI", dict(f._ohdr(a)[::-1])[8], 3)[0]
        _, _, _, addr = next(f._chunks(tree)); bomb = zlib.compress(bytes(64 << 20), 9); d = bytearray(MULTI) + bomb; q = tree + 24
        while struct.unpack_from("<Q", d, q + 24)[0] != addr: q += 32
        struct.pack_into("<I", d, q, len(bomb)); struct.pack_into("<Q", d, q + 24, len(MULTI)); self.bad(d, "inflate")

    def test_parse_deadline(self):
        with mock.patch.object(glm, "PARSE_S", -1): self.bad(MULTI, "loop")  # every walk checks the deadline
        self.assertTrue(glm.flashes(MULTI))

    def test_chunk_entries_share_one_inflate_budget(self):  # round 3: 65k entries -> one bomb, each under the per-chunk cap
        import struct, zlib
        _, _, _, locs = self.msgs(MULTI, "flash_lat"); chunk = 200_000; bomb = zlib.compress(bytes(chunk * 4), 9)
        d = bytearray(MULTI); ba = len(d); d += bomb; tree = len(d)
        d += b"TREE\x01\x00" + struct.pack("<H", 200) + b"\xff" * 16 + struct.pack("<IIQQQ", len(bomb), 0, 0, 0, ba) * 200 + struct.pack("<QQ", 1 << 30, 0)
        struct.pack_into("<QI", d, locs[8][0] + 3, tree, chunk); self.bad(d, "inflate")
        with mock.patch.object(glm, "PARSE_S", -1), mock.patch.object(glm.H5, "visit", lambda *a: None):  # only the chunk loop checks it now
            self.assertRaisesRegex(ValueError, "deadline", glm.flashes, MULTI)

    def test_ochk_cap_is_64(self):  # round 3: `> 64` let a 65th continuation block through
        import struct
        _, _, fl, locs = self.msgs(MULTI, "flash_lat"); h = 4 + (2 if fl & 4 else 0); blen = 4 + h + 16 + 4
        s0 = locs[next(t for t, (_, ml) in locs.items() if t not in (1, 3, 8, 0x0B) and ml >= 16)][0]
        def chain(n):
            d = bytearray(MULTI); base = len(d)
            for i in range(n):
                nxt = struct.pack("<QQ", base + (i + 1) * blen, blen) if i < n - 1 else b"\0" * 16
                d += b"OCHK" + bytes([0x10 if i < n - 1 else 0]) + struct.pack("<H", 16) + b"\0" * (h - 3) + nxt + b"\0" * 4
            d[s0 - h] = 0x10; struct.pack_into("<QQ", d, s0, base, blen); return bytes(d)
        self.assertEqual(len(glm.flashes(chain(64))), 5000); self.bad(chain(65), "ochk")


class Parity(unittest.TestCase):
    def test_matches_glm_js_byte_for_byte(self):
        lines = raw("glm-parity.jsonl", "r").splitlines()
        f, end = glm.flashes(SAMPLE), 1792155260
        homes = [((f[0][0] + 0.05, f[0][1]), 10), ((f[0][0] + 0.05, f[0][1]), 2), ((f[0][0] - 0.2, f[0][1] + 0.1), 10), ((-80, 140), 10)]
        for (h, thr), want in zip(homes, lines):
            got = json.dumps(L.evaluate([L.reduce(f, h)], end + 30, thr, end), separators=(",", ":"))
            self.assertEqual(got, want)
        got = json.dumps(L.evaluate([L.reduce(glm.flashes(MULTI), HOME)], NOW, 10, NOW - 20), separators=(",", ":"))
        self.assertEqual(got, lines[4]); body = json.loads(got)
        self.assertEqual(len(body["strikes"]), 150); self.assertLess(len(got), 8192)  # cap and the 8 KB budget

    def test_reduce_keeps_no_coordinates(self):
        r = L.reduce(glm.flashes(MULTI), HOME)
        self.assertTrue(all(p[0] <= L.KEEP_MI for p in r["pts"])); self.assertEqual(len(r["best"]), 4)
        body = L.evaluate([r], NOW, 10)
        walk = lambda v: [k for k in v] + sum((walk(x) for x in v.values() if isinstance(x, dict)), []) if isinstance(v, dict) else []
        self.assertFalse({"lat", "lon", "lng"} & set(walk(body)))
        self.assertTrue(all(list(s) == ["dx", "dy", "ageMin"] for s in body["strikes"]))
        self.assertNotIn("26.6", json.dumps(body)); self.assertNotIn("-42", json.dumps(body))


class Poll(Base):
    def test_gate_off_samples_one_file_per_10_min(self):
        s3 = S3(NOW - 30)
        with mock.patch.object(feeds, "home", return_value=(-80.0, 140.0)):  # no flash near: the gate stays off
            self.assertIsNone(self.run_poll(s3)); self.assertEqual((s3.lists, s3.files), (1, 1))
            self.run_poll(s3, NOW + 599); self.assertEqual(len(s3.urls), 2)  # inside 10 min: nothing fetched
            s3.keys.insert(0, key(NOW + 570)); self.run_poll(s3, NOW + 600); self.assertEqual((s3.lists, s3.files), (2, 2))
            self.assertEqual(L.serve(NOW + 600)[1]["strikes"], [])

    def test_gate_on_budget_and_cache(self):
        s3 = S3(NOW - 30)
        self.run_poll(s3, thunder=True)
        self.assertEqual((s3.files, len(L.STATE["keys"])), (92, 92)); self.assertLessEqual(s3.lists, 2)
        s3.keys = [key(NOW + 30), key(NOW + 10)] + s3.keys; s3.urls.clear()
        self.run_poll(s3, NOW + 60, thunder=True); self.assertEqual(s3.files, 2)  # only the new files
        for i in range(10): s3.keys.insert(0, key(NOW + 50 + 20 * i))
        self.run_poll(s3, NOW + 300, thunder=True); self.assertLessEqual(len(L.FILES), L.CACHE_MAX)

    def test_flash_nearby_turns_the_gate_on(self):
        s3 = S3(NOW - 30); self.run_poll(s3)  # gate off, the sample has flashes in radius
        s3.urls.clear(); self.run_poll(s3, NOW + 60); self.assertEqual(s3.files, 91)

    def test_serve_states(self):
        self.assertEqual(L.serve(NOW), (503, {"alert": False, "error": "not_configured"}))
        with mock.patch.object(feeds, "home", return_value=None), mock.patch.object(feeds, "fetch") as f:  # no location: nothing fetched
            self.assertIsNone(L.poll(NOW)); f.assert_not_called()
        self.assertEqual(L.serve(NOW), (503, {"alert": False, "error": "no_location", "msg": "Set your location in Setup"}))
        with self.assertRaises(feeds.Upstream): self.run_poll(S3(NOW, down=True))
        self.assertEqual(L.serve(NOW), (502, {"alert": False, "error": "upstream"}))
        with self.assertRaises(feeds.Upstream) as e: self.run_poll(S3(NOW - 21 * 60))
        self.assertEqual(e.exception.code, "stale")
        self.run_poll(S3(NOW - 30), thunder=True)
        code, body = L.serve(NOW + 5)
        self.assertEqual((code, body["alert"], body["windowMin"], body["radius"], body["asOf"]), (200, True, 30, 40, L.iso(NOW - 30)))
        self.assertEqual(body["ageSeconds"], L.serve(NOW + 65)[1]["ageSeconds"] - 60)  # ages tick per request
        self.assertEqual(L.serve(NOW - 30 + 20 * 60 + 1), (502, {"alert": False, "error": "stale"}))  # max-age
        with self.assertRaises(feeds.Upstream): self.run_poll(S3(NOW, down=True), NOW + 60, thunder=True)
        self.assertEqual(L.serve(NOW + 60)[0], 200)  # one failed poll keeps serving the last good files

    def test_corrupt_file_is_skipped(self):
        s3 = S3(NOW - 30, body=lambda u: b"junk" if "123" in u else MULTI)
        self.run_poll(s3, thunder=True)
        self.assertTrue(0 < len(L.STATE["keys"]) <= 92); self.assertEqual(L.serve(NOW)[0], 200)
        with self.assertRaises(feeds.Upstream): L.FILES.clear(); self.run_poll(S3(NOW - 30, body=b"junk"), thunder=True)

    def test_home_change_drops_cache(self):
        self.run_poll(S3(NOW - 30), thunder=True)
        with mock.patch.object(feeds, "home", return_value=(10.0, 60.0)):
            s3 = S3(NOW - 30); self.run_poll(s3, NOW + 60, thunder=True)
        self.assertEqual(s3.files, 92); self.assertFalse(L.serve(NOW + 60)[1]["alert"])

    def test_log_has_no_url_or_coordinates(self):
        err = io.StringIO(); feeds.JOBS["lightning"] = (L.poll, 60, 5)
        try:
            with mock.patch.object(sys, "stderr", err), mock.patch.object(feeds, "fetch", S3(NOW, down=True)), \
                 mock.patch.object(feeds, "thunder_near", return_value=True), mock.patch.object(feeds, "cache_put"):
                feeds.run_job("lightning")
        finally: feeds.JOBS.pop("lightning")
        self.assertRegex(err.getvalue(), r"poll lightning: upstream\n$")
        for s in ("http", "amazonaws", "26.6", "GLM"): self.assertNotIn(s, err.getvalue())


def f(d, t, dx=0.0, dy=None):  # one synthetic reduced file with a single flash d miles north (or at dx, dy)
    p = (d, dx, d if dy is None else dy, t); return {"best": p, "pts": [p] if d <= L.KEEP_MI else []}


class Storm(Base):
    def step(self, files, now):
        L.STATE["last_in"] = max([L.STATE["last_in"]] + [p[3] for x in files for p in x["pts"] if p[0] <= 10])
        L.storm_events(L.evaluate(files, now, 10), files, now)
        return [(e["kind"], e["title"], e["chime"], e["quiet"]) for e in live.EVENTS.wait(0, 0)["events"]]

    def test_near_once_close_once_then_clear(self):
        t = NOW
        self.assertEqual(self.step([f(20, t)], t), [])  # outside 10 mi
        ev = self.step([f(8, t, -5.7, -5.7)], t + 60)
        self.assertEqual(ev, [("near", "Lightning 8 mi SW", "lightning", "none")])
        self.assertEqual(len(self.step([f(6, t + 120)], t + 120)), 1)  # same storm: no new event
        ev = self.step([f(2.5, t + 180)], t + 180)
        self.assertEqual(ev[-1], ("near", "Lightning 3 mi N", "lightning", "lightning"))  # <= 3 mi: loud in quiet hours
        self.assertEqual(len(self.step([f(1, t + 240)], t + 240)), 2)  # close only once
        self.assertEqual(len(self.step([f(30, t + 240 + 1799)], t + 240 + 1799)), 2)
        ev = self.step([f(30, t + 240 + 1800)], t + 240 + 1800)
        self.assertEqual(ev[-1], ("clear", "Lightning all clear", "none", "none"))
        self.assertEqual(len(self.step([f(30, t + 4000)], t + 4000)), 3)  # clear once
        ev = self.step([f(0.4, t + 4100)], t + 4100)  # a new storm starts close: one loud near, no second
        self.assertEqual(ev[-1], ("near", "Lightning <1 mi N", "lightning", "lightning"))
        self.assertEqual(len(self.step([f(0.2, t + 4160)], t + 4160)), 4)


class Route(unittest.TestCase):
    def test_route_shape(self):
        import app
        self.assertEqual(feeds.JOBS["lightning"][0], L.poll)
        with mock.patch.object(app, "settings", return_value={"alerts": {"lightningMi": 7}}): self.assertEqual(L.threshold(), 7)
        with mock.patch.object(app, "settings", return_value={}): self.assertEqual(L.threshold(), 10)


if __name__ == "__main__": unittest.main()
