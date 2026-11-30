"""ics.py: a port of frame-dashboard-v5 src/lib/ics.js. Parity with JS output recorded in testdata/ics-parity.jsonl
(TZ=America/New_York node, expand 2026-01-01..2028-01-01 of sample.ics and edge.ics), plus ics.test.mjs's assertions.
Run: python3 -B test_ics.py"""
import datetime, json, os, time, unittest
from unittest import mock
import ics

TD = os.path.join(os.path.dirname(os.path.abspath(__file__)), "testdata")
def text(n):
    with open(os.path.join(TD, n), newline="") as f: return f.read()


UTC, ET = datetime.timezone.utc, ics.zone("America/New_York")
U = lambda *a: int(datetime.datetime(*a, tzinfo=UTC).timestamp()) * 1000
L = lambda *a: int(datetime.datetime(*a, tzinfo=ET).timestamp()) * 1000
iso = lambda ms: datetime.datetime.fromtimestamp(ms / 1000, UTC).strftime("%Y-%m-%dT%H:%M")
WIDE = (U(2026, 1, 1), U(2028, 1, 1))
P = ics.parse(text("sample.ics"))
rng = lambda a, b, title=None: [e for e in ics.expand(P, a, b) if not title or e["title"] == title]


class Parity(unittest.TestCase):
    def test_same_instances_as_ics_js(self):
        with open(os.path.join(TD, "ics-parity.jsonl")) as f: rows = [json.loads(l) for l in f]
        for name, js in zip(("sample.ics", "edge.ics"), rows):
            py = [[e["uid"], e["title"], e["start"], e["end"], e["allDay"]] for e in ics.expand(ics.parse(text(name)), *WIDE)]
            self.assertEqual(py, js, name)
        self.assertEqual(len(rows[1]), 168)


