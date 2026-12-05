// A small dependency-free slippy map: raster tiles in Web Mercator, drag / wheel / pinch /
// double-click zoom, HTML markers, and fit-to-bounds.

export const LAYERS = {
  // All keyless. OpenStreetMap tiles are turned black & white in the browser.
  dark: { name: "Dark", url: "https://tile.openstreetmap.org/{z}/{x}/{y}.png", sub: "", max: 19,
    filter: "grayscale(1) invert(1) brightness(0.82) contrast(1.15)",
    attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' },
  light: { name: "Light", url: "https://tile.openstreetmap.org/{z}/{x}/{y}.png", sub: "", max: 19,
    filter: "grayscale(1) brightness(1.04) contrast(0.92)",
    attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' },
  satellite: { name: "Satellite", url: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}", sub: "", max: 19,
    attribution: "Tiles © Esri — Esri, Maxar, Earthstar Geographics, and the GIS User Community" },
};

const T = 256;
const clampLat = (lat) => Math.max(-85.05112878, Math.min(85.05112878, lat));

export function project(lat, lon, z) {
  const s = T * 2 ** z, r = (clampLat(lat) * Math.PI) / 180;
  return [((lon + 180) / 360) * s, ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * s];
}
export function unproject(x, y, z) {
  const s = T * 2 ** z, n = Math.PI - (2 * Math.PI * y) / s;
  return [(180 / Math.PI) * Math.atan(Math.sinh(n)), (x / s) * 360 - 180];
}

export class SlippyMap {
  constructor(el, { layer = "dark", center = [43.238, 76.889], zoom = 4, minZoom = 2 } = {}) {
    this.el = el; this.center = center; this.zoom = zoom; this.minZoom = minZoom;
    this.tiles = new Map(); this.markers = new Set(); this.listeners = []; this.clickers = []; this.dblZoom = true;
    el.classList.add("smap");
    el.innerHTML = '<div class="smap-tiles"></div><canvas class="smap-heat"></canvas><svg class="smap-svg"></svg><div class="smap-markers"></div>' +
      '<div class="smap-zoom"><button data-z="1" aria-label="Zoom in">+</button><button data-z="-1" aria-label="Zoom out">−</button></div>' +
      '<div class="smap-attr"></div>';
    this.tilePane = el.querySelector(".smap-tiles");
    this.markerPane = el.querySelector(".smap-markers");
    this.svg = el.querySelector(".smap-svg");
    this.heat = el.querySelector(".smap-heat");
    this.attr = el.querySelector(".smap-attr");
    el.querySelector(".smap-zoom").addEventListener("click", (e) => {
      const z = e.target.dataset.z; if (z) this.setZoom(this.zoom + +z);
    });
    this.setLayer(layer);
    this._bind();
    new ResizeObserver(() => this.render()).observe(el);
  }

  on(fn) { this.listeners.push(fn); }            // after every redraw (pan/zoom/resize)
  onClick(fn) { this.clickers.push(fn); }        // (lat, lon, event) for a click that wasn't a drag
  metersPerPixel(lat) { return (156543.03392 * Math.cos((clampLat(lat) * Math.PI) / 180)) / 2 ** this.zoom; }
  get maxZoom() { return LAYERS[this.layer].max; }

  setLayer(id) {
    this.layer = id;
    this.attr.innerHTML = LAYERS[id].attribution;
    this.tilePane.style.filter = LAYERS[id].filter || "";
    for (const img of this.tiles.values()) img.remove();
    this.tiles.clear();
    this.render();
  }

  size() { return [this.el.clientWidth, this.el.clientHeight]; }

  toContainer(lat, lon) {
    const [w, h] = this.size(), [cx, cy] = project(this.center[0], this.center[1], this.zoom), [x, y] = project(lat, lon, this.zoom);
    return [x - cx + w / 2, y - cy + h / 2];
  }
  fromContainer(px, py) {
    const [w, h] = this.size(), [cx, cy] = project(this.center[0], this.center[1], this.zoom);
    return unproject(cx + px - w / 2, cy + py - h / 2, this.zoom);
  }

  setView(center, zoom = this.zoom) {
    this.center = [clampLat(center[0]), ((center[1] + 540) % 360) - 180];
    this.zoom = Math.max(this.minZoom, Math.min(this.maxZoom, Math.round(zoom)));
    this.render();
  }
  setZoom(z, around = null) {
    z = Math.max(this.minZoom, Math.min(this.maxZoom, z));
    if (z === this.zoom) return;
    if (around) {   // keep the point under the cursor fixed
      const geo = this.fromContainer(around[0], around[1]);
      const [w, h] = this.size(), [gx, gy] = project(geo[0], geo[1], z);
      this.center = unproject(gx - around[0] + w / 2, gy - around[1] + h / 2, z);
    }
    this.zoom = z;
    this.render();
  }
  fitBounds(points, pad = 60, maxZoom = 16) {
    if (!points.length) return;
    const lats = points.map((p) => p[0]), lons = points.map((p) => p[1]);
    const [w, h] = this.size();
    let z = maxZoom;
    for (; z > this.minZoom; z--) {
      const [x1, y1] = project(Math.max(...lats), Math.min(...lons), z), [x2, y2] = project(Math.min(...lats), Math.max(...lons), z);
      if (x2 - x1 <= w - 2 * pad && y2 - y1 <= h - 2 * pad) break;
    }
    const [a, b] = project(Math.max(...lats), Math.min(...lons), z), [c, d] = project(Math.min(...lats), Math.max(...lons), z);
    this.center = unproject((a + c) / 2, (b + d) / 2, z);
    this.zoom = z;
    this.render();
  }

  addMarker(lat, lon, el) {
    const m = { lat, lon, el };
    el.classList.add("smap-marker");
    this.markerPane.append(el);
    this.markers.add(m);
    this._place(m);
    return { remove: () => { el.remove(); this.markers.delete(m); }, move: (la, lo) => { m.lat = la; m.lon = lo; this._place(m); } };
  }
  clearMarkers() { for (const m of this.markers) m.el.remove(); this.markers.clear(); }

  _place(m) {
    const [x, y] = this.toContainer(m.lat, m.lon);
    m.el.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
  }

  render() {
    const [w, h] = this.size();
    if (!w || !h) return;
    const z = this.zoom, n = 2 ** z, L = LAYERS[this.layer];
    const [cx, cy] = project(this.center[0], this.center[1], z);
    const left = cx - w / 2, top = cy - h / 2;
    const want = new Set();
    for (let ty = Math.floor(top / T); ty <= Math.floor((top + h) / T); ty++) {
      if (ty < 0 || ty >= n) continue;
      for (let tx = Math.floor(left / T); tx <= Math.floor((left + w) / T); tx++) {
        const key = `${this.layer}/${z}/${tx}/${ty}`;
        want.add(key);
        let img = this.tiles.get(key);
        if (!img) {
          const wx = ((tx % n) + n) % n;
          const s = L.sub ? L.sub[(wx + ty) % L.sub.length] : "";
          img = new Image();
          img.alt = ""; img.draggable = false; img.decoding = "async";
          img.className = "smap-tile";
          img.onerror = () => img.classList.add("smap-tile-err");
          img.src = L.url.replace("{s}", s).replace("{z}", z).replace("{x}", wx).replace("{y}", ty).replace("{r}", devicePixelRatio > 1 ? "@2x" : "");
          this.tilePane.append(img);
          this.tiles.set(key, img);
        }
        img.style.transform = `translate(${Math.round(tx * T - left)}px, ${Math.round(ty * T - top)}px)`;
      }
    }
    for (const [k, img] of this.tiles) if (!want.has(k)) { img.remove(); this.tiles.delete(k); }
    for (const m of this.markers) this._place(m);
    for (const fn of this.listeners) fn();
  }

  _bind() {
    const el = this.el, pts = new Map();
    let last = null, pinch = null;
    let downAt = null;
    el.addEventListener("pointerdown", (e) => {
      if (e.target.closest(".smap-marker, .smap-zoom, .smap-attr, .popup, .map-ui")) return;
      downAt = [e.clientX, e.clientY];
      el.setPointerCapture(e.pointerId);
      pts.set(e.pointerId, [e.clientX, e.clientY]);
      last = [e.clientX, e.clientY];
      if (pts.size === 2) { const [a, b] = [...pts.values()]; pinch = Math.hypot(a[0] - b[0], a[1] - b[1]); }
      el.classList.add("dragging");
    });
    el.addEventListener("pointermove", (e) => {
      if (!pts.has(e.pointerId)) return;
      pts.set(e.pointerId, [e.clientX, e.clientY]);
      if (pts.size === 2 && pinch) {
        const [a, b] = [...pts.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]);
        const r = el.getBoundingClientRect(), mid = [(a[0] + b[0]) / 2 - r.left, (a[1] + b[1]) / 2 - r.top];
        if (d / pinch > 1.5) { this.setZoom(this.zoom + 1, mid); pinch = d; }
        else if (d / pinch < 0.67) { this.setZoom(this.zoom - 1, mid); pinch = d; }
        return;
      }
      const dx = e.clientX - last[0], dy = e.clientY - last[1];
      last = [e.clientX, e.clientY];
      const [cx, cy] = project(this.center[0], this.center[1], this.zoom);
      this.center = unproject(cx - dx, Math.max(0, Math.min(T * 2 ** this.zoom, cy - dy)), this.zoom);
      this.center[1] = ((this.center[1] + 540) % 360) - 180;
      this.render();
    });
    const up = (e) => {
      if (downAt && pts.size === 1 && e.type === "pointerup" && Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]) < 5) {
        const r = el.getBoundingClientRect(), [lat, lon] = this.fromContainer(e.clientX - r.left, e.clientY - r.top);
        for (const fn of this.clickers) fn(lat, lon, e);
      }
      downAt = null;
      pts.delete(e.pointerId); if (pts.size < 2) pinch = null; if (!pts.size) el.classList.remove("dragging"); last = pts.size ? [...pts.values()][0] : null; };
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
    let wheelLock = 0;
    el.addEventListener("wheel", (e) => {
      if (e.target.closest(".popup, .map-ui")) return;
      e.preventDefault();
      const now = performance.now();
      if (now - wheelLock < 180) return;
      wheelLock = now;
      const r = el.getBoundingClientRect();
      this.setZoom(this.zoom + (e.deltaY < 0 ? 1 : -1), [e.clientX - r.left, e.clientY - r.top]);
    }, { passive: false });
    el.addEventListener("dblclick", (e) => {
      if (!this.dblZoom || e.target.closest(".smap-marker, .popup, .smap-zoom, .map-ui")) return;
      const r = el.getBoundingClientRect();
      this.setZoom(this.zoom + 1, [e.clientX - r.left, e.clientY - r.top]);
    });
  }
}
