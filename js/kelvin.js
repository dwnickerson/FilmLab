// White balance in kelvin for RAWs. Filmlab's white balance is two gains on the developed
// picture (temp: red against blue, tint: green against both, see wbGains). For a RAW,
// LibRaw gives the camera's as-shot multipliers (cam_mul), its XYZ->camera matrix
// (cam_xyz, Adobe's) and camera->sRGB (rgb_cam). From those: what colour a light of
// T kelvin comes out as in the developed picture, and so which temp/tint make it neutral.
// The light's colour: the Planckian (black-body) locus, Kim et al. (2002) cubic fit, 1667-25000 K
// (checked against exact black-body integration in colour-science: within 0.0003 u'v').

export function planckXY(T) {
  T = Math.min(25000, Math.max(1667, T));
  const t = 1e3 / T, t2 = t * t, t3 = t2 * t;
  const x = T <= 4000 ? -0.2661239 * t3 - 0.2343589 * t2 + 0.8776956 * t + 0.17991 : -3.0258469 * t3 + 2.1070379 * t2 + 0.2226347 * t + 0.24039;
  const x2 = x * x, x3 = x2 * x;
  const y = T <= 2222 ? -1.1063814 * x3 - 1.3481102 * x2 + 2.18555832 * x - 0.20219683
    : T <= 4000 ? -0.9549476 * x3 - 1.37418593 * x2 + 2.09137015 * x - 0.16748867
      : 3.081758 * x3 - 5.8733867 * x2 + 3.75112997 * x - 0.37001483;
  return [x, y];
}

// LibRaw metadata -> what we need, or null when the camera's colour data is missing
export function wbData(m) {
  const c = m?.color_data;
  if (!c) return null;
  const mul = (c.cam_mul?.[0] > 0 ? c.cam_mul : c.pre_mul)?.slice(0, 3);
  const xyz = c.cam_xyz?.slice(0, 3).map((r) => r.slice(0, 3));
  const rgb = c.rgb_cam?.slice(0, 3).map((r) => r.slice(0, 3));
  const ok = (a) => a && a.flat().every(Number.isFinite) && a.flat().some((v) => v !== 0);
  if (!ok(mul) || !ok(xyz) || !ok(rgb) || mul.some((v) => v <= 0)) return null;
  return { mul: mul.map((v) => v / mul[1]), xyz, rgb };
}

const mv = (M, v) => M.map((r) => r[0] * v[0] + r[1] * v[1] + r[2] * v[2]);

// temp and tint (Filmlab's sliders) that make a T-kelvin light neutral
export function slidersFor(wb, T) {
  const [x, y] = planckXY(T);
  const cam = mv(wb.xyz, [x / y, 1, (1 - x - y) / y]);
  const s = mv(wb.rgb, cam.map((v, i) => v * wb.mul[i]));       // that light's grey, developed as shot
  if (s.some((v) => v <= 0)) return null;
  return { temp: Math.log2(s[2] / s[0]) / 1.2, tint: -Math.log2(Math.sqrt(s[0] * s[2]) / s[1]) / 0.4 };
}

// the kelvin a temp slider value stands for (tint aside): bisection on log T
export function kelvinOf(wb, temp) {
  let lo = Math.log(1700), hi = Math.log(25000);
  // past where the maths gives a channel <= 0: as far as it goes that way
  const t = (L) => slidersFor(wb, Math.exp(L))?.temp ?? (L < 8.5 ? -Infinity : Infinity);
  if (temp <= t(lo)) return 1700;
  if (temp >= t(hi)) return 25000;
  for (let k = 0; k < 40; k++) { const mid = (lo + hi) / 2; if (t(mid) < temp) lo = mid; else hi = mid; }
  return Math.exp((lo + hi) / 2);
}

// the sliders for T kelvin, keeping how far the tint now is off the light's own (green/magenta)
export function setKelvin(wb, T, temp, tint) {
  const now = slidersFor(wb, kelvinOf(wb, temp)), to = slidersFor(wb, T);
  if (!now || !to) return null;
  const clamp = (v) => Math.max(-2.5, Math.min(2.5, v));
  return { temp: clamp(to.temp), tint: clamp(to.tint + (tint - now.tint)) };
}