class Rules(unittest.TestCase):  # ics.test.mjs, line by line
    def test_name_unescape_tzid(self):
        self.assertEqual(P["name"], "Test Cal")
        e = rng(U(2026, 10, 15), U(2026, 10, 16), "Appointment, checkup"); self.assertEqual(len(e), 1)
        self.assertEqual((e[0]["start"], e[0]["end"], e[0]["location"]), (U(2026, 10, 15, 18), U(2026, 10, 15, 19), "123 Main St; Suite 4"))
        self.assertEqual(rng(U(2026, 10, 15, 19, 30), U(2026, 10, 15, 20), "Appointment, checkup"), [])

    def test_all_day(self):
        e = rng(*WIDE, "Trash day"); self.assertEqual(len(e), 1)
        self.assertEqual((e[0]["allDay"], e[0]["start"], e[0]["end"]), (True, L(2026, 10, 16), L(2026, 10, 17)))
        e = rng(L(2026, 12, 3), L(2026, 12, 4), "Vacation"); self.assertEqual(e[0]["end"], L(2026, 12, 8))
        self.assertEqual(rng(L(2026, 12, 8), L(2026, 12, 9), "Vacation"), [])  # end exclusive

    def test_recurrence(self):
        self.assertEqual([e["start"] for e in rng(*WIDE, "Standup")], [U(2026, 10, d, 13, 30) for d in (12, 13, 15, 16)])
        e = rng(*WIDE, "Pilates")
        self.assertEqual([iso(x["start"])[:10] for x in e], ["2026-10-01", "2026-10-03", "2026-10-15", "2026-10-17", "2026-10-29", "2026-10-31"])
        self.assertTrue(all(x["end"] - x["start"] == 3600000 for x in e))
        e = rng(U(2026, 9, 1), U(2027, 1, 1), "Book club")
        self.assertEqual([iso(x["start"])[:10] for x in e], ["2026-09-08", "2026-10-13", "2026-11-10", "2026-12-08"])
        self.assertEqual(e[0]["end"] - e[0]["start"], 90 * 60000)
        self.assertEqual([x["start"] for x in rng(L(2026, 10, 1), L(2026, 12, 1), "Payday")], [L(2026, 10, 30), L(2026, 11, 27)])
        self.assertEqual([x["start"] for x in rng(L(2026, 3, 1), L(2026, 4, 1), "Sam's birthday")], [L(2026, 3, 12)])
        self.assertEqual(len(rng(L(2026, 1, 1), L(2029, 1, 1), "Sam's birthday")), 3)
        rent = [datetime.datetime.fromtimestamp(x["start"] / 1000, ET) for x in rng(L(2026, 9, 1), L(2027, 1, 1), "Pay rent")]
        self.assertEqual(["%d/%d" % (t.day, t.month) for t in rent], ["31/10", "31/12"])

    def test_override_cancel_dst_vtimezone_folding(self):
        e = [x for x in ics.expand(P, U(2026, 10, 1), U(2026, 11, 3)) if x["uid"] == "ovr@t"]
        self.assertEqual([x["title"] + "@" + iso(x["start"])[:13] for x in e],
                         ["Gym@2026-10-05T11", "Gym (moved)@2026-10-12T16", "Gym@2026-10-26T11", "Gym@2026-11-02T12"])
        self.assertEqual([iso(x["start"]) for x in rng(*WIDE, "Weekly dinner (DST crossing)")], ["2026-10-29T23:00", "2026-11-06T00:00", "2026-11-13T00:00"])
        self.assertEqual(rng(*WIDE, "Custom zone summer")[0]["start"], U(2026, 7, 15, 16))
        self.assertEqual(rng(*WIDE, "Custom zone winter")[0]["start"], U(2026, 12, 15, 17))
        e = rng(*WIDE, "A very long title that is folded across multiple lines"); self.assertEqual(len(e), 1)
        self.assertEqual(e[0]["end"] - e[0]["start"], 90 * 60000)

    def test_date_parser_and_json_round_trip(self):
        self.assertTrue(ics.parse_date("20261015", {})["allDay"]); self.assertTrue(ics.parse_date("20261015T140000Z", {})["utc"])
        self.assertIsNone(ics.parse_date("garbage", {}))
        self.assertEqual(len(ics.expand(json.loads(json.dumps(P)), *WIDE)), len(ics.expand(P, *WIDE)))

    def test_garbage_and_caps(self):
        self.assertEqual(ics.expand(ics.parse("not a calendar\n:::\nBEGIN:VEVENT\nSUMMARY:x\nEND:VEVENT"), *WIDE), [])
        p = ics.parse("BEGIN:VEVENT\nUID:a\nDTSTART:20260101T000000Z\nDESCRIPTION:" + "x" * 5000 + "\nRRULE:FREQ=DAILY\nEND:VEVENT")
        self.assertEqual(len(p["events"][0]["description"]), 600)
        self.assertEqual(len(ics.expand(p, U(2026, 1, 1), U(2027, 1, 1))), 365)  # unbounded rule stops at the window


def cal(evs):  # [(DTSTART, RRULE or "", SUMMARY)]
    return ics.parse("BEGIN:VCALENDAR\n" + "".join("BEGIN:VEVENT\nUID:u%d\nDTSTART:%s\n%sSUMMARY:%s\nEND:VEVENT\n" % (i, s, "RRULE:%s\n" % r if r else "", t)
                                                for i, (s, r, t) in enumerate(evs)) + "END:VCALENDAR\n")
REAL = [("20200907T180000", "FREQ=WEEKLY;BYDAY=MO", "Soccer"), ("19900312", "FREQ=YEARLY", "Birthday"), ("20261016T120000", "", "One-off")]
titles = lambda p, a=L(2026, 1, 1), b=L(2027, 1, 1): {e["title"] for e in ics.expand(p, a, b)}


