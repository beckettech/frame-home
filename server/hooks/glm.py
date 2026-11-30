"""Minimal stdlib HDF5 reader for GOES GLM L2 LCFA netCDF-4 files: only what reading 1-D flash arrays needs.
Superblock v2/v3, v2 object headers, compact or dense (fractal heap) root links, contiguous/compact/chunked (v1 B-tree)
storage, deflate + shuffle filters. Anything else raises ValueError, and the caller treats the file as unreadable.
Hostile files: every block is visited once, trees are depth-capped, arrays are capped at MAX_N elements, inflate output is
capped, and each parse has a PARSE_S deadline."""
import struct, time, zlib

MAX_N = 200_000   # elements per dataset (a busy GLM file has a few thousand flashes)
MAX_DEPTH = 16    # B-tree / fractal heap levels
PARSE_S = 5.0     # seconds per file


class H5:
    def __init__(self, b):
        self.b, self.deadline, self.seen = b, time.monotonic() + PARSE_S, set()
        if b[:8] != b"\x89HDF\r\n\x1a\n" or b[8] not in (2, 3) or b[9] != 8 or b[10] != 8: raise ValueError("superblock")
        self.root = self.q(12 + 24)
        self.links = self._links(self._ohdr(self.root))

    def q(self, p): return struct.unpack_from("<Q", self.b, p)[0]

    def visit(self, a, depth=0):
        """Each block once (no cycles), bounded depth, inside the deadline."""
        if a in self.seen or depth > MAX_DEPTH or time.monotonic() > self.deadline: raise ValueError("loop")
        self.seen.add(a)

    def n(self, p, size): return int.from_bytes(self.b[p:p + size], "little")

    def _ohdr(self, a):
        b = self.b
        if b[a:a + 4] != b"OHDR" or b[a + 4] != 2: raise ValueError("ohdr")
        fl, p = b[a + 5], a + 6
        p += (16 if fl & 0x20 else 0) + (4 if fl & 0x10 else 0)
        w = 1 << (fl & 3); size = self.n(p, w); p += w
        blocks, msgs, seen = [(p, p + size)], [], set()
        while blocks:
            s, e = blocks.pop(0)
            while s + 4 <= e:
                t, ml = b[s], struct.unpack_from("<H", b, s + 1)[0]; s += 4 + (2 if fl & 4 else 0)
                d = b[s:s + ml]; s += ml
                if t == 0x10:
                    ca, cl = struct.unpack_from("<QQ", d)
                    if b[ca:ca + 4] != b"OCHK" or ca in seen or len(seen) >= 64 or not 8 <= cl <= len(b) - ca: raise ValueError("ochk")
                    seen.add(ca)
                    blocks.append((ca + 4, ca + cl - 4))  # minus the checksum
                else: msgs.append((t, d))
        return msgs

    @staticmethod
    def _link(d, p):
        if d[p] != 1: return None, None, len(d)
        fl = d[p + 1]; p += 2; lt = 0
        if fl & 8: lt = d[p]; p += 1
        p += (8 if fl & 4 else 0) + (1 if fl & 0x10 else 0)
        w = 1 << (fl & 3); ln = int.from_bytes(d[p:p + w], "little"); p += w
        name = bytes(d[p:p + ln]).decode("utf-8", "replace"); p += ln
        if lt == 0: return name, struct.unpack_from("<Q", d, p)[0], p + 8
        return name, None, p + 2 + struct.unpack_from("<H", d, p)[0]

    def _links(self, msgs):
        out = {}
        for t, d in msgs:
            if t == 6:
                name, a, _ = self._link(d, 0); out[name] = a
            elif t == 2:
                fh = struct.unpack_from("<Q", d, 2 + (8 if d[1] & 1 else 0))[0]
                if fh != (1 << 64) - 1: out.update(self._heap(fh))
        return out

    def _heap(self, h):
        """Dense link storage: walk the managed objects of the fractal heap (each one is a link message)."""
        b = self.b
        if b[h:h + 4] != b"FRHP" or struct.unpack_from("<H", b, h + 7)[0]: raise ValueError("frhp")  # no I/O filters
        flags, left = b[h + 9], self.q(h + 14 + 7 * 8)  # number of managed objects
        p = h + 14 + 12 * 8
        width, start, maxd, maxbits = struct.unpack_from("<HQQH", b, p)
        root, rows = self.q(p + 22), struct.unpack_from("<H", b, p + 30)[0]
        offbytes, out, log2 = (maxbits + 7) // 8, {}, lambda x: x.bit_length() - 1
        direct_rows = log2(maxd) - log2(start) + 2

        def direct(a, size, depth):
            nonlocal left
            self.visit(("h", a), depth)
            if b[a:a + 4] != b"FHDB": raise ValueError("fhdb")
            s, e = a + 5 + 8 + offbytes + (4 if flags & 2 else 0), a + size
            while left > 0 and s < e and b[s] == 1:
                name, addr, s = self._link(b, s); out[name] = addr; left -= 1

        def indirect(a, nrows, depth=0):
            self.visit(("h", a), depth)
            if b[a:a + 4] != b"FHIB": raise ValueError("fhib")
            q = a + 5 + 8 + offbytes
            for r in range(nrows):
                size = start if r < 2 else start << (r - 1)
                for _ in range(width):
                    child = self.q(q); q += 8
                    if child == (1 << 64) - 1: continue
                    if r < direct_rows: direct(child, size, depth + 1)
                    else: indirect(child, log2(size) - log2(start * width) + 1, depth + 1)
        try:
            direct(root, start, 0) if rows == 0 else indirect(root, rows)
        except (IndexError, struct.error, UnicodeError, RecursionError): raise ValueError("heap")
        return out

    def read(self, name):
        """-> (struct format char, list of values) for a 1-D (or scalar) numeric dataset."""
        a = self.links.get(name)
        if a is None: raise ValueError("missing " + name)
        msgs = dict(self._ohdr(a)[::-1])  # first message of each type wins
        dt, ds, lay = msgs.get(3), msgs.get(1), msgs.get(8)
        if dt is None or ds is None or lay is None: raise ValueError("dataset")
        cls, size, signed = dt[0] & 15, struct.unpack_from("<I", dt, 4)[0], dt[1] & 8
        if dt[1] & 1: raise ValueError("big-endian")
        fmt = {(1, 4): "f", (1, 8): "d", (0, 2): "h" if signed else "H", (0, 4): "i" if signed else "I", (0, 1): "b" if signed else "B"}.get((cls, size))
        if not fmt: raise ValueError("dtype")
        rank = ds[1]
        if rank > 1: raise ValueError("rank")
        count = struct.unpack_from("<Q", ds, 8 if ds[0] == 1 else 4)[0] if rank else 1
        if count > MAX_N: raise ValueError("count")
        raw = self._data(lay, msgs.get(0x0B), size, count)
        return fmt, list(struct.unpack_from(f"<{count}{fmt}", raw))

    def _data(self, lay, pipe, size, count):
        b = self.b
        if lay[0] != 3: raise ValueError("layout")
        cls = lay[1]
        if cls == 0: return bytes(lay[4:4 + struct.unpack_from("<H", lay, 2)[0]])
        if cls == 1:
            a = struct.unpack_from("<Q", lay, 2)[0]
            return bytes(b[a:a + count * size]) if a != (1 << 64) - 1 else bytes(count * size)
        if cls != 2 or lay[2] != 2: raise ValueError("chunks")
        tree, chunk = struct.unpack_from("<QI", lay, 3)
        filters = self._filters(pipe)
        out = bytearray(count * size)
        want = min(chunk, MAX_N) * size  # no chunk may inflate past one chunk (a zlib bomb stops here)
        budget = len(out) + want  # all chunks together: a valid file inflates to at most the array plus one partial chunk
        for off, csize, mask, addr in self._chunks(tree):
            if time.monotonic() > self.deadline: raise ValueError("deadline")
            raw = b[addr:addr + csize]
            for i in range(len(filters) - 1, -1, -1):
                if mask & (1 << i): continue
                if filters[i] == 1:
                    z = zlib.decompressobj(); raw = z.decompress(raw, want)
                    budget -= len(raw)
                    if z.unconsumed_tail or budget < 0: raise ValueError("inflate")
                elif filters[i] == 2: raw = unshuffle(raw, size)
                else: raise ValueError("filter")
            start = off * size; part = bytes(raw[:min(chunk, count - off) * size]) if off < count else b""
            out[start:start + len(part)] = part
        return bytes(out)

    @staticmethod
    def _filters(pipe):
        if not pipe: return []
        v, nf, ids, p = pipe[0], pipe[1], [], (8 if pipe[0] == 1 else 2)
        for _ in range(nf):
            fid = struct.unpack_from("<H", pipe, p)[0]
            if v == 1:
                nl, _, nv = struct.unpack_from("<HHH", pipe, p + 2); p += 8 + ((nl + 7) // 8 * 8) + 4 * nv + (4 if nv % 2 else 0)
            else:
                nl = struct.unpack_from("<H", pipe, p + 2)[0] if fid >= 256 else 0; q = p + 2 + (2 if fid >= 256 else 0)
                nv = struct.unpack_from("<H", pipe, q + 2)[0]; p = q + 4 + nl + 4 * nv
            ids.append(fid)
        return ids

    def _chunks(self, a, depth=0):
        b = self.b
        self.visit(("t", a), depth)
        if b[a:a + 4] != b"TREE" or b[a + 4] != 1: raise ValueError("btree")
        level, used = b[a + 5], struct.unpack_from("<H", b, a + 6)[0]
        p = a + 8 + 16  # siblings
        for _ in range(used):
            csize, mask, off = struct.unpack_from("<IIQ", b, p); p += 8 + 16  # 1-D: offset + element dim (8 + 8)
            child = self.q(p); p += 8
            if level: yield from self._chunks(child, depth + 1)
            else: yield off, csize, mask, child


def unshuffle(raw, size):
    n = len(raw) // size
    if size == 1 or n == 0: return raw
    out = bytearray(raw)
    for j in range(size): out[j:n * size:size] = raw[j * n:(j + 1) * n]
    return bytes(out)


J2000 = 946728000  # 2000-01-01 12:00:00 UTC: product_time is seconds since then
OFFSET_SCALE, OFFSET_ADD = 0.00038147554, -5.0  # flash_time_offset_of_first_event: uint16 * scale + add


def flashes(data):
    """GLM LCFA bytes -> [(lat, lon, t unix seconds)]. Flash centroids only."""
    f = H5(memoryview(data).tobytes() if not isinstance(data, bytes) else data)
    _, lat = f.read("flash_lat"); _, lon = f.read("flash_lon"); _, off = f.read("flash_time_offset_of_first_event")
    base = J2000 + f.read("product_time")[1][0]
    if not (len(lat) == len(lon) == len(off)): raise ValueError("lengths")
    return [(la, lo, base + (o & 0xFFFF) * OFFSET_SCALE + OFFSET_ADD) for la, lo, o in zip(lat, lon, off)
            if la == la and lo == lo and -90 <= la <= 90 and -180 <= lo <= 180]
