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
