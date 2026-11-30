"""v11 phone-written data: data/local-events.json and data/notes.json, each {"v":1,"rev":N,"items":[...]}.

0.5.7 also keeps data/notes-history.json, same shape, append-only: every note is saved there and never dropped on expiry.
Existing notes.json records are merged in on first load. Same pattern as settings: atomic writes, a .good copy, and data/store.rev so a corrupt pair restarts past the last rev.
Validation here; routes in app.py; merge into today.json in feeds.py. Times are America/New_York wall times.
"""
import datetime, json, os, re, secrets, threading, unicodedata
from zoneinfo import ZoneInfo

TZ = ZoneInfo("America/New_York")
EVENTS, NOTES, HISTORY = "local-events", "notes", "notes-history"
CAP = {EVENTS: (200, 65536), NOTES: (20, 16384), HISTORY: (10000, 2 * 1024 * 1024)}  # items, bytes; history is append-only
LOCKS = {EVENTS: threading.Lock(), NOTES: threading.Lock()}
WHO = ("Alex", "Sam")
EVENT_ID, NOTE_ID = re.compile(r"l-[0-9a-f]{12}"), re.compile(r"[0-9a-f]{12}")
DATE_RE, DT_RE = re.compile(r"\d{4}-\d{2}-\d{2}"), re.compile(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}")


class Bad(ValueError): pass  # .args[0] = field


def _path(data, name): return os.path.join(data, name + ".json")


def _write(path, obj):
    tmp = f"{path}.tmp{os.getpid()}-{threading.get_ident()}"
    with open(tmp, "w") as f: json.dump(obj, f, separators=(",", ":"), ensure_ascii=False); f.flush(); os.fsync(f.fileno())
    os.chmod(tmp, 0o600); os.replace(tmp, path)


def _load(path):
    try:
        with open(path) as f: return json.load(f)
    except (OSError, ValueError): return None


def _shape(s): return isinstance(s, dict) and s.get("v") == 1 and type(s.get("rev")) is int and isinstance(s.get("items"), list)


def _clean(name, s):
    """A loaded file -> the store with its usable records (old ones sanitized), or None if unreadable or every record is rejected."""
    if not _shape(s): return None
    items = [j for j in (fix(name, i) for i in s["items"]) if valid(name, j)]  # a hand-edited bad record is skipped, not a 500
    return dict(s, items=items) if items or not s["items"] else None


def load(data, name):
    """-> {"v":1,"rev":int,"items":[..]} (+ "bad":True when both copies exist but are unusable)."""
    for p in (_path(data, name), _path(data, name + ".good")):
        s = _clean(name, _load(p))
        if s is not None: return s
    r = _load(os.path.join(data, "store.rev")); floor = r.get(name) if isinstance(r, dict) else None
    bad = os.path.exists(_path(data, name)) or os.path.exists(_path(data, name + ".good"))
    return {"v": 1, "rev": floor + 1 if type(floor) is int else 0, "items": [], **({"bad": True} if bad else {})}


def save(data, name, items, rev):
    s = {"v": 1, "rev": rev, "items": items}
    if len(json.dumps(s, separators=(",", ":"), ensure_ascii=False).encode()) > CAP[name][1]: raise Bad("full")
    for p in (_path(data, name), _path(data, name + ".good")):  # about to replace an unreadable file or one with records we reject:
        old, keep = _load(p), p[:-5] + ".rejected.json"    # keep the first such copy (0600), by hand to fix
        lost = not _shape(old) or len((_clean(name, old) or {"items": []})["items"]) < len(old["items"])
        if lost and os.path.exists(p) and not os.path.exists(keep): os.replace(p, keep); os.chmod(keep, 0o600)
    _write(_path(data, name), s); _write(_path(data, name + ".good"), s)
    r = _load(os.path.join(data, "store.rev")); r = r if isinstance(r, dict) else {}
    r[name] = rev; _write(os.path.join(data, "store.rev"), r)
    return s


def text(v, n, field):
    """NFC, trimmed, 1..n UTF-16 units (the frame's String.length), no control/format chars (except ZWJ) or line/paragraph separators."""
    if not isinstance(v, str): raise Bad(field)
    v = unicodedata.normalize("NFC", v).strip()
    if any(unicodedata.category(c) in ("Cc", "Cf", "Cs", "Zl", "Zp") and c != "\u200d" for c in v): raise Bad(field)
    if not 1 <= len(v.encode("utf-16-le")) // 2 <= n: raise Bad(field)
    return v


def local_now(now): return datetime.datetime.fromtimestamp(now, TZ)


def _when(v, all_day, field):
    try:
        if all_day and isinstance(v, str) and DATE_RE.fullmatch(v): return datetime.datetime.combine(datetime.date.fromisoformat(v), datetime.time())
        if not all_day and isinstance(v, str) and DT_RE.fullmatch(v): return datetime.datetime.fromisoformat(v)
    except ValueError: pass
    raise Bad(field)


