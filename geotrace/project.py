"""geotrace projects: your categories, notes, hand-placed pins, moved photos and drawings,
optionally bundled with the photos themselves in one .geotrace file (a plain ZIP:
project.json + photos/<name>). docs/geotrace.js mirrors the logic.
"""
from __future__ import annotations

import json
import math
import zipfile

from . import places

VERSION = 2
R = 6371008.8


def blank():
    return {"version": VERSION, "categories": [], "assign": {}, "notes": {}, "pins": [], "moved": {}, "drawings": []}


def normalize(p):
    """Fill in missing fields (v1 projects only had categories/assign/notes)."""
    out = blank()
    for k in out:
        if k in (p or {}) and k != "version":
            out[k] = p[k]
    return out


def _r7(x):
    return math.floor(x * 1e7 + 0.5) / 1e7


def apply(photos, project):
    """Photos with any hand-set positions applied (marked manual=True)."""
    moved = (project or {}).get("moved") or {}
    out = []
    for ph in photos:
        m = moved.get(ph["name"])
        if m and isinstance(m.get("lat"), (int, float)) and isinstance(m.get("lon"), (int, float)):
            ph = {**ph, "lat": _r7(m["lat"]), "lon": _r7(m["lon"]), "manual": True}
        out.append(ph)
    return out


def build_places(photos, project, radius=places.RADIUS_M):
    """Photo places (after hand-set positions) followed by your own pins."""
    pls = places.group(apply(photos, project), radius)
    for pin in (project or {}).get("pins") or []:
        pls.append({"id": pin["id"], "lat": pin["lat"], "lon": pin["lon"], "photos": [], "first": None,
                    "last": None, "devices": [], "name": pin.get("name") or ""})
    return pls


# --- measuring -------------------------------------------------------------------------

def path_length(pts):
    return sum(places.haversine(a[0], a[1], b[0], b[1]) for a, b in zip(pts, pts[1:]))


def polygon_area(pts):
    """Area in m² of a lat/lon polygon on a sphere (Chamberlain & Duquette)."""
    if len(pts) < 3:
        return 0.0
    total = 0.0
    for i in range(len(pts)):
        (la1, lo1), (la2, lo2) = pts[i], pts[(i + 1) % len(pts)]
        total += math.radians(lo2 - lo1) * (2 + math.sin(math.radians(la1)) + math.sin(math.radians(la2)))
    return abs(total * R * R / 2)


def fmt_distance(m):
    if m < 1000:
        return f"{m:.0f} m"
    return f"{m / 1000:.2f} km" if m < 100000 else f"{m / 1000:.0f} km"


def fmt_area(m2):
    return f"{m2:.0f} m²" if m2 < 1e5 else f"{m2 / 1e6:.2f} km²"


# --- .geotrace bundles -----------------------------------------------------------------

def read_bundle(path):
    """-> (project, [(name, bytes)])"""
    with zipfile.ZipFile(path) as z:
        project = normalize(json.loads(z.read("project.json").decode("utf-8")))
        files = [(n[len("photos/"):], z.read(n)) for n in z.namelist() if n.startswith("photos/") and not n.endswith("/")]
    return project, files


def write_bundle(path, project, files):
    with zipfile.ZipFile(path, "w", zipfile.ZIP_STORED) as z:   # photos are already compressed
        z.writestr("project.json", json.dumps(normalize(project), ensure_ascii=False, indent=1))
        for name, data in files:
            z.writestr("photos/" + name, data)
