import { readWithThumb, group, carryOver, device, googleMapsUrl, streetViewUrl, toKml, toGeojson, toCsv } from "./geotrace.js";
import { SlippyMap, LAYERS } from "./map.js";

const $ = (id) => document.getElementById(id);
const STORE = "geotrace-project-v1";
const PALETTE = ["#f2555a", "#f5a524", "#f5c518", "#3ecf8e", "#2dd4bf", "#5ab4f2", "#7c7cf8", "#c084fc", "#f472b6", "#e5e5ea"];
const VIEWABLE = new Set(["JPEG", "PNG", "WebP", "AVIF"]);
const DEMO = ["park-evening-1.jpg", "park-evening-2.jpg", "park-weekend.heic", "campus-1.jpg", "campus-2.jpg", "campus-3.webp",
  "cafe.jpg", "kok-tobe.png", "astana-baiterek.jpg", "astana-khan-shatyr.jpg", "turkistan.tif", "screenshot-no-gps.jpg", "clean.jpg"];

let photos = [], places = [], skipped = 0, brush = null, selected = null, popupAnchor = null;
const hidden = new Set();
let project = loadProject();

const map = new SlippyMap($("map"), { layer: "dark", center: [43.238, 76.889], zoom: 5 });
map.on(positionPopup);

// --- project persistence --------------------------------------------------------------------

function blankProject() { return { version: 1, categories: [], assign: {}, notes: {} }; }
function loadProject() {
  try {
    const p = JSON.parse(localStorage.getItem(STORE) || "null");
    if (p && Array.isArray(p.categories)) return { ...blankProject(), ...p };
  } catch { /* storage unavailable or corrupted */ }
  return blankProject();
}
function saveProject() { try { localStorage.setItem(STORE, JSON.stringify(project)); } catch { /* private mode etc. */ } }

// --- helpers ---------------------------------------------------------------------------------

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}
const catOf = (pid) => project.categories.find((c) => c.id === project.assign[pid]) || null;
const colorOf = (pid) => (catOf(pid) || { color: "#8a8a94" }).color;
const day = (t) => (t ? t.slice(0, 10).replace(/:/g, "-") : "");
const photoByName = (n) => photos.find((p) => p.name === n);
function uniqueName(name) {
  if (!photoByName(name)) return name;
  for (let i = 2; ; i++) { const n = `${name} (${i})`; if (!photoByName(n)) return n; }
}
function download(name, text, type) {
  const a = el("a");
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

// --- loading photos --------------------------------------------------------------------------

async function addFiles(files) {
  for (const f of files) {
    let bytes;
    try { bytes = new Uint8Array(await f.arrayBuffer()); } catch { skipped++; continue; }
    const [meta, thumb] = readWithThumb(bytes);
    if (!meta.format) { skipped++; continue; }
    const p = { name: uniqueName(f.name), ...meta };
    if (VIEWABLE.has(meta.format)) p.url = URL.createObjectURL(f);
    if (thumb) p.thumbUrl = URL.createObjectURL(new Blob([thumb], { type: "image/jpeg" }));
    photos.push(p);
  }
  refresh(true);
}

function refresh(fit = false) {
  places = group(photos);
  carryOver(project, places);
  saveProject();
  renderReport(); renderCats(); renderPlaces(); renderMarkers();
  $("empty").hidden = places.length > 0;
  $("empty").textContent = photos.length ? "None of these photos contain a location." : "No photos yet. Drop some in, or load the demo set.";
  $("clear").hidden = !photos.length;
  $("placesec").hidden = !places.length;
  if (fit && places.length) map.fitBounds(places.map((p) => [p.lat, p.lon]));
  if (selected && !places.some((p) => p.id === selected)) closePopup();
  else if (selected) openPopup(selected);
}

// --- sidebar ---------------------------------------------------------------------------------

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
  box.innerHTML = "";
  box.append(el("p", "muted small", `${n} photo(s) read${skipped ? `, ${skipped} file(s) skipped (not images)` : ""}.`));
  for (const [k, v, hot] of rows) {
    const r = el("div", "leak" + (hot ? " hot" : ""));
    const bar = el("div", "bar"), fill = el("i");
    fill.style.width = (100 * v / n).toFixed(0) + "%";
    bar.append(fill);
    r.append(el("span", null, k), el("span", "n", `${v}/${n}`), bar);
    box.append(r);
  }
  const devs = [...new Set(photos.map(device).filter(Boolean))];
  const serials = [...new Set(photos.map((p) => p.serial).filter(Boolean))];
  $("devices").textContent = (devs.length ? "Devices: " + devs.join(", ") + ". " : "") +
    (serials.length ? `Serial numbers: ${serials.join(", ")}. A serial ties every photo to one specific camera.` : "");
}

