"""ICS (RFC 5545) parser + recurrence expander: a stdlib port of frame-dashboard-v5 src/lib/ics.js, same rules, times in ms.
Supported: unfolding/unescaping, VEVENT (SUMMARY, LOCATION, DESCRIPTION capped at 600), DTSTART/DTEND/DURATION, all-day, UTC,
floating, TZID (IANA, a few Windows names, else VTIMEZONE offsets, else floating), RRULE DAILY|WEEKLY|MONTHLY|YEARLY with
INTERVAL, COUNT, UNTIL, BYDAY (incl. 2TU / -1FR), BYMONTHDAY, BYMONTH, WKST; EXDATE, RDATE, RECURRENCE-ID, STATUS:CANCELLED.
BYSETPOS (nth instance in the period, e.g. MONTHLY;BYDAY=SU;BYSETPOS=3 = 3rd Sunday); not supported: BYWEEKNO/BYYEARDAY, sub-daily FREQ, EXRULE.
Floating and all-day times use LOCAL (the frame's zone), where ics.js used the device zone."""
import bisect, datetime, functools, math, re
from zoneinfo import ZoneInfo

LOCAL = "America/New_York"
DOW = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"]
WIN_TZ = {"Eastern Standard Time": "America/New_York", "Central Standard Time": "America/Chicago", "Mountain Standard Time": "America/Denver",
          "Pacific Standard Time": "America/Los_Angeles", "GMT Standard Time": "Europe/London", "W. Europe Standard Time": "Europe/Berlin", "UTC": "UTC"}
DAY_MS = 86400000
EPOCH = datetime.date(1970, 1, 1).toordinal()
EVENT_WORK = 200_000  # work units (~0.2 us: 8 per period, 1 per candidate day / BY value, 25 per instance) per event
WORK = 10_000_000  # per expand() (~2-2.5 s): cheapest events first, the most expensive are dropped; real events need <100k


class Work(Exception): pass


def jround(x): return int(math.floor(x + 0.5))


def js_int(v):
    m = re.match(r"\s*([+-]?\d+)", v or ""); return int(m[1]) if m else None


# ---------- parsing ----------
def unesc(s): return re.sub(r"\\([nN,;\\])", lambda m: "\n" if m[1] in "nN" else m[1], s)


def parse_line(line):
    in_q, colon = False, -1
    for i, c in enumerate(line):
        if c == '"': in_q = not in_q
        elif c == ":" and not in_q: colon = i; break
    if colon < 0: return None
    head, params = re.split(r';(?=(?:[^"]*"[^"]*")*[^"]*$)', line[:colon]), {}
    for h in head[1:]:
        eq = h.find("=")
        if eq > 0: params[h[:eq].upper()] = h[eq + 1:].replace('"', "")
    return {"name": head[0].upper(), "params": params, "value": line[colon + 1:]}


def parse_date(v, params=None):
    m = re.match(r"^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)?(Z)?)?$", (v or "").strip())
    if not m: return None
    ad = not m[4] or (params or {}).get("VALUE") == "DATE"
    return {"y": int(m[1]), "m": int(m[2]), "d": int(m[3]), "h": 0 if ad else int(m[4]), "i": 0 if ad else int(m[5]),
            "s": 0 if ad else int(m[6] or 0), "allDay": bool(ad), "utc": bool(m[7]), "tz": "UTC" if m[7] else (params or {}).get("TZID") or None}


def parse_duration(v):
    m = re.match(r"^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$", v.strip())
    if not m: return None
    n = lambda g: int(g or 0)
    ms = (n(m[2]) * 7 * 86400 + n(m[3]) * 86400 + n(m[4]) * 3600 + n(m[5]) * 60 + n(m[6])) * 1000
    return -ms if m[1] == "-" else ms


