"""Builds the test photos in tests/fixtures/ (all invented data; locations are public landmarks).

EXIF is written byte-by-byte here, so the reader is tested against known values in every
container format and both byte orders. Needs Pillow only to draw the pixels.
"""
import io
import struct
import sys
from pathlib import Path

from PIL import Image, ImageDraw

OUT = Path(__file__).resolve().parent / "fixtures"


def tiff(entries0, exif=None, gps=None, thumb=None, be=False):
    """Build a TIFF/EXIF block. entries: list of (tag, type, value)."""
    e = ">" if be else "<"
    blocks = []                      # (ifd entries) laid out sequentially, data after each IFD

    def enc(typ, val):
        if typ == 2:
            b = val.encode() + b"\x00"
            return len(b), b
        if typ == 3:
            return len(val), b"".join(struct.pack(e + "H", v) for v in val)
        if typ == 4:
            return len(val), b"".join(struct.pack(e + "I", v) for v in val)
        if typ == 1 or typ == 7:
            return len(val), bytes(val)
        if typ == 5:
            return len(val), b"".join(struct.pack(e + "II", n, d) for n, d in val)
        raise ValueError(typ)

    def layout(entries, start, next_off_fn):
        n = len(entries)
        data_at = start + 2 + 12 * n + 4
        head, data = struct.pack(e + "H", n), b""
        for tag, typ, val in sorted(entries, key=lambda x: x[0]):
            cnt, raw = enc(typ, val)
            if len(raw) <= 4:
                head += struct.pack(e + "HHI", tag, typ, cnt) + raw.ljust(4, b"\x00")
            else:
                head += struct.pack(e + "HHII", tag, typ, cnt, data_at + len(data))
                data += raw + (b"\x00" if len(raw) % 2 else b"")
        return head, data

    # two-pass: compute sizes, then pointers
    def size(entries):
        h, d = layout([(t, ty, v) if t not in (0x8769, 0x8825, 0x0201) else (t, 4, [0]) for t, ty, v in entries], 0, None)
        return len(h) + 4 + len(d)

    e0 = list(entries0)
    if exif is not None:
        e0.append((0x8769, 4, [0]))
    if gps is not None:
        e0.append((0x8825, 4, [0]))
    off0 = 8
    off_exif = off0 + size(e0)
    off_gps = off_exif + (size(exif) if exif is not None else 0)
    off1 = off_gps + (size(gps) if gps is not None else 0)
    e0 = [(t, ty, [off_exif] if t == 0x8769 else [off_gps] if t == 0x8825 else v) for t, ty, v in e0]
    out = (b"MM\x00*" if be else b"II*\x00") + struct.pack(e + "I", 8)
    h, d = layout(e0, off0, None)
    out += h[:2 + 12 * len(e0)] + struct.pack(e + "I", off1 if thumb else 0) + d
    for blk, off in ((exif, off_exif), (gps, off_gps)):
        if blk is not None:
            assert len(out) == off
            h, d = layout(blk, off, None)
            out += h + struct.pack(e + "I", 0) + d if False else h[:2 + 12 * len(blk)] + struct.pack(e + "I", 0) + d
    if thumb:
        assert len(out) == off1
        ifd1 = [(0x0103, 3, [6]), (0x0201, 4, [0]), (0x0202, 4, [len(thumb)])]
        n = len(ifd1)
        thumb_at = off1 + 2 + 12 * n + 4
        ifd1 = [(t, ty, [thumb_at] if t == 0x0201 else v) for t, ty, v in ifd1]
        h, d = layout(ifd1, off1, None)
        out += h[:2 + 12 * n] + struct.pack(e + "I", 0) + thumb
    return out


def rat(x, den=1):
    return (int(round(x * den)), den)


def dms(v):
    v = abs(v)
    d = int(v)
    m = int((v - d) * 60)
    s = (v - d - m / 60) * 3600
    return [(d, 1), (m, 1), rat(s, 10000)]


