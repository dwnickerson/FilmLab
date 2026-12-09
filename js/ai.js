// On-device AI fixes, applied to the decoded picture before anything else:
// - Remove objects: MI-GAN (Picsart AI Research, MIT; ONNX pipeline by Andranik Sargsyan,
//   huggingface.co/andraniksargsyan/migan), the inpainting model IOPaint uses.
// - AI denoise: NAFNet trained on SIDD (Megvii, MIT; in BasicSR, Apache-2.0), as darktable 5.6
//   ships it (fp16 repack: huggingface.co/strangelab/NAFNet-Compact-Darktable), prepared the way
//   darktable's src/common/ai/restore_rgb.c does: sqrt "shadow boost", sRGB, 768 px tiles.
// Both run by ONNX Runtime Web (Microsoft, MIT): on the graphics card where the browser has
// WebGPU, otherwise on the processor in a worker. The models download the first time (about 28
// and 54 MB) and the browser keeps them. The photo itself never leaves the device.
import { halfToFloat, toHalf } from './decode.js';

const ORT = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/';
const MODELS = {
  inpaint: { url: 'https://huggingface.co/andraniksargsyan/migan/resolve/main/migan_pipeline_v2.onnx', mb: 28 },
  denoise: { url: 'https://huggingface.co/strangelab/NAFNet-Compact-Darktable/resolve/main/denoise-nafnet-compact.dtmodel', mb: 54, zip: 'model.onnx' },
};

let ortP = null, gpu = false;
function runtime() {
  ortP ??= (async () => {
    gpu = !!(await navigator.gpu?.requestAdapter().catch(() => null));
    const ort = await import(ORT + 'ort.all.min.mjs');
    ort.env.wasm.wasmPaths = ORT;
    ort.env.wasm.numThreads = globalThis.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;
    if (!gpu) ort.env.wasm.proxy = true;            // on the processor: in a worker, so the page stays usable
    return ort;
  })();
  ortP.catch(() => { ortP = null; });
  return ortP;
}
export const onGpu = () => gpu;

// a model file, downloaded once and kept in the browser's cache
async function modelBytes(name, progress) {
  const m = MODELS[name];
  const cache = await caches.open('filmlab-models').catch(() => null);
  let res = await cache?.match(m.url);
  if (!res) {
    const r = await fetch(m.url);
    if (!r.ok) throw new Error(`could not download the model (${r.status})`);
    const total = +r.headers.get('content-length') || m.mb * 1e6, parts = [];
    let got = 0;
    for (const reader = r.body.getReader(); ;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value); got += value.length;
      progress?.(`Downloading the model (${m.mb} MB, only this once)… ${Math.round(100 * got / total)}%`);
    }
    res = new Response(new Blob(parts));
    await cache?.put(m.url, res.clone()).catch(() => {});
  }
  let bytes = new Uint8Array(await res.arrayBuffer());
  if (m.zip) {
    const { unzipSync } = await import('../vendor/fflate/fflate.js');
    const files = unzipSync(bytes, { filter: (f) => f.name.endsWith('/' + m.zip) || f.name === m.zip });
    bytes = Object.values(files)[0];
    if (!bytes) throw new Error('the model download is damaged');
  }
  return bytes;
}

const sessions = {};
function session(name, progress) {
  sessions[name] ??= (async () => {
    const [ort, bytes] = await Promise.all([runtime(), modelBytes(name, progress)]);
    progress?.('Starting the model…');
    let s;
    if (gpu) s = await ort.InferenceSession.create(bytes, { executionProviders: ['webgpu', 'wasm'] }).catch(() => null);
    s ??= await ort.InferenceSession.create(bytes, { executionProviders: ['wasm'] });
    return { ort, s };
  })();
  sessions[name].catch(() => { delete sessions[name]; });
  return sessions[name];
}

const toSrgb = (v) => (v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055);
const fromSrgb = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
let S2L8;
const srgb8 = () => S2L8 ??= Float32Array.from({ length: 256 }, (_, i) => fromSrgb(i / 255));