function renderCats() {
  const box = $("cats");
  box.innerHTML = "";
  if (!project.categories.length) box.append(el("p", "muted small", "No categories yet. Create your own below, then click Mark and click pins on the map."));
  for (const c of project.categories) {
    const n = places.filter((p) => project.assign[p.id] === c.id).length;
    const row = el("div", "cat" + (brush === c.id ? " active" : ""));
    const sw = el("label", "sw");
    sw.style.background = c.color;
    sw.title = "Change colour";
    const col = el("input"); col.type = "color"; col.value = c.color;
    col.addEventListener("input", () => { c.color = col.value; sw.style.background = c.color; saveProject(); renderMarkers(); renderPlaces(); });
    sw.append(col);
    const nm = el("input", "nm"); nm.value = c.name; nm.maxLength = 40; nm.title = "Rename";
    nm.addEventListener("change", () => { c.name = nm.value.trim() || c.name; nm.value = c.name; saveProject(); renderPlaces(); if (selected) openPopup(selected); });
    const eye = el("input"); eye.type = "checkbox"; eye.checked = !hidden.has(c.id); eye.title = "Show on map";
    eye.addEventListener("change", () => { eye.checked ? hidden.delete(c.id) : hidden.add(c.id); renderMarkers(); });
    const mark = el("button", null, brush === c.id ? "Done" : "Mark");
    mark.title = "Click pins on the map to put them in this category";
    mark.addEventListener("click", () => setBrush(brush === c.id ? null : c.id));
    const del = el("button", "del", "✕"); del.title = "Delete category";
    del.addEventListener("click", () => {
      if (!confirmDelete(c, n)) return;
      project.categories = project.categories.filter((x) => x !== c);
      for (const k of Object.keys(project.assign)) if (project.assign[k] === c.id) delete project.assign[k];
      if (brush === c.id) brush = null;
      refresh();
    });
    row.append(sw, nm, el("span", "ct", String(n)), eye, mark, del);
    box.append(row);
  }
  $("brush-hint").textContent = brush ? "click pins to mark · Esc to stop" : "";
  document.querySelector(".mapwrap").classList.toggle("brushing", !!brush);
}
const confirmDelete = (c, n) => n === 0 || window.confirm(`Delete "${c.name}"? Its ${n} place(s) become uncategorised.`);

function setBrush(id) { brush = id; renderCats(); if (id) closePopup(); }

function renderPlaces() {
  const box = $("places");
  box.innerHTML = "";
  const list = visiblePlaces().filter((p) => !$("only-uncat").checked || !catOf(p.id));
  if (!list.length) box.append(el("p", "muted small", "No places match."));
  for (const p of list) {
    const c = catOf(p.id);
    const r = el("div", "place");
    const dot = el("span", "dot"); dot.style.background = c ? c.color : "var(--uncat)";
    const t = el("div", "t");
    t.append(el("b", null, (c ? c.name : "Uncategorised") + (project.notes[p.id] ? " · " + project.notes[p.id] : "")),
      el("span", null, `${day(p.first)}${p.last && p.last !== p.first ? " → " + day(p.last) : ""} · ${p.lat.toFixed(4)}, ${p.lon.toFixed(4)}`));
    r.append(dot, t, el("span", "c", `${p.photos.length} 📷`));
    r.addEventListener("click", () => { map.setView([p.lat, p.lon], Math.max(map.zoom, 15)); openPopup(p.id); });
    box.append(r);
  }
}

function inRange(p) {
  const from = $("from").value, to = $("to").value;
  if (!from && !to) return true;
  return p.photos.some((n) => {
    const d = day(photoByName(n).taken);
    return !d || ((!from || d >= from) && (!to || d <= to));
  });
}
function visiblePlaces() {
  return places.filter((p) => inRange(p) && !(catOf(p.id) && hidden.has(catOf(p.id).id)));
}

// --- map -------------------------------------------------------------------------------------

function renderMarkers() {
  map.clearMarkers();
  for (const p of visiblePlaces()) {
    const pin = el("div", "pin" + (p.id === selected ? " sel" : ""), String(p.photos.length));
    pin.style.background = colorOf(p.id);
    const c = catOf(p.id);
    pin.title = `${c ? c.name : "Uncategorised"} · ${p.photos.length} photo(s)`;
    pin.addEventListener("click", (e) => {
      e.stopPropagation();
      if (brush) {
        if (project.assign[p.id] === brush) delete project.assign[p.id];
        else project.assign[p.id] = brush;
        saveProject(); renderCats(); renderPlaces(); renderMarkers();
      } else openPopup(p.id);
    });
    map.addMarker(p.lat, p.lon, pin);
  }
}