def parse_rule(v):
    r = {"freq": "", "interval": 1, "count": None, "until": None, "byday": [], "bymonthday": [], "bymonth": [], "bysetpos": [], "wkst": 1}
    # deduped and clamped to one never-matching value past each end, so hostile repeats can't multiply work or instances
    nums = lambda val, hi: list(dict.fromkeys(max(-hi, min(hi, int(x))) for x in val.split(",") if re.fullmatch(r"\s*[+-]?\d+\s*", x)))
    for p in v.split(";"):
        k, _, val = p.partition("="); k = k.upper()
        if k == "FREQ": r["freq"] = val.upper()
        elif k == "INTERVAL": r["interval"] = max(1, js_int(val) or 1)
        elif k == "COUNT": r["count"] = js_int(val)
        elif k == "UNTIL": r["until"] = parse_date(val, {})
        elif k == "BYDAY":
            bs = {}
            for x in val.split(","):
                mm = re.match(r"^([+-]?\d+)?(SU|MO|TU|WE|TH|FR|SA)$", x.strip(), re.I)
                if mm: n, d = max(-53, min(53, int(mm[1]))) if mm[1] else 0, DOW.index(mm[2].upper()); bs.setdefault((n, d), {"n": n, "d": d})
            r["byday"] = list(bs.values())
        elif k == "BYMONTHDAY": r["bymonthday"] = nums(val, 32)
        elif k == "BYMONTH": ms = nums(val, 13); r["bymonth"] = [m for m in ms if 1 <= m <= 12] or ms[:1] and [0]  # [0]: none valid, never matches
        elif k == "BYSETPOS": r["bysetpos"] = [n for n in nums(val, 366) if n]
        elif k == "WKST": r["wkst"] = DOW.index(val.upper()) if val.upper() in DOW else 0
    return r


def off_ms(v):
    m = re.match(r"^([+-])(\d\d)(\d\d)(\d\d)?$", v.strip())
    if not m: return 0
    ms = (int(m[2]) * 3600 + int(m[3]) * 60 + int(m[4] or 0)) * 1000
    return -ms if m[1] == "-" else ms


def parse(text):
    lines = re.sub(r"\n[ \t]", "", re.sub(r"\r\n?", "\n", str(text))).split("\n")
    events, tz, name, stack, cur, cur_tz, obs = [], {}, "", [], None, None, None
    for raw in lines:
        if not raw: continue
        p = parse_line(raw)
        if not p: continue
        if p["name"] == "BEGIN":
            stack.append(p["value"])
            if p["value"] == "VEVENT": cur = []
            elif p["value"] == "VTIMEZONE": cur_tz = {"id": "", "obs": []}
            elif p["value"] in ("STANDARD", "DAYLIGHT"): obs = {"kind": p["value"]}
        elif p["name"] == "END":
            if stack: stack.pop()
            if p["value"] == "VEVENT" and cur is not None:
                e = build_event(cur)
                if e: events.append(e)
                cur = None
            elif p["value"] == "VTIMEZONE" and cur_tz:
                # shortcut: past 100 observances only the latest 100 (by DTSTART) are kept; real zones have a handful
                o = cur_tz["obs"]; o = o if len(o) <= 100 else sorted(o, key=lambda x: utc_ms(x["start"]))[-100:]
                if cur_tz["id"]: tz[cur_tz["id"]] = o
                cur_tz = None
            elif p["value"] in ("STANDARD", "DAYLIGHT") and obs and cur_tz:
                if obs.get("to") is not None and obs.get("start"): cur_tz["obs"].append(obs)
                obs = None
        elif cur is not None: cur.append(p)
        elif obs:
            if p["name"] == "TZOFFSETTO": obs["to"] = off_ms(p["value"])
            elif p["name"] == "DTSTART": obs["start"] = parse_date(p["value"], {})
            elif p["name"] == "RRULE": obs["rule"] = parse_rule(p["value"])
        elif cur_tz:
            if p["name"] == "TZID": cur_tz["id"] = p["value"]
        elif len(stack) == 1 and p["name"] in ("X-WR-CALNAME", "NAME"): name = unesc(p["value"])
    return {"events": events, "tz": tz, "name": name}


