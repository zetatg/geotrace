import io
import json
import os
import random
import sys
import tempfile
import unittest
import xml.etree.ElementTree as ET
from contextlib import redirect_stdout, redirect_stderr
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "tests"))

from geotrace import exif, places  # noqa: E402
from geotrace.__main__ import main  # noqa: E402
from make_parity import PROJECT, photos  # noqa: E402

FX = ROOT / "tests" / "fixtures"


def rd(name):
    return exif.read((FX / name).read_bytes())


class Read(unittest.TestCase):
    def test_formats(self):
        for name, fmt in [("cafe.jpg", "JPEG"), ("park-weekend.heic", "HEIC"), ("kok-tobe.png", "PNG"),
                          ("campus-3.webp", "WebP"), ("turkistan.tif", "TIFF")]:
            m = rd(name)
            self.assertEqual(m["format"], fmt, name)
            self.assertIn("lat", m, name)

    def test_values(self):
        m = rd("astana-baiterek.jpg")
        self.assertAlmostEqual(m["lat"], 51.1283, places=4)
        self.assertAlmostEqual(m["lon"], 71.4305, places=4)
        self.assertEqual((m["alt"], m["direction"]), (352.0, 10.0))
        self.assertEqual(m["taken"], "2026:05:02 12:00:30")
        self.assertEqual(m["serial"], "082021001234")
        self.assertEqual(m["owner"], "A. Example")
        self.assertEqual(m["gps_time"], "2026-05-02 07:00:30 UTC")

    def test_big_endian_negative_altitude_thumbnail(self):
        self.assertAlmostEqual(rd("campus-2.jpg")["lon"], 76.90961, places=5)   # Motorola byte order
        self.assertEqual(rd("turkistan.tif")["alt"], -20.5)                     # below sea level ref
        self.assertTrue(rd("park-evening-2.jpg").get("thumbnail"))

    def test_agrees_with_pillow(self):
        try:
            from PIL import Image
        except ImportError:
            self.skipTest("Pillow not installed")
        for name in ("cafe.jpg", "campus-2.jpg", "astana-baiterek.jpg"):
            with Image.open(FX / name) as im:
                g = im.getexif().get_ifd(0x8825)
            lat = float(g[2][0]) + float(g[2][1]) / 60 + float(g[2][2]) / 3600
            self.assertAlmostEqual(rd(name)["lat"], lat, places=6, msg=name)

    def test_no_metadata_and_junk(self):
        self.assertEqual(rd("clean.jpg"), {"format": "JPEG"})
        self.assertEqual(rd("notes.txt"), {"format": None})
        self.assertNotIn("lat", rd("screenshot-no-gps.jpg"))
        rnd = random.Random(1)
        data = (FX / "cafe.jpg").read_bytes()
        for _ in range(300):               # corrupted files must never crash the reader
            b = bytearray(data)
            for _ in range(8):
                b[rnd.randrange(2, 600)] = rnd.randrange(256)
            exif.read(bytes(b))
        for blob in (b"", b"\xff\xd8\xff", b"....ftypheic", b"II*\x00\xff\xff\xff\xff"):
            exif.read(blob)


class Places(unittest.TestCase):
    def setUp(self):
        self.ph = photos()
        self.pls = places.group(self.ph)

    def test_grouping(self):
        self.assertEqual(len(self.pls), 7)
        park = self.pls[0]
        self.assertEqual(park["photos"], ["park-evening-1.jpg", "park-evening-2.jpg", "park-weekend.heic"])
        self.assertEqual(park["id"], "43.2380,76.9455")
        self.assertEqual(len(places.group(self.ph, 5000)), 3)   # Almaty, Astana, Turkistan

    def test_haversine(self):
        self.assertAlmostEqual(places.haversine(43.2380, 76.9455, 51.1283, 71.4305) / 1000, 971, delta=5)

    def test_carry_over(self):
        proj = {"assign": {"43.2381,76.9456": "home", "1.0,1.0": "x"}, "notes": {"43.2381,76.9456": "n"}}
        places.carry_over(proj, self.pls)
        self.assertEqual(proj["assign"], {"1.0,1.0": "x", "43.2380,76.9455": "home"})
        self.assertEqual(proj["notes"], {"43.2380,76.9455": "n"})

    def test_kml_is_valid_and_coloured(self):
        k = places.to_kml(self.pls, PROJECT)
        root = ET.fromstring(k)
        ns = {"k": "http://www.opengis.net/kml/2.2"}
        names = [f.find("k:name", ns).text for f in root.iter("{http://www.opengis.net/kml/2.2}Folder")]
        self.assertEqual(names, ["Home & <family>", "Uni", "Uncategorised"])
        self.assertIn("<color>ff5a55f2</color>", k)          # #f2555a as aabbggrr

    def test_geojson_and_csv(self):
        g = places.to_geojson(self.pls, PROJECT)
        self.assertEqual(g["features"][1]["properties"]["note"], 'IITU, "main" building')
        self.assertEqual(g["features"][4]["properties"]["category"], None)   # unknown category id
        csv = places.to_csv([p for p in self.ph if p["format"]], self.pls, PROJECT)
        self.assertIn("astana-baiterek.jpg,JPEG,51.1283,71.4305,352,10,", csv)

    def test_links(self):
        self.assertEqual(places.street_view_url(1.5, 2.5, 90.0),
                         "https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=1.5,2.5&heading=90")


class Cli(unittest.TestCase):
    def run_cli(self, *argv):
        out, err = io.StringIO(), io.StringIO()
        with redirect_stdout(out), redirect_stderr(err):
            code = main(list(argv))
        return code, out.getvalue(), err.getvalue()

    def test_report(self):
        code, out, _ = self.run_cli(str(FX))
        self.assertEqual(code, 0)
        self.assertIn("13 photo(s) read", out)
        self.assertIn("7 place(s)", out)
        self.assertIn("Serial numbers: 082021001234", out)

    def test_exports_with_project(self):
        with tempfile.TemporaryDirectory() as d:
            pj = os.path.join(d, "p.json")
            Path(pj).write_text(json.dumps(PROJECT))
            kml, gj, csv = (os.path.join(d, n) for n in ("a.kml", "a.geojson", "a.csv"))
            code, out, _ = self.run_cli(str(FX), "--project", pj, "--kml", kml, "--geojson", gj, "--csv", csv)
            self.assertEqual(code, 0)
            self.assertIn("[Home & <family>]", out)
            ET.parse(kml)
            self.assertEqual(len(json.loads(Path(gj).read_text())["features"]), 7)
            self.assertEqual(len(Path(csv).read_text().splitlines()), 14)

    def test_duplicate_names_and_json(self):
        with tempfile.TemporaryDirectory() as d:
            for sub in ("a", "b"):
                os.mkdir(os.path.join(d, sub))
                Path(d, sub, "IMG.jpg").write_bytes((FX / "cafe.jpg").read_bytes())
            code, out, _ = self.run_cli(d, "--json")
            names = [p["name"] for p in json.loads(out)["photos"]]
            self.assertEqual(sorted(names), ["IMG.jpg", "IMG.jpg (2)"])

    def test_nothing_found(self):
        code, _, err = self.run_cli(str(FX / "notes.txt"))
        self.assertEqual(code, 1)


if __name__ == "__main__":
    unittest.main()