function openPopup(pid) {
  const p = places.find((x) => x.id === pid);
  if (!p) return closePopup();
  selected = pid; popupAnchor = [p.lat, p.lon];
  const pop = $("popup");
  pop.innerHTML = "";
  const close = el("button", "close", "✕");
  close.addEventListener("click", closePopup);
  const c = catOf(pid);
  pop.append(close, el("h3", null, c ? c.name : "Uncategorised"), el("div", "co", `${p.lat.toFixed(6)}, ${p.lon.toFixed(6)}`));

  const sel = el("select");
  sel.append(new Option("Uncategorised", ""));
  for (const k of project.categories) sel.append(new Option(k.name, k.id));
  sel.append(new Option("＋ New category…", "__new"));
  sel.value = c ? c.id : "";
  sel.addEventListener("change", () => {
    if (sel.value === "__new") {
      const name = (window.prompt("Name for the new category:") || "").trim();
      if (!name) { sel.value = c ? c.id : ""; return; }
      const nc = addCategory(name, PALETTE[project.categories.length % PALETTE.length]);
      project.assign[pid] = nc.id;
    } else if (sel.value) project.assign[pid] = sel.value;
    else delete project.assign[pid];
    saveProject(); renderCats(); renderPlaces(); renderMarkers(); openPopup(pid);
  });
  pop.append(sel);

  const note = el("textarea");
  note.placeholder = "Your note about this place…";
  note.value = project.notes[pid] || "";
  note.addEventListener("input", () => { if (note.value.trim()) project.notes[pid] = note.value; else delete project.notes[pid]; saveProject(); });
  note.addEventListener("change", renderPlaces);
  pop.append(note);

  const ph = p.photos.map(photoByName);
  const heading = ph.find((x) => x.direction != null)?.direction ?? null;
  const links = el("div", "links");
  const a1 = el("a", null, "Google Maps"); a1.href = googleMapsUrl(p.lat, p.lon); a1.target = "_blank"; a1.rel = "noopener noreferrer";
  const a2 = el("a", null, "Street View"); a2.href = streetViewUrl(p.lat, p.lon, heading); a2.target = "_blank"; a2.rel = "noopener noreferrer";
  const cp = el("button", null, "Copy coordinates");
  cp.addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(`${p.lat}, ${p.lon}`); cp.textContent = "Copied"; } catch { cp.textContent = "Copy failed"; }
  });
  links.append(a1, a2, cp);
  pop.append(links);

  const th = el("div", "thumbs");
  for (const x of ph) {
    const f = el("figure"), im = el("div", "im");
    const src = x.url || x.thumbUrl;
    if (src) { im.style.backgroundImage = `url("${src}")`; }
    else im.textContent = x.format;
    f.append(im, el("figcaption", null, x.name));
    f.title = x.name;
    th.append(f);
  }
  pop.append(th);

  const meta = el("dl", "meta");
  const row = (k, v, flag = false) => { if (!v) return; const d = el("div"); d.append(el("dt", null, k), el("dd", flag ? "flag" : null, v)); meta.append(d); };
  row("Taken", p.first ? (p.first === p.last ? day(p.first) + " " + p.first.slice(11) : `${day(p.first)} → ${day(p.last)}`) : "");
  row("Devices", p.devices.join(", "));
  row("Altitude", ph.find((x) => x.alt != null) ? `${ph.find((x) => x.alt != null).alt} m` : "");
  row("Facing", heading != null ? `${heading}°` : "");
  row("Serial", [...new Set(ph.map((x) => x.serial).filter(Boolean))].join(", "), true);
  row("Owner", [...new Set(ph.map((x) => x.owner || x.artist).filter(Boolean))].join(", "), true);
  row("Software", [...new Set(ph.map((x) => x.software).filter(Boolean))].join(", "));
  if (ph.some((x) => x.thumbnail)) row("Thumbnail", "embedded preview, which can still show a crop's original", true);
  pop.append(meta);

  pop.hidden = false;
  positionPopup();
  renderMarkers();
}

