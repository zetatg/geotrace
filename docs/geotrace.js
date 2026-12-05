// Mirrors geotrace/exif.py + geotrace/places.py exactly (tests/ checks they agree).

const TAGS_0 = { 0x010f: "make", 0x0110: "model", 0x0131: "software", 0x0132: "modified", 0x013b: "artist", 0x013c: "host_computer", 0x8298: "copyright" };
const TAGS_EXIF = { 0x9003: "taken", 0x9011: "offset", 0xa434: "lens", 0xa431: "serial", 0xa435: "lens_serial", 0xa430: "owner", 0xa420: "unique_id", 0xa002: "width", 0xa003: "height" };
const SIZES = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8 };
export const RADIUS_M = 75;
const r7 = (x) => Math.floor(x * 1e7 + 0.5) / 1e7;
const py1 = (x) => Math.floor(x * 10 + 0.5) / 10; // same half-up rule as exif.py

class Tiff {
  constructor(b) {
    if (b[0] === 0x49 && b[1] === 0x49) this.le = true;
    else if (b[0] === 0x4d && b[1] === 0x4d) this.le = false;
    else throw new Error("not TIFF");
    this.b = b; this.v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  }
  u16(o) { return this.v.getUint16(o, this.le); }
  u32(o) { return this.v.getUint32(o, this.le); }
  ifd(off) {
    const out = new Map();
    if (off <= 0 || off + 2 > this.b.length) return [out, 0];
    const n = this.u16(off);
    for (let k = 0; k < Math.min(n, 512); k++) {
      const e = off + 2 + k * 12;
      if (e + 12 > this.b.length) break;
      const tag = this.u16(e), typ = this.u16(e + 2), cnt = this.u32(e + 4);
      const size = (SIZES[typ] || 0) * cnt;
      if (size === 0 || size > 1 << 20) continue;
      const p = size <= 4 ? e + 8 : this.u32(e + 8);
      if (p + size > this.b.length) continue;
      try { out.set(tag, this.val(typ, cnt, p)); } catch { /* skip */ }
    }
    const at = off + 2 + n * 12;
    return [out, at + 4 <= this.b.length ? this.u32(at) : 0];
  }
  val(typ, cnt, p) {
    const b = this.b;
    if (typ === 2) {
      let end = p; while (end < p + cnt && b[end] !== 0) end++;
      return new TextDecoder("utf-8").decode(b.subarray(p, end)).trim();
    }
    if (typ === 7) return b.subarray(p, p + cnt);
    if (typ === 1) return [...b.subarray(p, p + cnt)];
    const out = [];
    for (let i = 0; i < cnt; i++) {
      if (typ === 3) out.push(this.v.getUint16(p + 2 * i, this.le));
      else if (typ === 4) out.push(this.v.getUint32(p + 4 * i, this.le));
      else if (typ === 9) out.push(this.v.getInt32(p + 4 * i, this.le));
      else {
        const num = typ === 5 ? this.v.getUint32(p + 8 * i, this.le) : this.v.getInt32(p + 8 * i, this.le);
        const den = typ === 5 ? this.v.getUint32(p + 8 * i + 4, this.le) : this.v.getInt32(p + 8 * i + 4, this.le);
        out.push(den ? num / den : 0);
      }
    }
    return out;
  }
}

