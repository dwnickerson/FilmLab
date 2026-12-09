// Crop, rotation and straightening as one affine map from output uv to the
// corrected image (centred, source orientation, half-diagonal = 1).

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
  let ratio = ASPECTS[st.aspect] ?? null;
  if (ratio === null) ratio = Wo / Ho;
  else if (Wo < Ho && ratio > 1) ratio = 1 / ratio;           // presets follow the picture's orientation
  let cw, ch;
  if (Wo / Ho > ratio) { ch = Ho; cw = Ho * ratio; } else { cw = Wo; ch = Wo / ratio; }
  // crop centre: the slack on each side, -1..1 (st.cropX/Y)
  const cx = (st.cropX || 0) * (Wo - cw) / 2, cy = (st.cropY || 0) * (Ho - ch) / 2;
  const th = (st.straighten || 0) * Math.PI / 180;
  // zoom so the straightened window stays inside the frame
  let z = 1;
  for (const [dx, dy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    const x = dx * cw / 2, y = dy * ch / 2;
    const rx = x * Math.cos(th) - y * Math.sin(th), ry = x * Math.sin(th) + y * Math.cos(th);
    z = Math.max(z, rx > 0 ? rx / (Wo / 2 - cx) : -rx / (Wo / 2 + cx), ry > 0 ? ry / (Ho / 2 - cy) : -ry / (Ho / 2 + cy));
  }
  // oriented -> source: undo k quarter turns clockwise, then the flip
  let un = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const ccw = [0, 1, 0, -1, 0, 0, 0, 0, 1];                   // (x,y) -> (y,-x)
  for (let i = 0; i < k; i++) un = mul(ccw, un);
  if (st.flip) un = mul(S(-1, 1), un);
  let m = S(1 / hd, 1 / hd);
  m = mul(m, un);
  m = mul(m, T(cx, cy));
  m = mul(m, R(th));
  m = mul(m, S(cw / z, ch / z));
  m = mul(m, T(-0.5, -0.5));
  return { m, outW: cw / z, outH: ch / z, aspect: cw / ch, hd, srcHalf: [W / 2 / hd, H / 2 / hd], Wo, Ho, cw, ch, z };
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
