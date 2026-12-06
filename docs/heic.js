// HEIC (iPhone) previews. Safari shows HEIC natively; other browsers can't, so we convert to
// JPEG in the browser with heic2any (libheif compiled to WebAssembly). The library is fetched
// once from jsDelivr the first time it's needed; the photo itself never leaves the device.
const LIB = "https://cdn.jsdelivr.net/npm/heic2any@0.0.4/dist/heic2any.min.js";
let lib = null, native = null, queue = Promise.resolve();

function loadLib() {
  if (window.heic2any) return Promise.resolve(window.heic2any);
  if (lib) return lib;
  lib = new Promise((res, rej) => {
    const s = document.createElement("script");
    s.src = LIB; s.async = true; s.crossOrigin = "anonymous"; s.referrerPolicy = "no-referrer";
    s.onload = () => (typeof window.heic2any === "function" ? res(window.heic2any) : rej(new Error("converter failed to load")));
    s.onerror = () => { lib = null; rej(new Error("couldn't download the HEIC converter (offline?)")); };
    document.head.append(s);
  });
  return lib;
}

function canShowNatively(blob) {
  if (native !== null) return Promise.resolve(native);
  return new Promise((res) => {
    const u = URL.createObjectURL(blob), im = new Image();
    const done = (ok) => { URL.revokeObjectURL(u); native = ok; res(ok); };
    im.onload = () => done(im.naturalWidth > 0);
    im.onerror = () => done(false);
    setTimeout(() => done(false), 4000);
    im.src = u;
  });
}

// -> object URL of something an <img> can show. Conversions run one at a time.
export function heicUrl(bytes) {
  const blob = new Blob([bytes], { type: "image/heic" });
  const job = queue.then(async () => {
    if (await canShowNatively(blob)) return URL.createObjectURL(blob);
    const convert = await loadLib();
    let out = await convert({ blob, toType: "image/jpeg", quality: 0.82 });
    if (Array.isArray(out)) out = out[0];
    return URL.createObjectURL(out);
  });
  queue = job.catch(() => {});
  return job;
}
