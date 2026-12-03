// Writes tests/bundles/web.geotrace with the web page's ZIP writer, so the Python tests
// can check they read what the browser saves. Run: node tests/make_bundles.mjs
import { readFileSync, writeFileSync } from "node:fs";
import { writeZip } from "../docs/zip.js";
const FX = new URL("./fixtures/", import.meta.url);
const project = { version: 2, categories: [{ id: "c1", name: "Uni", color: "#5ab4f2" }], assign: { "43.2349,76.9095": "c1", "m-1": "c1" },
  notes: { "m-1": "library" }, pins: [{ id: "m-1", lat: 43.2361, lon: 76.9101, name: "Library" }],
  moved: { "screenshot-no-gps.jpg": { lat: 43.24, lon: 76.93 } },
  drawings: [{ id: "d-1", type: "area", pts: [[43.234, 76.908], [43.236, 76.908], [43.236, 76.911], [43.234, 76.911]], color: "#f5c518", label: "campus" }] };
const names = ["campus-1.jpg", "campus-3.webp", "park-weekend.heic", "screenshot-no-gps.jpg"];
const files = [{ name: "project.json", data: new TextEncoder().encode(JSON.stringify(project)) },
  ...names.map((n) => ({ name: "photos/" + n, data: new Uint8Array(readFileSync(new URL(n, FX))) }))];
writeFileSync(new URL("./bundles/web.geotrace", import.meta.url), Buffer.from(await writeZip(files).arrayBuffer()));
console.log("wrote tests/bundles/web.geotrace");