const first = (v) => (Array.isArray(v) && v.length ? v[0] : v);
function dms(v, ref) {
  if (!Array.isArray(v) || v.length < 3) return null;
  const x = v[0] + v[1] / 60 + v[2] / 3600;
  return ref === "S" || ref === "W" ? -x : x;
}
const pad2 = (n) => String(Math.trunc(n)).padStart(2, "0");
export function parseTiff(b) {
  const t = new Tiff(b);
  if (t.u16(2) !== 42) throw new Error("bad TIFF magic");
  const out = {};
  let thumb = null;
  const [ifd0, ifd1Off] = t.ifd(t.u32(4));
  for (const [tag, name] of Object.entries(TAGS_0)) { const v = ifd0.get(+tag); if (typeof v === "string" && v) out[name] = v; }
  if (ifd0.has(0x8769)) {
    const [ex] = t.ifd(first(ifd0.get(0x8769)));
    for (const [tag, name] of Object.entries(TAGS_EXIF)) {
      const v = ex.get(+tag);
      if (typeof v === "string" && v) out[name] = v;
      else if (Array.isArray(v) && v.length && (name === "width" || name === "height")) out[name] = Math.trunc(v[0]);
    }
  }
  if (ifd0.has(0x8825)) {
    const [g] = t.ifd(first(ifd0.get(0x8825)));
    const lat = dms(g.get(2), g.get(1)), lon = dms(g.get(4), g.get(3));
    if (lat !== null && lon !== null && !(lat === 0 && lon === 0) && lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180) { out.lat = r7(lat); out.lon = r7(lon); }
    const alt = g.get(6);
    if (Array.isArray(alt) && alt.length) {
      let ref = g.has(5) ? first(g.get(5)) : 0;
      if (ref instanceof Uint8Array) ref = ref.length ? ref[0] : 0;
      out.alt = py1(ref === 1 ? -alt[0] : alt[0]);
    }
    const dir = g.get(0x11);
    if (Array.isArray(dir) && dir.length) out.direction = py1(dir[0]);
    const ds = g.get(0x1d), ts = g.get(7);
    if (typeof ds === "string" && Array.isArray(ts) && ts.length >= 3) out.gps_time = `${ds.replace(/:/g, "-")} ${pad2(ts[0])}:${pad2(ts[1])}:${pad2(ts[2])} UTC`;
  }
  if (ifd1Off) {
    const [ifd1] = t.ifd(ifd1Off);
    if (ifd1.has(0x0201) && ifd1.has(0x0202) && first(ifd1.get(0x0202))) {
      out.thumbnail = true;
      const o = first(ifd1.get(0x0201)), n = first(ifd1.get(0x0202));
      if (o + n <= b.length) thumb = b.subarray(o, o + n);
    }
  }
  return [out, thumb];
}

const ascii = (b, s, n) => String.fromCharCode(...b.subarray(s, s + n));
const be32 = (b, o) => ((b[o] << 24) >>> 0) + (b[o + 1] << 16) + (b[o + 2] << 8) + b[o + 3];
const be16 = (b, o) => (b[o] << 8) + b[o + 1];
const le32 = (b, o) => b[o] + (b[o + 1] << 8) + (b[o + 2] << 16) + ((b[o + 3] << 24) >>> 0);

