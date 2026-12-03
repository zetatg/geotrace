// Full-size photo viewer with every metadata field, arrows and keyboard navigation.
import { device } from "./geotrace.js";

const $ = (id) => document.getElementById(id);
const MIME = { HEIC: "image/heic", AVIF: "image/avif", TIFF: "image/tiff" };
let list = [], i = 0, api = null, tempUrl = null;

export const viewerOpen = () => !$("viewer").hidden;

export function openViewer(photos, index, hooks) {
  list = photos; i = index; api = hooks;
  $("viewer").hidden = false;
  show();
}
export function closeViewer() { $("viewer").hidden = true; release(); }
function release() { if (tempUrl) { URL.revokeObjectURL(tempUrl); tempUrl = null; } }

function show() {
  const p = list[i];
  release();
  const img = $("v-img"), no = $("v-noimg");
  no.hidden = true; img.hidden = false;
  let src = p.url;
  if (!src && p.bytes && MIME[p.format]) src = tempUrl = URL.createObjectURL(new Blob([p.bytes], { type: MIME[p.format] })); // Safari shows HEIC
  img.onerror = () => {
    if (p.thumbUrl && img.src !== p.thumbUrl) { img.src = p.thumbUrl; return; }
    img.hidden = true; no.hidden = false;
    no.textContent = `${p.format} can't be previewed in this browser. Its metadata is on the right.`;
  };
  img.src = src || p.thumbUrl || "";
  if (!src && !p.thumbUrl) img.onerror();
  $("v-title").textContent = `${p.name}  (${i + 1}/${list.length})`;

  const dl = $("v-dl"); dl.replaceChildren();
  const row = (k, v, flag) => {
    if (v == null || v === "") return;
    const d = document.createElement("div"), dt = document.createElement("dt"), dd = document.createElement("dd");
    dt.textContent = k; dd.textContent = v; if (flag) dd.className = "flag";
    d.append(dt, dd); dl.append(d);
  };
  row("Format", p.format);
  row("Taken", p.taken ? p.taken.replace(/^(\d+):(\d+):(\d+)/, "$1-$2-$3") + (p.offset ? ` (UTC${p.offset})` : "") : "");
  row("GPS time", p.gps_time);
  row("Location", p.lat != null ? `${p.lat}, ${p.lon}` : api.manual(p) ? "set by hand" : "none in the file");
  row("Place", api.place_of(p));
  row("Altitude", p.alt != null ? `${p.alt} m` : "");
  row("Facing", p.direction != null ? `${p.direction}°` : "");
  row("Device", device(p));
  row("Lens", p.lens);
  row("Size", p.width ? `${p.width} × ${p.height}` : "");
  row("Software", p.software);
  row("Modified", p.modified);
  row("Serial", p.serial, true);
  row("Lens serial", p.lens_serial, true);
  row("Owner", p.owner, true);
  row("Artist", p.artist, true);
  row("Copyright", p.copyright);
  row("Computer", p.host_computer, true);
  row("Image ID", p.unique_id);
  row("Thumbnail", p.thumbnail ? "embedded, and may show the uncropped original" : "", true);

  const act = $("v-actions"); act.replaceChildren();
  const btn = (t, fn, cls = "btn") => { const b = document.createElement("button"); b.className = cls; b.textContent = t; b.addEventListener("click", () => fn(p)); act.append(b); };
  if (api.located(p)) btn("Show on map", api.show, "btn primary");
  if (p.lat == null) btn(api.manual(p) ? "Move on map" : "Place on map", api.place);
  if (api.manual(p)) btn(p.lat == null ? "Remove position" : "Reset to GPS", (x) => { api.reset(x); show(); });
  $("v-prev").hidden = $("v-next").hidden = list.length < 2;
}

$("v-close").addEventListener("click", closeViewer);
$("v-prev").addEventListener("click", () => { i = (i - 1 + list.length) % list.length; show(); });
$("v-next").addEventListener("click", () => { i = (i + 1) % list.length; show(); });
$("viewer").addEventListener("click", (e) => { if (e.target.id === "viewer" || e.target.classList.contains("v-fig")) closeViewer(); });
document.addEventListener("keydown", (e) => {
  if (!viewerOpen()) return;
  if (e.key === "Escape") closeViewer();
  else if (e.key === "ArrowLeft") $("v-prev").click();
  else if (e.key === "ArrowRight") $("v-next").click();
});
