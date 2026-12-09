// Sky and subject masks, found by a small AI model: SegFormer-B0 trained on ADE20K
// (NVIDIA, weights for non-commercial use), run in the browser by Transformers.js
// (Hugging Face, Apache-2.0). Both download the first time they are used (about 5 MB
// plus the ONNX runtime) and the browser keeps them; the photo itself never leaves the device.
import { halfToFloat } from './decode.js';
import { negInv } from './renderer.js';

const LIB = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2/+esm';
const MODEL = 'Xenova/segformer-b0-finetuned-ade-512-512';
const KINDS = { sky: ['sky'], subject: ['person', 'animal'] };

let segP = null;
function load(progress) {
  segP ??= (async () => {
    const T = await import(LIB);
    const seg = await T.pipeline('image-segmentation', MODEL, {
      dtype: 'q8',
      progress_callback: (p) => { if (p.status === 'progress' && /\.onnx$/.test(p.file || '')) progress?.(p.progress / 100); },
    });
    return { seg, RawImage: T.RawImage };
  })();
  segP.catch(() => { segP = null; });       // let a later try download again
  return segP;
}

// The decoded picture (scene-linear halves, source orientation) as an 8-bit sRGB
// image of about 512 px, roughly exposed: what the model was trained on.
function picture(image, neg, long = 512) {
  const h2f = halfToFloat(), { width: W, height: H, half } = image;
  const s = Math.min(1, long / Math.max(W, H));
  const w = Math.max(1, Math.round(W * s)), h = Math.max(1, Math.round(H * s));
  const lin = new Float32Array(w * h * 3), lum = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const p = (Math.min(H - 1, Math.floor((y + 0.5) / s)) * W + Math.min(W - 1, Math.floor((x + 0.5) / s))) * 4;
    for (let c = 0; c < 3; c++) {
      let v = h2f[half[p + c]];
      if (neg) v = negInv(neg, v, c);
      lin[(y * w + x) * 3 + c] = v;
    }
    const i = (y * w + x) * 3;
    lum[y * w + x] = 0.2126 * lin[i] + 0.7152 * lin[i + 1] + 0.0722 * lin[i + 2];
  }
  const top = Float32Array.from(lum).sort()[Math.floor(lum.length * 0.99)] || 1;
  const gain = 0.95 / Math.max(top, 1e-4);
  const data = new Uint8ClampedArray(w * h * 3);
  for (let i = 0; i < lin.length; i++) {
    const v = Math.min(1, Math.max(0, lin[i] * gain));
    data[i] = 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055);
  }
  return { data, w, h };
}

// kind: 'sky' or 'subject'. Returns a grey PNG (data URL) over the whole picture,
// white where the thing is, or null when there is none.
export async function findMask(image, kind, neg = null, progress) {
  const { seg, RawImage } = await load(progress);
  const pic = picture(image, neg);
  const out = await seg(new RawImage(pic.data, pic.w, pic.h, 3));
  const want = KINDS[kind];
  const parts = out.filter((o) => want.includes(String(o.label).trim()));
  if (!parts.length) return null;
  const mw = parts[0].mask.width, mh = parts[0].mask.height;
  const a = new Uint8ClampedArray(mw * mh * 4);
  let on = 0;
  for (const p of parts) {
    const d = p.mask.data, ch = p.mask.channels || 1;
    for (let i = 0; i < mw * mh; i++) { const v = d[i * ch]; if (v > a[i * 4]) { a[i * 4] = a[i * 4 + 1] = a[i * 4 + 2] = v; } }
  }
  for (let i = 0; i < mw * mh; i++) { a[i * 4 + 3] = 255; if (a[i * 4] > 127) on++; }
  if (on < mw * mh * 0.002) return null;
  // soften the edge a little (the model works at 1/4 of 512 px)
  const src = new OffscreenCanvas(mw, mh);
  src.getContext('2d').putImageData(new ImageData(a, mw, mh), 0, 0);
  const W = pic.w, H = pic.h, cv = new OffscreenCanvas(W, H), ctx = cv.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  if ('filter' in ctx) ctx.filter = `blur(${Math.max(1, Math.round(Math.max(W, H) / 300))}px)`;
  ctx.drawImage(src, 0, 0, W, H);
  const blob = await cv.convertToBlob({ type: 'image/png' });
  return new Promise((res) => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(blob); });
}

