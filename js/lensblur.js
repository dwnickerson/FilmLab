import { halfToFloat, toHalf } from './half.js';

// ------------------------------------------------------------------ lens blur
// Blur by distance, from a depth map (Depth Anything, segment.js). Done in linear light, in depth
// layers from far to near, each blurred by its own amount (three box blurs: nearly a Gaussian) and
// laid over the ones behind; dividing by the coverage keeps edges from darkening, and what is in
// front never smears into what is behind it.
// lb: { amount 0..1, focus 0..1 (the depth kept sharp), range 0..1 (how deep the sharp zone is) }
const K = 14;
export const blurRadius = (lb, long) => (lb.amount || 0) * 0.025 * long;     // px, at the far end
export function depthAt(depth, u, v) {
  const x = Math.min(depth.w - 1, Math.max(0, Math.round(u * depth.w - 0.5)));
  const y = Math.min(depth.h - 1, Math.max(0, Math.round(v * depth.h - 0.5)));
  return depth.data[y * depth.w + x];
}
// a focus to start from: the near things round the middle (usually the subject)
export function autoFocus(depth) {
  const v = [];
  for (let y = Math.floor(depth.h * 0.2); y < depth.h * 0.8; y += 2) for (let x = Math.floor(depth.w * 0.25); x < depth.w * 0.75; x += 2) v.push(depth.data[y * depth.w + x]);
  v.sort((a, b) => a - b);
  return v[Math.floor(v.length * 0.85)] ?? 0.5;
}
// how blurred a depth gets, 0 (inside the sharp zone) .. 1 (the most, at the far or near end)
export function blurShare(lb, d) {
  const hr = (lb.range ?? 0.15) / 2, f = lb.focus ?? 0.5;
  const e = Math.abs(d - f) - hr;
  if (e <= 0) return 0;
  return Math.min(1, e / Math.max(0.05, (d < f ? f : 1 - f) - hr));
}

// "Show focus": the picture greyed and darkened, with what stays sharp washed green and its
// edges (where a camera's focus peaking would light up) bright green. src: the unblurred picture.
export function focusView(src, W, H, depth, lb) {
  const h2f = halfToFloat(), out = new Uint16Array(W * H * 4);
  const lum = new Float32Array(W * H);
  for (let i = 0; i < W * H; i++) lum[i] = Math.sqrt(Math.max(0, 0.2126 * h2f[src[i * 4]] + 0.7152 * h2f[src[i * 4 + 1]] + 0.0722 * h2f[src[i * 4 + 2]]));
  const one = toHalf(1), green = [toHalf(0.05), toHalf(0.9), toHalf(0.1)];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, p = i * 4;
    const sharp = 1 - blurShare(lb, depthAt(depth, (x + 0.5) / W, (y + 0.5) / H));
    const l = lum[i] * lum[i];
    const gx = lum[y * W + Math.min(W - 1, x + 1)] - lum[y * W + Math.max(0, x - 1)];
    const gy = lum[Math.min(H - 1, y + 1) * W + x] - lum[Math.max(0, y - 1) * W + x];
    const edge = sharp > 0.95 && Math.hypot(gx, gy) > 0.14;
    if (edge) { out[p] = green[0]; out[p + 1] = green[1]; out[p + 2] = green[2]; }
    else {
      // grey, darker the more it is blurred; the sharp zone tinted green (a tint, not added light)
      const g = l * (0.25 + 0.55 * sharp), t = 0.45 * sharp;
      out[p] = toHalf(g * (1 - t)); out[p + 1] = toHalf(g * (1 + 0.6 * t)); out[p + 2] = toHalf(g * (1 - t));
    }
    out[p + 3] = one;
  }
  return out;
}

