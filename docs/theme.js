// Material You-style dynamic colour: one seed colour -> tonal palettes -> M3 colour roles,
// for light and dark. Tones are CIE L* (what M3's HCT "tone" is); chroma is reduced until
// the colour fits in sRGB, so every role is a real, displayable colour.

const D65 = [0.95047, 1, 1.08883];

function hexToRgb(hex) {
  const h = hex.replace("#", "");
  const n = parseInt(h.length === 3 ? h.split("").map((c) => c + c).join("") : h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
const lin = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const gam = (c) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
const f = (t) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);
const fi = (t) => (t ** 3 > 216 / 24389 ? t ** 3 : (116 * t - 16) / (24389 / 27));

export function hexToLch(hex) {
  const [r, g, b] = hexToRgb(hex).map(lin);
  const X = 0.4124 * r + 0.3576 * g + 0.1805 * b, Y = 0.2126 * r + 0.7152 * g + 0.0722 * b, Z = 0.0193 * r + 0.1192 * g + 0.9505 * b;
  const fx = f(X / D65[0]), fy = f(Y / D65[1]), fz = f(Z / D65[2]);
  const L = 116 * fy - 16, A = 500 * (fx - fy), B = 200 * (fy - fz);
  return [L, Math.hypot(A, B), ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360];
}

function lchToRgb(L, C, H) {
  const h = (H * Math.PI) / 180, A = C * Math.cos(h), B = C * Math.sin(h);
  const fy = (L + 16) / 116, fx = fy + A / 500, fz = fy - B / 200;
  const X = fi(fx) * D65[0], Y = (L > 8 ? fy ** 3 : L / (24389 / 27)) * D65[1], Z = fi(fz) * D65[2];
  return [3.2406 * X - 1.5372 * Y - 0.4986 * Z, -0.9689 * X + 1.8758 * Y + 0.0415 * Z, 0.0557 * X - 0.204 * Y + 1.057 * Z];
}
const inGamut = (rgb) => rgb.every((v) => v >= -1e-4 && v <= 1 + 1e-4);

// tone (0-100), chroma, hue -> hex, lowering chroma until it fits sRGB
export function tone(L, C, H) {
  let lo = 0, hi = C, rgb = lchToRgb(L, C, H);
  if (!inGamut(rgb)) {
    for (let i = 0; i < 18; i++) { const m = (lo + hi) / 2; if (inGamut(lchToRgb(L, m, H))) lo = m; else hi = m; }
    rgb = lchToRgb(L, lo, H);
  }
  return "#" + rgb.map((v) => Math.round(Math.max(0, Math.min(1, gam(Math.max(0, v)))) * 255).toString(16).padStart(2, "0")).join("");
}

export function scheme(seed, dark) {
  const [, C, H] = hexToLch(seed);
  const P = (t) => tone(t, Math.max(C, 48), H), S = (t) => tone(t, 16, H), T = (t) => tone(t, 28, (H + 60) % 360);
  const N = (t) => tone(t, 4, H), NV = (t) => tone(t, 8, H), E = (t) => tone(t, 64, 30);
  const d = dark;
  return {
    primary: d ? P(80) : P(40), "on-primary": d ? P(20) : P(100),
    "primary-container": d ? P(30) : P(90), "on-primary-container": d ? P(90) : P(10),
    secondary: d ? S(80) : S(40), "secondary-container": d ? S(30) : S(90), "on-secondary-container": d ? S(90) : S(10),
    tertiary: d ? T(80) : T(40), "tertiary-container": d ? T(30) : T(90), "on-tertiary-container": d ? T(90) : T(10),
    error: d ? E(80) : E(40), "error-container": d ? E(30) : E(90), "on-error-container": d ? E(90) : E(10),
    surface: d ? N(6) : N(98), "surface-dim": d ? N(6) : N(87), "surface-bright": d ? N(24) : N(98),
    "surface-lowest": d ? N(4) : N(100), "surface-low": d ? N(10) : N(96), "surface-container": d ? N(12) : N(94),
    "surface-high": d ? N(17) : N(92), "surface-highest": d ? N(22) : N(90),
    "on-surface": d ? N(90) : N(10), "on-surface-variant": d ? NV(80) : NV(30),
    outline: d ? NV(60) : NV(50), "outline-variant": d ? NV(30) : NV(80),
    "inverse-surface": d ? N(90) : N(20), "inverse-on-surface": d ? N(20) : N(95), "inverse-primary": d ? P(40) : P(80),
  };
}

export function apply(seed, mode) {
  const dark = mode === "dark" || (mode === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
  const s = scheme(seed, dark), root = document.documentElement.style;
  for (const [k, v] of Object.entries(s)) root.setProperty("--md-" + k, v);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = s["surface-container"];
  return dark;
}

export const SEEDS = [
  ["Violet", "#6750a4"], ["Blue", "#1f6feb"], ["Teal", "#00897b"], ["Green", "#4c8c2b"],
  ["Amber", "#c88a04"], ["Coral", "#d9534f"], ["Rose", "#c2185b"], ["Slate", "#5f6b7a"],
];
