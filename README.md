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

**Photos tab**
- Drop photos or a whole folder: JPEG, HEIC (iPhone), PNG, WebP and TIFF/DNG.
- See what the photos reveal: GPS, time, device, camera direction, altitude, serial numbers,
  owner names, software, and embedded thumbnails (which can still show an uncropped original).
- **Place photos by hand:** photos without GPS are listed. Press *Place* and click where
  one was taken.
- **Viewer:** a gallery of every photo, with a full-size viewer showing all its metadata.
  Use the arrow keys to step through.

**Places tab**
- **Your own categories:** pins start uncategorised. Create a category with any name and
  colour, press **Mark**, then click pins. Rename, recolour, hide or delete categories at
  any time.
- Filter places by text, by date range, or show only uncategorised ones.
- Pin popups have a note field, **Google Maps** and **Street View** links (Street View
  opens facing the camera's direction), *Move* to correct a position, and *Reset to GPS*.

**Analyze tab** (suggestions about your own photos; you decide what's true)
- **Exposure report:** a 0–100 score and a ranked list of what an outsider could learn: likely home and
  workplace, exact GPS, your name in the files, camera serials, trips, routine and devices. Each item
  has a fix. Print it or save it as a PDF.
- **Pattern of life:** the place photographed most at night or on weekends (likely home) and the one
  photographed most on weekdays 9–18 (likely work or study). *Mark as…* puts either into a category.
  Includes a week × hour grid of when photos are taken.
- **Trips & stays:** trips are runs of photos more than 50 km from home (split by 3+ day gaps), with
  dates, days and distance. Click one to show only those dates. Stays are the longest runs of photos
  at one place.
- **Device & edit forensics:** flags editing apps, files saved again after shooting, camera clock vs
  GPS time mismatches, resized photos, thumbnails cropped differently from the photo (they may still
  show what was cut out), serials shared across devices, owner names and unset camera clocks.

**Stats tab**
- Distance travelled between photo spots, the time span, your most-photographed place,
  and the busiest hour.
- Charts of photos per month, time of day and day of week, plus devices and places by
  category. Hover a bar to see its value.

**Tools tab**
- **Overlays:**
  - camera-direction cones (which way each photo was facing)
  - the route between photos in time order
  - a heatmap
- **Draw & measure:**
  - **Pin:** drop your own pins (no photo needed).
  - **Measure:** distances along a path.
  - **Line**, **Circle** and **Area:** shapes saved with their length, radius or area.
    They're listed with a label and can be deleted.

**Project tab**
- **Save project with photos** writes one **.geotrace** file containing your photos, pins,
  categories, notes and drawings. Open it again (or just drop it in) to continue where you
  left off.
- *Without photos* saves the same project as a small .json.
- Export **KML** (import into [Google My Maps](https://www.google.com/mymaps) or open in
  Google Earth; categories become coloured folders), **GeoJSON** and **CSV**.
- *Forget everything on this device* wipes the browser's copy.

**Around the map**
- **Search** for a place (OpenStreetMap Nominatim) or paste coordinates. You can then drop
  a pin there.
- **Timeline:** shows photos per day (click a day to filter to it). Press ▶ to play through
  the photos in order, or use ← → on the keyboard.
- **Clusters:** nearby pins merge into one bubble when zoomed out. The ring shows their
  categories in proportion; click it to zoom in, or to list places that sit on top of each
  other.
- **Map layers:** Dark and Light (black-and-white OpenStreetMap) and Satellite. None needs
  an API key.

**Everywhere**
- **Material You design:** pick a colour (or your own) and every surface, button and chart is
  generated from it, in light, dark or automatic mode. On desktop there's a navigation rail; on phones,
  a bottom navigation bar.
- **HEIC (iPhone) photos open in every browser.** Safari shows them natively. Elsewhere they're
  converted to JPEG in your browser with [heic2any](https://github.com/alexcorvi/heic2any), fetched once
  from jsDelivr. The photo itself is never uploaded.
- **Undo / redo** (Ctrl+Z / Ctrl+Shift+Z) covers marking, categories, notes, pins, moves
  and drawings.
- **On phones**, the map fills the screen and the panel is a bottom sheet you drag up or
  tap. Pin details open as a card above it.

**Demo photos:** the *Demo photos* button loads whatever is listed in
`docs/demo/manifest.json`, a JSON array of file names in `docs/demo/`, for example
`["paris-1.jpg", "paris-2.heic"]`. The list is empty for now. Only add photos you're
allowed to publish, and never your own personal ones.

**What's stored where:** photos stay in memory and in the .geotrace files you save.
Categories, pins, notes and drawings (no photos) are also remembered in this browser.
Nothing is ever uploaded. The only network calls are map tiles, place search, fonts and icons (Google Fonts) and, for HEIC photos, the converter library.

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
geotrace trip.geotrace --kml trip.kml          # open a project saved on the web page
geotrace photos/ --save trip.geotrace          # bundle photos into a project the web page opens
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
identical results, place groups, projects, measurements and exports.

A `.geotrace` file is a plain ZIP containing `project.json` and `photos/`. Any zip tool
opens it. The map in `docs/map.js` is a small dependency-free slippy map.

## Code

```
geotrace/exif.py        EXIF reader (JPEG, HEIC/HEIF/AVIF, PNG, WebP, TIFF)
geotrace/places.py      grouping into places, carry-over of categories, GeoJSON/KML/CSV, Google links
geotrace/project.py     projects: your pins, hand-placed photos, drawings, measurements, .geotrace files
geotrace/__main__.py    the CLI
docs/                   the web page: app.js (UI), geotrace.js (port of the above + clustering & insights),
                        analysis.js (pattern of life, trips, forensics, exposure), theme.js (Material You colour),
                        map.js (map engine), overlays.js, charts.js, viewer.js, heic.js, zip.js
tests/                  Python + Node tests with full Python↔JS parity; make_fixtures.py builds the test photos,
                        bundles/ holds .geotrace files written by the browser and by Python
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