function positionPopup() {
  const pop = $("popup");
  if (pop.hidden || !popupAnchor) return;
  const [x, y] = map.toContainer(popupAnchor[0], popupAnchor[1]);
  const W = map.el.clientWidth, H = map.el.clientHeight, w = pop.offsetWidth, h = pop.offsetHeight;
  let left = x + 22, top = y - 40;
  if (left + w > W - 12) left = x - w - 22;
  left = Math.max(12, left);
  top = Math.max(12, Math.min(top, H - h - 12));
  pop.style.left = left + "px"; pop.style.top = top + "px";
}

function closePopup() { selected = null; popupAnchor = null; $("popup").hidden = true; renderMarkers(); }

// --- categories ------------------------------------------------------------------------------

function addCategory(name, color) {
  const c = { id: "c" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), name, color };
  project.categories.push(c);
  saveProject();
  return c;
}

let pick = PALETTE[2];
function renderSwatches() {
  const box = $("swatches");
  box.innerHTML = "";
  for (const col of PALETTE) {
    const b = el("button", col === pick ? "on" : null);
    b.type = "button"; b.style.background = col; b.title = col;
    b.addEventListener("click", () => { pick = col; $("catcolor").value = col; renderSwatches(); });
    box.append(b);
  }
}
$("catcolor").addEventListener("input", () => { pick = $("catcolor").value; renderSwatches(); });
$("newcat").addEventListener("submit", (e) => {
  e.preventDefault();
  const name = $("catname").value.trim();
  if (!name) return;
  const c = addCategory(name, pick);
  $("catname").value = "";
  pick = PALETTE[(PALETTE.indexOf(pick) + 1) % PALETTE.length];
  $("catcolor").value = pick;
  renderSwatches();
  setBrush(places.length ? c.id : null);
  renderPlaces();
});

// --- inputs, exports -------------------------------------------------------------------------

$("files").addEventListener("change", (e) => { addFiles([...e.target.files]); e.target.value = ""; });
$("folder").addEventListener("change", (e) => { addFiles([...e.target.files]); e.target.value = ""; });
const drop = $("drop");
for (const t of [drop, document.querySelector(".mapwrap")]) {
  t.addEventListener("dragover", (e) => { e.preventDefault(); drop.classList.add("over"); });
  t.addEventListener("dragleave", () => drop.classList.remove("over"));
  t.addEventListener("drop", (e) => { e.preventDefault(); drop.classList.remove("over"); addFiles([...e.dataTransfer.files]); });
}
$("demo").addEventListener("click", async () => {
  const files = await Promise.all(DEMO.map(async (n) => new File([await fetch("demo/" + n).then((r) => r.blob())], n)));
  addFiles(files);
});
$("clear").addEventListener("click", () => {
  for (const p of photos) { if (p.url) URL.revokeObjectURL(p.url); if (p.thumbUrl) URL.revokeObjectURL(p.thumbUrl); }
  photos = []; skipped = 0; closePopup(); refresh();
});
for (const id of ["from", "to", "only-uncat"]) $(id).addEventListener("change", () => { renderPlaces(); renderMarkers(); });
for (const b of document.querySelectorAll("[data-export]")) b.addEventListener("click", () => {
  const k = b.dataset.export, stamp = new Date().toISOString().slice(0, 10);
  if (k === "project") download(`geotrace-project-${stamp}.json`, JSON.stringify(project, null, 1), "application/json");
  else if (k === "kml") download(`geotrace-${stamp}.kml`, toKml(places, project), "application/vnd.google-earth.kml+xml");
  else if (k === "geojson") download(`geotrace-${stamp}.geojson`, JSON.stringify(toGeojson(places, project), null, 1), "application/geo+json");
  else download(`geotrace-${stamp}.csv`, toCsv(photos.map(({ url, thumbUrl, ...rest }) => rest), places, project), "text/csv");
});
$("openproj").addEventListener("change", async (e) => {
  const f = e.target.files[0];
  e.target.value = "";
  if (!f) return;
  try {
    const p = JSON.parse(await f.text());
    if (!Array.isArray(p.categories) || typeof p.assign !== "object") throw new Error("not a geotrace project");
    project = { ...blankProject(), ...p };
    refresh();
  } catch (err) { window.alert("Couldn't open that file: " + err.message); }
});
document.addEventListener("keydown", (e) => { if (e.key === "Escape") { if (brush) setBrush(null); else closePopup(); } });

const lay = $("layers");
for (const [id, L] of Object.entries(LAYERS)) {
  const b = el("button", id === map.layer ? "on" : null, L.name);
  b.addEventListener("click", () => { map.setLayer(id); for (const x of lay.children) x.classList.toggle("on", x === b); });
  lay.append(b);
}

renderSwatches();
refresh();