def build_event(props):
    e = {"uid": "", "title": "", "location": "", "description": "", "start": None, "end": None, "dur": None, "rule": None,
         "ex": [], "rdates": [], "rid": None, "cancelled": False}
    for p in props:
        n, v, pa = p["name"], p["value"], p["params"]
        if n == "UID": e["uid"] = v
        elif n == "SUMMARY": e["title"] = unesc(v)
        elif n == "DESCRIPTION": e["description"] = unesc(v)[:600]
        elif n == "LOCATION": e["location"] = unesc(v)
        elif n == "DTSTART": e["start"] = parse_date(v, pa)
        elif n == "DTEND": e["end"] = parse_date(v, pa)
        elif n == "DURATION": e["dur"] = parse_duration(v)
        elif n == "RRULE": e["rule"] = parse_rule(v)
        elif n == "EXDATE":
            for x in v.split(","):
                d = parse_date(x, pa)
                if d:
                    if not d["tz"] and e["start"] and e["start"]["tz"]: d["tz"] = e["start"]["tz"]
                    e["ex"].append(d)
        elif n == "RDATE": e["rdates"] += [d for d in (parse_date(x, pa) for x in v.split(",")) if d]
        elif n == "RECURRENCE-ID": e["rid"] = parse_date(v, pa)
        elif n == "STATUS": e["cancelled"] = bool(re.search("CANCELLED", v, re.I))
    if not e["start"]: return None
    if e["rid"] and not e["rid"]["tz"] and e["start"]["tz"]: e["rid"]["tz"] = e["start"]["tz"]
    return e


# ---------- time ----------
def day_num(y, m, d):  # Date.UTC(y, m-1, d) / DAY_MS, with JS month/day overflow
    y, m = y + (m - 1) // 12, (m - 1) % 12 + 1
    return datetime.date(y, m, 1).toordinal() - EPOCH + d - 1


def utc_ms(w): return day_num(w["y"], w["m"], w["d"]) * DAY_MS + (w["h"] * 3600 + w["i"] * 60 + w["s"]) * 1000


def utc_dow(dn): return (dn + 4) % 7  # 1970-01-01 was a Thursday


def ymd(dn): t = datetime.date.fromordinal(dn + EPOCH); return t.year, t.month, t.day


def local_ms(w):  # new Date(y, m-1, d, h, i, s) in LOCAL: gaps move forward, overlaps take the first (as JS)
    y, m, d = ymd(day_num(w["y"], w["m"], w["d"]))
    naive = datetime.datetime(y, m, d) + datetime.timedelta(seconds=w["h"] * 3600 + w["i"] * 60 + w["s"])
    return int(naive.replace(tzinfo=zone(LOCAL)).timestamp()) * 1000


@functools.lru_cache(maxsize=256)  # capped: a feed can invent endless TZIDs
def zone(z):
    try: return ZoneInfo(z)
    except Exception: return None


