import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import * as G from "../docs/geotrace.js";
import { project, unproject } from "../docs/map.js";

const FX = new URL("./fixtures/", import.meta.url);
const PAR = JSON.parse(readFileSync(new URL("./parity.json", import.meta.url), "utf8"));
const photos = readdirSync(FX).sort().map((n) => ({ name: n, ...G.read(new Uint8Array(readFileSync(new URL(n, FX)))) }));
const clone = (x) => JSON.parse(JSON.stringify(x));

test("metadata matches Python for every fixture (all formats, both byte orders)", () => {
  for (const p of photos) { const { name, ...m } = p; assert.deepEqual(m, PAR.read[name], name); }
});

test("grouping into places matches Python", () => {
  assert.deepEqual(G.group(photos), PAR.places);
  assert.deepEqual(G.group(photos, 5000), PAR.places_radius_5km);
});

test("carry-over, devices and exports match Python", () => {
  const moved = clone(PAR.project);
  moved.assign = { "43.2381,76.9456": "home", "0.0,0.0": "uni", junk: "uni" };
  moved.notes = { "43.2381,76.9456": "old id" };
  assert.deepEqual(G.carryOver(moved, G.group(photos)), PAR.carry_over);
  for (const p of photos) assert.equal(G.device(p), PAR.devices[p.name], p.name);
  const pls = G.group(photos);
  assert.deepEqual(G.toGeojson(pls, PAR.project), PAR.geojson);
  assert.equal(G.toKml(pls, PAR.project), PAR.kml);
  assert.equal(G.toCsv(photos.filter((p) => p.format), pls, PAR.project), PAR.csv);
});

test("embedded thumbnail bytes are a JPEG", () => {
  const [meta, thumb] = G.readWithThumb(new Uint8Array(readFileSync(new URL("park-evening-2.jpg", FX))));
  assert.equal(meta.thumbnail, true);
  assert.deepEqual([...thumb.subarray(0, 3)], [0xff, 0xd8, 0xff]);
});

test("map projection round-trips", () => {
  for (const [lat, lon] of [[43.238, 76.9455], [51.1283, 71.4305], [-33.86, 151.2], [0, 0]]) {
    const [x, y] = project(lat, lon, 12), [la, lo] = unproject(x, y, 12);
    assert.ok(Math.abs(la - lat) < 1e-9 && Math.abs(lo - lon) < 1e-9);
  }
});

test("garbage never throws", () => {
  for (const b of [new Uint8Array(0), new Uint8Array([0xff, 0xd8, 0xff]), new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0, 20, 69, 120, 105, 102, 0, 0, 77, 77]),
    new TextEncoder().encode("....ftypheic and nothing else")]) assert.doesNotThrow(() => G.read(b));
});

test("projects: hand-placed photos, your pins and measurements match Python", () => {
  const P = PAR.project_v2;
  assert.deepEqual(G.normalizeProject({ categories: [], assign: {}, extra: 1 }), PAR.normalized);
  assert.deepEqual(G.applyProject(photos, P), PAR.applied);
  const built = G.buildPlaces(photos, P);
  assert.deepEqual(built, PAR.built);
  assert.deepEqual(G.toGeojson(built, P), PAR.geojson_v2);
  assert.equal(G.toKml(built, P), PAR.kml_v2);
  for (const m of PAR.measures) {
    assert.ok(Math.abs(G.pathLength(m.pts) - m.length) < 1e-6 && Math.abs(G.polygonArea(m.pts) - m.area) < 1e-3, JSON.stringify(m.pts));
    assert.equal(G.fmtDistance(G.pathLength(m.pts)), m.fl);
    assert.equal(G.fmtArea(G.polygonArea(m.pts)), m.fa);
  }
});

test(".geotrace files: the JS writer round-trips and reads Python's DEFLATE zips", async () => {
  const { writeZip, readZip, crc32 } = await import("../docs/zip.js");
  assert.equal(crc32(new TextEncoder().encode("123456789")), 0xcbf43926);
  const files = [{ name: "project.json", data: new TextEncoder().encode('{"a":"ü"}') }, { name: "photos/Фото 1.jpg", data: new Uint8Array([1, 2, 3]) }];
  const back = await readZip(new Uint8Array(await writeZip(files).arrayBuffer()));
  assert.deepEqual(back.map((f) => [f.name, [...f.data]]), files.map((f) => [f.name, [...f.data]]));
  const py = await readZip(new Uint8Array(readFileSync(new URL("./bundles/python-deflate.geotrace", import.meta.url))));
  const pj = JSON.parse(new TextDecoder().decode(py.find((f) => f.name === "project.json").data));
  assert.equal(pj.pins[0].name, "Астана");
  const cafe = py.find((f) => f.name === "photos/cafe.jpg").data;
  assert.deepEqual(cafe, new Uint8Array(readFileSync(new URL("cafe.jpg", FX))));
  await assert.rejects(readZip(new Uint8Array([1, 2, 3])));
});