// ------------------------------------------------------------------ remove objects
// strokes: [[x, y], ...] in picture px, r: brush radius in px. Returns a patch for the settings:
// { r: [u0, v0, u1, v1] (picture uv), png (data URL: the filled area, alpha = where it applies), k }
export async function inpaint(img, strokes, r, progress) {
  const { ort, s } = await session('inpaint', progress);
  progress?.('Removing…');
  const { width: W, height: H, half } = img, h2f = halfToFloat();
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of strokes) { x0 = Math.min(x0, x - r); y0 = Math.min(y0, y - r); x1 = Math.max(x1, x + r); y1 = Math.max(y1, y + r); }
  // the model sees the stroke with plenty of the picture round it
  const pad = Math.max(48, 0.8 * Math.max(x1 - x0, y1 - y0));
  const X0 = Math.max(0, Math.floor(x0 - pad)), Y0 = Math.max(0, Math.floor(y0 - pad));
  const X1 = Math.min(W, Math.ceil(x1 + pad)), Y1 = Math.min(H, Math.ceil(y1 + pad));
  const w = X1 - X0, h = Y1 - Y0;
  if (w < 8 || h < 8) throw new Error('nothing to remove there');
  // exposure: the brightest of the area just under white (the highlights are kept from the picture)
  const lum = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const p = ((Y0 + y) * W + X0 + x) * 4;
    lum[y * w + x] = Math.max(h2f[half[p]], h2f[half[p + 1]], h2f[half[p + 2]]);
  }
  const k = 0.98 / Math.max(1e-4, Float32Array.from(lum).sort()[Math.floor(lum.length * 0.995)]);
  const pic = new Uint8Array(3 * w * h), mask = new Uint8Array(w * h).fill(255);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const p = ((Y0 + y) * W + X0 + x) * 4, i = y * w + x;
    for (let c = 0; c < 3; c++) pic[c * w * h + i] = Math.round(255 * toSrgb(Math.min(1, Math.max(0, h2f[half[p + c]] * k))));
  }
  // the hole: the stroke, a little wider so no edge of the thing is left
  const hole = new Float32Array(w * h), rr = r + 2;
  for (const [sx, sy] of strokes) {
    const cx = sx - X0, cy = sy - Y0;
    for (let y = Math.max(0, Math.floor(cy - rr)); y < Math.min(h, Math.ceil(cy + rr)); y++)
      for (let x = Math.max(0, Math.floor(cx - rr)); x < Math.min(w, Math.ceil(cx + rr)); x++)
        if ((x - cx) ** 2 + (y - cy) ** 2 <= rr * rr) { hole[y * w + x] = 1; mask[y * w + x] = 0; }
  }
  const out = (await s.run({
    image: new ort.Tensor('uint8', pic, [1, 3, h, w]),
    mask: new ort.Tensor('uint8', mask, [1, 1, h, w]),
  })).result.data;
  // alpha: the hole, feathered outwards a few px
  const f = Math.max(2, Math.round(r * 0.25));
  const alpha = blur(hole, w, h, f).map((a, i) => (hole[i] ? 1 : Math.min(1, 2 * a)));
  let a0 = w, b0 = h, a1 = 0, b1 = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (alpha[y * w + x] > 0.004) { a0 = Math.min(a0, x); b0 = Math.min(b0, y); a1 = Math.max(a1, x + 1); b1 = Math.max(b1, y + 1); }
  const pw = a1 - a0, ph = b1 - b0;
  const cv = new OffscreenCanvas(pw, ph), ctx = cv.getContext('2d'), id = ctx.createImageData(pw, ph);
  for (let y = 0; y < ph; y++) for (let x = 0; x < pw; x++) {
    const i = (b0 + y) * w + a0 + x, q = (y * pw + x) * 4;
    for (let c = 0; c < 3; c++) id.data[q + c] = out[c * w * h + i];
    id.data[q + 3] = Math.round(255 * alpha[i]);
  }
  ctx.putImageData(id, 0, 0);
  const blob = await cv.convertToBlob({ type: 'image/png' });
  const png = await new Promise((ok) => { const fr = new FileReader(); fr.onload = () => ok(fr.result); fr.readAsDataURL(blob); });
  return { r: [(X0 + a0) / W, (Y0 + b0) / H, (X0 + a1) / W, (Y0 + b1) / H], png, k };
}

function blur(a, w, h, r) {      // box blur, twice: close enough to a Gaussian for a feather
  let src = a, tmp = new Float32Array(w * h), dst = new Float32Array(w * h);
  for (let pass = 0; pass < 2; pass++) {
    for (let y = 0; y < h; y++) {
      let s = 0;
      for (let x = -r; x <= r; x++) s += src[y * w + Math.min(w - 1, Math.max(0, x))];
      for (let x = 0; x < w; x++) {
        tmp[y * w + x] = s / (2 * r + 1);
        s += src[y * w + Math.min(w - 1, x + r + 1)] - src[y * w + Math.max(0, x - r)];
      }
    }
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (let y = -r; y <= r; y++) s += tmp[Math.min(h - 1, Math.max(0, y)) * w + x];
      for (let y = 0; y < h; y++) {
        dst[y * w + x] = s / (2 * r + 1);
        s += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x];
      }
    }
    src = dst; dst = new Float32Array(w * h);
  }
  return src;
}

