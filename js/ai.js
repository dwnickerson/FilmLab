// On-device AI fixes, applied to the decoded picture before anything else:
// - Remove objects: MI-GAN (Picsart AI Research, MIT; ONNX pipeline by Andranik Sargsyan,
//   huggingface.co/andraniksargsyan/migan), the inpainting model IOPaint uses.
// - AI denoise: NAFNet trained on SIDD (Megvii, MIT; in BasicSR, Apache-2.0), as darktable 5.6
//   ships it (fp16 repack: huggingface.co/strangelab/NAFNet-Compact-Darktable), prepared the way
//   darktable's src/common/ai/restore_rgb.c does: sqrt "shadow boost", sRGB, 768 px tiles.
// Both run by ONNX Runtime Web (Microsoft, MIT): on the graphics card where the browser has
// WebGPU, otherwise on the processor in a worker. The models download the first time (about 28
// and 54 MB) and the browser keeps them. The photo itself never leaves the device.
import { halfToFloat, toHalf } from './half.js';
import { using } from './idle.js';
export { lensBlur, depthAt, autoFocus, blurRadius, focusView } from './lensblur.js';

const ORT = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/';
const MODELS = {
  inpaint: { url: 'https://huggingface.co/andraniksargsyan/migan/resolve/main/migan_pipeline_v2.onnx', mb: 28 },
  denoise: { url: 'https://huggingface.co/strangelab/NAFNet-Compact-Darktable/resolve/main/denoise-nafnet-compact.dtmodel', mb: 54, zip: 'model.onnx' },
  upscale: { url: new URL('../vendor/realesrgan/realesr-general-x4v3.onnx', import.meta.url).href, mb: 5 },
};

let ortP = null, gpu = false, why = '';
// The graphics card, through WebGPU: the usual adapter, else a "compatibility" one (older cards,
// or where the browser only offers that). Why it is not used is kept, to tell the user.
async function gpuAdapter() {
  if (!navigator.gpu) {
    why = /Firefox/.test(navigator.userAgent) ? 'Firefox has WebGPU only on Windows so far. For AI on the graphics card use Chrome or Edge, or try Firefox’s experimental switch: about:config, dom.webgpu.enabled = true, then reload'
      : /Safari/.test(navigator.userAgent) && !/Chrome|Chromium|Edg/.test(navigator.userAgent) ? 'this Safari has no WebGPU (it comes with Safari 26: macOS 26 / iOS 26)'
      : 'this browser has no WebGPU (Chrome or Edge 113+ have it; on Linux, Chrome 144+ or chrome://flags/#enable-unsafe-webgpu)';
    return null;
  }
  for (const opts of [{ powerPreference: 'high-performance' }, {}, { featureLevel: 'compatibility' }]) {
    const a = await navigator.gpu.requestAdapter(opts).catch(() => null);
    if (a) return a;
  }
  why = 'the browser offers WebGPU but no graphics card for it: hardware acceleration may be off (Settings > System), or the card is on its blocklist (see chrome://gpu)';
  return null;
}
export const gpuWhy = () => why;
function runtime() {
  ortP ??= (async () => {
    const adapter = await gpuAdapter();
    gpu = !!adapter;
    const ort = await import(ORT + 'ort.all.min.mjs');
    if (adapter) ort.env.webgpu.adapter = adapter;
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
// cpu: on the processor even where there is a graphics card (a piece the card got wrong, run again)
function session(name, progress, cpu = false) {
  const key = cpu ? name + '|cpu' : name;
  sessions[key] ??= (async () => {
    const [ort, bytes] = await Promise.all([runtime(), modelBytes(name, progress)]);
    progress?.('Starting the model…');
    let s;
    if (gpu && !cpu) {
      s = await ort.InferenceSession.create(bytes, { executionProviders: ['webgpu', 'wasm'] }).catch((e) => {
        console.warn(`The ${name} model could not start on the graphics card:`, e);
        why = `the model could not start on the graphics card (${String(e?.message || e).slice(0, 120)})`;
        return null;
      });
      if (!s && name === 'denoise') gpu = false;
    }
    s ??= await ort.InferenceSession.create(bytes, { executionProviders: ['wasm'] });
    return { ort, s };
  })();
  sessions[key].catch(() => { delete sessions[key]; });
  return sessions[key];
}
// let a model go (idle.js): ONNX Runtime frees its session's memory
function drop(name) {
  for (const key of [name, name + '|cpu']) {
    const p = sessions[key];
    delete sessions[key];
    p?.then(({ s }) => s.release?.()).catch(() => {});
  }
}
const kept = (name, fn) => (...a) => using(name, () => drop(name), () => fn(...a));

const toSrgb = (v) => (v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055);
const fromSrgb = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
let S2L8;
const srgb8 = () => S2L8 ??= Float32Array.from({ length: 256 }, (_, i) => fromSrgb(i / 255));

// ------------------------------------------------------------------ remove objects
// What to fill, in picture px: { box: [x0, y0, x1, y1], at(x, y): 1 inside, f: feather px }.
// A painted stroke ([[x, y], ...], brush radius r), a little wider so no edge of the thing is left:
export function strokeHole(strokes, r) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of strokes) { x0 = Math.min(x0, x - r); y0 = Math.min(y0, y - r); x1 = Math.max(x1, x + r); y1 = Math.max(y1, y + r); }
  const rr = (r + 2) ** 2;
  return { box: [x0 - 2, y0 - 2, x1 + 2, y1 + 2], f: Math.max(2, Math.round(r * 0.25)), at: (x, y) => strokes.some(([sx, sy]) => (x - sx) ** 2 + (y - sy) ** 2 <= rr) };
}
// An object found by objectAt (segment.js): its mask grown by `grow` px (edges, shadows of the edge)
export function maskHole(m, W, H, grow) {
  const sx = m.w / W, sy = m.h / H, g = Math.max(1, Math.round(grow * sx));
  // grow at the mask's own size: a square dilation, done as two passes
  const a = new Uint8Array(m.data), b = new Uint8Array(a.length);
  for (let y = 0; y < m.h; y++) for (let x = 0; x < m.w; x++) {
    let v = 0;
    for (let k = Math.max(0, x - g); k <= Math.min(m.w - 1, x + g) && !v; k++) v = a[y * m.w + k];
    b[y * m.w + x] = v;
  }
  for (let x = 0; x < m.w; x++) for (let y = 0; y < m.h; y++) {
    let v = 0;
    for (let k = Math.max(0, y - g); k <= Math.min(m.h - 1, y + g) && !v; k++) v = b[k * m.w + x];
    a[y * m.w + x] = v;
  }
  let x0 = m.w, y0 = m.h, x1 = 0, y1 = 0;
  for (let y = 0; y < m.h; y++) for (let x = 0; x < m.w; x++) if (a[y * m.w + x]) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x + 1); y1 = Math.max(y1, y + 1); }
  return {
    box: [x0 / sx, y0 / sy, x1 / sx, y1 / sy], f: Math.max(2, Math.round(grow * 0.5)),
    at: (x, y) => a[Math.min(m.h - 1, Math.floor(y * sy)) * m.w + Math.min(m.w - 1, Math.floor(x * sx))],
  };
}