def offset_at(zi, ms):  # before 1900 use 1900's offset: year 1 would overflow (and LMT is no one's real offset)
    ms = min(max(ms, -2208988800000), 253402214400000)  # 1900-01-01 .. 9999-12-31
    return int(datetime.datetime.fromtimestamp(ms // 1000, zi).utcoffset().total_seconds()) * 1000


def dim(y, m): return day_num(y, m + 1, 1) - day_num(y, m, 1)


def nth_dow(y, m, dow, n):
    n_days = dim(y, m)
    if n > 0:
        f = utc_dow(day_num(y, m, 1)); d = 1 + ((dow - f + 7) % 7) + (n - 1) * 7
        return d if d <= n_days else None
    l = utc_dow(day_num(y, m, n_days)); d = n_days - ((l - dow + 7) % 7) + (n + 1) * 7
    return d if d >= 1 else None


class TzDefs(dict):  # one expand()'s VTIMEZONEs plus its (zone, year) transition tables and their budget: all die with the call
    def __init__(self, d, from_ms, to_ms):
        super().__init__(d); self.tables, self.left = {}, WORK // 4
        self.window = {ymd(ms // DAY_MS)[0] for ms in (from_ms, to_ms)}  # the window's years: always built, kept, uncharged


def vtz_offset(obs_list, w, tzdefs=None):  # a year's transitions are built once per zone and year, then a bisect
    y, tb = w["y"], getattr(tzdefs, "tables", None)
    if tb is None: t = vtz_year(obs_list, y)  # no expand() around it: nothing kept
    elif (id(obs_list), y) in tb: t = tb[id(obs_list), y]
    elif y in tzdefs.window or tzdefs.left > 0:  # other years cost ~20 units per observance, from a quarter of WORK
        if y not in tzdefs.window: tzdefs.left -= 20 * len(obs_list)
        t = vtz_year(obs_list, y)
        if y in tzdefs.window or len(tb) < 256: tb[id(obs_list), y] = t
    else:  # out of budget (a hostile feed): that zone's offsets from the window's first year, an hour off at most
        return vtz_offset(obs_list, dict(w, y=min(tzdefs.window)), tzdefs)
    i = bisect.bisect_right(t, (utc_ms(w), math.inf))
    return t[i - 1][2] if i else obs_list[0]["to"]


def vtz_year(obs_list, wy):  # (start, -index, offset): the latest start wins, the first observance on a tie
    out = []
    for j, o in enumerate(obs_list):
        st, rule, cands = o["start"], o.get("rule"), []
        if rule and rule["freq"] == "YEARLY" and rule["bymonth"]:
            lo, hi = utc_ms(st), utc_ms(rule["until"]) + DAY_MS if rule["until"] else math.inf  # DTSTART .. UNTIL (a day of slack: UNTIL is UTC)
            for y in (wy - 1, wy):
                m, bd = rule["bymonth"][0], (rule["byday"] or [None])[0]
                d = nth_dow(y, m, bd["d"], bd["n"] or 1) if bd else st["d"]
                c = d and utc_ms({"y": y, "m": m, "d": d, "h": st["h"], "i": st["i"], "s": st["s"]})
                if d and lo <= c <= hi: cands.append(c)
        else: cands.append(utc_ms(st))
        out += [(c, -j, o["to"]) for c in cands]
    return sorted(out)


def wall_to_ms(w, tz, tzdefs=None):
    if w.get("allDay") or not tz: return local_ms(w)
    guess = utc_ms(w)
    if tz == "UTC": return guess
    zi = zone(WIN_TZ.get(tz, tz))
    if zi:
        t = guess - offset_at(zi, guess); o2 = offset_at(zi, t)
        if guess - o2 == t or offset_at(zi, guess - o2) == o2: return guess - o2
        return guess - min(o2, guess - t)  # a spring-forward gap: the offset before it (RFC 5545: 02:30 is 03:30)
    if tzdefs and tzdefs.get(tz): return guess - vtz_offset(tzdefs[tz], w, tzdefs)
    return local_ms(w)


# ---------- recurrence ----------
def wd_days(byday, n, f):  # days 1..n (and some out of range) of a month or year starting on weekday f
    wd = set()
    for b in byday:
        d = 1 + (b["d"] - f) % 7  # first such weekday
        if not b["n"]: wd.update(range(d, n + 1, 7))
        else: wd.add(d + ((b["n"] - 1) if b["n"] > 0 else (n - d) // 7 + b["n"] + 1) * 7)
    return wd


def month_days(rule, y, m, dflt):  # a set: BYMONTHDAY 30 and -1 can be the same day
    n, f = dim(y, m), utc_dow(day_num(y, m, 1))
    out = {n + 1 + v if v < 0 else v for v in rule["bymonthday"]}
    if rule["byday"]:
        wd = wd_days(rule["byday"], n, f)
        out = out & wd if rule["bymonthday"] else wd
    elif not rule["bymonthday"]: out = {dflt}
    return sorted(d for d in out if 1 <= d <= n)


def period(rule, k, st):
    iv, s0, out = rule["interval"], day_num(st["y"], st["m"], st["d"]), []
    f = rule["freq"]
    if f == "DAILY":
        d = s0 + k * iv; ps = d; y, m, dd = ymd(d)
        if ((not rule["byday"] or any(b["d"] == utc_dow(d) for b in rule["byday"])) and (not rule["bymonth"] or m in rule["bymonth"])
                and (not rule["bymonthday"] or dd in rule["bymonthday"] or dd - dim(y, m) - 1 in rule["bymonthday"])): out.append(d)
    elif f == "WEEKLY":
        sdow = utc_dow(s0); anchor = s0 - ((sdow - rule["wkst"] + 7) % 7) + 7 * iv * k; ps = anchor
        for dw in ({b["d"] for b in rule["byday"]} or [sdow]):  # WEEKLY ignores ordinals: 1MO,2MO is one Monday
            d3 = anchor + ((dw - rule["wkst"] + 7) % 7)
            if not rule["bymonth"] or ymd(d3)[1] in rule["bymonth"]: out.append(d3)
    elif f == "MONTHLY":
        mi = (st["m"] - 1) + k * iv; y, m = st["y"] + mi // 12, mi % 12 + 1; ps = day_num(y, m, 1)
        if not rule["bymonth"] or m in rule["bymonth"]: out += [ps + dd - 1 for dd in month_days(rule, y, m, st["d"])]
    else:  # YEARLY
        y2 = st["y"] + k * iv; ps = day_num(y2, 1, 1); n = day_num(y2 + 1, 1, 1) - ps
        if rule["byday"] and not rule["bymonth"] and not rule["bymonthday"]:  # BYDAY in the year: 20MO is its 20th Monday
            out += [ps + d - 1 for d in wd_days(rule["byday"], n, utc_dow(ps)) if 1 <= d <= n]
        else:
            for mm in rule["bymonth"] or [st["m"]]:
                if mm: m1 = day_num(y2, mm, 1); out += [m1 + dd - 1 for dd in month_days(rule, y2, mm, st["d"])]
    out = sorted(out)
    pos = rule.get("bysetpos") or []
    if pos:
        picked, seen = [], set()
        for n in pos:
            if n < 0: v = out[n] if abs(n) <= len(out) else None
            elif n > 0: v = out[n - 1] if n <= len(out) else None
            else: v = None
            if v is not None and v not in seen:
                seen.add(v); picked.append(v)
        out = sorted(picked)
    return out, ps


def skip_to(rule, st, day, slack=1):
    """First period index k whose period can still reach `day` (one period of slack). Same instances, less walking."""
    iv, s0 = rule["interval"], day_num(st["y"], st["m"], st["d"]); y, m, _ = ymd(max(day, s0))
    f = rule["freq"]
    if f == "DAILY": k = (day - s0) // iv
    elif f == "WEEKLY": k = (day - (s0 - ((utc_dow(s0) - rule["wkst"] + 7) % 7))) // (7 * iv)
    elif f == "MONTHLY": k = (y * 12 + m - st["y"] * 12 - st["m"]) // iv
    else: k = (y - st["y"]) // iv
    return max(0, k - slack)


def count_between(per, rule, st, lo, hi):
    """Instances on days lo <= d < hi, counted the way the walk counts them."""
    ks = range(skip_to(rule, st, lo, 0), skip_to(rule, st, hi - 1, 0) + 1)  # periods starting on or before lo .. hi-1
    return sum(lo <= d < hi for k in ks for d in per(k)[0])


def count_before(per, charge, rule, st, hi, memo):
    """Instances after DTSTART's day and before day `hi`. A whole year's count depends only on (leap, weekday of Jan 1,
    place in the INTERVAL grid), so each kind of year is walked once: a rule from 1100 costs a few dozen years, not 900.
    Weekday only matters with BYDAY (WEEKLY's grid place already fixes it), so Feb 30 from 1880 is 2 years of walking."""
    s0 = day_num(st["y"], st["m"], st["d"]); lo = s0 + 1
    if hi <= lo: return 0

    def cb(a, b):  # memo is shared by events with the same rule and DTSTART day, so the edges are kept too
        if (a, b) not in memo: memo[(a, b)] = count_between(per, rule, st, a, b)
        return memo[(a, b)]

    y0, y1 = ymd(lo)[0] + 1, ymd(hi)[0]
    if y1 <= y0: return cb(lo, hi)
    charge(y1 - y0)
    iv, f, b = rule["interval"], rule["freq"], day_num(y0, 1, 1)
    a0 = s0 - ((utc_dow(s0) - rule["wkst"] + 7) % 7)  # WEEKLY anchor of period 0
    n = cb(lo, b) + cb(day_num(y1, 1, 1), hi)
    for y in range(y0, y1):
        leap = y % 4 == 0 and (y % 100 != 0 or y % 400 == 0); a, b = b, b + 365 + leap
        g = (a - s0) % iv if f == "DAILY" else (a - a0) % (7 * iv) if f == "WEEKLY" else 12 * (y - st["y"]) % iv if f == "MONTHLY" else (y - st["y"]) % iv
        key = (leap, utc_dow(a) if rule["byday"] and f != "WEEKLY" else 0, g)
        if f == "YEARLY" and g: continue  # not a year of the grid (walking it would cost the previous one's 372 days)
        if key not in memo: memo[key] = count_between(per, rule, st, a, b)
        n += memo[key]
    return n


def mk_wall(dn, st):
    y, m, d = ymd(dn); return {"y": y, "m": m, "d": d, "h": st["h"], "i": st["i"], "s": st["s"], "allDay": st["allDay"], "tz": st["tz"]}


def until_ms(u, tz, tzdefs, all_day_evt):
    if u["utc"]: return utc_ms(u)
    if u["allDay"]: return wall_to_ms({"y": u["y"], "m": u["m"], "d": u["d"], "h": 23, "i": 59, "s": 59, "allDay": all_day_evt}, tz, tzdefs)
    return wall_to_ms(u, tz, tzdefs)


def midnight(y, m, d): return local_ms({"y": y, "m": m, "d": d, "h": 0, "i": 0, "s": 0})


def expand(parsed, from_ms, to_ms):
    """Instances overlapping [from_ms, to_ms): [{uid,title,location,description,start,end,allDay}], sorted."""
    out, tzd, overrides, left, memos = [], TzDefs(parsed.get("tz") or {}, from_ms, to_ms), set(), [0], {}
    for e in parsed["events"]:
        if e["rid"]:
            try: overrides.add((e["uid"], wall_to_ms(e["rid"], e["rid"]["tz"] or e["start"]["tz"], tzd)))
            except (ValueError, OverflowError): pass

    def add(e, s, en):
        if e["cancelled"]: return
        if (en > from_ms and s < to_ms) if en > s else (from_ms <= s < to_ms):
            out.append({"uid": e["uid"], "title": e["title"] or "(No title)", "location": e["location"], "description": e["description"] or "",
                        "start": s, "end": en, "allDay": bool(e["start"]["allDay"])})

    def charge(c):
        left[0] -= c
        if left[0] < 0: raise Work

    def one(e):
        st = e["start"]; tz, ad = st["tz"], st["allDay"]; s0 = wall_to_ms(st, tz, tzd)
        if e["end"]: e0 = wall_to_ms(e["end"], e["end"]["tz"] or tz, tzd)
        elif e["dur"] is not None: e0 = midnight(st["y"], st["m"], st["d"] + jround(e["dur"] / DAY_MS)) if ad else s0 + e["dur"]
        else: e0 = midnight(st["y"], st["m"], st["d"] + 1) if ad else s0
        e0 = max(e0, s0)
        if not ad: span = 0
        elif not e["end"] and e["dur"] is not None: span = max(1, jround(e["dur"] / DAY_MS))
        else:
            en = e["end"] or {"y": st["y"], "m": st["m"], "d": st["d"] + 1}
            span = max(1, day_num(en["y"], en["m"], en["d"]) - day_num(st["y"], st["m"], st["d"]))

        def inst(w):
            s = wall_to_ms(w, tz, tzd); return s, midnight(w["y"], w["m"], w["d"] + span) if ad else s + (e0 - s0)

        if e["rid"] or (not e["rule"] and not e["rdates"]): add(e, s0, e0); return
        charge(20 * (len(e["ex"]) + len(e["rdates"])))  # up front, so a retry round doesn't redo a huge list just to fail again
        exs = {wall_to_ms(x, x["tz"] or tz, tzd) for x in e["ex"]}

        def emit(w):
            s, en = inst(w)
            if s not in exs and (e["uid"], s) not in overrides: add(e, s, en)

        emit(st)  # DTSTART is always the first instance
        for rd in e["rdates"]:
            emit({"y": rd["y"], "m": rd["m"], "d": rd["d"], "h": 0 if rd["allDay"] else rd["h"], "i": rd["i"], "s": rd["s"], "allDay": ad, "tz": tz})
        rule = e["rule"]
        if not rule or rule["freq"] not in ("DAILY", "WEEKLY", "MONTHLY", "YEARLY"): return
        count, lim = 1, until_ms(rule["until"], tz, tzd, ad) if rule["until"] else math.inf
        stop_day, start_day = to_ms // DAY_MS + 2, day_num(st["y"], st["m"], st["d"])
        done, first_day = False, from_ms // DAY_MS - max(span, (e0 - s0) // DAY_MS) - 2  # days before this end before the window
        c = 31 + len(rule["bymonthday"]) + len(rule["byday"])  # one month of candidate days and BY values
        cost = 8 + {"DAILY": 1, "WEEKLY": 8, "MONTHLY": c, "YEARLY": c * (len(rule["bymonth"]) or (12 if rule["byday"] and not rule["bymonthday"] else 1))}[rule["freq"]]

        def per(k): charge(cost); return period(rule, k, st)

        k0 = skip_to(rule, st, first_day)  # jump ahead; COUNT also counts what it jumped over
        if rule["count"]:
            n, k = 1, 0
            while n < rule["count"] <= 50 and k < min(k0, 2 * rule["count"] + 7):  # a short series: walk it, it's cheaper
                n += sum(d > start_day for d in per(k)[0]); k += 1
            if n >= rule["count"]: return  # ended before the window: no year-kind counting for them
            # the same rule from the same day (a team's standups) counts each kind of year once for all of them
            rk = (rule["freq"], rule["interval"], rule["wkst"], str(rule["byday"]), str(rule["bymonthday"]), str(rule["bymonth"]), start_day)
            count += count_before(per, charge, rule, st, per(k0)[1], memos.setdefault(rk, {}))
        for k in range(k0, k0 + 50000):
            days, ps = per(k)
            if ps > stop_day: break
            for dn in days:
                if dn <= start_day: continue
                if rule["count"] and count >= rule["count"]: done = True; break
                w = mk_wall(dn, st)
                if dn * DAY_MS > lim - 2 * DAY_MS and inst(w)[0] > lim: done = True; break
                count += 1
                if dn >= first_day: charge(25); emit(w)  # earlier ones only count (no tz math)
            if done: break

    # Rounds with a growing per-event budget: cheap events finish first, the rest share what's left (x4 per round at most)
    # until the share stops doubling, then one last pass at what's left; whatever still doesn't fit (the most expensive) is
    # dropped. File order doesn't matter (but events that share year counts help each other: standups after the first are cheap).
    # shortcut: equal-cost events that can't all fit are all dropped (e.g. >~15k busy weekly events).
    todo, total, b, last = parsed["events"], WORK, 5000, 0
    while todo:
        b = min(b, EVENT_WORK, total // max(1, sum(bool(e["rule"]) or bool(e["rdates"]) for e in todo)))
        if b <= 0: break
        final, again = b < 2 * last, []  # few rounds: each one at least doubles the share, but the last
        for e in todo:
            n0 = len(out); left[0] = b
            try: one(e)
            except Work: del out[n0:]; again.append(e)
            except (ValueError, OverflowError): pass  # year 0 / 9999 and the like: drop that event, keep the calendar
            total -= b - max(left[0], 0)
        if final: break
        todo, b, last = again, b * 4, b
    out.sort(key=lambda a: (a["start"], not a["allDay"], a["title"]))
    return out