// ------------------------------------------------------------------ click to select an object
// SlimSAM (Segment Anything, compressed by Chen et al.; Apache-2.0, ONNX by Xenova). The picture
// is read once (about 1–2 s); each tap then takes a fraction of a second.
const SAM = 'Xenova/slimsam-77-uniform';
let samP = null;
function loadSam(progress) {
  samP ??= (async () => {
    const T = await import(LIB);
    const opts = { dtype: 'q8', progress_callback: (p) => { if (p.status === 'progress' && /\.onnx$/.test(p.file || '')) progress?.(p.progress / 100); } };
    const [model, proc] = await Promise.all([T.SamModel.from_pretrained(SAM, opts), T.AutoProcessor.from_pretrained(SAM)]);
    return { T, model, proc };
  })();
  samP.catch(() => { samP = null; });
  return samP;
}
const embedded = new WeakMap();      // picture -> { raw, inputs, emb, w, h }

// points: [[u, v, 1 (this) or 0 (not this)], ...] in picture uv. Returns the object's mask:
// { png (grey data URL, white = the object, over the whole picture), data (0/1 per px), w, h } or null
export async function objectAt(image, neg, points, progress) {
  const { T, model, proc } = await loadSam(progress);
  let e = embedded.get(image);
  if (!e || e.half !== image.half) {
    const pic = picture(image, neg, 1024);
    const raw = new T.RawImage(pic.data, pic.w, pic.h, 3);
    const inputs = await proc(raw);
    e = { raw, inputs, emb: await model.get_image_embeddings(inputs), w: pic.w, h: pic.h, half: image.half };
    embedded.set(image, e);
  }
  const pin = await proc(e.raw, {
    input_points: [[points.map(([u, v]) => [u * e.w, v * e.h])]],
    input_labels: [[points.map((p) => p[2] ?? 1)]],
  });
  const out = await model({ ...e.emb, input_points: pin.input_points, input_labels: pin.input_labels });
  const masks = await proc.post_process_masks(out.pred_masks, e.inputs.original_sizes, e.inputs.reshaped_input_sizes);
  const m = masks[0], [, n, h, w] = m.dims, sc = out.iou_scores.data;
  let best = 0;
  for (let k = 1; k < n; k++) if (sc[k] > sc[best]) best = k;
  const data = new Uint8Array(w * h);
  let on = 0;
  for (let i = 0; i < w * h; i++) if (m.data[best * w * h + i]) { data[i] = 1; on++; }
  if (on < 16) return null;
  return { png: await greyPng(data, w, h, 1), data, w, h };
}

async function greyPng(data, w, h, blurPx) {
  const a = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) { const v = data[i] ? 255 : 0; a[i * 4] = a[i * 4 + 1] = a[i * 4 + 2] = v; a[i * 4 + 3] = 255; }
  const src = new OffscreenCanvas(w, h);
  src.getContext('2d').putImageData(new ImageData(a, w, h), 0, 0);
  const cv = new OffscreenCanvas(w, h), ctx = cv.getContext('2d');
  if (blurPx && 'filter' in ctx) ctx.filter = `blur(${blurPx}px)`;
  ctx.drawImage(src, 0, 0);
  const blob = await cv.convertToBlob({ type: 'image/png' });
  return new Promise((res) => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(blob); });
}

// ------------------------------------------------------------------ depth, for Lens blur
// Depth Anything V2 Small (TikTok / HKU, Apache-2.0; ONNX by onnx-community). Returns
// { data: Float32Array 0 (far) .. 1 (near), w, h } over the whole picture.
const DEPTH = 'onnx-community/depth-anything-v2-small';
let depthP = null;
export async function depthOf(image, neg, progress) {
  depthP ??= (async () => {
    const T = await import(LIB);
    const run = await T.pipeline('depth-estimation', DEPTH, {
      dtype: 'q8',
      progress_callback: (p) => { if (p.status === 'progress' && /\.onnx$/.test(p.file || '')) progress?.(p.progress / 100); },
    });
    return { T, run };
  })();
  depthP.catch(() => { depthP = null; });
  const { T, run } = await depthP;
  const pic = picture(image, neg, 1024);
  const out = await run(new T.RawImage(pic.data, pic.w, pic.h, 3));
  const t = out.predicted_depth, [h, w] = t.dims.slice(-2), src = t.data;
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < src.length; i++) { lo = Math.min(lo, src[i]); hi = Math.max(hi, src[i]); }
  const data = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) data[i] = (src[i] - lo) / Math.max(1e-6, hi - lo);
  return { data, w, h };
}
