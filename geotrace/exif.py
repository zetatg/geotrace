"""Dependency-free EXIF reader for JPEG, HEIC/HEIF/AVIF, PNG, WebP and TIFF.

Reads the fields that matter for privacy: GPS position, altitude and camera direction,
when the photo was taken, the device and its serial numbers, editing software, owner
names and whether a thumbnail is embedded. docs/geotrace.js mirrors this file.
"""
from __future__ import annotations

import math
import struct

TAGS_0 = {0x010F: "make", 0x0110: "model", 0x0131: "software", 0x0132: "modified", 0x013B: "artist",
          0x013C: "host_computer", 0x8298: "copyright"}
TAGS_EXIF = {0x9003: "taken", 0x9011: "offset", 0xA434: "lens", 0xA431: "serial", 0xA435: "lens_serial",
             0xA430: "owner", 0xA420: "unique_id", 0xA002: "width", 0xA003: "height"}
FIELDS = ["format", "lat", "lon", "alt", "direction", "gps_time", "taken", "offset", "make", "model", "software",
          "modified", "lens", "serial", "lens_serial", "owner", "artist", "host_computer", "copyright", "unique_id",
          "width", "height", "thumbnail"]
SIZES = {1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8}


def _r7(x):
    return math.floor(x * 1e7 + 0.5) / 1e7


def _r1(x):  # same half-up rule as the JS port (Python's round() is half-even)
    return math.floor(x * 10 + 0.5) / 10


class _Tiff:
    def __init__(self, b):
        if b[:2] == b"II":
            self.e = "<"
        elif b[:2] == b"MM":
            self.e = ">"
        else:
            raise ValueError("not TIFF")
        self.b = b

    def u16(self, o):
        return struct.unpack_from(self.e + "H", self.b, o)[0]

    def u32(self, o):
        return struct.unpack_from(self.e + "I", self.b, o)[0]

    def ifd(self, off):
        """{tag: value}; values decoded to str / int / [floats]."""
        out = {}
        if off <= 0 or off + 2 > len(self.b):
            return out, 0
        n = self.u16(off)
        for k in range(min(n, 512)):
            e = off + 2 + k * 12
            if e + 12 > len(self.b):
                break
            tag, typ, cnt = self.u16(e), self.u16(e + 2), self.u32(e + 4)
            size = SIZES.get(typ, 0) * cnt
            if size == 0 or size > 1 << 20:
                continue
            p = e + 8 if size <= 4 else self.u32(e + 8)
            if p + size > len(self.b):
                continue
            try:
                out[tag] = self._val(typ, cnt, p)
            except (struct.error, ValueError):
                pass
        nxt_at = off + 2 + n * 12
        nxt = self.u32(nxt_at) if nxt_at + 4 <= len(self.b) else 0
        return out, nxt

    def _val(self, typ, cnt, p):
        b, e = self.b, self.e
        if typ == 2:
            return b[p:p + cnt].split(b"\x00", 1)[0].decode("utf-8", "replace").strip()
        if typ == 7:
            return b[p:p + cnt]
        if typ in (1,):
            return list(b[p:p + cnt])
        if typ == 3:
            return [struct.unpack_from(e + "H", b, p + 2 * i)[0] for i in range(cnt)]
        if typ in (4, 9):
            return [struct.unpack_from(e + ("I" if typ == 4 else "i"), b, p + 4 * i)[0] for i in range(cnt)]
        vals = []
        for i in range(cnt):
            num, den = struct.unpack_from(e + ("II" if typ == 5 else "ii"), b, p + 8 * i)
            vals.append(num / den if den else 0.0)
        return vals


def _first(v):
    return v[0] if isinstance(v, list) and v else v


def _dms(v, ref):
    if not isinstance(v, list) or len(v) < 3:
        return None
    x = v[0] + v[1] / 60 + v[2] / 3600
    return -x if ref in ("S", "W") else x


def parse_tiff(b):
    """Read an EXIF/TIFF block. Returns a dict with any of FIELDS that are present."""
    t = _Tiff(b)
    if t.u16(2) != 42:
        raise ValueError("bad TIFF magic")
    out = {}
    ifd0, ifd1_off = t.ifd(t.u32(4))
    for tag, name in TAGS_0.items():
        if isinstance(ifd0.get(tag), str) and ifd0[tag]:
            out[name] = ifd0[tag]
    if 0x8769 in ifd0:
        ex, _ = t.ifd(_first(ifd0[0x8769]))
        for tag, name in TAGS_EXIF.items():
            v = ex.get(tag)
            if isinstance(v, str) and v:
                out[name] = v
            elif isinstance(v, list) and v and name in ("width", "height"):
                out[name] = int(v[0])
    if 0x8825 in ifd0:
        g, _ = t.ifd(_first(ifd0[0x8825]))
        lat, lon = _dms(g.get(2), g.get(1)), _dms(g.get(4), g.get(3))
        if lat is not None and lon is not None and not (lat == 0 and lon == 0) and -90 <= lat <= 90 and -180 <= lon <= 180:
            out["lat"], out["lon"] = _r7(lat), _r7(lon)
        if isinstance(g.get(6), list) and g[6]:
            ref = _first(g.get(5)) if g.get(5) is not None else 0
            if isinstance(ref, (bytes, bytearray)):
                ref = ref[0] if ref else 0
            out["alt"] = _r1(-g[6][0] if ref == 1 else g[6][0])
        if isinstance(g.get(0x11), list) and g[0x11]:
            out["direction"] = _r1(g[0x11][0])
        if isinstance(g.get(0x1D), str) and isinstance(g.get(7), list) and len(g[7]) >= 3:
            h, m, s = g[7][:3]
            out["gps_time"] = f"{g[0x1D].replace(':', '-')} {int(h):02d}:{int(m):02d}:{int(s):02d} UTC"
    if ifd1_off:
        ifd1, _ = t.ifd(ifd1_off)
        if 0x0201 in ifd1 and 0x0202 in ifd1 and _first(ifd1[0x0202]):
            out["thumbnail"] = True
    return out