class Budget(unittest.TestCase):  # round 4: work is charged per candidate day, per event; COUNT always jumps ahead
    def test_never_matching_count_rules_cost_nothing_and_drop_nothing(self):  # loss3.ics
        never = [("18800101T090000", "FREQ=DAILY;BYMONTH=2;BYMONTHDAY=30;COUNT=5", "Never")] * 3
        for evs in (never + REAL, REAL + never):
            t0 = time.process_time(); self.assertEqual(titles(cal(evs)), {"Soccer", "Birthday", "One-off"}); self.assertLess(time.process_time() - t0, 0.5)

    def test_30_long_standups_keep_everything(self):  # standups30.ics: the shared cap used to drop standups 27-29 and Soccer
        ups = [("20120102T0%d0000" % (i % 10), "FREQ=DAILY;BYDAY=MO,TU,WE,TH,FR;COUNT=99999", "Standup%d" % i) for i in range(30)]
        for evs in (ups + REAL, REAL + ups):
            got = ics.expand(cal(evs), L(2026, 10, 1), L(2026, 11, 1))
            self.assertEqual(len(got), 30 * 22 + 4 + 1)  # 22 weekdays, 4 Mondays, the one-off

    def test_hostile_yearly_rules_are_time_bounded_and_kept(self):  # yearlybyday.ics took 143 s
        evs = [("11000101T090000", "FREQ=YEARLY;BYMONTH=1,2,3,4,5,6,7,8,9,10,11,12;BYDAY=MO,TU,WE,TH,FR,SA,SU;COUNT=999999999", "Y%d" % i) for i in range(300)]
        t0 = time.process_time(); got = ics.expand(cal(evs + REAL), L(2026, 10, 1), L(2026, 11, 1))
        self.assertLess(time.process_time() - t0, 4); self.assertEqual(len(got), 300 * 31 + 4 + 1)

    def test_one_runaway_rule_drops_only_itself(self):
        with mock.patch.object(ics, "EVENT_WORK", 20000):  # DAILY+BYDAY from 1800 needs more than that, Soccer much less
            self.assertEqual(titles(cal([("18000101T090000", "FREQ=DAILY;BYDAY=MO;COUNT=99999", "Big")] + REAL)), {"Soccer", "Birthday", "One-off"})

    def test_count_jump_matches_the_walk(self):  # the count of skipped instances (D) vs walking from DTSTART
        a, b = L(2026, 10, 1), L(2027, 1, 1)
        for rule in ("FREQ=DAILY", "FREQ=DAILY;INTERVAL=3", "FREQ=DAILY;BYDAY=MO,WE;BYMONTH=10,11", "FREQ=WEEKLY;INTERVAL=2;BYDAY=TU,TH;WKST=SU",
                     "FREQ=WEEKLY;BYDAY=FR;BYMONTH=1,10,12", "FREQ=MONTHLY;BYDAY=-1FR", "FREQ=MONTHLY;INTERVAL=2;BYMONTHDAY=31,-2",
                     "FREQ=YEARLY;BYMONTH=10,12;BYDAY=MO", "FREQ=YEARLY;INTERVAL=3;BYMONTH=2;BYMONTHDAY=29"):
            with mock.patch.object(ics, "EVENT_WORK", 10 ** 9):
                walk = [e["start"] for e in ics.expand(cal([("19900215T090000", rule, "T")]), L(1990, 1, 1), b)]
            before, inside = [s for s in walk if s < a], [s for s in walk if s >= a]
            for extra in (0, 1, 3):
                got = [e["start"] for e in ics.expand(cal([("19900215T090000", rule + ";COUNT=%d" % (len(before) + extra), "T")]), a, b)]
                self.assertEqual(got, inside[:extra], (rule, extra))