test("clustering merges nearby pins and is stable", () => {
  const items = [{ id: "a", x: 0, y: 0, weight: 1 }, { id: "b", x: 30, y: 0, weight: 5 }, { id: "c", x: 200, y: 0, weight: 2 }, { id: "d", x: 60, y: 0, weight: 1 }];
  const cl = G.cluster(items, 46);
  assert.deepEqual(cl.map((c) => c.ids), [["b", "a", "d"], ["c"]]);
  assert.equal(cl[0].weight, 7);
  assert.deepEqual(G.cluster(items, 10).length, 4);
  assert.deepEqual(G.cluster([...items].reverse(), 46).map((c) => c.ids), cl.map((c) => c.ids));
});

test("insights: time span, months, hours, weekdays, devices, categories, distance", () => {
  const P = { categories: [{ id: "h", name: "Home", color: "#ff0000" }], assign: { "43.2380,76.9455": "h" } };
  const pls = G.buildPlaces(photos.filter((p) => p.format), P);
  const s = G.insights(G.applyProject(photos.filter((p) => p.format), P), pls, P);
  assert.equal(s.photos, 13); assert.equal(s.located, 11);
  assert.equal(s.first, "2026:03:14 21:42:05"); assert.equal(s.last, "2026:06:20 08:15:00");
  assert.equal(s.days, 99);
  assert.deepEqual(s.months.map((m) => [m.key, m.n]), [["2026-03", 6], ["2026-04", 2], ["2026-05", 2], ["2026-06", 2]]);
  assert.equal(s.hours.reduce((a, b) => a + b), 12); assert.equal(s.hours[21], 1);
  assert.equal(s.weekdays[5], 5); // 03-14, 03-21, 05-02 (x2) and 06-20 are Saturdays
  assert.deepEqual(s.devices[0], { name: "Apple iPhone 15 Pro", n: 8 });
  assert.deepEqual(s.categories.map((c) => [c.name, c.places, c.photos]), [["Home", 1, 3], ["Uncategorised", 6, 8]]);
  assert.ok(s.distance > 1_800_000 && s.distance < 2_000_000 && s.longestHop > 900_000, String(s.distance));
  assert.deepEqual(s.topPlace, { id: "43.2380,76.9455", photos: 3 });
  const empty = G.insights([], [], {});
  assert.equal(empty.days, 0); assert.deepEqual(empty.months, []);
});

test("analysis: pattern of life, trips & stays, forensics, exposure", async () => {
  const A = await import("../docs/analysis.js");
  const ph = G.applyProject(photos.filter((p) => p.format), {});
  const pls = G.buildPlaces(ph, {});
  const pol = A.patternOfLife(ph, pls);
  assert.equal(pol.home.id, "43.2380,76.9455");      // park: evenings + a Sunday
  assert.equal(pol.work.id, "43.2349,76.9095");      // campus: weekday daytime
  assert.equal(pol.grid[5][21], 1);                   // Saturday 21:xx
  const ts = A.tripsAndStays(ph, pls, { homeId: pol.home.id });
  assert.equal(ts.trips.length, 2);                   // Astana (May) and Turkistan (June)
  assert.deepEqual(ts.trips.map((t) => [t.start.slice(0, 10), t.days, t.photos.length]), [["2026:05:02", 1, 2], ["2026:06:20", 1, 1]]);
  assert.ok(ts.trips[0].farthestKm > 900);
  assert.ok(ts.stays.some((s) => s.photos.length === 3 && s.place === "43.2349,76.9095"));
  const sizes = {};
  for (const n of ["cafe.jpg", "park-evening-2.jpg"]) {
    const [, thumb] = G.readWithThumb(new Uint8Array(readFileSync(new URL(n, FX))));
    const [pw, ph2] = A.jpegSize(new Uint8Array(readFileSync(new URL(n, FX))));
    sizes[n] = { pixelW: pw, pixelH: ph2, ...(thumb ? { thumbW: A.jpegSize(thumb)[0], thumbH: A.jpegSize(thumb)[1] } : {}) };
  }
  assert.deepEqual(sizes["cafe.jpg"], { pixelW: 320, pixelH: 240 });
  const fx = A.forensics(ph, sizes);
  const flags = Object.fromEntries(fx.photos.map((x) => [x.name, x.flags.map((f) => f.code)]));
  assert.deepEqual(flags["astana-baiterek.jpg"], ["edited", "owner"]);
  assert.deepEqual(flags["cafe.jpg"], ["resized"]);
  assert.deepEqual(fx.serials, [{ serial: "082021001234", devices: ["Canon EOS R6"] }]);
  const tampered = A.forensics([{ name: "x", taken: "2026:01:01 12:00:00", offset: "+05:00", gps_time: "2026-01-01 09:00:00 UTC", modified: "2026:01:02 10:00:00" }]);
  assert.deepEqual(tampered.photos[0].flags.map((f) => f.code), ["resaved", "clock"]);
  const rep = A.exposure(ph, pls, { pattern: pol, trips: ts, forensic: fx });
  assert.deepEqual(rep.items.slice(0, 4).map((i) => i.code), ["home", "work", "gps", "owner"]);
  assert.ok(rep.score > 50 && rep.score <= 100);
  assert.equal(A.jpegSize(new Uint8Array([1, 2, 3])), null);
});
