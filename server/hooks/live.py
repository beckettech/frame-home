"""v10 lane B: the alert event ring behind GET /live/events?since=<id> (long-poll).

The server never suppresses an event for quiet hours: the frame owns the sound. Each event carries `chime` (normal)
and `quiet` (what to play inside quiet hours): the doorbell goes soft, lightning within 3 mi stays loud, the rest is silent.
"""
import collections, threading, time

HOLD, MAX_WAITERS, KEEP, MAX_OUT = 25, 4, 50, 10
TTL = {"door": 120, "lightning": 900, "info": 300, "camera": 45}  # camera: 0.5.1 driveway_motion
CLOSE_MI = 3


def sounds(type_, kind, mi=None):
    """-> (chime, quiet)."""
    if type_ == "door": return ("soft", "none") if kind == "package" else ("door", "soft")
    if type_ == "lightning":
        if kind == "clear": return "none", "none"
        return ("lightning", "lightning") if mi is not None and mi <= CLOSE_MI else ("lightning", "none")
    if kind in ("note", "note_del", "cal"): return "none", "none"  # v11 data kinds: the frame patches its page, no sound
    return "soft", "none"


class Events:
    def __init__(self, keep=KEEP):
        self.cv, self.ring, self.last, self.waiters = threading.Condition(), collections.deque(maxlen=keep), int(time.time()) * 1000, 0
        # last is clock-seeded from boot: never 0, so a fresh frame (since=0 learns `last` and skips replay) still gets the next event

    def add(self, type_, kind, title, mi=None, **extra):
        chime, quiet = sounds(type_, kind, mi)
        with self.cv:
            at = int(time.time())
            self.last = max(at * 1000 + 1, self.last + 1)  # sec*1000+n: monotonic, and clock-seeded so it survives restarts
            ev = dict({"id": self.last, "type": type_, "kind": kind, "at": at, "ttl": TTL[type_], "chime": chime, "quiet": quiet,
                       "title": str(title)[:60]}, **({"mi": mi} if mi is not None else {}), **extra)
            self.ring.append(ev); self.cv.notify_all()
            return ev

    def _since(self, since, now):
        return [e for e in self.ring if e["id"] > since and now - e["at"] <= e["ttl"]][-MAX_OUT:]

    def wait(self, since, hold=HOLD, alive=lambda: True):
        """-> body dict, or None when MAX_WAITERS long-polls are already parked (caller answers 503 busy).
        alive() is polled every 0.2 s: a waiter whose peer hung up leaves at once and frees its slot."""
        with self.cv:
            if not self._since(since, time.time()):
                if self.waiters >= MAX_WAITERS: return None
                self.waiters += 1; end = time.monotonic() + hold
                try:
                    while not self._since(since, time.time()) and alive() and time.monotonic() < end:
                        self.cv.wait(min(0.2, end - time.monotonic()))
                finally: self.waiters -= 1
            now = int(time.time())
            return {"v": 1, "now": now, "last": self.last, "events": self._since(since, now)}


EVENTS = Events()
