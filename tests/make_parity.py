"""Regenerate tests/parity.json from the Python implementation (run after changing logic)."""
import copy
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from geotrace import exif, places, project as proj  # noqa: E402

FX = ROOT / "tests" / "fixtures"
PROJECT_V2 = {"categories": [{"id": "c1", "name": "Uni", "color": "#5ab4f2"}], "assign": {"m-1": "c1"},
              "notes": {"m-1": "library"}, "pins": [{"id": "m-1", "lat": 43.2361, "lon": 76.9101, "name": "Library"}],
              "moved": {"screenshot-no-gps.jpg": {"lat": 43.24, "lon": 76.93}, "cafe.jpg": {"lat": 43.25661234567, "lon": 76.9286}, "bad.jpg": {"lat": "x"}},
              "drawings": []}
SHAPES = [[[43.234, 76.908], [43.236, 76.908], [43.236, 76.911], [43.234, 76.911]],
          [[51.1283, 71.4305], [43.238, 76.9455], [43.293, 68.27]], [[0, 0], [0, 1], [1, 1]], [[1, 1]]]
PROJECT = {"version": 1, "categories": [{"id": "home", "name": "Home & <family>", "color": "#f2555a"},
                                        {"id": "uni", "name": "Uni", "color": "#5ab4f2"}],
           "assign": {"43.2380,76.9455": "home", "43.2349,76.9095": "uni", "51.1283,71.4305": "missing-cat"},
           "notes": {"43.2349,76.9095": 'IITU, "main" building'}}


def photos():
    return [{"name": f.name, **exif.read(f.read_bytes())} for f in sorted(FX.iterdir()) if f.is_file()]


if __name__ == "__main__":
    ph = photos()
    pls = places.group(ph)
    usable = [p for p in ph if p.get("format")]
    moved = copy.deepcopy(PROJECT)
    moved["assign"] = {"43.2381,76.9456": "home", "0.0,0.0": "uni", "junk": "uni"}
    moved["notes"] = {"43.2381,76.9456": "old id"}
    out = {
        "read": {p["name"]: {k: v for k, v in p.items() if k != "name"} for p in ph},
        "places": pls,
        "places_radius_5km": places.group(ph, 5000),
        "carry_over": places.carry_over(moved, pls),
        "geojson": places.to_geojson(pls, PROJECT),
        "kml": places.to_kml(pls, PROJECT),
        "csv": places.to_csv(usable, pls, PROJECT),
        "project": PROJECT,
        "devices": {p["name"]: places.device(p) for p in ph},
        "normalized": proj.normalize({"categories": [], "assign": {}, "extra": 1}),
        "applied": proj.apply(ph, PROJECT_V2),
        "built": proj.build_places(ph, PROJECT_V2),
        "geojson_v2": places.to_geojson(proj.build_places(ph, PROJECT_V2), PROJECT_V2),
        "kml_v2": places.to_kml(proj.build_places(ph, PROJECT_V2), PROJECT_V2),
        "project_v2": PROJECT_V2,
        "measures": [{"pts": s_, "length": proj.path_length(s_), "area": proj.polygon_area(s_),
                      "fl": proj.fmt_distance(proj.path_length(s_)), "fa": proj.fmt_area(proj.polygon_area(s_))} for s_ in SHAPES],
    }
    (ROOT / "tests" / "parity.json").write_text(json.dumps(out, indent=1, ensure_ascii=False), encoding="utf-8")
    print("wrote tests/parity.json")