// Fills the hole. Returns a patch for the settings:
// { r: [u0, v0, u1, v1] (picture uv), png (data URL: the filled area, alpha = where it applies), k }
export const inpaint = kept('inpaint', inpaintNow);
async function inpaintNow(img, holeSpec, progress) {
  const { ort, s } = await session('inpaint', progress);
  progress?.('Removing…');
  const { width: W, height: H, half } = img, h2f = halfToFloat();
  const [x0, y0, x1, y1] = holeSpec.box;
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
  const hole = new Float32Array(w * h);
  const bx0 = Math.max(0, Math.floor(x0) - X0), by0 = Math.max(0, Math.floor(y0) - Y0);
  const bx1 = Math.min(w, Math.ceil(x1) - X0), by1 = Math.min(h, Math.ceil(y1) - Y0);
  for (let y = by0; y < by1; y++) for (let x = bx0; x < bx1; x++)
    if (holeSpec.at(X0 + x + 0.5, Y0 + y + 0.5)) { hole[y * w + x] = 1; mask[y * w + x] = 0; }
  const out = (await s.run({
    image: new ort.Tensor('uint8', pic, [1, 3, h, w]),
    mask: new ort.Tensor('uint8', mask, [1, 1, h, w]),
  })).result.data;
  // alpha: the hole, feathered outwards a few px
  const f = holeSpec.f;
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

// ------------------------------------------------------------------ tiles
// Models that take a picture and give one back (denoise; upscale, 4x as big) run on tiles that
// overlap and are crossfaded. Rows are written out as soon as no later tile touches them.
const starts = (n, T, OV) => {          // tile positions along one side, overlapping by at least OV
  if (n <= T) return [0];
  const k = Math.ceil((n - OV) / (T - OV)), out = [];
  for (let i = 0; i < k; i++) out.push(Math.round(i * (n - T) / (k - 1)));
  return out;
};
// weights across one side of a tile: a straight crossfade with each neighbour
function ramp(pos, i, n, T) {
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
const reflect = (v, n) => { v = Math.abs(v); const p = 2 * (n - 1) || 1; v %= p; return v < n ? v : p - v; };

// img: the picture (half RGBA). T, OV: tile and overlap in picture px; m: the model's scale;
// q: the scale wanted (m or m / 2^k: m x m blocks of the model's output are averaged down to q x q).
// pre(v): linear value -> model input; post(o): model output -> linear; hiKeep: [from, to] in
// display brightness, where the model clips and the picture is kept as it was.
// Each piece the model gives back is checked against the piece it was given: shrunk to it and
// both averaged over 8 px blocks, the mean difference (0 to 1, sRGB) is 0.002 to 0.008 for a right
// one (0.027 with heavy noise added), and 0.057 to 0.1 for a piece from 176 or 352 px away (a
// photo of a lens; 0.2 on text). An iPhone's graphics card (WebGPU, Safari) handed back a piece
// from 592 px to the left: the lens ring's text in the middle of the lens. A piece over
// PIECE_OFF is run again, then on the processor (which has never got one wrong here).
export const PIECE_OFF = 0.04, PIECE_B = 8;
export function pieceOff(inp, o, T, m) {
  const B = PIECE_B, n = T / B, T2 = T * m, plane = T * T, oplane = T2 * T2;
  let e = 0;
  for (let c = 0; c < 3; c++) for (let by = 0; by < n; by++) for (let bx = 0; bx < n; bx++) {
    let a = 0, b = 0;
    for (let y = by * B; y < by * B + B; y++) for (let x = bx * B; x < bx * B + B; x++) a += inp[c * plane + y * T + x];
    for (let y = by * B * m; y < (by + 1) * B * m; y++) for (let x = bx * B * m; x < (bx + 1) * B * m; x++) b += o[c * oplane + y * T2 + x];
    e += Math.abs(a / (B * B) - b / (B * B * m * m));
  }
  return e / (3 * n * n);
}
let piecesRedone = 0;
export const redonePieces = () => piecesRedone;

async function tiled(img, { name, ort, s, T, OV, m = 1, q = 1, pre, post, hiKeep, progress }) {
  const { width: W, height: H, half } = img, h2f = halfToFloat();
  const gain = Math.pow(2, img.baseEV || 0);         // raw files are kept a little darker than display
  const xs = starts(W, T, OV), ys = starts(H, T, OV), total = xs.length * ys.length;
  const OW = W * q, OH = H * q, d = m / q, T2 = T * m, plane = T * T, oplane = T2 * T2;
  const out = new Uint16Array(OW * OH * 4), ONE = toHalf(1);
  const tw = Math.min(T, W), th = Math.min(T, H), bh = th * q;
  let band = new Float32Array(3 * OW * bh), next = new Float32Array(3 * OW * bh);
  let wb = new Float32Array(OW * bh), wn = new Float32Array(OW * bh);
  const L = new Float32Array(65536);         // half -> model input, per bit pattern
  for (let i = 0; i < 65536; i++) L[i] = pre(Math.max(0, h2f[i] * gain));
  const P = new Float32Array(1024);          // model output (0..1, 1/1023 steps) -> linear
  for (let i = 0; i < 1024; i++) P[i] = post(i / 1023) / gain;
  const lin = (o) => { const f = Math.min(1, Math.max(0, o)) * 1023, i = f | 0; return i >= 1023 ? P[1023] : P[i] + (P[i + 1] - P[i]) * (f - i); };
  const src = (x, y, c) => h2f[half[(Math.min(H - 1, y) * W + Math.min(W - 1, x)) * 4 + c]];
  let done = 0;
  for (let j = 0; j < ys.length; j++) {
    const Y = ys[j], wy = ramp(ys, j, H, T);
    for (let i = 0; i < xs.length; i++) {
      const X = xs[i], wx = ramp(xs, i, W, T);
      const input = new Float32Array(3 * plane);       // a new one each time: the worker takes it
      for (let y = 0; y < T; y++) {
        const sy = reflect(Y + y, H) | 0;
        for (let x = 0; x < T; x++) {
          const p = (sy * W + (reflect(X + x, W) | 0)) * 4, k = y * T + x;
          input[k] = L[half[p]]; input[plane + k] = L[half[p + 1]]; input[2 * plane + k] = L[half[p + 2]];
        }
      }
      const keep = input.slice();       // the worker takes `input`
      const run = async (sess) => (await sess.run({ input: new ort.Tensor('float32', keep.slice(), [1, 3, T, T]) })).output.data;
      let o = (await s.run({ input: new ort.Tensor('float32', input, [1, 3, T, T]) })).output.data;
      if (pieceOff(keep, o, T, m) > PIECE_OFF) {
        piecesRedone++;
        console.warn(`${name}: the piece at ${X}, ${Y} came back wrong; running it again`);
        o = await run(s);
        if (pieceOff(keep, o, T, m) > PIECE_OFF) {
          console.warn(`${name}: wrong again; this piece on the processor`);
          o = await run((await session(name, null, true)).s);
        }
      }
      for (let y = 0; y < th * q; y++) for (let x = 0; x < tw * q; x++) {
        const k = wx[(x / q) | 0] * wy[(y / q) | 0] + 1e-6, b = (y * OW + X * q + x) * 3;
        wb[y * OW + X * q + x] += k;
        for (let c = 0; c < 3; c++) {
          let v = 0;
          for (let dy = 0; dy < d; dy++) for (let dx = 0; dx < d; dx++) v += lin(o[c * oplane + (y * d + dy) * T2 + x * d + dx]);
          band[b + c] += k * v / (d * d);
        }
      }
      progress?.(++done, total);
    }
    // rows above the next band are finished
    const nextY = (j < ys.length - 1 ? ys[j + 1] : Y + th) * q;
    for (let y = Y * q; y < nextY; y++) {
      const fy = (y + 0.5) / q - 0.5, y0 = Math.max(0, Math.floor(fy)), ty = Math.max(0, fy - y0);
      for (let x = 0; x < OW; x++) {
        const b = ((y - Y * q) * OW + x) * 3, p = (y * OW + x) * 4, n = wb[(y - Y * q) * OW + x];
        const fx = (x + 0.5) / q - 0.5, x0 = Math.max(0, Math.floor(fx)), tx = Math.max(0, fx - x0);
        // the picture itself here (bilinear when bigger), for the highlights the model cannot see
        const sp = (c) => (src(x0, y0, c) * (1 - tx) + src(x0 + 1, y0, c) * tx) * (1 - ty) + (src(x0, y0 + 1, c) * (1 - tx) + src(x0 + 1, y0 + 1, c) * tx) * ty;
        const o0 = sp(0), o1 = sp(1), o2 = sp(2);
        const keep = Math.min(1, Math.max(0, (Math.max(o0, o1, o2) * gain - hiKeep[0]) / (hiKeep[1] - hiKeep[0])));
        out[p] = toHalf(band[b] / n * (1 - keep) + o0 * keep);
        out[p + 1] = toHalf(band[b + 1] / n * (1 - keep) + o1 * keep);
        out[p + 2] = toHalf(band[b + 2] / n * (1 - keep) + o2 * keep);
        out[p + 3] = ONE;
      }
    }
    next.fill(0); wn.fill(0);
    const carry = nextY - Y * q;
    if (j < ys.length - 1) { next.set(band.subarray(carry * OW * 3, bh * OW * 3)); wn.set(wb.subarray(carry * OW, bh * OW)); }
    [band, next] = [next, band]; [wb, wn] = [wn, wb];
  }
  return { width: OW, height: OH, half: out };
}

// ------------------------------------------------------------------ denoise
// darktable's preparation: sqrt "shadow boost", sRGB, 768 px tiles; back again after
export const denoiseTiles = (W, H) => starts(W, 768, 64).length * starts(H, 768, 64).length;
export const denoise = kept('denoise', denoiseNow);
async function denoiseNow(img, progress) {
  const { ort, s } = await session('denoise', (t) => progress?.(0, 0, t));
  return (await tiled(img, {
    name: 'denoise', ort, s, T: 768, OV: 64,
    pre: (v) => toSrgb(Math.min(1, Math.sqrt(v))),
    post: (o) => fromSrgb(o) ** 2,
    hiKeep: [0.8, 1], progress,
  })).half;
}

// ------------------------------------------------------------------ upscale
// Real-ESRGAN's general model, realesr-general-x4v3 (Xintao Wang et al., BSD-3-Clause), ONNX
// export in vendor/realesrgan. Always 4x; for 2x each 2 x 2 block is averaged, which keeps the
// detail and drops the model's artefacts. Returns a new picture, `factor` times as big.
export const upscaleTiles = (W, H) => starts(W, 192, 16).length * starts(H, 192, 16).length;
export const upscale = kept('upscale', upscaleNow);
async function upscaleNow(img, factor, progress) {
  const { ort, s } = await session('upscale', (t) => progress?.(0, 0, t));
  const big = await tiled(img, {
    name: 'upscale', ort, s, T: 192, OV: 16, m: 4, q: factor,
    pre: (v) => toSrgb(Math.min(1, v)),
    post: (o) => fromSrgb(o),
    hiKeep: [0.9, 1], progress,
  });
  return { ...img, ...big, base: null, den: null, denP: null, fixSig: '' };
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
