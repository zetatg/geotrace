// Analysis: pattern of life, trips & stays, device & edit forensics, exposure report.
// Pure functions over photos (after applyProject) and places, so they are unit-tested.
// Everything here is a suggestion for the person checking their OWN photos.
import { haversine, device } from "./geotrace.js";

const pad = (n) => String(n).padStart(2, "0");
// "YYYY:MM:DD HH:MM:SS" -> parts, or null
export function when(t) {
  const m = /^(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d)(?::(\d\d))?/.exec(t || "");
  if (!m) return null;
  const [y, mo, d, h, mi, s] = m.slice(1).map((x) => +(x || 0));
  const ms = Date.UTC(y, mo - 1, d, h, mi, s);
  return { y, mo, d, h, mi, s, ms, wd: (new Date(Date.UTC(y, mo - 1, d)).getUTCDay() + 6) % 7, day: `${y}-${pad(mo)}-${pad(d)}` };
}
const isNightOrWeekend = (w) => w.h >= 20 || w.h < 7 || w.wd >= 5;
const isWorkHours = (w) => w.wd < 5 && w.h >= 9 && w.h < 18;

// --- pattern of life ------------------------------------------------------------------------
export function patternOfLife(photos, places) {
  const byName = new Map(photos.map((p) => [p.name, p]));
  const grid = Array.from({ length: 7 }, () => Array(24).fill(0));
  for (const p of photos) { const w = when(p.taken); if (w) grid[w.wd][w.h]++; }
  const stats = places.filter((pl) => pl.photos.length).map((pl) => {
    const ws = pl.photos.map((n) => when(byName.get(n)?.taken)).filter(Boolean);
    const night = ws.filter(isNightOrWeekend).length, work = ws.filter(isWorkHours).length;
    return { id: pl.id, lat: pl.lat, lon: pl.lon, photos: pl.photos.length, dated: ws.length, night, work,
      days: new Set(ws.map((w) => w.day)).size };
  });
  const pick = (key, exclude) => stats
    .filter((s) => s.id !== exclude && s.dated >= 2 && s[key] / s.dated >= 0.5)
    .sort((a, b) => b[key] - a[key] || b.days - a.days || b.photos - a.photos)[0] || null;
  const home = pick("night", null);
  const work = pick("work", home && home.id);
  return { home, work, grid, places: stats };
}

// --- trips & stays --------------------------------------------------------------------------
export function tripsAndStays(photos, places, { homeId = null, tripKm = 50, gapDays = 3 } = {}) {
  const placeOf = new Map(); for (const pl of places) for (const n of pl.photos) placeOf.set(n, pl.id);
  const seq = photos.filter((p) => p.lat != null && when(p.taken)).map((p) => ({ p, w: when(p.taken), place: placeOf.get(p.name) }))
    .sort((a, b) => a.w.ms - b.w.ms || (a.p.name < b.p.name ? -1 : 1));
  const stays = [];
  for (const x of seq) {
    const last = stays[stays.length - 1];
    if (last && last.place === x.place) { last.end = x.p.taken; last.photos.push(x.p.name); last.minutes = Math.round((x.w.ms - when(last.start).ms) / 60000); }
    else stays.push({ place: x.place, start: x.p.taken, end: x.p.taken, photos: [x.p.name], minutes: 0 });
  }
  let base = places.find((pl) => pl.id === homeId);
  if (!base) base = [...places].filter((pl) => pl.photos.length).sort((a, b) => b.photos.length - a.photos.length)[0];
  const trips = [];
  if (base) {
    let cur = null, prev = null;
    for (const x of seq) {
      const away = haversine(base.lat, base.lon, x.p.lat, x.p.lon) / 1000;
      if (away > tripKm) {
        if (cur && prev && (x.w.ms - prev.w.ms) / 864e5 <= gapDays) {
          cur.end = x.p.taken; cur.photos.push(x.p.name);
          if (!cur.places.includes(x.place)) cur.places.push(x.place);
          cur.farthestKm = Math.max(cur.farthestKm, away);
          cur.distance += haversine(prev.p.lat, prev.p.lon, x.p.lat, x.p.lon);
        } else {
          cur = { start: x.p.taken, end: x.p.taken, photos: [x.p.name], places: [x.place], farthestKm: away, distance: 0 };
          trips.push(cur);
        }
        prev = x;
      } else { cur = null; prev = null; }
    }
    for (const t of trips) {
      const a = when(t.start), b = when(t.end);
      t.days = Math.round((Date.UTC(b.y, b.mo - 1, b.d) - Date.UTC(a.y, a.mo - 1, a.d)) / 864e5) + 1;
      t.farthestKm = Math.round(t.farthestKm);
    }
  }
  return { base: base ? base.id : null, stays, trips };
}