function jpeg(b) {
  let i = 2;
  while (i + 4 <= b.length) {
    if (b[i] !== 0xff) return null;
    const m = b[i + 1];
    if (m === 0xd9 || m === 0xda) return null;
    const ln = be16(b, i + 2);
    if (m === 0xe1 && ascii(b, i + 4, 6) === "Exif\0\0") return b.subarray(i + 10, i + 2 + ln);
    i += 2 + ln;
  }
  return null;
}
function png(b) {
  let i = 8;
  while (i + 8 <= b.length) {
    const ln = be32(b, i), typ = ascii(b, i + 4, 4);
    if (typ === "eXIf") return b.subarray(i + 8, i + 8 + ln);
    if (typ === "IEND") return null;
    i += 12 + ln;
  }
  return null;
}
function webp(b) {
  let i = 12;
  while (i + 8 <= b.length) {
    const typ = ascii(b, i, 4), ln = le32(b, i + 4);
    if (typ === "EXIF") { const d = b.subarray(i + 8, i + 8 + ln); return ascii(d, 0, 6) === "Exif\0\0" ? d.subarray(6) : d; }
    i += 8 + ln + (ln & 1);
  }
  return null;
}
function* boxes(b, s, e) {
  while (s + 8 <= e) {
    let size = be32(b, s), hdr = 8;
    const typ = ascii(b, s + 4, 4);
    if (size === 1) { size = be32(b, s + 8) * 2 ** 32 + be32(b, s + 12); hdr = 16; }
    else if (size === 0) size = e - s;
    if (size < hdr || s + size > e) return;
    yield [typ, s + hdr, s + size];
    s += size;
  }
}
function heif(b) {
  let meta = null;
  for (const [t, s, e] of boxes(b, 0, b.length)) if (t === "meta") { meta = [s, e]; break; }
  if (!meta) return null;
  let exifId = null; const locs = new Map();
  for (const [t, s, e] of boxes(b, meta[0] + 4, meta[1])) {
    if (t === "iinf") {
      const v = b[s]; const p = s + 4 + (v === 0 ? 2 : 4);
      for (const [t2, s2] of boxes(b, p, e)) {
        if (t2 !== "infe") continue;
        const iv = b[s2];
        if (iv >= 2) {
          let q = s2 + 4;
          const iid = iv === 2 ? be16(b, q) : be32(b, q);
          q += (iv === 2 ? 2 : 4) + 2;
          if (ascii(b, q, 4) === "Exif") exifId = iid;
        }
      }
    } else if (t === "iloc") {
      const v = b[s]; let p = s + 4;
      const offSz = b[p] >> 4, lenSz = b[p] & 15, baseSz = b[p + 1] >> 4, idxSz = v === 1 || v === 2 ? b[p + 1] & 15 : 0;
      p += 2;
      const cnt = v < 2 ? be16(b, p) : be32(b, p); p += v < 2 ? 2 : 4;
      const rd = (n) => { let x = 0; for (let k = 0; k < n; k++) x = x * 256 + b[p + k]; p += n; return x; };
      for (let k = 0; k < cnt; k++) {
        const iid = rd(v < 2 ? 2 : 4);
        if (v === 1 || v === 2) rd(2);
        rd(2);
        const base = rd(baseSz), ext = [], ne = rd(2);
        for (let j = 0; j < ne; j++) { if (idxSz) rd(idxSz); const o = rd(offSz); ext.push([base + o, rd(lenSz)]); }
        locs.set(iid, ext);
      }
    }
  }
  if (exifId === null || !locs.has(exifId)) return null;
  const parts = locs.get(exifId).map(([o, n]) => b.subarray(o, o + n));
  const data = new Uint8Array(parts.reduce((a, x) => a + x.length, 0));
  let o = 0; for (const x of parts) { data.set(x, o); o += x.length; }
  if (data.length < 4) return null;
  return data.subarray(4 + be32(data, 0));
}

export function detect(b) {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "JPEG";
  if (ascii(b, 0, 8) === "\x89PNG\r\n\x1a\n") return "PNG";
  if (ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 4) === "WEBP") return "WebP";
  if (ascii(b, 4, 4) === "ftyp") { const br = ascii(b, 8, 4); return br === "avif" || br === "avis" ? "AVIF" : "HEIC"; }
  const h = ascii(b, 0, 4);
  if (h === "II*\0" || h === "MM\0*") return "TIFF";
  return null;
}

// -> [meta, thumbnailBytes|null]
export function readWithThumb(b) {
  const fmt = detect(b), out = { format: fmt };
  if (!fmt) return [out, null];
  try {
    const block = { JPEG: jpeg, PNG: png, WebP: webp, HEIC: heif, AVIF: heif, TIFF: (x) => x }[fmt](b);
    if (block) { const [m, thumb] = parseTiff(block); Object.assign(out, m); return [out, thumb]; }
  } catch { /* unreadable metadata: report the format only */ }
  return [out, null];
}
export const read = (b) => readWithThumb(b)[0];

// --- places ------------------------------------------------------------------------------