const patchPx = new Map();       // png -> decoded pixels
async function pixels(png) {
  if (!patchPx.has(png)) {
    patchPx.set(png, (async () => {
      const bmp = await createImageBitmap(await (await fetch(png)).blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
      const cv = new OffscreenCanvas(bmp.width, bmp.height), ctx = cv.getContext('2d');
      ctx.drawImage(bmp, 0, 0);
      return ctx.getImageData(0, 0, bmp.width, bmp.height);
    })());
    if (patchPx.size > 64) patchPx.delete(patchPx.keys().next().value);
  }
  return patchPx.get(png);
}

// lays the patches over a picture of any size (half RGBA, changed in place)
export async function applyRemovals(half, W, H, list) {
  const h2f = halfToFloat(), lin = srgb8();
  for (const q of list) {
    const id = await pixels(q.png), pw = id.width, ph = id.height, d = id.data;
    const [u0, v0, u1, v1] = q.r;
    const X0 = Math.max(0, Math.floor(u0 * W)), X1 = Math.min(W, Math.ceil(u1 * W));
    const Y0 = Math.max(0, Math.floor(v0 * H)), Y1 = Math.min(H, Math.ceil(v1 * H));
    for (let y = Y0; y < Y1; y++) {
      const fy = Math.min(ph - 1, Math.max(0, ((y + 0.5) / H - v0) / (v1 - v0) * ph - 0.5));
      const ya = Math.floor(fy), yb = Math.min(ph - 1, ya + 1), ty = fy - ya;
      for (let x = X0; x < X1; x++) {
        const fx = Math.min(pw - 1, Math.max(0, ((x + 0.5) / W - u0) / (u1 - u0) * pw - 0.5));
        const xa = Math.floor(fx), xb = Math.min(pw - 1, xa + 1), tx = fx - xa;
        const i00 = (ya * pw + xa) * 4, i01 = (ya * pw + xb) * 4, i10 = (yb * pw + xa) * 4, i11 = (yb * pw + xb) * 4;
        const w00 = (1 - tx) * (1 - ty), w01 = tx * (1 - ty), w10 = (1 - tx) * ty, w11 = tx * ty;
        const a = (d[i00 + 3] * w00 + d[i01 + 3] * w01 + d[i10 + 3] * w10 + d[i11 + 3] * w11) / 255;
        if (a <= 0) continue;
        const p = (y * W + x) * 4;
        for (let c = 0; c < 3; c++) {
          const v = (lin[d[i00 + c]] * w00 + lin[d[i01 + c]] * w01 + lin[d[i10 + c]] * w10 + lin[d[i11 + c]] * w11) / q.k;
          half[p + c] = toHalf(h2f[half[p + c]] * (1 - a) + v * a);
        }
      }
    }
  }
  return half;
}

// ------------------------------------------------------------------ denoise
const T = 768, OV = 64;
const starts = (n) => {          // tile positions along one side, overlapping by at least OV
  if (n <= T) return [0];
  const k = Math.ceil((n - OV) / (T - OV)), out = [];
  for (let i = 0; i < k; i++) out.push(Math.round(i * (n - T) / (k - 1)));
  return out;
};
// weights across one side of a tile: a straight crossfade with each neighbour
function ramp(pos, i, n) {
  const x0 = pos[i], w = new Float32Array(Math.min(T, n));
  const lo = i > 0 ? pos[i - 1] + T - x0 : 0, hi = i < pos.length - 1 ? x0 + T - pos[i + 1] : 0;
  for (let x = 0; x < w.length; x++) {
    let v = 1;
    if (x < lo) v = (x + 0.5) / lo;
    if (x >= w.length - hi) v = Math.min(v, (w.length - x - 0.5) / hi);
    w[x] = v;
  }
  return w;
}
export const denoiseTiles = (W, H) => starts(W).length * starts(H).length;

// The denoised picture (half RGBA, the same size), tile by tile; progress(done, total).
export async function denoise(img, progress) {
  const { ort, s } = await session('denoise', (t) => progress?.(0, 0, t));
  const { width: W, height: H, half } = img, h2f = halfToFloat();
  const gain = Math.pow(2, img.baseEV || 0);         // raw files are kept a little darker than display
  const xs = starts(W), ys = starts(H), total = xs.length * ys.length;
  const out = new Uint16Array(half.length);
  const tw = Math.min(T, W), th = Math.min(T, H);
  let band = new Float32Array(3 * W * th), next = new Float32Array(3 * W * th);
  let wb = new Float32Array(W * th), wn = new Float32Array(W * th);
  const plane = T * T;
  const reflect = (v, n) => { v = Math.abs(v); const p = 2 * (n - 1) || 1; v %= p; return v < n ? v : p - v; };
  const L = new Float32Array(65536);         // half -> model input, per bit pattern
  for (let i = 0; i < 65536; i++) { const v = h2f[i] * gain; L[i] = toSrgb(Math.min(1, Math.sqrt(Math.max(0, v)))); }
  let done = 0;
  for (let j = 0; j < ys.length; j++) {
    const Y = ys[j], wy = ramp(ys, j, H);
    for (let i = 0; i < xs.length; i++) {
      const X = xs[i], wx = ramp(xs, i, W);
      const input = new Float32Array(3 * plane);       // a new one each time: the worker takes it
      for (let y = 0; y < T; y++) {
        const sy = reflect(Y + y, H) | 0;
        for (let x = 0; x < T; x++) {
          const p = (sy * W + (reflect(X + x, W) | 0)) * 4, q = y * T + x;
          input[q] = L[half[p]]; input[plane + q] = L[half[p + 1]]; input[2 * plane + q] = L[half[p + 2]];
        }
      }
      const o = (await s.run({ input: new ort.Tensor('float32', input, [1, 3, T, T]) })).output.data;
      for (let y = 0; y < th; y++) for (let x = 0; x < tw; x++) {
        const k = wx[x] * wy[y] + 1e-6, q = y * T + x, b = (y * W + X + x) * 3;
        wb[y * W + X + x] += k;
        for (let c = 0; c < 3; c++) {
          const v = fromSrgb(Math.min(1, Math.max(0, o[c * plane + q])));
          band[b + c] += k * v * v / gain;
        }
      }
      progress?.(++done, total);
    }
    // rows above the next band are finished
    const nextY = j < ys.length - 1 ? ys[j + 1] : Y + th;
    for (let y = Y; y < nextY; y++) for (let x = 0; x < W; x++) {
      const b = ((y - Y) * W + x) * 3, p = (y * W + x) * 4, n = wb[(y - Y) * W + x];
      // highlights the model cannot see (clipped at white) stay as they were
      const hi = Math.max(h2f[half[p]], h2f[half[p + 1]], h2f[half[p + 2]]) * gain;
      const keep = Math.min(1, Math.max(0, (hi - 0.8) / 0.2));
      for (let c = 0; c < 3; c++) out[p + c] = keep ? toHalf(band[b + c] / n * (1 - keep) + h2f[half[p + c]] * keep) : toHalf(band[b + c] / n);
      out[p + 3] = half[p + 3];
    }
    next.fill(0); wn.fill(0);
    if (j < ys.length - 1) { next.set(band.subarray((nextY - Y) * W * 3, th * W * 3)); wn.set(wb.subarray((nextY - Y) * W, th * W)); }
    [band, next] = [next, band]; [wb, wn] = [wn, wb];
  }
  return out;
}

// ------------------------------------------------------------------ denoised pictures, kept on the device
const DIR = 'denoised', KEEP = 1.5e9;
const dir = async () => (await navigator.storage.getDirectory()).getDirectoryHandle(DIR, { create: true });
const idOf = (key) => {
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 0x01000193) >>> 0;
  return h.toString(16).padStart(8, '0') + '-' + key.length;
};
// key: which file, which decode; the size is added here
export async function denoised(key, img, progress) {
  const id = idOf(`${key}|${img.width}x${img.height}`);
  try {
    const f = await (await (await dir()).getFileHandle(id)).getFile();
    if (f.size === img.half.length * 2) return new Uint16Array(await f.arrayBuffer());
  } catch { /* not kept yet */ }
  const out = await denoise(img, progress);
  try {
    const d = await dir();
    const w = await (await d.getFileHandle(id, { create: true })).createWritable();
    await w.write(out); await w.close();
    // keep the most recent within KEEP bytes
    const all = [];
    for await (const [, h] of d.entries()) if (h.kind === 'file') all.push(await h.getFile());
    all.sort((a, b) => b.lastModified - a.lastModified);
    let sum = 0;
    for (const f of all) { sum += f.size; if (sum > KEEP) await d.removeEntry(f.name).catch(() => {}); }
  } catch { /* no room: it runs again next time */ }
  return out;
}
export async function forgetDenoised() {
  try { await (await navigator.storage.getDirectory()).removeEntry(DIR, { recursive: true }); } catch { /* none */ }
}