function boxes(sigma) {             // widths of 3 boxes that add up to a Gaussian (Kovesi)
  const wl = Math.floor(Math.sqrt(4 * sigma * sigma + 1)) | 1, wu = wl + 2;
  const m = Math.round((12 * sigma * sigma - 3 * wl * wl - 12 * wl - 9) / (-4 * wl - 4));
  return [0, 1, 2].map((i) => ((i < m ? wl : wu) - 1) / 2);
}
function boxH(a, b, W, H, r) {
  const k = 1 / (2 * r + 1);
  for (let y = 0; y < H; y++) {
    const o = y * W;
    let s = a[o] * (r + 1);
    for (let x = 1; x <= r; x++) s += a[o + Math.min(W - 1, x)];
    for (let x = 0; x < W; x++) {
      b[o + x] = s * k;
      s += a[o + Math.min(W - 1, x + r + 1)] - a[o + Math.max(0, x - r)];
    }
  }
}
function boxV(a, b, W, H, r) {
  const k = 1 / (2 * r + 1);
  for (let x = 0; x < W; x++) {
    let s = a[x] * (r + 1);
    for (let y = 1; y <= r; y++) s += a[Math.min(H - 1, y) * W + x];
    for (let y = 0; y < H; y++) {
      b[y * W + x] = s * k;
      s += a[Math.min(H - 1, y + r + 1) * W + x] - a[Math.max(0, y - r) * W + x];
    }
  }
}
function gauss(a, tmp, W, H, sigma) {
  for (const r of boxes(sigma)) { if (r < 1) continue; boxH(a, tmp, W, H, r); boxV(tmp, a, W, H, r); }
}
// Memory: about 40 bytes a pixel while it works (ten float layers). A big picture is done in
// strips of rows, each with enough rows above and below (as far as the three box blurs reach)
// that every strip comes out exactly as the whole picture would: a 24 MP export stays near
// BUDGET instead of a gigabyte, which a phone's browser would not give.
const BUDGET = 300e6, PER_PX = 44;
export function lensBlur(half, W, H, depth, lb, budget = BUDGET) {
  const maxR = blurRadius(lb, Math.max(W, H));
  if (maxR < 0.5) return half;
  const out = new Uint16Array(half.length);
  const apron = boxes(maxR / 2).reduce((n, r) => n + Math.max(0, r), 0) + 2;
  const rows = Math.max(16, Math.floor(budget / PER_PX / W) - 2 * apron);
  for (let y0 = 0; y0 < H; y0 += rows) {
    const y1 = Math.min(H, y0 + rows), ya = Math.max(0, y0 - apron), yb = Math.min(H, y1 + apron);
    blurRows(half, out, W, H, depth, lb, maxR, ya, yb, y0, y1);
  }
  return out;
}
// rows ya..yb of the picture blurred; rows y0..y1 of them written to out
function blurRows(half, out, W, Hfull, depth, lb, maxR, ya, yb, y0, y1) {
  const h2f = halfToFloat(), H = yb - ya, N = W * H, base = ya * W;
  // depth at the picture's size (bilinear)
  const D = new Float32Array(N), sx = depth.w / W, sy = depth.h / Hfull;
  for (let y = 0; y < H; y++) {
    const fy = Math.max(0, (y + ya + 0.5) * sy - 0.5), q0 = Math.min(depth.h - 1, fy | 0), q1 = Math.min(depth.h - 1, q0 + 1), ty = fy - q0;
    for (let x = 0; x < W; x++) {
      const fx = Math.max(0, (x + 0.5) * sx - 0.5), x0 = Math.min(depth.w - 1, fx | 0), x1 = Math.min(depth.w - 1, x0 + 1), tx = fx - x0;
      const a = depth.data[q0 * depth.w + x0] * (1 - tx) + depth.data[q0 * depth.w + x1] * tx;
      const b = depth.data[q1 * depth.w + x0] * (1 - tx) + depth.data[q1 * depth.w + x1] * tx;
      D[y * W + x] = a * (1 - ty) + b * ty;
    }
  }
  const coc = (d) => maxR * blurShare(lb, d);
  const oR = new Float32Array(N), oG = new Float32Array(N), oB = new Float32Array(N), cov = new Float32Array(N);
  const lA = new Float32Array(N), lR = new Float32Array(N), lG = new Float32Array(N), lB = new Float32Array(N), tmp = new Float32Array(N);
  for (let k = 0; k < K; k++) {          // far (depth 0) to near (1)
    const c = (k + 0.5) / K;
    let any = false;
    for (let i = 0; i < N; i++) {
      const w = Math.max(0, 1 - Math.abs(D[i] - c) * K);     // tent: each px shared by the two nearest layers
      const p = (base + i) * 4;
      lA[i] = w; lR[i] = h2f[half[p]] * w; lG[i] = h2f[half[p + 1]] * w; lB[i] = h2f[half[p + 2]] * w;
      if (w) any = true;
    }
    if (!any) continue;
    const r = coc(c);
    if (r >= 0.5) { const sg = r / 2; gauss(lA, tmp, W, H, sg); gauss(lR, tmp, W, H, sg); gauss(lG, tmp, W, H, sg); gauss(lB, tmp, W, H, sg); }
    for (let i = 0; i < N; i++) {
      const a = Math.min(1, lA[i]);
      if (!a) continue;
      oR[i] = oR[i] * (1 - a) + lR[i]; oG[i] = oG[i] * (1 - a) + lG[i]; oB[i] = oB[i] * (1 - a) + lB[i];
      cov[i] = cov[i] * (1 - a) + a;
    }
  }
  for (let y = y0; y < y1; y++) for (let x = 0; x < W; x++) {
    const i = (y - ya) * W + x, p = (y * W + x) * 4, t = cov[i];
    if (t > 1e-4) { out[p] = toHalf(oR[i] / t); out[p + 1] = toHalf(oG[i] / t); out[p + 2] = toHalf(oB[i] / t); }
    else { out[p] = half[p]; out[p + 1] = half[p + 1]; out[p + 2] = half[p + 2]; }
    out[p + 3] = half[p + 3];
  }
}