class Round5(unittest.TestCase):  # B1: repeated BY values; B2: the backstop drops the most expensive, not the last
    def test_by_lists_are_deduped_and_clamped(self):
        r = ics.parse_rule("FREQ=YEARLY;BYMONTH=1,1,99,0,2;BYMONTHDAY=31,31,-1,99,-99,0;BYDAY=MO,MO,1MO,1MO,99TU,-99WE")
        self.assertEqual((r["bymonth"], r["bymonthday"]), ([1, 2], [31, -1, 32, -32, 0]))
        self.assertEqual(r["byday"], [{"n": 0, "d": 1}, {"n": 1, "d": 1}, {"n": 53, "d": 2}, {"n": -53, "d": 3}])
        self.assertEqual(ics.parse_rule("FREQ=MONTHLY;BYMONTH=13")["bymonth"], [0])  # only invalid months: never matches
        self.assertEqual(titles(cal([("20250101T090000", "FREQ=YEARLY;BYMONTH=13,0", "Never")] + REAL)), {"Soccer", "Birthday", "One-off"})

    def test_repeated_by_values_give_no_duplicates_and_stay_fast(self):  # ydd x5 gave 400 instead of 112; x50 took 9 s
        bm, md, bd = ",".join(map(str, range(1, 13))), ",".join(map(str, range(1, 32))), "MO,TU,WE,TH,FR,SA,SU"
        ydd = lambda k: cal([("19000101T090000Z", "FREQ=YEARLY;BYMONTH=%s;BYMONTHDAY=%s;BYDAY=%s" % (",".join([bm] * k), ",".join([md] * k), ",".join([bd] * k)), "H")])
        one = ics.expand(ydd(1), L(2026, 10, 1), L(2026, 11, 1)); self.assertEqual(len(one), 31)
        self.assertEqual(ics.expand(ydd(5), L(2026, 10, 1), L(2026, 11, 1)), one)
        t0 = time.process_time(); self.assertEqual(ics.expand(ydd(200), L(2026, 10, 1), L(2026, 11, 1)), one); self.assertLess(time.process_time() - t0, 0.5)
        # 30 and -1 are the same day in a 30-day month; DAILY now honours negative BYMONTHDAY too
        for f in ("MONTHLY", "DAILY"):
            got = ics.expand(cal([("20260101T090000", "FREQ=%s;BYMONTHDAY=30,-1" % f, "E")]), L(2026, 11, 1), L(2026, 12, 1))
            self.assertEqual([iso(e["start"])[:10] for e in got], ["2026-11-30"], f)

    def test_hostile_rules_first_keep_every_real_event(self):  # 70 full-list MONTHLY rules or 1500 runaways before real ones
        md, bd = ",".join(map(str, list(range(1, 32)) + list(range(-31, 0)))), ",".join("%s%s" % (n, d) for n in ("", 1, 2, 3, 4, 5, -1, -2, -3, -4, -5) for d in "MO,TU,WE,TH,FR,SA,SU".split(","))
        want = len(ics.expand(cal(REAL), L(2026, 10, 1), L(2026, 11, 1)))
        for evs in ([("00010101T090000Z", "FREQ=MONTHLY;INTERVAL=%d;BYMONTHDAY=%s;BYDAY=%s;COUNT=999999999" % (997 + i, md, bd), "M") for i in range(70)],
                    [("00010101T090000Z", "FREQ=DAILY;INTERVAL=1000;COUNT=999999999;BYDAY=MO", "R")] * 1500):
            t0 = time.process_time(); got = ics.expand(cal(evs + REAL), L(2026, 10, 1), L(2026, 11, 1))
            self.assertLess(time.process_time() - t0, 6)
            self.assertEqual(len([e for e in got if e["title"] not in ("M", "R")]), want)