// --- device & edit forensics ------------------------------------------------------------------
const EDITORS = /photoshop|lightroom|gimp|snapseed|picsart|vsco|instagram|canva|affinity|capture one|darktable|luminar|facetune|pixelmator|polarr|meitu|lightroom/i;
function offsetMinutes(o) { const m = /^([+-])(\d\d):?(\d\d)$/.exec(o || ""); return m ? (m[1] === "-" ? -1 : 1) * (+m[2] * 60 + +m[3]) : null; }

// extra[name] = { pixelW, pixelH, thumbW, thumbH } measured from the file (optional)
export function forensics(photos, extra = {}) {
  const out = [];
  const bySerial = new Map();
  for (const p of photos) if (p.serial) { const s = bySerial.get(p.serial) || new Set(); s.add(device(p) || "unknown"); bySerial.set(p.serial, s); }
  for (const p of photos) {
    const flags = [], x = extra[p.name] || {};
    if (p.software && EDITORS.test(p.software)) flags.push({ code: "edited", level: "medium", text: `Edited in ${p.software}` });
    const tw = when(p.taken), mw = when(p.modified);
    if (tw && mw && Math.abs(mw.ms - tw.ms) > 60000) flags.push({ code: "resaved", level: "low", text: `Saved again on ${mw.day} ${pad(mw.h)}:${pad(mw.mi)}, after it was taken` });
    const off = offsetMinutes(p.offset), g = /^(\d{4})-(\d\d)-(\d\d) (\d\d):(\d\d):(\d\d) UTC$/.exec(p.gps_time || "");
    if (tw && g && off !== null) {
      const gps = Date.UTC(+g[1], +g[2] - 1, +g[3], +g[4], +g[5], +g[6]), cam = tw.ms - off * 60000, diff = Math.round((cam - gps) / 60000);
      if (Math.abs(diff) > 10) flags.push({ code: "clock", level: "low", text: `Camera clock is ${Math.abs(diff) >= 120 ? Math.round(diff / 60) + " h" : diff + " min"} off from GPS time` });
    }
    if (x.pixelW && p.width && p.height) {
      const same = (x.pixelW === p.width && x.pixelH === p.height) || (x.pixelW === p.height && x.pixelH === p.width);
      if (!same) flags.push({ code: "resized", level: "low", text: `Resized: the camera recorded ${p.width}×${p.height}, the file is ${x.pixelW}×${x.pixelH}` });
    }
    if (x.thumbW && x.pixelW) {
      const a = x.thumbW / x.thumbH, b = x.pixelW / x.pixelH, b2 = x.pixelH / x.pixelW;
      if (Math.min(Math.abs(a - b) / b, Math.abs(a - b2) / b2) > 0.06)
        flags.push({ code: "thumb-crop", level: "high", text: "The embedded thumbnail has a different shape from the photo, so it may still show what was cropped out" });
    }
    if (p.serial && bySerial.get(p.serial).size > 1) flags.push({ code: "serial-shared", level: "medium", text: `Serial ${p.serial} appears on several device names` });
    if (p.owner || p.artist) flags.push({ code: "owner", level: "high", text: `Names a person: ${p.owner || p.artist}` });
    if (tw && (tw.y < 1995 || tw.ms > Date.now() + 864e5)) flags.push({ code: "odd-date", level: "low", text: `Unusual date (${tw.day}): the camera clock was probably never set` });
    if (flags.length) out.push({ name: p.name, flags });
  }
  const serials = [...bySerial].map(([serial, devs]) => ({ serial, devices: [...devs] }));
  return { photos: out, serials };
}

