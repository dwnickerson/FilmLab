// Crop, rotation and straightening as one affine map from output uv to the
// corrected image (centred, source orientation, half-diagonal = 1).

// borders: sizes as a fraction of the picture's short side, and the colour
export const BORDERS = {
  thin: { t: 0.025, r: 0.025, b: 0.025, l: 0.025, col: [1, 1, 1], label: 'Thin white' },
  wide: { t: 0.08, r: 0.08, b: 0.08, l: 0.08, col: [1, 1, 1], label: 'Wide white' },
  black: { t: 0.03, r: 0.03, b: 0.03, l: 0.03, col: [0.02, 0.02, 0.02], label: 'Black' },
  instant: { t: 0.06, r: 0.06, b: 0.24, l: 0.06, col: [0.95, 0.94, 0.91], label: 'Instant' },
  square: { square: true, col: [1, 1, 1], label: 'Square, white' },
};

export const ASPECTS = { original: null, '3:2': 3 / 2, '4:3': 4 / 3, '5:4': 5 / 4, '1:1': 1, '16:9': 16 / 9, '4:5': 4 / 5 };

// 3x3 matrices, row-major arrays of 9
const mul = (a, b) => {
  const r = new Array(9).fill(0);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) r[i * 3 + j] += a[i * 3 + k] * b[k * 3 + j];
  return r;
};
const T = (x, y) => [1, 0, x, 0, 1, y, 0, 0, 1];
const S = (x, y) => [x, 0, 0, 0, y, 0, 0, 0, 1];
const R = (t) => [Math.cos(t), -Math.sin(t), 0, Math.sin(t), Math.cos(t), 0, 0, 0, 1];

export function geometry(st, W, H) {
  const hd = Math.hypot(W, H) / 2;
  const k = ((st.rotate || 0) % 4 + 4) % 4;
  const Wo = k % 2 ? H : W, Ho = k % 2 ? W : H;
  // st.crop: the part of the (oriented) picture to keep, [x0, y0, x1, y1] in 0..1 (e.g. inside a film
  // border); the ratio presets and the crop position then work within it
  const rc = Array.isArray(st.crop) ? st.crop : [0, 0, 1, 1];
  const Rw = Math.max(8, (rc[2] - rc[0]) * Wo), Rh = Math.max(8, (rc[3] - rc[1]) * Ho);
  const Rx = ((rc[0] + rc[2]) / 2 - 0.5) * Wo, Ry = ((rc[1] + rc[3]) / 2 - 0.5) * Ho;
  // 'halfframe' (export only, not a crop button): an upright 3:4 piece, one half of a half-frame diptych
  let ratio = st.aspect === 'halfframe' ? 3 / 4 : ASPECTS[st.aspect] ?? null;
  if (ratio === null) ratio = Rw / Rh;
  else if (Rw < Rh && ratio > 1) ratio = 1 / ratio;           // presets follow the picture's orientation
  let cw, ch;
  if (Rw / Rh > ratio) { ch = Rh; cw = Rh * ratio; } else { cw = Rw; ch = Rw / ratio; }
  // crop centre: the slack on each side, -1..1 (st.cropX/Y)
  const cx = Rx + (st.cropX || 0) * (Rw - cw) / 2, cy = Ry + (st.cropY || 0) * (Rh - ch) / 2;
  const th = (st.straighten || 0) * Math.PI / 180;
  // perspective (keystone), in the oriented picture centred on its middle:
  // (x, y) -> (x, y) / (1 + kh x + kv y)
  const kv = (st.vertical || 0) * 0.45 / (Ho / 2), kh = (st.horizontal || 0) * 0.45 / (Wo / 2);
  const P = [1, 0, 0, 0, 1, 0, kh, kv, 1];
  const inside = (zz) => [[-1, -1], [1, -1], [1, 1], [-1, 1]].every(([dx, dy]) => {
    const x = dx * cw / 2 / zz, y = dy * ch / 2 / zz;
    const ox = x * Math.cos(th) - y * Math.sin(th) + cx, oy = x * Math.sin(th) + y * Math.cos(th) + cy;
    const w = 1 + kh * ox + kv * oy;
    return w > 0.05 && Math.abs(ox / w) <= Wo / 2 + 1e-6 && Math.abs(oy / w) <= Ho / 2 + 1e-6;
  });
  // zoom so the straightened, keystoned window stays inside the frame
  let z = 1;
  if (!inside(1)) {
    let lo = 1, hi = 2;
    while (!inside(hi) && hi < 64) { lo = hi; hi *= 2; }
    for (let i = 0; i < 30; i++) { const mid = (lo + hi) / 2; inside(mid) ? (hi = mid) : (lo = mid); }
    z = hi;
  }
  // oriented -> source: undo k quarter turns clockwise, then the flip
  let un = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const ccw = [0, 1, 0, -1, 0, 0, 0, 0, 1];                   // (x,y) -> (y,-x)
  for (let i = 0; i < k; i++) un = mul(ccw, un);
  if (st.flip) un = mul(S(-1, 1), un);
  let m = S(1 / hd, 1 / hd);
  m = mul(m, un);
  m = mul(m, P);
  m = mul(m, T(cx, cy));
  m = mul(m, R(th));
  m = mul(m, S(cw / z, ch / z));
  m = mul(m, T(-0.5, -0.5));
  let outW = cw / z, outH = ch / z, border = null;
  const B = st.border && !st.noBorder ? BORDERS[st.border] : null;
  if (B) {
    // the picture sits in the inner rect of a bigger output; m starts from output uv
    let { t, r, b, l } = B;
    const sh = Math.min(outW, outH);
    if (B.square) {
      const side = Math.max(outW, outH) * 1.06;
      l = r = (side - outW) / 2 / sh; t = b = (side - outH) / 2 / sh;
    }
    const W2 = outW + (l + r) * sh, H2 = outH + (t + b) * sh;
    const rect = [l * sh / W2, t * sh / H2, outW / W2, outH / H2];
    m = mul(m, mul(S(1 / rect[2], 1 / rect[3]), T(-rect[0], -rect[1])));
    border = { rect, col: B.col };
    outW = W2; outH = H2;
  }
  return { m, outW, outH, aspect: outW / outH, hd, srcHalf: [W / 2 / hd, H / 2 / hd], Wo, Ho, cw, ch, cx, cy, Rw, Rh, z, border };
}

// output uv -> corrected coords, and back (m is projective)
export function apply(m, u, v) { const w = m[6] * u + m[7] * v + m[8]; return [(m[0] * u + m[1] * v + m[2]) / w, (m[3] * u + m[4] * v + m[5]) / w]; }
export function invert(m) {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g, det = a * A + b * B + c * C;
  return [A, -(b * i - c * h), b * f - c * e, B, a * i - c * g, -(a * f - c * d), C, -(a * h - b * g), a * e - b * d].map((x) => x / det);
}

// column-major for gl.uniformMatrix3fv
export const colMajor = (m) => new Float32Array([m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]]);

// Output size in pixels for a source of W x H at full resolution
export function outputSize(st, W, H, maxLong = Infinity) {
  const g = geometry(st, W, H);
  let w = g.outW, h = g.outH;
  const s = Math.min(1, maxLong / Math.max(w, h));
  return [Math.max(1, Math.round(w * s)), Math.max(1, Math.round(h * s))];
}