def clean_event(body, now):
    """-> {title,start,end,allDay} (wall times; all-day end exclusive). Raises Bad(field). A missing end = +1 h / +1 day."""
    if not isinstance(body, dict): raise Bad("body")
    title = text(body.get("title"), 60, "title")
    all_day = body.get("allDay")
    if type(all_day) is not bool: raise Bad("allDay")
    s = _when(body.get("start"), all_day, "start")
    step, most, fmt = (datetime.timedelta(days=1), 31, "%Y-%m-%d") if all_day else (datetime.timedelta(hours=1), 7, "%Y-%m-%dT%H:%M")
    today = local_now(now).date()
    if not today - datetime.timedelta(days=7) <= s.date() <= today + datetime.timedelta(days=365): raise Bad("start")  # first: 9999-12-31 + 1 day overflows
    e = s + step if body.get("end") is None else _when(body.get("end"), all_day, "end")
    if not s < e <= s + datetime.timedelta(days=most): raise Bad("end")
    return {"title": title, "start": s.strftime(fmt), "end": e.strftime(fmt), "allDay": all_day}


def ended(item):
    return _when(item["end"], item["allDay"], "end")


def live_events(items, now):
    """Drops events that ended more than 7 days ago (pruned on read and write)."""
    cut = local_now(now).replace(tzinfo=None) - datetime.timedelta(days=7)
    return [i for i in items if ended(i) >= cut]


def clean_note(body):
    if not isinstance(body, dict): raise Bad("body")
    if body.get("from") not in WHO: raise Bad("from")
    return {"from": body["from"], "text": text(body.get("text"), 120, "text")}


def expires(now):
    """The next New York midnight; a note posted at 20:00 or later lasts through the next day (the second midnight)."""
    t = local_now(now)
    d = t.date() + datetime.timedelta(days=2 if t.hour >= 20 else 1)
    return int(datetime.datetime.combine(d, datetime.time(), TZ).timestamp())


def live_notes(items, now): return [n for n in items if n.get("expires", 0) > now]


def new_id(items, prefix=""):
    used = {i.get("id") for i in items}
    while True:
        i = prefix + secrets.token_hex(6)
        if i not in used: return i


def norm(t): return " ".join(str(t).casefold().split())


EVENT_KEYS, NOTE_KEYS = ("id", "title", "start", "end", "allDay"), ("id", "from", "text", "created", "expires")
KEYS = {EVENTS: set(EVENT_KEYS), NOTES: set(NOTE_KEYS), HISTORY: set(NOTE_KEYS)}


def fix(name, i):
    """Stored text from before the U+2028/U+2029 rule: a space instead (new writes still reject them)."""
    k = "title" if name == EVENTS else "text"
    if isinstance(i, dict) and isinstance(i.get(k), str) and ("\u2028" in i[k] or "\u2029" in i[k]):
        i = dict(i, **{k: i[k].replace("\u2028", " ").replace("\u2029", " ").strip()})
    return i


def valid(name, i):
    """A stored record has every field with the right type (the file is ours, but may be hand-edited)."""
    try:
        if name == EVENTS:
            return (isinstance(i["id"], str) and bool(EVENT_ID.fullmatch(i["id"])) and text(i["title"], 60, "title") == i["title"]
                    and type(i["allDay"]) is bool and _when(i["start"], i["allDay"], "start") < _when(i["end"], i["allDay"], "end"))
        return (isinstance(i["id"], str) and bool(NOTE_ID.fullmatch(i["id"])) and i["from"] in WHO and text(i["text"], 120, "text") == i["text"]
                and type(i["created"]) is int and type(i["expires"]) is int)
    except (Bad, KeyError, TypeError): return False


def event_out(i): return dict({k: i[k] for k in EVENT_KEYS}, local=True)


def note_out(n): return {k: n[k] for k in NOTE_KEYS}


def load_history(data):
    """Every note ever kept. Merges any notes.json records not yet in the history file (0.5.7 upgrade). Never drops a note."""
    h, n = load(data, HISTORY), load(data, NOTES)
    have, items = {i["id"] for i in h["items"]}, list(h["items"])
    added = False
    for it in n["items"]:
        if it["id"] not in have:
            items.append(it); have.add(it["id"]); added = True
    if added:
        return save(data, HISTORY, items, h["rev"] + 1)
    return h


def page_history(items, limit=20, before=None, before_id=""):
    """Newest first. before (created, optional id) is exclusive. limit is 1..50. -> (page, more)."""
    if type(limit) is not int or limit < 1: limit = 20
    if limit > 50: limit = 50
    rows = sorted(items, key=lambda n: (n["created"], n["id"]), reverse=True)
    if type(before) is int:
        bid = before_id if isinstance(before_id, str) else ""
        rows = [n for n in rows if n["created"] < before or (n["created"] == before and n["id"] < bid)]
    return rows[:limit], len(rows) > limit
