// "Auto": basic adjustments from the picture's own light. Works on the preview
// (scene-linear halves), after the base exposure, as the pipeline sees it.
import { halfToFloat } from './decode.js';
import { negInv } from './renderer.js';

function samples(img, ev = 0, neg = null) {
  const h2f = halfToFloat(), d = img.half;
  const step = Math.max(1, Math.floor(Math.sqrt((img.width * img.height) / 60000)));
  const gain = Math.pow(2, (img.baseEV || 0) + ev);
  const L = [], rgb = [];
  for (let y = 0; y < img.height; y += step) for (let x = 0; x < img.width; x += step) {
    const p = (y * img.width + x) * 4;
    let r = h2f[d[p]], g = h2f[d[p + 1]], b = h2f[d[p + 2]];
    if (neg) { r = negInv(neg, r, 0); g = negInv(neg, g, 1); b = negInv(neg, b, 2); }
    r *= gain; g *= gain; b *= gain;
    L.push(0.2126 * r + 0.7152 * g + 0.0722 * b);
    rgb.push(r, g, b);
  }
  return { L: Float32Array.from(L).sort(), rgb };
}
const pct = (s, q) => s[Math.min(s.length - 1, Math.max(0, Math.floor(q * (s.length - 1))))];
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const round = (v) => Math.round(v * 100) / 100;

export function autoAdjust(img, neg = null) {
  const out = {};
  let { L } = samples(img, 0, neg);
  // exposure: meter the log-average luminance (M-Film's key of 0.11 for RAWs).
  // Bright scenes come all the way down; dark ones are lifted fully for the first
  // 0.75 stop and then only part of the way, so a night shot still reads as night.
  let sum = 0;
  for (const l of L) sum += Math.log(Math.min(l, 1) + 1e-4);
  const key = Math.exp(sum / L.length);
  let ev;
  if (img.raw) {
    const m = Math.log2(0.11 / key);
    ev = m <= 0.75 ? Math.max(m, -2) : Math.min(0.75 + (m - 0.75) * 0.3, 1.75);
  } else ev = clamp(Math.log2(0.16 / key) * 0.6, -1.5, 1.5);
  const p99 = pct(L, 0.995) * 2 ** ev;
  if (p99 > 6) ev -= Math.min(0.7, (Math.log2(p99) - 2.6) * 0.3);
  out.exposure = round(ev);
  const g = 2 ** ev;
  const p005 = pct(L, 0.005) * g, p05 = pct(L, 0.05) * g, p95 = pct(L, 0.95) * g, p995 = pct(L, 0.995) * g;
  // highlights: bring back what lies above white
  const h = Math.log2(Math.max(p995, 1e-6));
  out.highlights = round(-clamp((h - 0.3) * 0.28, 0, 0.75));
  // shadows: open up large dark areas
  let dark = 0;
  for (const l of L) if (l * g < 0.012) dark++;
  out.shadows = round(clamp((dark / L.length) * 2.2 + (p05 < 0.004 ? 0.1 : 0), 0, 0.6));
  // contrast from how many stops the middle 90% spans
  const spread = Math.log2(Math.max(p95, 1e-6) / Math.max(p05, 1e-6));
  out.contrast = round(spread < 5.5 ? clamp((5.5 - spread) * 0.08, 0, 0.35) : -clamp((spread - 8.5) * 0.06, 0, 0.25));
  // whites and blacks: use the whole range
  out.whites = round(p995 < 0.6 ? clamp(Math.log2(0.9 / p995) * 0.18, 0, 0.4) : 0);
  out.blacks = round(p005 > 0.008 ? -clamp(Math.log2(p005 / 0.004) * 0.12, 0, 0.4) : 0);
  out.vibrance = img.raw ? 0.15 : 0.05;
  // noise reduction and sharpening from the ISO (JPEGs were already done in camera)
  const iso = img.meta?.iso || 0;
  out.nrColor = img.raw ? round(clamp(0.2 + Math.log2(Math.max(iso, 100) / 100) * 0.06, 0.2, 0.5)) : 0;
  out.nrLuma = img.raw ? round(clamp(Math.log2(Math.max(iso, 100) / 400) * 0.15, 0, 0.6)) : 0;
  out.sharpen = img.raw ? 0.3 : 0;
  out.lensAuto = true;
  // blown highlights in a RAW: rebuild them (any channel at the sensor's white)
  if (img.raw && !neg) {
    const h2f = halfToFloat(), d = img.half;
    let n = 0, clipped = 0;
    for (let i = 0; i < d.length; i += 4 * 7) { n++; if (Math.max(h2f[d[i]], h2f[d[i + 1]], h2f[d[i + 2]]) >= 0.98) clipped++; }
    out.recover = clipped / n > 0.0005;
  }
  return out;
}