export function haversine(aLat, aLon, bLat, bLon) {
  const r = 6371008.8, rad = Math.PI / 180;
  const p1 = aLat * rad, p2 = bLat * rad, dp = p2 - p1, dl = (bLon - aLon) * rad;
  const h = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return 2 * r * Math.asin(Math.min(1, Math.sqrt(h)));
}
export const placeId = (lat, lon) => `${lat.toFixed(4)},${lon.toFixed(4)}`;
export function device(p) {
  const make = (p.make || "").trim(), model = (p.model || "").trim();
  if (model.toLowerCase().startsWith(make.toLowerCase())) return model;
  return [make, model].filter(Boolean).join(" ");
}
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

export function group(photos, radius = RADIUS_M) {
  const pts = photos.filter((p) => p.lat != null && p.lon != null)
    .sort((a, b) => cmp(a.taken || "", b.taken || "") || cmp(a.name, b.name));
  const places = [];
  for (const p of pts) {
    const pl = places.find((x) => haversine(x.lat, x.lon, p.lat, p.lon) <= radius);
    if (pl) pl.photos.push(p.name);
    else places.push({ id: placeId(p.lat, p.lon), lat: p.lat, lon: p.lon, photos: [p.name] });
  }
  const byName = new Map(pts.map((p) => [p.name, p]));
  for (const pl of places) {
    const times = pl.photos.map((n) => byName.get(n).taken).filter(Boolean).sort(cmp);
    [pl.first, pl.last] = times.length ? [times[0], times[times.length - 1]] : [null, null];
    pl.devices = [...new Set(pl.photos.map((n) => device(byName.get(n))))].filter(Boolean).sort(cmp);
  }
  return places;
}

export function carryOver(project, places, radius = RADIUS_M) {
  const ids = new Set(places.map((p) => p.id));
  for (const key of ["assign", "notes"]) {
    const d = project[key] || {};
    for (const old of Object.keys(d).filter((k) => !ids.has(k))) {
      const [lat, lon] = old.split(",").map(Number);
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
      const nw = places.find((pl) => haversine(lat, lon, pl.lat, pl.lon) <= radius);
      if (nw && !(nw.id in d)) { d[nw.id] = d[old]; delete d[old]; }
    }
  }
  return project;
}

export const googleMapsUrl = (lat, lon) => `https://www.google.com/maps/search/?api=1&query=${lat},${lon}`;
export const streetViewUrl = (lat, lon, heading = null) =>
  `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${lat},${lon}` + (heading != null ? `&heading=${heading}` : "");

function cat(project, pid) {
  const cid = ((project || {}).assign || {})[pid];
  return ((project || {}).categories || []).find((c) => c.id === cid) || null;
}

export function toGeojson(places, project = null) {
  return { type: "FeatureCollection", features: places.map((pl) => {
    const c = cat(project, pl.id);
    return { type: "Feature", geometry: { type: "Point", coordinates: [pl.lon, pl.lat] },
      properties: { id: pl.id, name: pl.name || null, category: c ? c.name : null, "marker-color": c ? c.color : "#8a8a94",
        note: ((project || {}).notes || {})[pl.id] || "", photos: pl.photos, count: pl.photos.length,
        first: pl.first, last: pl.last, devices: pl.devices } };
  }) };
}

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const kmlColor = (hex) => { const h = hex.replace("#", ""); return "ff" + h.slice(4, 6) + h.slice(2, 4) + h.slice(0, 2); };

