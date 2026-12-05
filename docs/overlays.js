// Draws everything that sits between the tiles and the pins: camera-direction cones, the
// route between photos, your drawings (with live measurements) and the heatmap.
import { pathLength, polygonArea, fmtDistance, fmtArea } from "./geotrace.js";

const NS = "http://www.w3.org/2000/svg";
function S(tag, attrs, parent) {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (parent) parent.append(e);
  return e;
}
function label(svg, x, y, text, color = null) {
  const g = S("g", { transform: `translate(${x},${y})` }, svg);
  const t = S("text", { x: 0, y: 0, "text-anchor": "middle", "dominant-baseline": "central", "font-size": 12, "font-weight": 600,
    style: `fill:${color || "var(--text)"};stroke:var(--ring)`, "paint-order": "stroke", "stroke-width": 4, "stroke-linejoin": "round", "font-family": "Inter, system-ui, sans-serif" }, g);
  t.textContent = text;
}

export function measureText(d) {
  if (d.type === "circle") return `r ${fmtDistance(d.r)} · ${fmtArea(Math.PI * d.r * d.r)}`;
  if (d.type === "area") return `${fmtArea(polygonArea(d.pts))} · ${fmtDistance(pathLength([...d.pts, d.pts[0]]))} around`;
  return fmtDistance(pathLength(d.pts));
}

function drawShape(svg, map, d, { draft = false } = {}) {
  const color = d.color || "currentColor";
  const xy = d.pts.map(([la, lo]) => map.toContainer(la, lo));
  const dash = draft ? { "stroke-dasharray": "6 5" } : {};
  if (d.type === "circle" && xy.length) {
    const r = (d.r || 0) / map.metersPerPixel(d.pts[0][0]);
    S("circle", { cx: xy[0][0], cy: xy[0][1], r, fill: color, "fill-opacity": 0.12, stroke: color, "stroke-width": 2, ...dash }, svg);
    S("circle", { cx: xy[0][0], cy: xy[0][1], r: 3, fill: color }, svg);
    if (d.r) label(svg, xy[0][0], xy[0][1] - r - 12, (d.label ? d.label + " · " : "") + measureText(d), draft ? null : color);
    return;
  }
  const pts = xy.map((p) => p.join(",")).join(" ");
  if (d.type === "area" && xy.length >= 3) S("polygon", { points: pts, fill: color, "fill-opacity": 0.14, stroke: color, "stroke-width": 2, ...dash }, svg);
  else if (xy.length >= 2) S("polyline", { points: pts, fill: "none", stroke: color, "stroke-width": d.type === "measure" ? 2.5 : 3, ...dash }, svg);
  if (draft || d.type === "measure") for (const [x, y] of xy) S("circle", { cx: x, cy: y, r: 4, style: "fill:var(--ring)", stroke: color, "stroke-width": 2 }, svg);
  if (xy.length >= 2 || (d.type === "area" && xy.length >= 3)) {
    // areas: label above the shape; lines: above the last point
    const at = d.type === "area" ? [xy.reduce((a, p) => a + p[0], 0) / xy.length, Math.min(...xy.map((p) => p[1])) - 14] : [xy[xy.length - 1][0], xy[xy.length - 1][1] - 16];
    label(svg, at[0], at[1], (d.label ? d.label + " · " : "") + measureText(d), draft ? null : color);
  }
}

// photos: located photos to show (already filtered); colorOf(photo) -> hex
export function render(map, { photos, colorOf, drawings, draft, opts, current }) {
  const svg = map.svg;
  svg.replaceChildren();
  const defs = S("defs", {}, svg);
  const mk = S("marker", { id: "arrow", viewBox: "0 0 10 10", refX: 7, refY: 5, markerWidth: 7, markerHeight: 7, orient: "auto-start-reverse" }, defs);
  S("path", { d: "M0 0L10 5L0 10z", fill: "currentColor" }, mk);

  if (opts.route) {
    const seq = photos.filter((p) => p.taken).sort((a, b) => (a.taken < b.taken ? -1 : a.taken > b.taken ? 1 : 0));
    const xy = [];
    for (const p of seq) { const q = map.toContainer(p.lat, p.lon); const l = xy[xy.length - 1]; if (!l || Math.hypot(l[0] - q[0], l[1] - q[1]) > 2) xy.push(q); }
    if (xy.length >= 2) {
      S("polyline", { points: xy.map((p) => p.join(",")).join(" "), fill: "none", style: "stroke:var(--ring)", "stroke-width": 5, "stroke-opacity": 0.6 }, svg);
      for (let i = 0; i + 1 < xy.length; i++)
        S("line", { x1: xy[i][0], y1: xy[i][1], x2: xy[i + 1][0], y2: xy[i + 1][1], stroke: "currentColor", "stroke-width": 2, "stroke-dasharray": "6 5", "marker-end": "url(#arrow)" }, svg);
    }
  }

  if (opts.cones) {
    const len = 74, half = (24 * Math.PI) / 180;
    for (const p of photos) {
      if (p.direction == null) continue;
      const [x, y] = map.toContainer(p.lat, p.lon), a = (p.direction * Math.PI) / 180, c = colorOf(p);
      const pa = [x + len * Math.sin(a - half), y - len * Math.cos(a - half)], pb = [x + len * Math.sin(a + half), y - len * Math.cos(a + half)];
      const g = S("radialGradient", { id: "g" + Math.random().toString(36).slice(2), cx: x, cy: y, r: len, gradientUnits: "userSpaceOnUse" }, defs);
      S("stop", { offset: "0", "stop-color": c, "stop-opacity": p === current ? 0.75 : 0.5 }, g);
      S("stop", { offset: "1", "stop-color": c, "stop-opacity": 0 }, g);
      S("path", { d: `M${x},${y} L${pa[0]},${pa[1]} A${len},${len} 0 0 1 ${pb[0]},${pb[1]} Z`, fill: `url(#${g.id})` }, svg);
    }
  }

  if (opts.draw) for (const d of drawings) drawShape(svg, map, d);
  if (draft) drawShape(svg, map, draft, { draft: true });

  renderHeat(map, opts.heat ? photos : []);
}

function renderHeat(map, photos) {
  const cv = map.heat, w = map.el.clientWidth, h = map.el.clientHeight, dpr = Math.min(2, devicePixelRatio || 1);
  if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
  const ctx = cv.getContext("2d");
  ctx.clearRect(0, 0, cv.width, cv.height);
  if (!photos.length) return;
  const rad = 42 * dpr;
  for (const p of photos) {
    const [x, y] = map.toContainer(p.lat, p.lon);
    const g = ctx.createRadialGradient(x * dpr, y * dpr, 0, x * dpr, y * dpr, rad);
    g.addColorStop(0, "rgba(0,0,0,0.35)"); g.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = g;
    ctx.fillRect(x * dpr - rad, y * dpr - rad, rad * 2, rad * 2);
  }
  // monochrome: density becomes opacity of the theme's ink colour
  const ink = document.documentElement.dataset.theme === "light" ? 0 : 255;
  const img = ctx.getImageData(0, 0, cv.width, cv.height), d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const a = d[i + 3];
    if (!a) continue;
    d[i] = d[i + 1] = d[i + 2] = ink; d[i + 3] = Math.min(190, a * 1.9);
  }
  ctx.putImageData(img, 0, 0);
}