def gps_ifd(lat, lon, alt=None, direction=None, date=None, time=None):
    g = [(0x0000, 1, [2, 3, 0, 0]), (1, 2, "N" if lat >= 0 else "S"), (2, 5, dms(lat)),
         (3, 2, "E" if lon >= 0 else "W"), (4, 5, dms(lon))]
    if alt is not None:
        g += [(5, 1, [1 if alt < 0 else 0]), (6, 5, [rat(abs(alt), 100)])]
    if direction is not None:
        g += [(0x10, 2, "T"), (0x11, 5, [rat(direction, 100)])]
    if date:
        g += [(0x1D, 2, date), (7, 5, [(time[0], 1), (time[1], 1), (time[2], 1)])]
    return g


def pixels(colour, label, size=(320, 240)):
    im = Image.new("RGB", size, colour)
    d = ImageDraw.Draw(im)
    d.rectangle([10, 10, size[0] - 10, size[1] - 10], outline=(255, 255, 255), width=3)
    d.text((24, 24), label, fill=(255, 255, 255))
    return im


def jpeg_with(exif_block, im):
    buf = io.BytesIO()
    im.save(buf, "JPEG", quality=70)
    b = buf.getvalue()
    app1 = b"Exif\x00\x00" + exif_block
    return b[:2] + b"\xff\xe1" + struct.pack(">H", len(app1) + 2) + app1 + b[2:]


def png_with(exif_block, im):
    buf = io.BytesIO()
    im.save(buf, "PNG")
    b = buf.getvalue()
    import zlib
    chunk = struct.pack(">I", len(exif_block)) + b"eXIf" + exif_block + struct.pack(">I", zlib.crc32(b"eXIf" + exif_block))
    i = b.index(b"IDAT") - 4
    return b[:i] + chunk + b[i:]


def webp_with(exif_block, im):
    buf = io.BytesIO()
    im.save(buf, "WEBP", exif=b"Exif\x00\x00" + exif_block)
    return buf.getvalue()


def heic_with(exif_block):
    """Minimal ISO-BMFF container: ftyp + meta(hdlr, iinf/infe 'Exif', iloc) + mdat. No image data;
    enough to exercise the HEIC metadata path the way iPhone files lay it out."""
    def box(t, payload):
        return struct.pack(">I4s", 8 + len(payload), t) + payload

    def full(t, v, payload):
        return box(t, bytes([v, 0, 0, 0]) + payload)
    exif_item = struct.pack(">I", 0) + exif_block           # 4-byte offset to TIFF header (0)
    ftyp = box(b"ftyp", b"heic" + b"\x00\x00\x00\x00" + b"mif1heic")
    hdlr = full(b"hdlr", 0, b"\x00" * 4 + b"pict" + b"\x00" * 12 + b"\x00")
    infe1 = full(b"infe", 2, struct.pack(">HH", 1, 0) + b"hvc1" + b"\x00")
    infe2 = full(b"infe", 2, struct.pack(">HH", 2, 0) + b"Exif" + b"\x00")
    iinf = full(b"iinf", 0, struct.pack(">H", 2) + infe1 + infe2)

    def build(offset):
        # iloc v1: offset_size=4, length_size=4, base_offset_size=0, index_size=0
        body = bytes([0x44, 0x00]) + struct.pack(">H", 1)
        body += struct.pack(">HHH", 2, 0, 0) + struct.pack(">H", 1) + struct.pack(">II", offset, len(exif_item))
        iloc = full(b"iloc", 1, body)
        meta = full(b"meta", 0, hdlr + iinf + iloc)
        return ftyp + meta
    head = build(0)
    off = len(head) + 8
    head = build(off)
    return head + box(b"mdat", exif_item)


def thumb_jpeg(label):
    buf = io.BytesIO()
    pixels((180, 40, 40), label, (96, 72)).save(buf, "JPEG", quality=60)
    return buf.getvalue()


def ifd0(make, model, software=None, extra=()):
    e = [(0x010F, 2, make), (0x0110, 2, model)]
    if software:
        e.append((0x0131, 2, software))
    return e + list(extra)


def exif_ifd(taken, offset="+05:00", lens=None, serial=None, w=4032, h=3024, owner=None):
    e = [(0x9003, 2, taken), (0x9011, 2, offset), (0xA002, 4, [w]), (0xA003, 4, [h])]
    if lens:
        e.append((0xA434, 2, lens))
    if serial:
        e.append((0xA431, 2, serial))
    if owner:
        e.append((0xA430, 2, owner))
    return e