export function toKml(places, project = null, title = "geotrace") {
  project = project || {};
  const cats = project.categories || [];
  const out = ['<?xml version="1.0" encoding="UTF-8"?>', '<kml xmlns="http://www.opengis.net/kml/2.2"><Document>',
    `<name>${esc(title)}</name>`, '<Style id="none"><IconStyle><color>ff948a8a</color></IconStyle></Style>'];
  for (const c of cats) out.push(`<Style id="c-${esc(c.id)}"><IconStyle><color>${kmlColor(c.color)}</color></IconStyle></Style>`);
  const groups = cats.map((c) => [c, places.filter((p) => cat(project, p.id) === c)]);
  groups.push([null, places.filter((p) => cat(project, p.id) === null)]);
  for (const [c, pls] of groups) {
    if (!pls.length) continue;
    out.push(`<Folder><name>${esc(c ? c.name : "Uncategorised")}</name>`);
    for (const pl of pls) {
      const note = (project.notes || {})[pl.id] || "";
      let desc = pl.photos.length ? `${pl.photos.length} photo(s): ${pl.photos.join(", ")}` : "Pin you placed";
      if (pl.first) desc += `\nFrom ${pl.first} to ${pl.last}`;
      if (note) desc += `\nNote: ${note}`;
      out.push(`<Placemark><name>${esc(pl.name || (c ? c.name : pl.id))}</name><description>${esc(desc)}</description>` +
        `<styleUrl>#${c ? "c-" + esc(c.id) : "none"}</styleUrl><Point><coordinates>${pl.lon},${pl.lat},0</coordinates></Point></Placemark>`);
    }
    out.push("</Folder>");
  }
  out.push("</Document></kml>");
  return out.join("\n");
}

const CSV_COLS = ["name", "format", "lat", "lon", "alt", "direction", "taken", "offset", "make", "model", "software", "lens", "serial", "owner", "thumbnail", "place", "category"];
const csvCell = (v) => {
  if (v === true) return "True";
  if (v === false) return "False";
  const s = String(v);
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
};
export function toCsv(photos, places, project = null) {
  const where = new Map(); for (const pl of places) for (const n of pl.photos) where.set(n, pl.id);
  const lines = [CSV_COLS.join(",")];
  for (const p of photos) {
    const pid = where.get(p.name), c = pid ? cat(project, pid) : null;
    const row = { ...p, place: pid || "", category: c ? c.name : "" };
    lines.push(CSV_COLS.map((k) => (row[k] == null ? "" : csvCell(row[k]))).join(","));
  }
  return lines.join("\n") + "\n";
}

// --- projects (mirrors geotrace/project.py) ----------------------------------------------

export const VERSION = 2;
export const blankProject = () => ({ version: VERSION, categories: [], assign: {}, notes: {}, pins: [], moved: {}, drawings: [] });
export function normalizeProject(p) {
  const out = blankProject();
  for (const k of Object.keys(out)) if (p && k in p && k !== "version") out[k] = p[k];
  return out;
}

export function applyProject(photos, project) {
  const moved = (project || {}).moved || {};
  return photos.map((ph) => {
    const m = moved[ph.name];
    return m && typeof m.lat === "number" && typeof m.lon === "number" ? { ...ph, lat: r7(m.lat), lon: r7(m.lon), manual: true } : ph;
  });
}

export function buildPlaces(photos, project, radius = RADIUS_M) {
  const pls = group(applyProject(photos, project), radius);
  for (const pin of (project || {}).pins || [])
    pls.push({ id: pin.id, lat: pin.lat, lon: pin.lon, photos: [], first: null, last: null, devices: [], name: pin.name || "" });
  return pls;
}

const EARTH_R = 6371008.8, RAD = Math.PI / 180;
export function pathLength(pts) {
  let d = 0;
  for (let i = 0; i + 1 < pts.length; i++) d += haversine(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]);
  return d;
}
export function polygonArea(pts) {
  if (pts.length < 3) return 0;
  let t = 0;
  for (let i = 0; i < pts.length; i++) {
    const [la1, lo1] = pts[i], [la2, lo2] = pts[(i + 1) % pts.length];
    t += (lo2 - lo1) * RAD * (2 + Math.sin(la1 * RAD) + Math.sin(la2 * RAD));
  }
  return Math.abs((t * EARTH_R * EARTH_R) / 2);
}
export const fmtDistance = (m) => (m < 1000 ? `${m.toFixed(0)} m` : m < 100000 ? `${(m / 1000).toFixed(2)} km` : `${(m / 1000).toFixed(0)} km`);
export const fmtArea = (m2) => (m2 < 1e5 ? `${m2.toFixed(0)} m²` : `${(m2 / 1e6).toFixed(2)} km²`);

