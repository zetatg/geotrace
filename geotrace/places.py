"""Group photos into places and export them (GeoJSON, KML for Google My Maps/Earth, CSV).

Places carry no category of their own: the person marks them. A "project" stores the
categories they create ({id, name, color}) and which place belongs to which, keyed by place id.
"""
from __future__ import annotations

import csv
import io
import math
from xml.sax.saxutils import escape

RADIUS_M = 75   # photos within this distance of a place's first photo join that place


def haversine(a_lat, a_lon, b_lat, b_lon):
    r = 6371008.8
    p1, p2 = math.radians(a_lat), math.radians(b_lat)
    dp, dl = p2 - p1, math.radians(b_lon - a_lon)
    h = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(min(1.0, math.sqrt(h)))


def place_id(lat, lon):
    return f"{lat:.4f},{lon:.4f}"


def group(photos, radius=RADIUS_M):
    """photos: dicts with at least name, lat, lon (and optionally taken). Returns places in order."""
    pts = sorted((p for p in photos if p.get("lat") is not None and p.get("lon") is not None),
                 key=lambda p: (p.get("taken") or "", p["name"]))
    places = []
    for p in pts:
        for pl in places:
            if haversine(pl["lat"], pl["lon"], p["lat"], p["lon"]) <= radius:
                pl["photos"].append(p["name"])
                break
        else:
            places.append({"id": place_id(p["lat"], p["lon"]), "lat": p["lat"], "lon": p["lon"], "photos": [p["name"]]})
    by_name = {p["name"]: p for p in pts}
    for pl in places:
        times = sorted(by_name[n]["taken"] for n in pl["photos"] if by_name[n].get("taken"))
        pl["first"], pl["last"] = (times[0], times[-1]) if times else (None, None)
        pl["devices"] = sorted({device(by_name[n]) for n in pl["photos"]} - {""})
    return places


def device(p):
    make, model = (p.get("make") or "").strip(), (p.get("model") or "").strip()
    if model.lower().startswith(make.lower()):
        return model
    return " ".join(x for x in (make, model) if x)


def carry_over(project, places, radius=RADIUS_M):
    """Adding photos can change a place's anchor (and so its id). Move categories and notes
    from ids that no longer exist to the place now covering that spot."""
    ids = {pl["id"] for pl in places}
    for key in ("assign", "notes"):
        d = project.get(key) or {}
        for old in [k for k in d if k not in ids]:
            try:
                lat, lon = map(float, old.split(","))
            except ValueError:
                continue
            new = next((pl["id"] for pl in places if haversine(lat, lon, pl["lat"], pl["lon"]) <= radius), None)
            if new and new not in d:
                d[new] = d.pop(old)
    return project


def google_maps_url(lat, lon):
    return f"https://www.google.com/maps/search/?api=1&query={lat},{lon}"


def street_view_url(lat, lon, heading=None):
    u = f"https://www.google.com/maps/@?api=1&map_action=pano&viewpoint={lat},{lon}"
    return u + (f"&heading={heading:g}" if heading is not None else "")


def _cat(project, pid):
    project = project or {}
    cid = (project.get("assign") or {}).get(pid)
    return next((c for c in project.get("categories") or [] if c["id"] == cid), None)


def to_geojson(places, project=None):
    feats = []
    for pl in places:
        c = _cat(project, pl["id"])
        feats.append({"type": "Feature", "geometry": {"type": "Point", "coordinates": [pl["lon"], pl["lat"]]},
                      "properties": {"id": pl["id"], "name": pl.get("name") or None, "category": c["name"] if c else None,
                                     "marker-color": c["color"] if c else "#8a8a94",
                                     "note": ((project or {}).get("notes") or {}).get(pl["id"], ""),
                                     "photos": pl["photos"], "count": len(pl["photos"]),
                                     "first": pl["first"], "last": pl["last"], "devices": pl["devices"]}})
    return {"type": "FeatureCollection", "features": feats}


def _kml_color(hexcol):
    h = hexcol.lstrip("#")
    return "ff" + h[4:6] + h[2:4] + h[0:2]        # KML is aabbggrr


def to_kml(places, project=None, title="geotrace"):
    project = project or {}
    cats = project.get("categories") or []
    out = ['<?xml version="1.0" encoding="UTF-8"?>', '<kml xmlns="http://www.opengis.net/kml/2.2"><Document>',
           f"<name>{escape(title)}</name>",
           '<Style id="none"><IconStyle><color>ff948a8a</color></IconStyle></Style>']
    for c in cats:
        out.append(f'<Style id="c-{escape(c["id"])}"><IconStyle><color>{_kml_color(c["color"])}</color></IconStyle></Style>')
    groups = [(c, [p for p in places if _cat(project, p["id"]) is c]) for c in cats]
    groups.append((None, [p for p in places if _cat(project, p["id"]) is None]))
    for c, pls in groups:
        if not pls:
            continue
        out.append(f"<Folder><name>{escape(c['name'] if c else 'Uncategorised')}</name>")
        for pl in pls:
            note = (project.get("notes") or {}).get(pl["id"], "")
            desc = f"{len(pl['photos'])} photo(s): {', '.join(pl['photos'])}" if pl["photos"] else "Pin you placed"
            if pl["first"]:
                desc += f"\nFrom {pl['first']} to {pl['last']}"
            if note:
                desc += f"\nNote: {note}"
            out.append(f"<Placemark><name>{escape(pl.get('name') or (c['name'] if c else pl['id']))}</name>"
                       f"<description>{escape(desc)}</description>"
                       f"<styleUrl>#{'c-' + escape(c['id']) if c else 'none'}</styleUrl>"
                       f"<Point><coordinates>{pl['lon']},{pl['lat']},0</coordinates></Point></Placemark>")
        out.append("</Folder>")
    out.append("</Document></kml>")
    return "\n".join(out)


CSV_COLS = ["name", "format", "lat", "lon", "alt", "direction", "taken", "offset", "make", "model", "software",
            "lens", "serial", "owner", "thumbnail", "place", "category"]


def _cell(v):
    if v is None:
        return ""
    if isinstance(v, float) and v.is_integer():
        return str(int(v))          # 352.0 -> "352", as JavaScript prints it
    return v


def to_csv(photos, places, project=None):
    where = {n: pl["id"] for pl in places for n in pl["photos"]}
    buf = io.StringIO()
    w = csv.writer(buf, lineterminator="\n")
    w.writerow(CSV_COLS)
    for p in photos:
        pid = where.get(p["name"])
        c = _cat(project, pid) if pid else None
        row = {**p, "place": pid or "", "category": c["name"] if c else ""}
        w.writerow([_cell(row.get(k)) for k in CSV_COLS])
    return buf.getvalue()
