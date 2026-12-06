import {
  readWithThumb, buildPlaces, applyProject, carryOver, device, placeId, googleMapsUrl, streetViewUrl,
  toKml, toGeojson, toCsv, normalizeProject, blankProject, haversine, cluster, insights,
} from "./geotrace.js";
import { renderStats as drawCharts } from "./charts.js";
import { apply as applyScheme, SEEDS, scheme } from "./theme.js";
import { patternOfLife, tripsAndStays, forensics, exposure, jpegSize, when } from "./analysis.js";
import { heicUrl } from "./heic.js";
import { SlippyMap, LAYERS } from "./map.js";
import { writeZip, readZip } from "./zip.js";
import * as overlays from "./overlays.js";
import { openViewer, closeViewer, viewerOpen } from "./viewer.js";

const $ = (id) => document.getElementById(id);
const STORE = "geotrace-project-v2", OLD_STORE = "geotrace-project-v1";
const PALETTE = ["#f2555a", "#f5a524", "#f5c518", "#3ecf8e", "#2dd4bf", "#5ab4f2", "#7c7cf8", "#c084fc", "#f472b6", "#e5e5ea"];
const VIEWABLE = new Set(["JPEG", "PNG", "WebP", "AVIF"]);
const MIME = { JPEG: "image/jpeg", PNG: "image/png", WebP: "image/webp", AVIF: "image/avif", HEIC: "image/heic", TIFF: "image/tiff" };

const TOOL_HELP = {
  pin: "Click the map to drop a pin.",
  measure: "Click points to measure. Finish, Enter or double-click ends it.",
  line: "Click points to draw a line. Finish, Enter or double-click saves it.",
  circle: "Click the centre, then click again to set the radius.",
  area: "Click 3+ corners. Finish, Enter or double-click saves the area.",
};

// ---------------------------------------------------------------- state
let photos = [];            // {name, ...meta, bytes, url, thumbUrl}
const dims = {};            // name -> measured pixel / thumbnail sizes, for forensics
let located = [];           // photos after hand-set positions, with lat/lon
let places = [];
let project = loadProject();
let skipped = 0, brush = null, selected = null, popupAnchor = null;
let tool = null;            // {type, pts:[[lat,lon]], r, cursor}
let placing = null;         // photo name waiting for a map click
let moving = null;          // place id waiting for a map click
let tl = { list: [], i: 0, timer: null };
const hidden = new Set();
const history = { undo: [], redo: [], key: null, at: 0 };
const mobile = () => matchMedia("(max-width: 860px)").matches;

const prefs = (() => { try { return JSON.parse(localStorage.getItem("geotrace-look") || "{}"); } catch { return {}; } })();
let seed = prefs.seed || SEEDS[0][1], mode = prefs.mode || "system";
let isDark = applyScheme(seed, mode);
const map = new SlippyMap($("map"), { layer: isDark ? "dark" : "light", center: [43.238, 76.889], zoom: 5 });
let clusteredAt = null;
map.on(() => { if (map.zoom !== clusteredAt) renderMarkers(); positionPopup(); drawOverlays(); });
map.onClick(onMapClick);

// ---------------------------------------------------------------- persistence
function loadProject() {
  try {
    const raw = localStorage.getItem(STORE) || localStorage.getItem(OLD_STORE);
    if (raw) return normalizeProject(JSON.parse(raw));
  } catch { /* storage off or corrupted */ }
  return blankProject();
}
function save() { try { localStorage.setItem(STORE, JSON.stringify(project)); } catch { /* private mode */ } }

// ---------------------------------------------------------------- undo / redo
// Call before changing the project. Repeated edits to the same thing (typing a note, dragging
// a colour picker) within 1.5 s count as one step.
function checkpoint(label, key = null) {
  const now = Date.now();
  if (key && key === history.key && now - history.at < 1500) { history.at = now; return; }
  history.undo.push({ label, state: JSON.stringify(project) });
  if (history.undo.length > 100) history.undo.shift();
  history.redo = []; history.key = key; history.at = now;
  undoButtons();
}
function undoButtons() {
  $("undo").disabled = !history.undo.length; $("redo").disabled = !history.redo.length;
  $("undo").title = history.undo.length ? `Undo ${history.undo[history.undo.length - 1].label} (Ctrl+Z)` : "Nothing to undo";
  $("redo").title = history.redo.length ? `Redo ${history.redo[history.redo.length - 1].label} (Ctrl+Shift+Z)` : "Nothing to redo";
}
function step(from, to, verb) {
  const h = from.pop();
  if (!h) return;
  to.push({ label: h.label, state: JSON.stringify(project) });
  project = normalizeProject(JSON.parse(h.state));
  history.key = null;
  if (brush && !project.categories.some((c) => c.id === brush)) brush = null;
  if (selected && !project.pins.some((p) => p.id === selected) && !selected.includes(",")) closePopup();
  refresh(); undoButtons(); toast(`${verb} ${h.label}`);
}
const undo = () => step(history.undo, history.redo, "Undid");
const redo = () => step(history.redo, history.undo, "Redid");
function resetHistory() { history.undo = []; history.redo = []; history.key = null; undoButtons(); }
$("undo").addEventListener("click", undo);
$("redo").addEventListener("click", redo);