def _jpeg(b):
    i = 2
    while i + 4 <= len(b):
        if b[i] != 0xFF:
            return None
        m = b[i + 1]
        if m in (0xD9, 0xDA):
            return None
        ln = struct.unpack_from(">H", b, i + 2)[0]
        if m == 0xE1 and b[i + 4:i + 10] == b"Exif\x00\x00":
            return b[i + 10:i + 2 + ln]
        i += 2 + ln
    return None


def _png(b):
    i = 8
    while i + 8 <= len(b):
        ln, typ = struct.unpack_from(">I4s", b, i)
        if typ == b"eXIf":
            return b[i + 8:i + 8 + ln]
        if typ == b"IEND":
            return None
        i += 12 + ln
    return None


def _webp(b):
    i = 12
    while i + 8 <= len(b):
        typ, ln = b[i:i + 4], struct.unpack_from("<I", b, i + 4)[0]
        if typ == b"EXIF":
            d = b[i + 8:i + 8 + ln]
            return d[6:] if d.startswith(b"Exif\x00\x00") else d
        i += 8 + ln + (ln & 1)
    return None


def _boxes(b, s, e):
    while s + 8 <= e:
        size, typ = struct.unpack_from(">I4s", b, s)
        hdr = 8
        if size == 1:
            size, hdr = struct.unpack_from(">Q", b, s + 8)[0], 16
        elif size == 0:
            size = e - s
        if size < hdr or s + size > e:
            return
        yield typ, s + hdr, s + size
        s += size


def _heif(b):
    """Find the 'Exif' item in an ISO-BMFF (HEIC/HEIF/AVIF) file via meta/iinf/iloc."""
    meta = next(((s, e) for t, s, e in _boxes(b, 0, len(b)) if t == b"meta"), None)
    if not meta:
        return None
    ms = meta[0] + 4                                    # full box: version+flags
    exif_id, locs = None, {}
    for t, s, e in _boxes(b, ms, meta[1]):
        if t == b"iinf":
            v = b[s]
            p = s + 4
            p += 2 if v == 0 else 4                     # entry count
            for t2, s2, e2 in _boxes(b, p, e):
                if t2 != b"infe":
                    continue
                iv = b[s2]
                if iv >= 2:
                    q = s2 + 4
                    iid = struct.unpack_from(">H" if iv == 2 else ">I", b, q)[0]
                    q += 2 if iv == 2 else 4
                    q += 2                              # protection index
                    if b[q:q + 4] == b"Exif":
                        exif_id = iid
        elif t == b"iloc":
            v = b[s]
            p = s + 4
            a, c = b[p], b[p + 1]
            off_sz, len_sz, base_sz = a >> 4, a & 15, c >> 4
            idx_sz = c & 15 if v in (1, 2) else 0
            p += 2
            cnt = struct.unpack_from(">H" if v < 2 else ">I", b, p)[0]
            p += 2 if v < 2 else 4

            def rd(n):
                nonlocal p
                val = int.from_bytes(b[p:p + n], "big") if n else 0
                p += n
                return val
            for _ in range(cnt):
                iid = rd(2 if v < 2 else 4)
                if v in (1, 2):
                    rd(2)                               # construction method
                rd(2)                                   # data reference index
                base = rd(base_sz)
                ext = []
                for _ in range(rd(2)):
                    if idx_sz:
                        rd(idx_sz)
                    ext.append((base + rd(off_sz), rd(len_sz)))
                locs[iid] = ext
    if exif_id is None or exif_id not in locs:
        return None
    data = b"".join(b[o:o + n] for o, n in locs[exif_id])
    if len(data) < 4:
        return None
    skip = struct.unpack_from(">I", data, 0)[0]         # offset to the TIFF header
    return data[4 + skip:]


def detect(b):
    if b[:3] == b"\xff\xd8\xff":
        return "JPEG"
    if b[:8] == b"\x89PNG\r\n\x1a\n":
        return "PNG"
    if b[:4] == b"RIFF" and b[8:12] == b"WEBP":
        return "WebP"
    if b[4:8] == b"ftyp":
        brand = b[8:12]
        return "AVIF" if brand in (b"avif", b"avis") else "HEIC"
    if b[:4] in (b"II*\x00", b"MM\x00*"):
        return "TIFF"
    return None


def read(b: bytes):
    """Metadata dict for an image's bytes; {'format': None} if not a supported image."""
    fmt = detect(b)
    out = {"format": fmt}
    if not fmt:
        return out
    try:
        block = {"JPEG": _jpeg, "PNG": _png, "WebP": _webp, "HEIC": _heif, "AVIF": _heif,
                 "TIFF": lambda x: x}[fmt](b)
        if block:
            out.update(parse_tiff(block))
    except (ValueError, struct.error, IndexError):
        pass
    return out