class Round6(unittest.TestCase):  # ended COUNT series, VTIMEZONE observances, EXDATE lists, year 1 TZID, YEARLY BYDAY ordinals
    def test_ended_series_and_cheap_floods_keep_standups(self):  # 150 ended COUNT=10 series (2012-2020) dropped all 30 standups
        ups = [("20120102T0%d0000" % (i % 10), "FREQ=DAILY;BYDAY=MO,TU,WE,TH,FR;COUNT=99999", "Standup%d" % i) for i in range(30)]
        ended = [("%d%02d%02dT0%d0000" % (2012 + i % 9, 1 + i % 12, 1 + i % 28, i % 10), "FREQ=DAILY;BYDAY=MO,TU,WE,TH,FR;COUNT=10", "E") for i in range(300)]
        flood = [("20100101", "FREQ=YEARLY;COUNT=1", "J")] * 6000
        for evs in (ended + ups + REAL, flood + ups + REAL):
            t0 = time.process_time(); got = ics.expand(cal(evs), L(2026, 10, 1), L(2026, 11, 1))
            self.assertLess(time.process_time() - t0, 3)
            self.assertEqual(len([e for e in got if e["title"] not in ("E", "J")]), 30 * 22 + 4 + 1)

    def test_many_vtimezone_observances_are_cheap(self):  # 1000 observances x 100 daily events took 36.6 s
        obs = "".join("BEGIN:%s\nTZOFFSETTO:-0%d00\nDTSTART:%04d0101T020000\nRRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU\nEND:%s\n" % (k, 4 + i % 2, 1601 + i % 400, k)
                      for i, k in ((i, "DAYLIGHT" if i % 2 else "STANDARD") for i in range(1000)))
        evs = "".join("BEGIN:VEVENT\nUID:v%d\nDTSTART;TZID=Fake/Zone:20260101T09%02d00\nRRULE:FREQ=DAILY\nSUMMARY:v\nEND:VEVENT\n" % (j, j) for j in range(30))
        p = ics.parse("BEGIN:VCALENDAR\nBEGIN:VTIMEZONE\nTZID:Fake/Zone\n" + obs + "END:VTIMEZONE\n" + evs + "END:VCALENDAR\n")
        self.assertEqual(len(p["tz"]["Fake/Zone"]), 100)
        t0 = time.process_time(); got = ics.expand(p, U(2026, 10, 1), U(2026, 11, 1))
        self.assertLess(time.process_time() - t0, 0.5); self.assertEqual(len(got), 30 * 31)

    def test_huge_exdate_list_is_charged_not_redone(self):  # 480k EXDATEs were converted again in every retry round
        vals = ",".join("2027%02d%02dT%02d%02d00" % (1 + i // 20000 % 12, 1 + i // 800 % 28, i // 60 % 24, i % 60) for i in range(200000))
        p = ics.parse("BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:x\nDTSTART;TZID=America/New_York:00010101T090000\nSUMMARY:X\n"
                      "RRULE:FREQ=DAILY;INTERVAL=1000;COUNT=999999999;BYDAY=MO\nEXDATE;TZID=America/New_York:" + vals + "\nEND:VEVENT\nEND:VCALENDAR\n")
        t0 = time.process_time(); ics.expand(p, L(2026, 10, 1), L(2026, 12, 15)); self.assertLess(time.process_time() - t0, 0.3)

    def test_tzid_from_year_one(self):  # offset lookups overflowed before 1900, so the whole event was dropped
        for z in ("America/New_York", "Asia/Tokyo"):
            p = ics.parse("BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:a\nDTSTART;TZID=%s:00010101T023000\nRRULE:FREQ=DAILY\nSUMMARY:a\nEND:VEVENT\nEND:VCALENDAR\n" % z)
            got = ics.expand(p, L(2026, 10, 1), L(2026, 12, 15)); self.assertEqual(len(got), 75, z)
            self.assertEqual(datetime.datetime.fromtimestamp(got[0]["start"] / 1000, ics.zone(z)).strftime("%H:%M"), "02:30")

    def test_yearly_byday_ordinals_count_in_the_year(self):  # 20MO is the year's 20th Monday (dateutil agrees)
        got = ics.expand(cal([("20250101T090000", "FREQ=YEARLY;BYDAY=20MO,-1FR", "Y")]), L(2025, 1, 1), L(2027, 1, 1))
        self.assertEqual([iso(e["start"])[:10] for e in got], ["2025-01-01", "2025-05-19", "2025-12-26", "2026-05-18", "2026-12-25"])


class Round7(unittest.TestCase):  # H1 VTIMEZONE year tables: per call, capped, charged; H3 observance UNTIL; L1 spring-forward gap
    def test_vtimezone_years_are_charged_and_not_kept(self):  # 64 zones x 90k (zone, year) singles: 38 s and 2.4 GB held
        z = "".join("BEGIN:VTIMEZONE\nTZID:Z%d\n" % k + "".join("BEGIN:STANDARD\nTZOFFSETTO:+%02d00\nDTSTART:%d0101T000000\nRRULE:FREQ=YEARLY;BYMONTH=%d;BYDAY=%dSU\nEND:STANDARD\n"
                    % (j % 12, 1900 + j, j % 12 + 1, j % 4 + 1) for j in range(100)) + "END:VTIMEZONE\n" for k in range(8))
        evs = "".join("BEGIN:VEVENT\nUID:h%d\nDTSTART;TZID=Z%d:%04d0101T000000\nEND:VEVENT\n" % (i, i % 8, 1 + i // 8) for i in range(12000))
        real = "".join("BEGIN:VEVENT\nUID:r%d\nDTSTART;TZID=Z%d:20261015T090000\nRRULE:FREQ=DAILY;COUNT=3\nSUMMARY:Real\nEND:VEVENT\n" % (k, k) for k in range(8))
        for body in (evs + real, real + evs):
            p = ics.parse("BEGIN:VCALENDAR\n" + z + body + "END:VCALENDAR\n")
            t0 = time.process_time(); got = ics.expand(p, U(2026, 10, 1), U(2026, 11, 1))
            self.assertLess(time.process_time() - t0, 2); self.assertEqual(len(got), 24)
        self.assertFalse(hasattr(ics, "_vtz"))  # nothing outlives the call

    def test_vtimezone_rrule_observances_stop_at_until(self):  # tzurl style NY: the 1967-2006 last-Sunday-of-October rule
        o = lambda k, dt, to, r: "BEGIN:%s\nTZOFFSETTO:%s\nDTSTART:%s\nRRULE:FREQ=YEARLY;%s\nEND:%s\n" % (k, to, dt, r, k)
        p = ics.parse("BEGIN:VCALENDAR\nBEGIN:VTIMEZONE\nTZID:NYish\n" + o("STANDARD", "19671029T020000", "-0500", "UNTIL=20061029T060000Z;BYMONTH=10;BYDAY=-1SU")
                      + o("DAYLIGHT", "19870405T020000", "-0400", "UNTIL=20060402T070000Z;BYMONTH=4;BYDAY=1SU") + o("DAYLIGHT", "20070311T020000", "-0400", "BYMONTH=3;BYDAY=2SU")
                      + o("STANDARD", "20071104T020000", "-0500", "BYMONTH=11;BYDAY=1SU") + "END:VTIMEZONE\nEND:VCALENDAR\n")
        for d in ((2026, 10, 30), (2026, 3, 1), (2026, 6, 1), (2026, 11, 20), (2005, 3, 20), (2005, 4, 10), (2005, 10, 20), (2005, 11, 1)):
            w = {"y": d[0], "m": d[1], "d": d[2], "h": 12, "i": 0, "s": 0}
            self.assertEqual(ics.wall_to_ms(w, "NYish", p["tz"]), L(*d, 12), d)

    def test_spring_forward_gap_moves_forward(self):  # RFC 5545: a nonexistent 02:30 is 03:30 (it was 01:30)
        w = lambda *d: {"y": d[0], "m": d[1], "d": d[2], "h": d[3], "i": d[4], "s": 0}
        self.assertEqual(ics.wall_to_ms(w(2026, 3, 8, 2, 30), "America/New_York"), U(2026, 3, 8, 7, 30))
        self.assertEqual(ics.wall_to_ms(w(2026, 3, 29, 2, 30), "Europe/Berlin"), U(2026, 3, 29, 1, 30))
        self.assertEqual(ics.wall_to_ms(w(2026, 11, 1, 1, 30), "America/New_York"), U(2026, 11, 1, 5, 30))  # the repeated hour: first one
        self.assertEqual(ics.wall_to_ms(w(2026, 3, 8, 3, 30), "America/New_York"), U(2026, 3, 8, 7, 30))

    def test_zone_cache_is_capped(self):  # a feed with ever-new TZIDs grew the cache by 60k entries per refresh
        w = {"y": 2026, "m": 5, "d": 1, "h": 9, "i": 0, "s": 0}
        for i in range(3000): ics.wall_to_ms(w, "Fake/Zone%d" % i)
        size = ics.zone.cache_info().currsize if hasattr(ics.zone, "cache_info") else len(ics._zones)
        self.assertLessEqual(size, 256)
        self.assertEqual(ics.wall_to_ms(w, "America/New_York"), U(2026, 5, 1, 13, 0))

class BysetposAndReplace(unittest.TestCase):
    """0.5.2: BYSETPOS, and a later feed replaces the local set. Titles use only Alex and Sam."""
    WIN = (U(2026, 10, 1), U(2027, 2, 1))

    def cal(self, vevents):
        return ics.parse("BEGIN:VCALENDAR\nVERSION:2.0\n" + vevents + "END:VCALENDAR\n")

    def ev(self, uid, start, end, extra, title):
        return "BEGIN:VEVENT\nUID:%s\nDTSTART:%s\nDTEND:%s\n%sSUMMARY:%s\nEND:VEVENT\n" % (
            uid, start, end, (extra + "\n") if extra else "", title)

    def inst(self, text, title=None):
        return [e for e in ics.expand(self.cal(text) if isinstance(text, str) else text, *self.WIN)
                if not title or e["title"] == title]

    def days(self, evs):
        return [datetime.datetime.fromtimestamp(e["start"] / 1000, UTC).strftime("%Y-%m-%d") for e in evs]

    def test_bysetpos_third_sunday_matches_byday_ordinal(self):
        a = self.ev("brunch@t", "20261018T150000Z", "20261018T160000Z",
                    "RRULE:FREQ=MONTHLY;BYDAY=SU;BYSETPOS=3", "Alex and Sam brunch")
        b = self.ev("brunch@t", "20261018T150000Z", "20261018T160000Z",
                    "RRULE:FREQ=MONTHLY;BYDAY=3SU", "Alex and Sam brunch")
        want = ["2026-10-18", "2026-11-15", "2026-12-20", "2027-01-17"]
        self.assertEqual(self.days(self.inst(a, "Alex and Sam brunch")), want)
        self.assertEqual(self.days(self.inst(b, "Alex and Sam brunch")), want)

    def test_rrule_change_weekly_to_monthly_third_sunday(self):
        weekly = self.ev("sun@t", "20261004T150000Z", "20261004T160000Z",
                         "RRULE:FREQ=WEEKLY;BYDAY=SU", "Alex and Sam Sunday")
        monthly = self.ev("sun@t", "20261018T150000Z", "20261018T160000Z",
                          "RRULE:FREQ=MONTHLY;BYDAY=SU;BYSETPOS=3", "Alex and Sam Sunday")
        w, m = self.inst(weekly, "Alex and Sam Sunday"), self.inst(monthly, "Alex and Sam Sunday")
        self.assertGreater(len(w), len(m))
        self.assertIn("2026-11-08", self.days(w))
        self.assertEqual(self.days(m), ["2026-10-18", "2026-11-15", "2026-12-20", "2027-01-17"])
        self.assertNotIn("2026-11-08", self.days(m))

    def test_deleted_event_is_gone_from_the_new_feed(self):
        both = (self.ev("keep@t", "20261110T180000Z", "20261110T190000Z", "", "Sam book club")
                + self.ev("gone@t", "20261111T180000Z", "20261111T190000Z", "", "Alex gym"))
        kept = self.ev("keep@t", "20261110T180000Z", "20261110T190000Z", "", "Sam book club")
        self.assertEqual(sorted(e["uid"] for e in self.inst(both)), ["gone@t", "keep@t"])
        self.assertEqual([e["uid"] for e in self.inst(kept)], ["keep@t"])

    def test_exdate_removes_one_occurrence(self):
        t = self.ev("yoga@t", "20261101T150000Z", "20261101T160000Z",
                    "RRULE:FREQ=WEEKLY;BYDAY=SU;COUNT=4\nEXDATE:20261115T150000Z", "Sam yoga")
        self.assertEqual(self.days(self.inst(t, "Sam yoga")), ["2026-11-01", "2026-11-08", "2026-11-22"])

    def test_recurrence_id_moves_one_occurrence(self):
        t = (self.ev("dinner@t", "20261104T230000Z", "20261105T000000Z",
                     "RRULE:FREQ=WEEKLY;BYDAY=WE;COUNT=3", "Alex and Sam dinner")
             + self.ev("dinner@t", "20261112T000000Z", "20261112T010000Z",
                       "RECURRENCE-ID:20261111T230000Z", "Alex and Sam dinner (moved)"))
        e = [x for x in self.inst(t) if x["uid"] == "dinner@t"]
        got = [x["title"] + "@" + datetime.datetime.fromtimestamp(x["start"] / 1000, UTC).strftime("%Y-%m-%dT%H") for x in e]
        self.assertEqual(got, [
            "Alex and Sam dinner@2026-11-04T23",
            "Alex and Sam dinner (moved)@2026-11-12T00",
            "Alex and Sam dinner@2026-11-18T23",
        ])

if __name__ == "__main__": unittest.main()