// grey world on the mid tones that are not strongly coloured
export function autoWhiteBalance(img, neg = null) {
  const { rgb } = samples(img, 0, neg);
  let R = 0, G = 0, B = 0, n = 0;
  for (let i = 0; i < rgb.length; i += 3) {
    const r = rgb[i], g = rgb[i + 1], b = rgb[i + 2];
    const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    if (l < 0.03 || l > 0.9 || (mx - mn) / mx > 0.6) continue;
    R += r; G += g; B += b; n++;
  }
  if (n < 50) return { temp: 0, tint: 0 };
  const temp = clamp((Math.log2(B / R) / 1.2) * 0.75, -1, 1);
  const tint = clamp((Math.log2(G / ((R + B) / 2)) / 0.4) * 0.75, -1, 1);
  return { temp: round(temp), tint: round(tint) };
}

// Even out a roll (v1.30.0). A photo is metered from its preview before any sliders: how bright it is
// (the log-average luminance, as Auto meters it) and its colour balance over the pixels that are
// neither black nor clipped. Temperature and Tint are solved exactly through the sliders' own gains
// (wbGains: red 2^(0.6 t), blue 2^(-0.6 t), green 2^(-0.4 tint)), measuring again after each
// correction because a cast moves pixels across the clipping line (3 rounds: within 1%).
const Y = [0.2126729, 0.7151522, 0.072175];
const keyOf = (rgb, g = [1, 1, 1]) => {
  let sum = 0, n = 0;
  for (let i = 0; i < rgb.length; i += 3) {
    const l = Y[0] * rgb[i] * g[0] + Y[1] * rgb[i + 1] * g[1] + Y[2] * rgb[i + 2] * g[2];
    sum += Math.log(Math.min(l, 1) + 1e-4); n++;
  }
  return Math.exp(sum / Math.max(n, 1));
};
const balanceOf = (rgb, g = [1, 1, 1]) => {
  let R = 0, G = 0, B = 0, n = 0;
  for (let i = 0; i < rgb.length; i += 3) {
    const r = rgb[i] * g[0], gg = rgb[i + 1] * g[1], b = rgb[i + 2] * g[2];
    if (Y[0] * r + Y[1] * gg + Y[2] * b <= 0.01 || Math.max(r, gg, b) >= 0.95) continue;
    R += r; G += gg; B += b; n++;
  }
  if (n < 50 || !(R > 0 && G > 0 && B > 0)) return null;
  return { t: Math.log2(B / R), g: Math.log2(G) - (Math.log2(R) + Math.log2(B)) / 2 };
};
const gainsOf = (temp, tint) => {
  const g = [2 ** (0.6 * temp), 2 ** (-0.4 * tint), 2 ** (-0.6 * temp)];
  const y = Y[0] * g[0] + Y[1] * g[1] + Y[2] * g[2];
  return g.map((v) => v / y);
};
export function meter(img, neg = null) {
  const { rgb } = samples(img, 0, neg);
  return { rgb, key: keyOf(rgb), bal: balanceOf(rgb) };
}
// the Exposure, Temperature and Tint that make a photo metered `m` come out as the reference (metered
// `ref`, with its own settings `rs`) does. The rest of the photo's edit is not touched.
export function matchTo(m, ref, rs, what = { exposure: true, wb: true }) {
  let ev = 0, t = 0, n = 0;
  const wb = what.wb && ref.bal;
  for (let k = 0; k < (wb ? 3 : 1); k++) {
    const g0 = gainsOf(t, n);
    ev = Math.log2(ref.key / keyOf(m.rgb, g0));
    if (!wb) break;
    const s = 2 ** ev, b = balanceOf(m.rgb, g0.map((v) => v * s));
    if (!b) break;
    t += (b.t - ref.bal.t) / 1.2; n += (b.g - ref.bal.g) / 0.4;
  }
  const out = {};
  if (what.exposure) out.exposure = round(clamp((rs.exposure || 0) + ev, -4, 4));
  if (wb) { out.temp = round(clamp((rs.temp || 0) + t, -1, 1)); out.tint = round(clamp((rs.tint || 0) + n, -1, 1)); }
  return out;
}