// --- exposure report --------------------------------------------------------------------------
export function exposure(photos, places, { pattern, trips, forensic }) {
  const n = photos.length, gps = photos.filter((p) => p.lat != null).length;
  const items = [];
  const fmt = (x) => `${x.lat.toFixed(4)}, ${x.lon.toFixed(4)}`;
  if (pattern.home) items.push({ level: "high", code: "home", place: pattern.home.id, title: "Where you likely live",
    detail: `${pattern.home.night} of ${pattern.home.dated} dated photos at ${fmt(pattern.home)} were taken at night or on weekends, on ${pattern.home.days} different day(s).`,
    fix: "Strip the location before sharing photos taken at home, and turn off location for the camera app." });
  if (pattern.work) items.push({ level: "high", code: "work", place: pattern.work.id, title: "Where you likely work or study",
    detail: `${pattern.work.work} of ${pattern.work.dated} dated photos at ${fmt(pattern.work)} were taken on weekdays between 09:00 and 18:00.`,
    fix: "Same as above: these photos tell someone where to find you during the day." });
  if (gps) items.push({ level: gps / n >= 0.5 ? "high" : "medium", code: "gps", title: "Exact GPS in the files",
    detail: `${gps} of ${n} photos carry coordinates precise to a few metres.`, fix: "Run them through scrub, or send photos as photos (not files) in Telegram/WhatsApp, which strips GPS." });
  const owners = [...new Set(photos.map((p) => p.owner || p.artist).filter(Boolean))];
  if (owners.length) items.push({ level: "high", code: "owner", title: "Your name is inside the files", detail: `Found: ${owners.join(", ")}.`, fix: "Clear the owner/artist name in your camera settings and strip metadata before posting." });
  if (forensic.photos.some((x) => x.flags.some((f) => f.code === "thumb-crop")))
    items.push({ level: "high", code: "thumb", title: "Cropped photos still contain the original", detail: "Some embedded thumbnails don't match the cropped photo.", fix: "Strip metadata. Cropping in an editor often leaves the old preview inside." });
  if (forensic.serials.length) items.push({ level: "medium", code: "serial", title: "Camera serial numbers", detail: `${forensic.serials.map((s) => s.serial).join(", ")}: anyone with two of your photos can tell they came from the same camera.`, fix: "Strip metadata; serials survive most edits." });
  if (trips.trips.length) items.push({ level: "medium", code: "trips", title: "When you were away", detail: trips.trips.map((t) => `${t.start.slice(0, 10).replace(/:/g, "-")} for ${t.days} day(s), up to ${t.farthestKm} km away`).join("; ") + ".",
    fix: "Post travel photos after you're back, without location." });
  const grid = pattern.grid.flat(), peak = Math.max(...grid);
  if (peak >= 2) { const i = grid.indexOf(peak); items.push({ level: "low", code: "routine", title: "A routine shows in the times", detail: `Most photos fall on ${["Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays", "Sundays"][Math.floor(i / 24)]} around ${pad(i % 24)}:00.`, fix: "Timestamps survive even without GPS; strip all metadata, not just location." }); }
  const devs = [...new Set(photos.map(device).filter(Boolean))];
  if (devs.length) items.push({ level: "low", code: "devices", title: "Which devices you own", detail: devs.join(", ") + ".", fix: "Minor on its own, but it helps link accounts together." });
  const rank = { high: 0, medium: 1, low: 2 };
  items.sort((a, b) => rank[a.level] - rank[b.level]);
  const score = Math.min(100, items.reduce((s, x) => s + (x.level === "high" ? 25 : x.level === "medium" ? 10 : 3), 0));
  return { score, items };
}

// width/height of a JPEG from its SOF marker (skips APP segments, so the main image, not the thumbnail)
export function jpegSize(b) {
  if (!b || b[0] !== 0xff || b[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) return null;
    const m = b[i + 1], len = (b[i + 2] << 8) + b[i + 3];
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return [(b[i + 7] << 8) + b[i + 8], (b[i + 5] << 8) + b[i + 6]];
    if (m === 0xda || m === 0xd9) return null;
    i += 2 + len;
  }
  return null;
}