IPHONE = ("Apple", "iPhone 15 Pro", "17.4.1")
# (file, format, lat, lon, alt, direction, taken, device, extras)
PHOTOS = [
    ("park-evening-1.jpg", "jpg", 43.2380, 76.9455, 812.4, 214.5, "2026:03:14 21:42:05", IPHONE, {}),
    ("park-evening-2.jpg", "jpg", 43.23815, 76.94562, 811.0, 190.0, "2026:03:21 22:10:40", IPHONE, {"thumb": True}),
    ("park-weekend.heic", "heic", 43.23790, 76.94540, 813.2, 33.0, "2026:04:05 11:03:12", IPHONE, {}),
    ("campus-1.jpg", "jpg", 43.2349, 76.9095, 870.0, 95.0, "2026:03:16 10:15:00", IPHONE, {}),
    ("campus-2.jpg", "jpg", 43.23502, 76.90961, 869.5, None, "2026:03:17 13:40:22", IPHONE, {"be": True}),
    ("campus-3.webp", "webp", 43.23485, 76.90940, None, None, "2026:03:18 16:05:51", ("Samsung", "Galaxy S23", None), {}),
    ("cafe.jpg", "jpg", 43.2566, 76.9286, 790.0, 300.0, "2026:03:19 18:30:10", IPHONE, {}),
    ("kok-tobe.png", "png", 43.2330, 76.9750, 1100.0, None, "2026:04:12 17:20:00", ("Samsung", "Galaxy S23", None), {}),
    ("astana-baiterek.jpg", "jpg", 51.1283, 71.4305, 352.0, 10.0, "2026:05:02 12:00:30",
     ("Canon", "Canon EOS R6", "Adobe Lightroom Classic 13.2 (Windows)"), {"lens": "RF24-105mm F4 L IS USM", "serial": "082021001234", "owner": "A. Example"}),
    ("astana-khan-shatyr.jpg", "jpg", 51.1325, 71.4036, 350.0, None, "2026:05:02 19:45:10",
     ("Canon", "Canon EOS R6", "Adobe Lightroom Classic 13.2 (Windows)"), {"lens": "RF24-105mm F4 L IS USM", "serial": "082021001234"}),
    ("turkistan.tif", "tif", 43.2930, 68.2700, -20.5, None, "2026:06:20 08:15:00", ("Apple", "iPhone 15 Pro", "17.5"), {}),
    ("screenshot-no-gps.jpg", "jpg", None, None, None, None, "2026:06:01 09:00:00", IPHONE, {}),
]


def main():
    OUT.mkdir(exist_ok=True)
    for name, kind, lat, lon, alt, direction, taken, (make, model, sw), x in PHOTOS:
        gps = gps_ifd(lat, lon, alt, direction, taken[:10], (int(taken[11:13]) - 5) % 24 and (int(taken[11:13]) - 5) % 24 or 0,) if False else (
            gps_ifd(lat, lon, alt, direction, taken[:10], ((int(taken[11:13]) - 5) % 24, int(taken[14:16]), int(taken[17:19])))
            if lat is not None else None)
        blk = tiff(ifd0(make, model, sw), exif_ifd(taken, lens=x.get("lens"), serial=x.get("serial"), owner=x.get("owner")),
                   gps, thumb_jpeg(name) if x.get("thumb") else None, be=x.get("be", False))
        im = pixels((40, 60, 90), name)
        data = {"jpg": lambda: jpeg_with(blk, im), "png": lambda: png_with(blk, im), "webp": lambda: webp_with(blk, im),
                "heic": lambda: heic_with(blk), "tif": lambda: blk}[kind]()
        (OUT / name).write_bytes(data)
    buf = io.BytesIO()
    pixels((90, 40, 40), "no metadata").save(buf, "JPEG")
    (OUT / "clean.jpg").write_bytes(buf.getvalue())
    (OUT / "notes.txt").write_text("not an image\n")
    print("wrote", len(PHOTOS) + 2, "fixtures to", OUT)


if __name__ == "__main__":
    sys.exit(main())
