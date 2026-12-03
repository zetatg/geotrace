# geotrace

Drop in photos and see **where they say they were taken**, plus everything else hidden in
them: when, which device, its serial number, which way the camera faced, the editing
software and embedded thumbnails. Then mark the pins with **your own colour-coded
categories** and export the map to Google My Maps or Google Earth.

**Live page:** https://zetatg.github.io/geotrace/. Photos are read in your browser and never uploaded.

## Why

Phones save the GPS position in every photo. Gallery apps show you your own library on a
map, but not what a file gives away once it leaves your phone: a photo sent as a file,
posted to a forum or attached to an email. geotrace reads any photo the way a stranger
would, and shows the result on a map.

## The web page

Open it from GitHub Pages or a local server (`python -m http.server` inside `docs/`).
Double-clicking `index.html` won't work: browsers block the modules, and OpenStreetMap
refuses tile requests that don't come from a website.

- **Drop photos or a whole folder:** JPEG, HEIC (iPhone), PNG, WebP and TIFF/DNG. Photos
  taken within 75 m of each other become one pin.
- **What these photos reveal:** how many files carry GPS, time, device, camera direction,
  altitude, serial numbers, owner names, software, and embedded thumbnails (which can
  still show the uncropped original).
- **Your categories:** pins start uncategorised. Create a category with any name and
  colour, press **Mark**, then click pins to tag them. You can also pick a category in a
  pin's popup. Rename, recolour, hide or delete categories at any time.
- **Pin popups:** photos, dates, devices, altitude, direction, a note field, and
  **Google Maps** / **Street View** links (Street View opens facing the camera's direction).
- **Filter** by date range or show only uncategorised places.
- **Map layers:** dark and streets (OpenStreetMap) and satellite (Esri). None needs an API key.
- **Export:** KML (import into [Google My Maps](https://www.google.com/mymaps) or open in
  Google Earth; your categories become coloured folders), GeoJSON and CSV.
- **Projects:** categories, colours and notes are kept in your browser. *Save project* writes
  them to a file you can reopen later or pass to the CLI. Photos themselves are never saved.
- **Demo photos:** a sample set with invented metadata at public places in Almaty, Astana
  and Turkistan.

## CLI

```
$ geotrace ~/Pictures/trip
13 photo(s) read
  GPS location             11/13  █████████████████
  Date & time taken        12/13  ██████████████████
  Serial number             2/13  ███
  ...
  Serial numbers: 082021001234 (links photos to one specific camera)

7 place(s)
    43.23800, 76.94550      3 photo(s)  2026-03-14 → 2026-04-05   [Home]
      https://www.google.com/maps/search/?api=1&query=43.238,76.9455
  ...
```

```
pip install .                                  # or: python -m geotrace ...
geotrace photos/ --project geotrace-project.json --kml places.kml   # your categories, for Google My Maps
geotrace a.jpg b.heic --geojson map.geojson --csv photos.csv
geotrace photos/ --json
geotrace photos/ --radius 200                  # group photos within 200 m into one place
```

## Before you share a photo

Strip the metadata with [scrub](https://github.com/zetatg/scrub). Also remember that some
apps keep it: Telegram and WhatsApp keep everything when a photo is sent **as a file**, and
so does email.

## How it works

`geotrace/exif.py` is a dependency-free EXIF reader. It finds the EXIF block in each
container: JPEG APP1, PNG `eXIf`, WebP `EXIF`, the HEIC `meta`/`iinf`/`iloc` item, or raw
TIFF. It then walks IFD0, the Exif IFD, the GPS IFD and IFD1 (the thumbnail) in either byte
order.

`docs/geotrace.js` is a line-for-line JavaScript port. Tests check that both produce
identical results, place groups and exports. The map in `docs/map.js` is a small
dependency-free slippy map.

## Code

```
geotrace/exif.py        EXIF reader (JPEG, HEIC/HEIF/AVIF, PNG, WebP, TIFF)
geotrace/places.py      grouping into places, carry-over of categories, GeoJSON/KML/CSV, Google links
geotrace/__main__.py    the CLI
docs/                   the web page: app.js (UI), geotrace.js (port of the above), map.js (map engine)
tests/                  Python + Node tests with full Python↔JS parity; make_fixtures.py builds the test photos
```

```
python -m unittest discover -s tests -v
node --test "tests/*.test.mjs"
```

## Use it on your own photos

geotrace is for checking what **your** photos reveal before you share them. Don't use it to
track other people.

## License

MIT. Map data © OpenStreetMap contributors, imagery © Esri.