// ---------------------------------------------------------------- helpers
function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}
const icon = (d) => { const s = document.createElementNS("http://www.w3.org/2000/svg", "svg"); s.setAttribute("viewBox", "0 0 24 24"); s.innerHTML = d; return s; };
const ICONS = { eye: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  eyeoff: '<path d="M3 3l18 18M10.6 5.1A10 10 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-3.2 4M6.6 6.6C3.8 8.4 2 12 2 12s3.6 7 10 7c1.6 0 3-.4 4.3-1"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>', focus: '<circle cx="12" cy="12" r="3"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/>' };
const catOf = (pid) => project.categories.find((c) => c.id === project.assign[pid]) || null;
const UNCAT = "#9a9a9a";
const colorOf = (pid) => (catOf(pid) || { color: UNCAT }).color;
const day = (t) => (t ? t.slice(0, 10).replace(/:/g, "-") : "");
const nice = (t) => (t ? day(t) + " " + t.slice(11, 16) : "");
const byName = (n) => photos.find((p) => p.name === n);
const placeOfPhoto = (n) => places.find((pl) => pl.photos.includes(n));
const isPin = (pid) => project.pins.some((p) => p.id === pid);
const newId = (pfx) => pfx + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
function uniqueName(name) {
  if (!byName(name)) return name;
  for (let i = 2; ; i++) { const n = `${name} (${i})`; if (!byName(n)) return n; }
}
function toast(msg, ms = 2600) {
  const t = $("toast"); t.textContent = msg; t.hidden = false;
  clearTimeout(toast.h); toast.h = setTimeout(() => (t.hidden = true), ms);
}
function download(name, blob) {
  const a = el("a"); a.href = URL.createObjectURL(blob); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
function previewUrl(p) { return p.url || p.thumbUrl || null; }
const isHeic = (p) => p.format === "HEIC" || p.format === "AVIF";
// HEIC/AVIF: convert in the browser when first needed, then reuse.
function ensurePreview(p) {
  if (p.url) return Promise.resolve(p.url);
  if (!isHeic(p) || !p.bytes) return Promise.resolve(p.thumbUrl || null);
  if (!p.converting) p.converting = heicUrl(p.bytes).then((u) => { p.url = u; paintThumbs(p); return u; })
    .catch((e) => { p.convertError = e.message; paintThumbs(p); return p.thumbUrl || null; });
  return p.converting;
}
function paintThumbs(p) {
  const u = p.url || p.thumbUrl;
  for (const e of document.querySelectorAll(`[data-photo="${CSS.escape(p.name)}"]`)) {
    e.classList.remove("loading");
    if (u) e.style.backgroundImage = `url("${u}")`;
    else if (!e.querySelector("span")) e.prepend(el("span", null, p.format));
  }
}
function thumbInto(e, p) {
  e.dataset.photo = p.name;
  const u = previewUrl(p);
  if (u) e.style.backgroundImage = `url("${u}")`;
  if (!p.url && isHeic(p) && !p.convertError) { e.classList.add("loading"); ensurePreview(p); }
  else if (!u) e.textContent = p.format;
}

// ---------------------------------------------------------------- loading
async function addFiles(files) {
  const list = [...files];
  const bundle = list.find((f) => /\.(geotrace|zip)$/i.test(f.name));
  if (bundle) return openBundle(new Uint8Array(await bundle.arrayBuffer()), bundle.name);
  const proj = list.find((f) => /\.json$/i.test(f.name));
  if (proj) return openJson(await proj.text());
  for (const f of list) await addPhoto(f.name, new Uint8Array(await f.arrayBuffer()));
  refresh(true);
}

async function addPhoto(name, bytes) {
  const [meta, thumb] = readWithThumb(bytes);
  if (!meta.format) { skipped++; return; }
  const p = { name: uniqueName(name), ...meta, bytes };
  if (VIEWABLE.has(meta.format)) p.url = URL.createObjectURL(new Blob([bytes], { type: MIME[meta.format] }));
  if (thumb) p.thumbUrl = URL.createObjectURL(new Blob([thumb], { type: "image/jpeg" }));
  const px = meta.format === "JPEG" ? jpegSize(bytes) : null, tx = thumb ? jpegSize(thumb) : null;
  dims[p.name] = { ...(px ? { pixelW: px[0], pixelH: px[1] } : {}), ...(tx ? { thumbW: tx[0], thumbH: tx[1] } : {}) };
  photos.push(p);
}

function clearPhotos() {
  for (const p of photos) { if (p.url) URL.revokeObjectURL(p.url); if (p.thumbUrl) URL.revokeObjectURL(p.thumbUrl); }
  photos = []; skipped = 0; stopPlay();
}

async function openBundle(bytes, fname) {
  try {
    const entries = await readZip(bytes);
    const pj = entries.find((e) => e.name === "project.json");
    if (!pj) throw new Error("no project.json inside");
    clearPhotos();
    project = normalizeProject(JSON.parse(new TextDecoder().decode(pj.data)));
    resetHistory();
    for (const e of entries) if (e.name.startsWith("photos/") && e.name.length > 7) await addPhoto(e.name.slice(7), e.data);
    closePopup(); refresh(true);
    $("proj-info").textContent = `Opened ${fname}: ${photos.length} photo(s), ${project.categories.length} categories, ${project.pins.length} pins, ${project.drawings.length} drawings.`;
    toast(`Opened ${fname}`);
  } catch (err) { toast("Couldn't open that project: " + err.message, 4000); }
}
function openJson(text) {
  try {
    const p = JSON.parse(text);
    if (!Array.isArray(p.categories)) throw new Error("not a geotrace project");
    project = normalizeProject(p); resetHistory(); closePopup(); refresh(true); toast("Project opened (photos not included)");
  } catch (err) { toast("Couldn't open that file: " + err.message, 4000); }
}

// ---------------------------------------------------------------- refresh / render
function refresh(fit = false) {
  located = applyProject(photos, project).filter((p) => p.lat != null);
  places = buildPlaces(photos, project);
  carryOver(project, places);
  save();
  renderStats(); renderReport(); renderNoGps(); renderGallery(); renderCats(); renderPlaces(); renderDrawings(); renderMarkers(); buildTimeline();
  renderInsights();
  $("clear").hidden = !photos.length;
  if (fit && places.length) map.fitBounds(places.map((p) => [p.lat, p.lon]));
  if (selected && !places.some((p) => p.id === selected)) closePopup();
  else if (selected) openPopup(selected);
  drawOverlays();
}

function renderInsights() {
  renderAnalysis();
  drawCharts(insights(applyProject(photos, project), places, project), { placeTitle, placeById: (id) => places.find((p) => p.id === id) });
}

function renderStats() {
  $("st-photos").textContent = photos.length;
  $("st-located").textContent = photos.filter((p) => p.lat != null).length;
  $("st-places").textContent = places.length;
  $("st-devices").textContent = new Set(photos.map(device).filter(Boolean)).size;
}

function renderReport() {
  $("report").hidden = !photos.length;
  if (!photos.length) return;
  const n = photos.length, cnt = (f) => photos.filter(f).length;
  const rows = [
    ["GPS location", cnt((p) => p.lat != null), true], ["Date & time taken", cnt((p) => p.taken)],
    ["Device make/model", cnt((p) => p.model)], ["Camera direction", cnt((p) => p.direction != null)],
    ["Altitude", cnt((p) => p.alt != null)], ["Serial number", cnt((p) => p.serial), true],
    ["Owner / artist name", cnt((p) => p.owner || p.artist), true], ["Software / OS version", cnt((p) => p.software)],
    ["Embedded thumbnail", cnt((p) => p.thumbnail), true],
  ].filter((r) => r[1]);
  const box = $("leaks");
  box.replaceChildren();
  for (const [k, v, hot] of rows) {
    const r = el("div", "leak" + (hot ? " hot" : "")), bar = el("div", "bar"), fill = el("i");
    fill.style.width = ((100 * v) / n).toFixed(0) + "%";
    bar.append(fill);
    r.append(el("span", null, k), el("span", "n", `${v}/${n}`), bar);
    box.append(r);
  }
  const serials = [...new Set(photos.map((p) => p.serial).filter(Boolean))];
  $("devices").textContent = [...new Set(photos.map(device).filter(Boolean))].join(" · ") +
    (serials.length ? `. Serial ${serials.join(", ")} ties photos to one specific camera.` : "") +
    (skipped ? ` ${skipped} file(s) skipped (not images).` : "");
}

function renderNoGps() {
  const list = photos.filter((p) => p.lat == null);
  $("nogps-card").hidden = !list.length;
  $("nogps-n").textContent = list.length;
  const box = $("nogps");
  box.replaceChildren();
  for (const p of list) {
    const manual = project.moved[p.name];
    const r = el("div", "nogps" + (placing === p.name ? " placing" : ""));
    const th = el("div", "th"); thumbInto(th, p);
    th.addEventListener("click", () => openViewer(photos, photos.indexOf(p), viewerApi));
    const b = el("button", "btn", placing === p.name ? "Click map…" : manual ? "Move" : "Place");
    b.addEventListener("click", () => startPlacing(placing === p.name ? null : p.name));
    r.append(th, el("span", "nm", p.name + (manual ? "  ✓" : "")), b);
    box.append(r);
  }
}

function renderGallery() {
  $("gallery-card").hidden = !photos.length;
  const box = $("gallery");
  box.replaceChildren();
  photos.forEach((p, i) => {
    const b = el("button");
    b.title = p.name;
    const pl = placeOfPhoto(p.name);
    if (pl) { const dot = el("i"); dot.style.background = colorOf(pl.id); b.append(dot); b.dataset.dot = colorOf(pl.id); }
    thumbInto(b, p);
    b.addEventListener("click", () => openViewer(photos, i, viewerApi));
    box.append(b);
  });
}

function renderCats() {
  const box = $("cats");
  box.replaceChildren();
  if (!project.categories.length) box.append(el("p", "hint", "No categories yet. Create one below, press Mark, then click pins on the map."));
  for (const c of project.categories) {
    const n = places.filter((p) => project.assign[p.id] === c.id).length;
    const row = el("div", "cat" + (brush === c.id ? " active" : ""));
    const sw = el("label", "sw"); sw.style.background = c.color; sw.title = "Change colour";
    const col = el("input"); col.type = "color"; col.value = c.color;
    col.addEventListener("input", () => { checkpoint("colour change", "color:" + c.id); c.color = col.value; sw.style.background = c.color; save(); renderMarkers(); renderPlaces(); renderGallery(); drawOverlays(); });
    sw.append(col);
    const nm = el("input", "nm"); nm.value = c.name; nm.maxLength = 40; nm.title = "Rename";
    nm.addEventListener("change", () => { checkpoint("rename"); c.name = nm.value.trim() || c.name; nm.value = c.name; save(); renderPlaces(); renderInsights(); if (selected) openPopup(selected); });
    const eye = el("button", "ic" + (hidden.has(c.id) ? "" : " on")); eye.title = "Show / hide on the map";
    eye.append(icon(hidden.has(c.id) ? ICONS.eyeoff : ICONS.eye));
    eye.addEventListener("click", () => { hidden.has(c.id) ? hidden.delete(c.id) : hidden.add(c.id); renderCats(); renderMarkers(); renderPlaces(); drawOverlays(); });
    const mark = el("button", "mark", brush === c.id ? "Done" : "Mark");
    mark.title = "Click pins on the map to put them in this category";
    mark.addEventListener("click", () => setBrush(brush === c.id ? null : c.id));
    const del = el("button", "ic del"); del.title = "Delete category"; del.append(icon(ICONS.trash));
    del.addEventListener("click", () => {
      checkpoint(`delete “${c.name}”`);
      project.categories = project.categories.filter((x) => x !== c);
      for (const k of Object.keys(project.assign)) if (project.assign[k] === c.id) delete project.assign[k];
      if (brush === c.id) brush = null;
      refresh();
    });
    row.append(sw, nm, el("span", "ct", String(n)), eye, mark, del);
    box.append(row);
  }
  $("brush-hint").textContent = brush ? "click pins · Esc to stop" : "";
  document.querySelector(".mapwrap").classList.toggle("brushing", !!brush);
}

function setBrush(id) { brush = id; if (id) { cancelTool(); closePopup(); } renderCats(); }

function inRange(pl) {
  const from = $("from").value, to = $("to").value;
  if (!from && !to) return true;
  if (!pl.photos.length) return true;
  return pl.photos.some((n) => { const d = day(byName(n).taken); return !d || ((!from || d >= from) && (!to || d <= to)); });
}
function visiblePlaces() { return places.filter((p) => inRange(p) && !(catOf(p.id) && hidden.has(catOf(p.id).id))); }
function placeTitle(pl) { return pl.name || (catOf(pl.id) ? catOf(pl.id).name : "Uncategorised"); }

function renderPlaces() {
  const box = $("places");
  box.replaceChildren();
  const q = $("pfilter").value.trim().toLowerCase();
  const list = visiblePlaces().filter((p) => (!$("only-uncat").checked || !catOf(p.id)) &&
    (!q || [placeTitle(p), project.notes[p.id] || "", catOf(p.id)?.name || "", ...p.photos].join(" ").toLowerCase().includes(q)));
  $("places-n").textContent = places.length;
  if (!list.length) box.append(el("p", "hint", places.length ? "No places match." : "Places appear here once photos with a location are added."));
  for (const p of list) {
    const r = el("div", "place");
    const dot = el("span", "dot" + (isPin(p.id) ? " pin" : "")); dot.style.background = colorOf(p.id);
    const t = el("div", "t");
    t.append(el("b", null, placeTitle(p) + (project.notes[p.id] ? " · " + project.notes[p.id] : "")),
      el("span", null, (p.first ? `${day(p.first)}${p.last !== p.first ? " → " + day(p.last) : ""} · ` : isPin(p.id) ? "your pin · " : "") + `${p.lat.toFixed(4)}, ${p.lon.toFixed(4)}`));
    r.append(dot, t, el("span", "c", p.photos.length ? `${p.photos.length}` : ""));
    r.addEventListener("click", () => { map.setView([p.lat, p.lon], Math.max(map.zoom, 15)); openPopup(p.id); });
    box.append(r);
  }
}

function renderDrawings() {
  const box = $("drawings");
  box.replaceChildren();
  $("draw-n").textContent = project.drawings.length;
  if (!project.drawings.length) box.append(el("p", "hint", "Lines, circles and areas you draw are listed here and saved in the project."));
  for (const d of project.drawings) {
    const r = el("div", "drawing"), sw = el("i"); sw.style.background = d.color;
    const nm = el("input"); nm.value = d.label || ""; nm.placeholder = d.type[0].toUpperCase() + d.type.slice(1);
    nm.addEventListener("change", () => { checkpoint("drawing label"); d.label = nm.value.trim(); save(); drawOverlays(); });
    const f = el("button"); f.title = "Show on map"; f.append(icon(ICONS.focus)); f.firstChild.style.width = "14px";
    f.addEventListener("click", () => {
      if (d.type === "circle") { const k = d.r / 111320; map.fitBounds([[d.pts[0][0] - k, d.pts[0][1]], [d.pts[0][0] + k, d.pts[0][1]]], 80, 18); }
      else map.fitBounds(d.pts, 80, 18);
    });
    const x = el("button", null, "✕"); x.title = "Delete";
    x.addEventListener("click", () => { checkpoint("delete drawing"); project.drawings = project.drawings.filter((y) => y !== d); save(); renderDrawings(); drawOverlays(); });
    r.append(sw, nm, el("span", "v", overlays.measureText(d)), f, x);
    box.append(r);
  }
}

// ---------------------------------------------------------------- map: pins, overlays
function renderMarkers() {
  map.clearMarkers();
  clusteredAt = map.zoom;
  const cur = tl.list[tl.i];
  const curPlace = cur && tl.timer !== null ? placeOfPhoto(cur.name) : null;
  const vis = visiblePlaces();
  const byId = new Map(vis.map((p) => [p.id, p]));
  const groups = cluster(vis.map((p) => { const [x, y] = map.toContainer(p.lat, p.lon); return { id: p.id, x, y, weight: Math.max(1, p.photos.length) }; }),
    map.zoom >= 17 ? 0 : 42);
  for (const g of groups) {
    const members = g.ids.map((id) => byId.get(id)), seed = members[0];
    const wrap = el("div");
    if (members.length === 1) wrap.append(pinEl(seed, curPlace));
    else wrap.append(clusterEl(members, curPlace));
    map.addMarker(seed.lat, seed.lon, wrap);   // the map positions the wrapper; the pin keeps its own transform
  }
}

function pinEl(p, curPlace) {
  const mine = isPin(p.id), manualpos = p.photos.some((n) => project.moved[n]);
  const pin = el("div", "pin" + (mine ? " mine" : "") + (manualpos ? " manualpos" : "") + (p.id === selected ? " sel" : "") + (curPlace && curPlace.id === p.id ? " now" : ""));
  pin.append(el("span", null, mine ? "" : String(p.photos.length)));
  pin.style.background = colorOf(p.id);
  pin.title = `${placeTitle(p)}${p.photos.length ? ` · ${p.photos.length} photo(s)` : ""}`;
  pin.addEventListener("click", (e) => {
    e.stopPropagation();
    if (tool || placing || moving) return;
    if (brush) {
      checkpoint("mark");
      if (project.assign[p.id] === brush) delete project.assign[p.id]; else project.assign[p.id] = brush;
      save(); renderCats(); renderPlaces(); renderMarkers(); renderGallery(); renderInsights(); drawOverlays();
    } else openPopup(p.id);
  });
  return pin;
}

// A bubble for several nearby places: the ring shows their categories in proportion.
function clusterEl(members, curPlace) {
  const total = members.reduce((a, p) => a + Math.max(1, p.photos.length), 0);
  const parts = new Map();
  for (const p of members) parts.set(colorOf(p.id), (parts.get(colorOf(p.id)) || 0) + Math.max(1, p.photos.length));
  let acc = 0;
  const stops = [...parts].map(([c, n]) => { const a = acc; acc += (n / total) * 360; return `${c} ${a}deg ${acc}deg`; });
  const size = Math.round(34 + Math.min(22, Math.sqrt(total) * 4));
  const has = (id) => members.some((p) => p.id === id);
  const c = el("div", "cluster" + (selected && has(selected) ? " sel" : "") + (curPlace && has(curPlace.id) ? " now" : ""));
  c.style.setProperty("--s", size + "px");
  c.style.background = `conic-gradient(${stops.join(", ")})`;
  c.append(el("span", null, String(members.reduce((a, p) => a + p.photos.length, 0) || members.length)));
  c.title = `${members.length} places · ${members.reduce((a, p) => a + p.photos.length, 0)} photo(s). Click to zoom in`;
  c.addEventListener("click", (e) => {
    e.stopPropagation();
    if (tool || placing || moving) return;
    const lats = members.map((p) => p.lat), lons = members.map((p) => p.lon);
    const spread = haversine(Math.min(...lats), Math.min(...lons), Math.max(...lats), Math.max(...lons));
    if (spread < 15 || map.zoom >= 18) openList(members);
    else map.fitBounds(members.map((p) => [p.lat, p.lon]), 90, 18);
  });
  return c;
}

// Places that sit on top of each other: pick one from a list.
function openList(members) {
  selected = members[0].id; popupAnchor = [members[0].lat, members[0].lon];
  const pop = $("popup");
  pop.replaceChildren();
  const close = el("button", "close", "✕"); close.addEventListener("click", closePopup);
  const list = el("div", "list");
  for (const p of members) {
    const r = el("div", "place");
    const dot = el("span", "dot" + (isPin(p.id) ? " pin" : "")); dot.style.background = colorOf(p.id);
    const t = el("div", "t"); t.append(el("b", null, placeTitle(p)), el("span", null, `${p.photos.length} photo(s)`));
    r.append(dot, t);
    r.addEventListener("click", () => openPopup(p.id));
    list.append(r);
  }
  pop.append(close, el("h3", null, `${members.length} places here`), list);
  pop.hidden = false; document.body.classList.add("popup-open"); positionPopup();
}

function drawOverlays() {
  const vis = new Set(visiblePlaces().flatMap((p) => p.photos));
  const shown = located.filter((p) => vis.has(p.name));
  let draft = null;
  if (tool && tool.type !== "pin") {
    const pts = tool.cursor && tool.type !== "circle" ? [...tool.pts, tool.cursor] : tool.pts;
    let r = tool.r;
    if (tool.type === "circle" && tool.pts.length === 1 && tool.cursor) r = haversine(tool.pts[0][0], tool.pts[0][1], tool.cursor[0], tool.cursor[1]);
    if (pts.length) draft = { type: tool.type, pts, r, color: null };
  }
  overlays.render(map, {
    photos: shown, colorOf: (ph) => colorOf(placeOfPhoto(ph.name)?.id), drawings: project.drawings, draft,
    current: tl.timer !== null ? located.find((x) => x.name === tl.list[tl.i]?.name) : null,
    opts: { cones: $("ov-cones").checked, route: $("ov-route").checked, heat: $("ov-heat").checked, draw: $("ov-draw").checked },
  });
}
for (const id of ["ov-cones", "ov-route", "ov-heat", "ov-draw"]) $(id).addEventListener("change", drawOverlays);

// ---------------------------------------------------------------- popup
function openPopup(pid) {
  const p = places.find((x) => x.id === pid);
  if (!p) return closePopup();
  selected = pid; popupAnchor = [p.lat, p.lon];
  const mine = isPin(pid), pin = mine ? project.pins.find((x) => x.id === pid) : null;
  const pop = $("popup");
  pop.replaceChildren();
  const close = el("button", "close", "✕"); close.addEventListener("click", closePopup);
  pop.append(close);
  if (mine) {
    const nm = el("input", "pname"); nm.value = pin.name || ""; nm.placeholder = "Name this pin";
    nm.addEventListener("change", () => { checkpoint("pin name"); pin.name = nm.value.trim(); save(); refresh(); });
    pop.append(nm);
  } else pop.append(el("h3", null, placeTitle(p)));
  pop.append(el("div", "co", `${p.lat.toFixed(6)}, ${p.lon.toFixed(6)}`));

  const sel = el("select");
  sel.append(new Option("Uncategorised", ""));
  for (const k of project.categories) sel.append(new Option(k.name, k.id));
  sel.append(new Option("＋ New category…", "__new"));
  sel.value = catOf(pid)?.id || "";
  sel.addEventListener("change", () => {
    checkpoint("category change");
    if (sel.value === "__new") {
      const name = (window.prompt("Name for the new category:") || "").trim();
      if (!name) { sel.value = catOf(pid)?.id || ""; return; }
      project.assign[pid] = addCategory(name, PALETTE[project.categories.length % PALETTE.length]).id;
    } else if (sel.value) project.assign[pid] = sel.value;
    else delete project.assign[pid];
    save(); renderCats(); renderPlaces(); renderMarkers(); renderGallery(); drawOverlays(); openPopup(pid);
  });
  pop.append(sel);

  const note = el("textarea"); note.placeholder = "Your note about this place…"; note.value = project.notes[pid] || "";
  note.addEventListener("input", () => { checkpoint("note", "note:" + pid); if (note.value.trim()) project.notes[pid] = note.value; else delete project.notes[pid]; save(); });
  note.addEventListener("change", renderPlaces);
  pop.append(note);

  const ph = p.photos.map(byName);
  const heading = located.find((x) => p.photos.includes(x.name) && x.direction != null)?.direction ?? null;
  const chips = el("div", "chips");
  const link = (t, href) => { const a = el("a", null, t); a.href = href; a.target = "_blank"; a.rel = "noopener noreferrer"; chips.append(a); };
  link("Google Maps", googleMapsUrl(p.lat, p.lon));
  link("Street View", streetViewUrl(p.lat, p.lon, heading));
  const cp = el("button", null, "Copy coords");
  cp.addEventListener("click", async () => { try { await navigator.clipboard.writeText(`${p.lat}, ${p.lon}`); toast("Coordinates copied"); } catch { toast("Copy failed"); } });
  const mv = el("button", null, "Move");
  mv.addEventListener("click", () => startMoving(pid));
  chips.append(cp, mv);
  if (ph.some((x) => project.moved[x.name])) {
    const rs = el("button", null, "Reset to GPS");
    rs.addEventListener("click", () => { checkpoint("reset to GPS"); for (const x of ph) delete project.moved[x.name]; closePopup(); refresh(); toast("Back to the original positions"); });
    chips.append(rs);
  }
  if (mine) {
    const del = el("button", "warn", "Delete pin");
    del.addEventListener("click", () => { checkpoint("delete pin"); project.pins = project.pins.filter((x) => x.id !== pid); delete project.assign[pid]; delete project.notes[pid]; closePopup(); refresh(); });
    chips.append(del);
  }
  pop.append(chips);

  if (ph.length) {
    const th = el("div", "thumbs");
    for (const x of ph) {
      const b = el("button");
      thumbInto(b, x);
      b.title = x.name;
      b.addEventListener("click", () => openViewer(ph, ph.indexOf(x), viewerApi));
      th.append(b);
    }
    pop.append(th);
    const meta = el("dl", "meta");
    const row = (k, v, flag = false) => { if (!v) return; const d = el("div"); d.append(el("dt", null, k), el("dd", flag ? "flag" : null, v)); meta.append(d); };
    row("Taken", p.first ? (p.first === p.last ? nice(p.first) : `${day(p.first)} → ${day(p.last)}`) : "");
    row("Devices", p.devices.join(", "));
    const alt = ph.find((x) => x.alt != null);
    row("Altitude", alt ? `${alt.alt} m` : "");
    row("Facing", heading != null ? `${heading}°` : "");
    row("Position", ph.some((x) => project.moved[x.name]) ? "set by hand" : "");
    row("Serial", [...new Set(ph.map((x) => x.serial).filter(Boolean))].join(", "), true);
    row("Owner", [...new Set(ph.map((x) => x.owner || x.artist).filter(Boolean))].join(", "), true);
    if (ph.some((x) => x.thumbnail)) row("Thumbnail", "embedded preview, which can still show a crop's original", true);
    pop.append(meta);
  }
  pop.hidden = false;
  document.body.classList.add("popup-open");
  positionPopup();
  renderMarkers();
}

function positionPopup() {
  const pop = $("popup");
  if (pop.hidden || !popupAnchor || mobile()) return;
  const [x, y] = map.toContainer(popupAnchor[0], popupAnchor[1]);
  const W = map.el.clientWidth, H = map.el.clientHeight, w = pop.offsetWidth, h = pop.offsetHeight;
  let left = x + 24, top = y - 40;
  if (left + w > W - 12) left = x - w - 24;
  left = Math.max(12, left);
  top = Math.max(60, Math.min(top, H - h - 90));
  pop.style.left = left + "px"; pop.style.top = top + "px";
}
function closePopup() { selected = null; popupAnchor = null; $("popup").hidden = true; document.body.classList.remove("popup-open"); renderMarkers(); }

// ---------------------------------------------------------------- placing, moving, tools
function banner(text) { $("toolbanner").textContent = text || ""; $("toolbanner").hidden = !text; document.querySelector(".mapwrap").classList.toggle("tooling", !!text); map.dblZoom = !text; }

function startPlacing(name) {
  cancelTool(); moving = null; placing = name;
  banner(name ? `Click where “${name}” was taken · Esc to cancel` : "");
  renderNoGps();
}
function startMoving(pid) {
  cancelTool(); placing = null; moving = pid; closePopup();
  banner("Click the new position · Esc to cancel");
}

const r7 = (x) => Math.floor(x * 1e7 + 0.5) / 1e7;
function onMapClick(lat, lon) {
  lat = r7(lat); lon = r7(((lon + 540) % 360) - 180);
  if (placing) {
    checkpoint("place photo");
    project.moved[placing] = { lat, lon };
    const n = placing; placing = null; banner(""); refresh();
    toast(`Placed ${n}`);
    return;
  }
  if (moving) {
    const pid = moving; moving = null; banner("");
    checkpoint("move");
    if (isPin(pid)) { const pin = project.pins.find((x) => x.id === pid); pin.lat = lat; pin.lon = lon; }
    else {
      const pl = places.find((x) => x.id === pid);
      for (const n of pl.photos) project.moved[n] = { lat, lon };
      const nid = placeId(lat, lon);
      for (const k of ["assign", "notes"]) if (pid in project[k] && !(nid in project[k])) { project[k][nid] = project[k][pid]; delete project[k][pid]; }
      refresh(); openPopup(nid); return;
    }
    refresh(); openPopup(pid);
    return;
  }
  if (!tool) { if (selected) closePopup(); return; }
  if (tool.type === "pin") {
    checkpoint("add pin");
    const pin = { id: newId("m-"), lat, lon, name: `Pin ${project.pins.length + 1}` };
    project.pins.push(pin);
    if (brush) project.assign[pin.id] = brush;
    cancelTool(); refresh(); openPopup(pin.id);
    return;
  }
  if (tool.type === "circle") {
    if (!tool.pts.length) tool.pts.push([lat, lon]);
    else { tool.r = haversine(tool.pts[0][0], tool.pts[0][1], lat, lon); finishTool(); return; }
  } else tool.pts.push([lat, lon]);
  updateToolUi(); drawOverlays();
}

function setTool(type) {
  placing = null; moving = null;
  if (tool && tool.type === type) return cancelTool();
  tool = { type, pts: [], r: 0, cursor: null };
  brush = null; renderCats(); closePopup();
  banner(TOOL_HELP[type]);
  updateToolUi();
}
function updateToolUi() {
  for (const b of $("toolgrid").children) b.classList.toggle("on", !!tool && b.dataset.tool === tool.type);
  $("tool-help").textContent = tool ? TOOL_HELP[tool.type] + (tool.type === "measure" && tool.pts.length >= 2 ? `  Total: ${overlays.measureText({ type: "measure", pts: tool.pts })}.` : "") : "Pick a tool, then click on the map.";
  $("tool-actions").hidden = !tool || tool.type === "pin" || tool.type === "circle";
  $("tool-finish").textContent = tool && tool.type === "measure" ? "Save as line" : "Finish";
}
function finishTool() {
  if (!tool) return;
  const t = tool;
  const need = t.type === "area" ? 3 : t.type === "circle" ? 1 : 2;
  if (t.pts.length >= need && (t.type !== "circle" || t.r > 0)) {
    checkpoint("drawing");
    project.drawings.push({ id: newId("d-"), type: t.type === "measure" ? "line" : t.type, pts: t.pts, r: t.type === "circle" ? Math.round(t.r * 10) / 10 : undefined,
      color: brush ? project.categories.find((c) => c.id === brush)?.color : PALETTE[(project.drawings.length + 5) % PALETTE.length], label: "" });
    save(); toast("Saved to Drawings");
  }
  cancelTool(); renderDrawings();
}
function cancelTool() { tool = null; banner(placing || moving ? $("toolbanner").textContent : ""); updateToolUi(); drawOverlays(); }
for (const b of $("toolgrid").children) b.addEventListener("click", () => setTool(b.dataset.tool));
$("tool-finish").addEventListener("click", finishTool);
$("tool-cancel").addEventListener("click", cancelTool);
$("tool-undo").addEventListener("click", () => { if (tool) { tool.pts.pop(); updateToolUi(); drawOverlays(); } });
map.el.addEventListener("pointermove", (e) => {
  if (!tool || tool.type === "pin" || !tool.pts.length) return;
  const r = map.el.getBoundingClientRect();
  tool.cursor = map.fromContainer(e.clientX - r.left, e.clientY - r.top);
  drawOverlays();
});
map.el.addEventListener("dblclick", (e) => { if (tool && ["measure", "line", "area"].includes(tool.type)) { e.preventDefault(); tool.pts.pop(); finishTool(); } });

// ---------------------------------------------------------------- categories
function addCategory(name, color) {
  const c = { id: newId("c"), name, color };
  project.categories.push(c); save();
  return c;
}
let pick = PALETTE[2];
function renderSwatches() {
  const box = $("swatches"); box.replaceChildren();
  for (const col of PALETTE) {
    const b = el("button", col === pick ? "on" : null); b.type = "button"; b.style.background = col; b.title = col;
    b.addEventListener("click", () => { pick = col; $("catcolor").value = col; renderSwatches(); });
    box.append(b);
  }
}
$("catcolor").addEventListener("input", () => { pick = $("catcolor").value; renderSwatches(); });
$("newcat").addEventListener("submit", (e) => {
  e.preventDefault();
  const name = $("catname").value.trim();
  if (!name) return;
  checkpoint(`new category “${name}”`);
  const c = addCategory(name, pick);
  $("catname").value = "";
  pick = PALETTE[(PALETTE.indexOf(pick) + 1) % PALETTE.length]; $("catcolor").value = pick; renderSwatches();
  setBrush(places.length ? c.id : null); renderPlaces();
});

// ---------------------------------------------------------------- timeline
function buildTimeline() {
  tl.list = photos.filter((p) => p.taken).sort((a, b) => (a.taken < b.taken ? -1 : a.taken > b.taken ? 1 : a.name < b.name ? -1 : 1));
  $("timeline").hidden = tl.list.length < 2;
  if (tl.list.length < 2) return stopPlay();
  tl.i = Math.min(tl.i, tl.list.length - 1);
  const days = [...new Set(tl.list.map((p) => day(p.taken)))];
  const counts = days.map((d) => tl.list.filter((p) => day(p.taken) === d).length), max = Math.max(...counts);
  const bars = $("tl-bars"); bars.replaceChildren();
  days.forEach((d, k) => {
    const b = el("button"); b.style.height = 20 + (80 * counts[k]) / max + "%";
    b.title = `${d}: ${counts[k]} photo(s). Click to show only this day`;
    if ($("from").value === d && $("to").value === d) b.classList.add("on");
    b.addEventListener("click", () => {
      const on = $("from").value === d && $("to").value === d;
      $("from").value = on ? "" : d; $("to").value = on ? "" : d;
      renderPlaces(); renderMarkers(); buildTimeline(); drawOverlays();
    });
    bars.append(b);
  });
  $("tl-pos").max = tl.list.length - 1;
  $("tl-pos").value = tl.i;
  tlLabel();
}
function tlLabel() {
  const p = tl.list[tl.i];
  if (!p) return;
  const pl = placeOfPhoto(p.name);
  $("tl-label").replaceChildren(el("b", null, nice(p.taken)), document.createTextNode(`${p.name} · ${pl ? placeTitle(pl) : "no location"}`));
}
function goTo(i, pan = true) {
  tl.i = Math.max(0, Math.min(tl.list.length - 1, i));
  $("tl-pos").value = tl.i; tlLabel();
  const ph = located.find((x) => x.name === tl.list[tl.i].name);
  if (ph && pan) map.setView([ph.lat, ph.lon], Math.max(map.zoom, 13));
  renderMarkers(); drawOverlays();
}
function stopPlay() {
  if (tl.timer) clearInterval(tl.timer);
  tl.timer = null;
  $("play-ico").textContent = "play_arrow";
}
$("play").addEventListener("click", () => {
  if (tl.timer) { stopPlay(); renderMarkers(); drawOverlays(); return; }
  if (tl.i >= tl.list.length - 1) tl.i = 0;
  $("play-ico").textContent = "pause";
  tl.timer = 0;
  goTo(tl.i);
  tl.timer = setInterval(() => { if (tl.i >= tl.list.length - 1) { stopPlay(); renderMarkers(); drawOverlays(); } else goTo(tl.i + 1); }, 1400);
});
$("tl-pos").addEventListener("input", () => goTo(+$("tl-pos").value));

// ---------------------------------------------------------------- search
$("search").addEventListener("submit", async (e) => {
  e.preventDefault();
  const q = $("q").value.trim(), box = $("results");
  if (!q) return;
  const m = q.match(/^\s*(-?\d{1,2}(?:\.\d+)?)\s*[, ]\s*(-?\d{1,3}(?:\.\d+)?)\s*$/);
  if (m && Math.abs(+m[1]) <= 90 && Math.abs(+m[2]) <= 180) { map.setView([+m[1], +m[2]], 17); box.hidden = true; return offerPin(+m[1], +m[2], q); }
  box.replaceChildren(el("button", null, "Searching…")); box.hidden = false;
  try {
    const r = await fetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&q=${encodeURIComponent(q)}`, { headers: { "Accept-Language": "en" } });
    const res = await r.json();
    box.replaceChildren();
    if (!res.length) box.append(el("button", null, "No places found."));
    for (const x of res) {
      const b = el("button"); const parts = x.display_name.split(", ");
      b.append(document.createTextNode(parts[0]), el("small", null, parts.slice(1).join(", ")));
      b.addEventListener("click", () => {
        box.hidden = true;
        if (x.boundingbox) { const [s, n, w, ea] = x.boundingbox.map(Number); map.fitBounds([[n, w], [s, ea]], 40, 17); }
        else map.setView([+x.lat, +x.lon], 16);
        offerPin(+x.lat, +x.lon, parts[0]);
      });
      box.append(b);
    }
  } catch { box.replaceChildren(el("button", null, "Search needs a connection.")); }
});
function offerPin(lat, lon, name) {
  const t = $("toast");
  t.replaceChildren(document.createTextNode(`${name}  `));
  const b = el("button", "btn primary", "Drop a pin here");
  b.style.marginLeft = "8px";
  b.addEventListener("click", () => {
    checkpoint("add pin");
    const pin = { id: newId("m-"), lat: r7(lat), lon: r7(lon), name: name.slice(0, 60) };
    project.pins.push(pin); t.hidden = true; refresh(); openPopup(pin.id);
  });
  t.append(b); t.hidden = false;
  clearTimeout(toast.h); toast.h = setTimeout(() => (t.hidden = true), 7000);
}
document.addEventListener("click", (e) => { if (!e.target.closest("#search")) $("results").hidden = true; });

// ---------------------------------------------------------------- analyze
let lastReport = null;
function renderAnalysis() {
  const applied = applyProject(photos, project);
  const dated = applied.filter((p) => when(p.taken));
  $("an-empty").hidden = dated.length > 0;
  $("an-body").hidden = !dated.length;
  if (!dated.length) { lastReport = null; return; }
  const pattern = patternOfLife(applied, places);
  const trips = tripsAndStays(applied, places, { homeId: pattern.home?.id });
  const forensic = forensics(applied, dims);
  const rep = exposure(applied, places, { pattern, trips, forensic });
  lastReport = rep;
  const byId = (id) => places.find((p) => p.id === id);
  const fly = (id) => { const pl = byId(id); if (pl) { map.setView([pl.lat, pl.lon], Math.max(map.zoom, 15)); openPopup(pl.id); } };

  // report
  const dial = $("an-dial");
  dial.style.setProperty("--p", rep.score);
  dial.style.setProperty("--dc", rep.score >= 60 ? "var(--md-error)" : rep.score >= 30 ? "var(--md-tertiary)" : "var(--md-primary)");
  $("an-score").textContent = rep.score;
  $("an-sum").textContent = rep.score >= 60 ? "High exposure: strip metadata before sharing these." : rep.score >= 30 ? "Some exposure." : "Low exposure.";
  const items = $("an-items"); items.replaceChildren();
  const LV = { high: "warning", medium: "shield", low: "schedule" };
  for (const it of rep.items) {
    const r = el("div", "ri" + (it.place ? " clickable" : ""));
    const lv = el("div", "lv " + it.level); lv.append(el("span", "ms", LV[it.level]));
    const t = el("div"); t.append(el("b", null, it.title), el("p", null, it.detail), el("p", "fix", it.fix));
    r.append(lv, t);
    if (it.place) r.addEventListener("click", () => fly(it.place));
    items.append(r);
  }

  // pattern of life
  const pol = $("an-pol"); pol.replaceChildren();
  const sugg = (kind, icon, x, label, evidence) => {
    if (!x) return;
    const row = el("div", "sugg"), ic = el("div", "ic"); ic.append(el("span", "ms", icon));
    const pl = byId(x.id), named = pl && (pl.name || catOf(pl.id));
    const tx = el("div", "tx"); tx.append(el("b", null, `Likely ${label}` + (named ? `: ${placeTitle(pl)}` : "")), el("span", null, `${x.lat.toFixed(4)}, ${x.lon.toFixed(4)} · ${evidence}`));
    tx.style.cursor = "pointer"; tx.addEventListener("click", () => fly(x.id));
    const sel = el("select"); sel.title = "Mark this place";
    sel.append(new Option("Mark as…", ""));
    for (const c of project.categories) sel.append(new Option(c.name, c.id));
    sel.append(new Option(`＋ New “${label[0].toUpperCase() + label.slice(1)}”`, "__new"));
    sel.value = "";
    sel.addEventListener("change", () => {
      if (!sel.value) return;
      checkpoint(`mark as ${label}`);
      const id = sel.value === "__new" ? addCategory(label[0].toUpperCase() + label.slice(1), kind === "home" ? PALETTE[0] : PALETTE[5]).id : sel.value;
      project.assign[x.id] = id;
      save(); refresh();
    });
    row.append(ic, tx, sel);
    pol.append(row);
  };
  sugg("home", "home", pattern.home, "home", pattern.home && `${pattern.home.night} of ${pattern.home.dated} photos at night or weekends · ${pattern.home.days} day(s)`);
  sugg("work", "work", pattern.work, "work / study", pattern.work && `${pattern.work.work} of ${pattern.work.dated} photos on weekdays 9–18 · ${pattern.work.days} day(s)`);
  if (!pattern.home && !pattern.work) pol.append(el("p", "hint", "No repeating home or work pattern yet. It needs a few photos taken at the same place on different days."));
  const punch = $("an-punch"); punch.replaceChildren();
  const max = Math.max(1, ...pattern.grid.flat());
  punch.append(el("span"));
  for (let h = 0; h < 24; h++) punch.append(el("span", "hl", h % 6 === 0 ? String(h) : ""));
  ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].forEach((d, i) => {
    punch.append(el("span", null, d));
    for (let h = 0; h < 24; h++) {
      const c = el("i"), n = pattern.grid[i][h];
      if (n) c.style.background = `color-mix(in srgb, var(--md-primary) ${20 + 80 * n / max}%, transparent)`;
      c.title = `${d} ${String(h).padStart(2, "0")}:00 · ${n} photo(s)`;
      punch.append(c);
    }
  });

  // trips
  const tb = $("an-trips"); tb.replaceChildren();
  if (!trips.trips.length) tb.append(el("p", "hint", "No trips: every photo is within 50 km of your most-photographed place."));
  for (const t of trips.trips) {
    const r = el("div", "trip"), ic = el("div", "ic"); ic.append(el("span", "ms", "flight"));
    const tx = el("div");
    tx.append(el("b", null, `${day(t.start)}${t.days > 1 ? " → " + day(t.end) : ""} · ${t.days} day(s)`),
      el("span", null, `${t.photos.length} photo(s) · ${t.places.length} place(s) · up to ${t.farthestKm} km away`));
    r.append(ic, tx);
    r.addEventListener("click", () => {
      $("from").value = day(t.start); $("to").value = day(t.end);
      renderPlaces(); renderMarkers(); buildTimeline(); drawOverlays();
      const pts = t.places.map(byId).filter(Boolean).map((p) => [p.lat, p.lon]);
      if (pts.length) map.fitBounds(pts, 90, 15);
      toast("Showing this trip. Clear the dates in Places to see everything.");
    });
    tb.append(r);
  }

  // stays
  const sb = $("an-stays"); sb.replaceChildren();
  const longest = trips.stays.filter((x) => x.photos.length > 1).sort((a, b) => b.minutes - a.minutes).slice(0, 6);
  if (!longest.length) sb.append(el("p", "hint", "Stays appear when several photos in a row were taken at the same place."));
  const dur = (m) => (m >= 2880 ? `${Math.round(m / 1440)} days` : m >= 120 ? `${Math.round(m / 60)} h` : `${m} min`);
  for (const x of longest) {
    const r = el("div", "trip"), ic = el("div", "ic"); ic.append(el("span", "ms", "schedule"));
    const tx = el("div");
    tx.append(el("b", null, `${placeTitle(byId(x.place) || { id: x.place })} · ${dur(x.minutes)}`), el("span", null, `${nice(x.start)} → ${nice(x.end)} · ${x.photos.length} photos`));
    r.append(ic, tx);
    r.addEventListener("click", () => fly(x.place));
    sb.append(r);
  }

  // forensics
  const fb = $("an-forensics"); fb.replaceChildren();
  if (!forensic.photos.length) fb.append(el("p", "hint", "Nothing unusual: no edits, clock mismatches, re-saves or hidden originals found."));
  for (const x of forensic.photos) {
    const r = el("div", "fx"), ul = el("ul");
    for (const f of x.flags) ul.append(el("li", f.level, f.text));
    r.append(el("b", null, x.name), ul);
    r.addEventListener("click", () => { const p = byName(x.name); if (p) openViewer(photos, photos.indexOf(p), viewerApi); });
    fb.append(r);
  }
}
$("an-print").addEventListener("click", () => {
  if (!lastReport) return;
  const pr = $("print-report"); pr.replaceChildren();
  pr.append(el("h1", null, "geotrace exposure report"),
    el("p", "sub", `${photos.length} photo(s) · exposure score ${lastReport.score}/100 · ${new Date().toISOString().slice(0, 10)}`));
  for (const it of lastReport.items) {
    const d = el("div", "it"), h = el("div");
    h.append(el("span", "lv", it.level), el("b", null, it.title));
    d.append(h, el("p", null, it.detail), el("p", "fix", "Fix: " + it.fix));
    pr.append(d);
  }
  window.print();
});

// ---------------------------------------------------------------- viewer hooks
const viewerApi = {
  ensure: ensurePreview,
  show(p) { const pl = placeOfPhoto(p.name); if (!pl) return; closeViewer(); map.setView([pl.lat, pl.lon], Math.max(map.zoom, 16)); openPopup(pl.id); },
  place(p) { closeViewer(); switchTab("photos"); startPlacing(p.name); },
  reset(p) { delete project.moved[p.name]; refresh(); },
  located: (p) => !!placeOfPhoto(p.name),
  manual: (p) => !!project.moved[p.name],
  place_of: (p) => { const pl = placeOfPhoto(p.name); return pl ? placeTitle(pl) : ""; },
};

// ---------------------------------------------------------------- tabs, inputs, exports
function switchTab(t) {
  for (const b of document.querySelectorAll(".tabs button")) b.classList.toggle("on", b.dataset.tab === t);
  for (const p of document.querySelectorAll(".panel")) p.hidden = p.dataset.panel !== t;
}
for (const b of document.querySelectorAll(".tabs button")) b.addEventListener("click", () => switchTab(b.dataset.tab));

$("files").addEventListener("change", (e) => { addFiles(e.target.files); e.target.value = ""; });
$("fab-files").addEventListener("change", (e) => { addFiles(e.target.files); e.target.value = ""; });
$("folder").addEventListener("change", (e) => { addFiles(e.target.files); e.target.value = ""; });
$("openproj").addEventListener("change", (e) => { if (e.target.files[0]) addFiles(e.target.files); e.target.value = ""; });
const drop = $("drop");
for (const t of [drop, document.querySelector(".mapwrap")]) {
  t.addEventListener("dragover", (e) => { e.preventDefault(); drop.classList.add("over"); });
  t.addEventListener("dragleave", () => drop.classList.remove("over"));
  t.addEventListener("drop", (e) => { e.preventDefault(); drop.classList.remove("over"); addFiles(e.dataTransfer.files); });
}
// Demo photos are whatever docs/demo/manifest.json lists (a JSON array of file names).
$("demo").addEventListener("click", async () => {
  let names = [];
  try { names = await fetch("demo/manifest.json", { cache: "no-store" }).then((r) => (r.ok ? r.json() : [])); } catch { /* none */ }
  if (!Array.isArray(names) || !names.length) return toast("No demo photos yet. Add some to docs/demo/ and list them in manifest.json.", 4200);
  const files = (await Promise.all(names.map(async (n) => {
    try { const r = await fetch("demo/" + encodeURIComponent(n)); return r.ok ? new File([await r.blob()], n) : null; } catch { return null; }
  }))).filter(Boolean);
  if (!files.length) return toast("Couldn't load the demo photos listed in manifest.json.", 4200);
  addFiles(files);
});
$("clear").addEventListener("click", () => { clearPhotos(); closePopup(); refresh(); });
for (const id of ["from", "to", "only-uncat"]) $(id).addEventListener("change", () => { renderPlaces(); renderMarkers(); buildTimeline(); drawOverlays(); });
$("pfilter").addEventListener("input", renderPlaces);
$("clear-dates").addEventListener("click", () => { $("from").value = ""; $("to").value = ""; renderPlaces(); renderMarkers(); buildTimeline(); drawOverlays(); });

const stamp = () => new Date().toISOString().slice(0, 10);
$("save-full").addEventListener("click", () => {
  const files = [{ name: "project.json", data: new TextEncoder().encode(JSON.stringify(project, null, 1)) },
    ...photos.map((p) => ({ name: "photos/" + p.name, data: p.bytes }))];
  download(`geotrace-${stamp()}.geotrace`, writeZip(files));
  $("proj-info").textContent = `Saved ${photos.length} photo(s) with ${project.categories.length} categories, ${project.pins.length} pins and ${project.drawings.length} drawings.`;
});
$("save-light").addEventListener("click", () => download(`geotrace-project-${stamp()}.json`, new Blob([JSON.stringify(project, null, 1)], { type: "application/json" })));
for (const b of document.querySelectorAll("[data-export]")) b.addEventListener("click", () => {
  const k = b.dataset.export, pls = places, applied = applyProject(photos, project).map(({ url, thumbUrl, bytes, manual, ...rest }) => rest);
  if (k === "kml") download(`geotrace-${stamp()}.kml`, new Blob([toKml(pls, project)], { type: "application/vnd.google-earth.kml+xml" }));
  else if (k === "geojson") download(`geotrace-${stamp()}.geojson`, new Blob([JSON.stringify(toGeojson(pls, project), null, 1)], { type: "application/geo+json" }));
  else download(`geotrace-${stamp()}.csv`, new Blob([toCsv(applied, pls, project)], { type: "text/csv" }));
});
$("forget").addEventListener("click", () => {
  if (!window.confirm("Remove all photos, categories, pins, notes and drawings from this browser?")) return;
  try { localStorage.removeItem(STORE); localStorage.removeItem(OLD_STORE); } catch { /* nothing stored */ }
  clearPhotos(); project = blankProject(); resetHistory(); brush = null; closePopup(); refresh(); toast("Everything on this device was cleared");
});

document.addEventListener("keydown", (e) => {
  const mod = e.ctrlKey || e.metaKey;
  if (mod && !e.target.matches("input, textarea") && (e.key === "z" || e.key === "Z" || e.key === "y")) {
    e.preventDefault();
    if (e.key === "y" || e.shiftKey) redo(); else undo();
    return;
  }
  if (e.target.matches("input, textarea, select") && e.key !== "Escape") return;
  if (viewerOpen()) return;
  if (e.key === "Escape") {
    if (tool) cancelTool(); else if (placing) startPlacing(null); else if (moving) { moving = null; banner(""); }
    else if (brush) setBrush(null); else closePopup();
  } else if (tool && e.key === "Enter") finishTool();
  else if (tool && e.key === "Backspace") { tool.pts.pop(); updateToolUi(); drawOverlays(); }
  else if (!tool && tl.list.length > 1 && (e.key === "ArrowRight" || e.key === "ArrowLeft")) goTo(tl.i + (e.key === "ArrowRight" ? 1 : -1));
});

const lay = $("layers");
function setLayer(id) { map.setLayer(id); for (const x of lay.children) x.classList.toggle("on", x.dataset.layer === id); }
for (const [id, L] of Object.entries(LAYERS)) {
  const b = el("button", id === map.layer ? "on" : null, L.name);
  b.dataset.layer = id;
  b.addEventListener("click", () => setLayer(id));
  lay.append(b);
}

// ---------------------------------------------------------------- colours & theme (Material You)
function savePrefs() { try { localStorage.setItem("geotrace-look", JSON.stringify({ seed, mode })); } catch { /* fine */ } }
function setLook() {
  const wasDark = isDark;
  isDark = applyScheme(seed, mode);
  savePrefs();
  if (map.layer !== "satellite" && wasDark !== isDark) setLayer(isDark ? "dark" : "light");
  for (const b of $("modes").children) b.classList.toggle("on", b.dataset.mode === mode);
  for (const b of $("seeds").children) b.classList.toggle("on", b.dataset.seed === seed);
  $("seed-custom").value = seed;
  renderMarkers(); renderInsights(); drawOverlays();
}
for (const [name, hex] of SEEDS) {
  const b = el("button"); b.dataset.seed = hex; b.title = name;
  const s1 = scheme(hex, false), s2 = scheme(hex, true);
  for (const c of [s1.primary, s2["primary-container"]]) { const i = el("i"); i.style.background = c; b.append(i); }
  b.addEventListener("click", () => { seed = hex; setLook(); });
  $("seeds").append(b);
}
for (const b of $("modes").children) b.addEventListener("click", () => { mode = b.dataset.mode; setLook(); });
$("seed-custom").addEventListener("input", (e) => { seed = e.target.value; setLook(); });
$("theme").addEventListener("click", (e) => { e.stopPropagation(); $("palette").hidden = !$("palette").hidden; });
document.addEventListener("click", (e) => { if (!e.target.closest("#palette, #theme")) $("palette").hidden = true; });
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => { if (mode === "system") setLook(); });

// ---------------------------------------------------------------- phone bottom sheet
const side = document.querySelector(".drawer");
const SNAP = () => [150, Math.round((innerHeight - 80) * 0.5), Math.round((innerHeight - 80) * 0.9)];
let sheet = 0;
function setSheet(i) {
  sheet = Math.max(0, Math.min(2, i));
  document.documentElement.style.setProperty("--sheet", SNAP()[sheet] + "px");
}
(() => {
  const h = $("handle");
  let y0 = null, base = 0, moved = false;
  h.addEventListener("pointerdown", (e) => { y0 = e.clientY; base = SNAP()[sheet]; moved = false; side.classList.add("dragging"); h.setPointerCapture(e.pointerId); });
  h.addEventListener("pointermove", (e) => {
    if (y0 === null) return;
    const v = Math.max(120, Math.min(SNAP()[2], base + (y0 - e.clientY)));
    if (Math.abs(y0 - e.clientY) > 4) moved = true;
    document.documentElement.style.setProperty("--sheet", v + "px");
  });
  h.addEventListener("pointerup", (e) => {
    side.classList.remove("dragging");
    if (y0 === null) return;
    const v = base + (y0 - e.clientY), snaps = SNAP();
    if (!moved) setSheet(sheet === 0 ? 1 : 0);
    else setSheet(snaps.reduce((bi, s, i) => (Math.abs(s - v) < Math.abs(snaps[bi] - v) ? i : bi), 0));
    y0 = null;
  });
  for (const b of document.querySelectorAll(".tabs button")) b.addEventListener("click", () => { if (mobile() && sheet === 0) setSheet(1); });
  addEventListener("resize", () => setSheet(sheet));
  setSheet(0);
})();

renderSwatches();
setLook();
refresh();
undoButtons();
if (project.pins.length || project.drawings.length) map.fitBounds([...project.pins.map((p) => [p.lat, p.lon]), ...project.drawings.flatMap((d) => d.pts)]);