// --- clustering (screen space) and insights ------------------------------------------------

// items: [{id, x, y, weight}] in pixels. Greedy and stable: heaviest first, each item joins
// the first cluster whose seed is within radiusPx. -> [{ids, x, y, weight}]
export function cluster(items, radiusPx = 46) {
  const order = [...items].sort((a, b) => b.weight - a.weight || cmp(a.id, b.id));
  const out = [];
  for (const it of order) {
    const c = out.find((k) => Math.hypot(k.x - it.x, k.y - it.y) <= radiusPx);
    if (c) { c.ids.push(it.id); c.weight += it.weight; }
    else out.push({ ids: [it.id], x: it.x, y: it.y, weight: it.weight });
  }
  return out;
}

const ymd = (t) => [+t.slice(0, 4), +t.slice(5, 7), +t.slice(8, 10)];
// photos: already passed through applyProject. -> numbers for the Stats tab
export function insights(photos, places, project) {
  const dated = photos.filter((p) => p.taken && /^\d{4}:\d\d:\d\d \d\d/.test(p.taken)).sort((a, b) => cmp(a.taken, b.taken));
  const out = { photos: photos.length, located: photos.filter((p) => p.lat != null).length, places: places.length,
    first: dated.length ? dated[0].taken : null, last: dated.length ? dated[dated.length - 1].taken : null,
    days: 0, months: [], hours: Array(24).fill(0), weekdays: Array(7).fill(0), devices: [], categories: [],
    distance: 0, longestHop: 0, topPlace: null };
  if (dated.length) {
    const [y1, m1, d1] = ymd(dated[0].taken), [y2, m2, d2] = ymd(dated[dated.length - 1].taken);
    out.days = Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 864e5) + 1;
    const counts = new Map();
    for (const p of dated) {
      const [y, m, d] = ymd(p.taken), key = `${y}-${String(m).padStart(2, "0")}`;
      counts.set(key, (counts.get(key) || 0) + 1);
      out.hours[+p.taken.slice(11, 13) % 24]++;
      out.weekdays[(new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7]++;   // Monday first
    }
    for (let y = y1, m = m1; y < y2 || (y === y2 && m <= m2); m === 12 ? (y++, m = 1) : m++) {
      const key = `${y}-${String(m).padStart(2, "0")}`;
      out.months.push({ key, n: counts.get(key) || 0 });
      if (out.months.length > 240) break;
    }
  }
  const dev = new Map();
  for (const p of photos) { const d = device(p); if (d) dev.set(d, (dev.get(d) || 0) + 1); }
  out.devices = [...dev].map(([name, n]) => ({ name, n })).sort((a, b) => b.n - a.n || cmp(a.name, b.name));
  const assign = (project || {}).assign || {};
  for (const c of (project || {}).categories || []) {
    const pls = places.filter((p) => assign[p.id] === c.id);
    out.categories.push({ id: c.id, name: c.name, color: c.color, places: pls.length, photos: pls.reduce((a, p) => a + p.photos.length, 0) });
  }
  const unc = places.filter((p) => !((project || {}).categories || []).some((c) => c.id === assign[p.id]));
  out.categories.push({ id: null, name: "Uncategorised", color: null, places: unc.length, photos: unc.reduce((a, p) => a + p.photos.length, 0) });
  const route = dated.filter((p) => p.lat != null);
  for (let i = 1; i < route.length; i++) {
    const d = haversine(route[i - 1].lat, route[i - 1].lon, route[i].lat, route[i].lon);
    out.distance += d; out.longestHop = Math.max(out.longestHop, d);
  }
  const top = places.filter((p) => p.photos.length).sort((a, b) => b.photos.length - a.photos.length)[0];
  if (top) out.topPlace = { id: top.id, photos: top.photos.length };
  return out;
}
