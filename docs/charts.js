// Stats tab: hero numbers + small single-series bar charts in plain SVG, ink on paper.
// One series per chart, so no legends; values on hover; quiet axes with selective labels.
import { fmtDistance } from "./geotrace.js";

const NS = "http://www.w3.org/2000/svg";
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const tip = () => document.getElementById("tip");

function S(tag, attrs, parent) {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (parent) parent.append(e);
  return e;
}
function showTip(e, html) { const t = tip(); t.innerHTML = html; t.hidden = false; t.style.left = e.clientX + "px"; t.style.top = e.clientY + "px"; }
function hideTip() { tip().hidden = true; }
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

// Rounded-top bar anchored to the baseline.
function barPath(x, y, w, h, r = 3) {
  r = Math.min(r, w / 2, h);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}

// data: [{label, n, tip}], labelEvery: show every k-th x label (and the last)
function vbars(plot, data, { height = 112, labelEvery = 1, unit = "photo" } = {}) {
  plot.replaceChildren();
  const W = Math.max(220, plot.clientWidth || 300), H = height, top = 14, bottom = 18, left = 2;
  const max = Math.max(1, ...data.map((d) => d.n));
  const svg = S("svg", { viewBox: `0 0 ${W} ${H}`, height: H, role: "img" }, plot);
  const ih = H - top - bottom, step = (W - left) / data.length, gap = Math.min(4, Math.max(2, step * 0.18)), bw = Math.max(2, step - gap);
  S("line", { x1: 0, x2: W, y1: top, y2: top, class: "grid" }, svg);
  const mx = S("text", { x: 0, y: top - 4 }, svg); mx.textContent = `${max}`;
  S("line", { x1: 0, x2: W, y1: top + ih, y2: top + ih, class: "base" }, svg);
  data.forEach((d, i) => {
    const x = left + i * step + gap / 2, h = d.n ? Math.max(2, (d.n / max) * ih) : 1.5;
    const g = S("g", { class: "m" }, svg);
    S("path", { d: barPath(x, top + ih - h, bw, h, Math.min(4, bw / 2)), class: "bar" + (d.n ? "" : " zero") }, g);
    const hit = S("rect", { x: left + i * step, y: top, width: step, height: ih + bottom, class: "hit" }, g);
    const html = `${esc(d.tip || d.label)} · <b>${d.n}</b> ${unit}${d.n === 1 ? "" : "s"}`;
    hit.addEventListener("pointermove", (e) => showTip(e, html));
    hit.addEventListener("pointerleave", hideTip);
    if (i % labelEvery === 0 || i === data.length - 1) {
      const t = S("text", { x: x + bw / 2, y: H - 4, "text-anchor": "middle" }, svg);
      t.textContent = d.label;
    }
  });
  svg.setAttribute("aria-label", data.map((d) => `${d.tip || d.label}: ${d.n}`).join(", "));
}

// rows: [{label, n, color, tip}]
function hbars(plot, rows, unit = "photo") {
  plot.replaceChildren();
  const max = Math.max(1, ...rows.map((r) => r.n));
  for (const r of rows) {
    const row = document.createElement("div"); row.className = "hbar";
    const l = document.createElement("span"); l.className = "l";
    if (r.color !== undefined) { const i = document.createElement("i"); i.style.background = r.color || "var(--uncat)"; l.append(i); }
    l.append(document.createTextNode(r.label));
    const t = document.createElement("span"); t.className = "t";
    const b = document.createElement("i"); b.style.width = (r.n / max) * 100 + "%"; t.append(b);
    const v = document.createElement("span"); v.className = "v"; v.textContent = r.n;
    row.append(l, t, v);
    const html = `${esc(r.tip || r.label)} · <b>${r.n}</b> ${unit}${r.n === 1 ? "" : "s"}`;
    row.addEventListener("pointermove", (e) => showTip(e, html));
    row.addEventListener("pointerleave", hideTip);
    plot.append(row);
  }
}

function heroTile(b, span, small) {
  const d = document.createElement("div");
  const B = document.createElement("b"); B.textContent = b;
  const s = document.createElement("span"); s.textContent = span;
  d.append(B, s);
  if (small) { const m = document.createElement("small"); m.textContent = small; d.append(m); }
  return d;
}
const day = (t) => t.slice(0, 10).replace(/:/g, "-");

export function renderStats(s, { placeTitle, placeById }) {
  const has = s.photos > 0 && s.months.length > 0;
  document.getElementById("stats-empty").hidden = has;
  document.getElementById("stats-body").hidden = !has;
  if (!has) return;
  const busiest = s.hours.indexOf(Math.max(...s.hours));
  const top = s.topPlace ? placeById(s.topPlace.id) : null;
  document.getElementById("hero").replaceChildren(
    heroTile(fmtDistance(s.distance), "travelled", s.longestHop ? `longest hop ${fmtDistance(s.longestHop)}` : "between photo spots"),
    heroTile(`${s.days} ${s.days === 1 ? "day" : "days"}`, "time span", `${day(s.first)} → ${day(s.last)}`),
    heroTile(top ? String(s.topPlace.photos) : "–", "photos at top place", top ? placeTitle(top) : "no locations yet"),
    s.hours[busiest] > 1 && s.hours.filter((n) => n === s.hours[busiest]).length === 1
      ? heroTile(`${String(busiest).padStart(2, "0")}:00`, "busiest hour", `${s.hours[busiest]} photos`)
      : heroTile(`${s.located}/${s.photos}`, "photos with GPS", "no single busiest hour yet"),
  );
  const q = (id) => document.querySelector(`#${id} .plot`);
  const months = s.months.map((m) => { const [y, mo] = m.key.split("-"); return { label: MONTHS[+mo - 1], tip: `${MONTHS[+mo - 1]} ${y}`, n: m.n }; });
  vbars(q("ch-month"), months, { labelEvery: Math.ceil(months.length / 8) });
  vbars(q("ch-hour"), s.hours.map((n, h) => ({ label: String(h).padStart(2, "0"), tip: `${String(h).padStart(2, "0")}:00–${String(h).padStart(2, "0")}:59`, n })), { labelEvery: 6, height: 96 });
  vbars(q("ch-week"), s.weekdays.map((n, i) => ({ label: DAYS[i], n })), { height: 96 });
  hbars(q("ch-dev"), s.devices.slice(0, 6).concat(s.devices.length > 6 ? [{ name: `${s.devices.length - 6} other(s)`, n: s.devices.slice(6).reduce((a, d) => a + d.n, 0) }] : [])
    .map((d) => ({ label: d.name, n: d.n })));
  hbars(q("ch-cat"), s.categories.filter((c) => c.places).map((c) => ({ label: c.name, n: c.places, color: c.color, tip: `${c.name} (${c.photos} photo${c.photos === 1 ? "" : "s"})` })), "place");
}
