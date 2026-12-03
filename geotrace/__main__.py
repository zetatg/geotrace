"""geotrace — see where your photos say they were taken, and what else they give away.

  geotrace ~/Pictures/trip                 scan a folder (recursively) and print a report
  geotrace a.jpg b.heic --geojson map.geojson
  geotrace photos/ --kml places.kml --project geotrace-project.json
                                           KML with your categories, for Google My Maps / Earth
  geotrace photos/ --csv photos.csv --json

The project file is the one the web page exports (your categories, colours and notes).
Nothing is uploaded anywhere: everything is read locally.
"""
import argparse
import json
import os
import sys

from . import __version__, exif, places

EXTS = {".jpg", ".jpeg", ".heic", ".heif", ".avif", ".png", ".webp", ".tif", ".tiff", ".dng"}


def c(text, code):
    return text if not sys.stdout.isatty() else f"\033[{code}m{text}\033[0m"


def collect(paths):
    files = []
    for p in paths:
        if os.path.isdir(p):
            for root, _dirs, names in os.walk(p):
                files += [os.path.join(root, n) for n in sorted(names) if os.path.splitext(n)[1].lower() in EXTS]
        else:
            files.append(p)
    return files


def unique_name(name, photos):
    """Same rule as the web page: 'IMG_1.jpg', 'IMG_1.jpg (2)', ..."""
    taken = {p["name"] for p in photos}
    if name not in taken:
        return name
    i = 2
    while f"{name} ({i})" in taken:
        i += 1
    return f"{name} ({i})"


def scan(files):
    photos, skipped = [], []
    for f in files:
        try:
            with open(f, "rb") as fh:
                meta = exif.read(fh.read())
        except OSError as e:
            skipped.append((f, str(e)))
            continue
        if not meta.get("format"):
            skipped.append((f, "not a supported image"))
            continue
        photos.append({"name": unique_name(os.path.basename(f), photos), "path": f, **meta})
    return photos, skipped


def leaks(photos):
    n = len(photos)
    count = lambda k: sum(1 for p in photos if p.get(k))
    rows = [("GPS location", count("lat")), ("Date & time taken", count("taken")),
            ("Device make/model", count("model")), ("Camera direction", count("direction")),
            ("Altitude", sum(1 for p in photos if p.get("alt") is not None)),
            ("Serial number", count("serial")), ("Owner / artist name", sum(1 for p in photos if p.get("owner") or p.get("artist"))),
            ("Software / OS version", count("software")), ("Embedded thumbnail", count("thumbnail"))]
    return n, [(k, v) for k, v in rows if v]


def main(argv=None):
    ap = argparse.ArgumentParser(prog="geotrace", description="See where your photos say they were taken.")
    ap.add_argument("paths", nargs="*", help="photos and/or folders")
    ap.add_argument("--project", help="project JSON exported from the web page (categories, notes)")
    ap.add_argument("--geojson", metavar="FILE")
    ap.add_argument("--kml", metavar="FILE", help="for Google My Maps / Google Earth")
    ap.add_argument("--csv", metavar="FILE")
    ap.add_argument("--radius", type=float, default=places.RADIUS_M, help="metres for grouping photos into one place (default 75)")
    ap.add_argument("--json", action="store_true")
    ap.add_argument("--version", action="version", version=__version__)
    a = ap.parse_args(argv)
    if not a.paths:
        ap.print_help()
        return 0

    photos, skipped = scan(collect(a.paths))
    if not photos:
        print("geotrace: no supported images found", file=sys.stderr)
        return 1
    pls = places.group(photos, a.radius)
    project = {}
    if a.project:
        with open(a.project, encoding="utf-8") as fh:
            project = places.carry_over(json.load(fh), pls, a.radius)

    for path, data in ((a.geojson, lambda: json.dumps(places.to_geojson(pls, project), indent=1)),
                       (a.kml, lambda: places.to_kml(pls, project)),
                       (a.csv, lambda: places.to_csv(photos, pls, project))):
        if path:
            with open(path, "w", encoding="utf-8", newline="") as fh:
                fh.write(data())

    if a.json:
        print(json.dumps({"photos": [{k: v for k, v in p.items() if k != "path"} for p in photos],
                          "places": pls, "skipped": [{"file": f, "reason": r} for f, r in skipped]}, indent=2))
        return 0

    n, rows = leaks(photos)
    print(f"\n{c(f'{n} photo(s) read', '1')}" + (f", {len(skipped)} skipped" if skipped else ""))
    for k, v in rows:
        bar = "█" * max(1, round(20 * v / n))
        print(f"  {k:22} {v:>4}/{n}  {c(bar, 33)}")
    serials = sorted({p["serial"] for p in photos if p.get("serial")})
    devices = sorted({places.device(p) for p in photos} - {""})
    if devices:
        print(f"\n  Devices: {', '.join(devices)}")
    if serials:
        print(f"  {c('Serial numbers', 31)}: {', '.join(serials)} (links photos to one specific camera)")
    cats = {cc["id"]: cc for cc in project.get("categories", [])}
    print(f"\n{c(f'{len(pls)} place(s)', '1')}")
    for pl in pls:
        cat = cats.get((project.get("assign") or {}).get(pl["id"]))
        label = cat["name"] if cat else "uncategorised"
        when = f"{pl['first'][:10].replace(':', '-')}" + (f" → {pl['last'][:10].replace(':', '-')}" if pl["last"] != pl["first"] else "") if pl["first"] else ""
        print(f"  {pl['lat']:>10.5f}, {pl['lon']:<11.5f} {len(pl['photos']):>3} photo(s)  {when:25} [{label}]")
        print(f"      {places.google_maps_url(pl['lat'], pl['lon'])}")
    no_gps = [p["name"] for p in photos if p.get("lat") is None]
    if no_gps:
        print(f"\n  No location in: {', '.join(no_gps[:10])}{' …' if len(no_gps) > 10 else ''}")
    print("\n  Strip this before sharing: https://zetatg.github.io/scrub/\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
