"""geotrace — see where your photos say they were taken, and what else they give away.

  geotrace ~/Pictures/trip                 scan a folder (recursively) and print a report
  geotrace a.jpg b.heic --geojson map.geojson
  geotrace photos/ --kml places.kml --project geotrace-project.json
                                           KML with your categories, for Google My Maps / Earth
  geotrace photos/ --csv photos.csv --json
  geotrace trip.geotrace --kml trip.kml    open a project saved by the web page (photos + pins)
  geotrace photos/ --save trip.geotrace    bundle photos into a project the web page can open

Project files come from the web page: .geotrace (with photos) or .json (categories, pins,
notes and drawings only). Nothing is uploaded anywhere: everything is read locally.
"""
import argparse
import json
import os
import sys

from . import __version__, exif, places
from . import project as proj

EXTS = {".jpg", ".jpeg", ".heic", ".heif", ".avif", ".png", ".webp", ".tif", ".tiff", ".dng"}


def c(text, code):
    return text if not sys.stdout.isatty() else f"\033[{code}m{text}\033[0m"


def collect(paths):
    """-> (list of (name, path_or_None, bytes_or_None), bundled project or None)"""
    files, bundled = [], None
    for p in paths:
        if p.lower().endswith(".geotrace") and os.path.isfile(p):
            bundled, inner = proj.read_bundle(p)
            files += [(n, None, data) for n, data in inner]
        elif os.path.isdir(p):
            for root, _dirs, names in os.walk(p):
                files += [(n, os.path.join(root, n), None) for n in sorted(names) if os.path.splitext(n)[1].lower() in EXTS]
        else:
            files.append((os.path.basename(p), p, None))
    return files, bundled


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
    for name, path, data in files:
        try:
            if data is None:
                with open(path, "rb") as fh:
                    data = fh.read()
        except OSError as e:
            skipped.append((path, str(e)))
            continue
        meta = exif.read(data)
        if not meta.get("format"):
            skipped.append((path or name, "not a supported image"))
            continue
        photos.append({"name": unique_name(name, photos), "path": path, "_bytes": data, **meta})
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
    ap.add_argument("--project", help="project file from the web page (.json or .geotrace)")
    ap.add_argument("--save", metavar="FILE", help="write a .geotrace project (photos + project) the web page can open")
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

    files, bundled = collect(a.paths)
    photos, skipped = scan(files)
    project = proj.normalize(bundled or {})
    if a.project:
        if a.project.lower().endswith(".geotrace"):
            project = proj.read_bundle(a.project)[0]
        else:
            with open(a.project, encoding="utf-8") as fh:
                project = proj.normalize(json.load(fh))
    if not photos and not project["pins"]:
        print("geotrace: no supported images found", file=sys.stderr)
        return 1
    pls = proj.build_places(photos, project, a.radius)
    places.carry_over(project, pls, a.radius)
    if a.save:
        proj.write_bundle(a.save, project, [(p["name"], p["_bytes"]) for p in photos])
    applied = [{k: v for k, v in p.items() if k not in ("path", "_bytes", "manual")} for p in proj.apply(photos, project)]

    for path, data in ((a.geojson, lambda: json.dumps(places.to_geojson(pls, project), indent=1)),
                       (a.kml, lambda: places.to_kml(pls, project)),
                       (a.csv, lambda: places.to_csv(applied, pls, project))):
        if path:
            with open(path, "w", encoding="utf-8", newline="") as fh:
                fh.write(data())

    if a.json:
        print(json.dumps({"photos": [{k: v for k, v in p.items() if k not in ("path", "_bytes")} for p in photos],
                          "places": pls, "skipped": [{"file": f, "reason": r} for f, r in skipped]}, indent=2))
        return 0

    if not photos:
        print(f"\n{len(project['pins'])} pin(s) in the project, no photos")
    n, rows = leaks(photos) if photos else (0, [])
    if photos:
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
        label = (pl.get("name") + ", " if pl.get("name") else "") + (cat["name"] if cat else "uncategorised")
        when = f"{pl['first'][:10].replace(':', '-')}" + (f" → {pl['last'][:10].replace(':', '-')}" if pl["last"] != pl["first"] else "") if pl["first"] else ""
        what = f"{len(pl['photos']):>3} photo(s)" if pl["photos"] else "  your pin  "
        print(f"  {pl['lat']:>10.5f}, {pl['lon']:<11.5f} {what}  {when:25} [{label}]")
        print(f"      {places.google_maps_url(pl['lat'], pl['lon'])}")
    if project["drawings"]:
        print(f"\n  {len(project['drawings'])} drawing(s): " + ", ".join(
            f"{d.get('label') or d['type']} {proj.fmt_distance(d['r']) if d['type'] == 'circle' else proj.fmt_area(proj.polygon_area(d['pts'])) if d['type'] == 'area' else proj.fmt_distance(proj.path_length(d['pts']))}"
            for d in project["drawings"]))
    if a.save:
        print(f"\n  Saved {a.save} ({len(photos)} photo(s)); open it on the web page.")
    no_gps = [p["name"] for p in proj.apply(photos, project) if p.get("lat") is None]
    if no_gps:
        print(f"\n  No location in: {', '.join(no_gps[:10])}{' …' if len(no_gps) > 10 else ''}")
    print("\n  Strip this before sharing: https://zetatg.github.io/scrub/\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
