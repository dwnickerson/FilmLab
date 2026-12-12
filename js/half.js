// Half floats (the pictures are kept as RGBA halves, as the GPU takes them)
const F1 = new Float32Array(1), U1 = new Uint32Array(F1.buffer);
export function toHalf(v) {
  F1[0] = v;
  const i = U1[0];
  const s = (i >>> 16) & 0x8000, e = ((i >>> 23) & 0xff) - 112, m = i & 0x7fffff;
  // rounded to the nearest half (cutting the low bits off made everything 0.04% darker)
  if (e <= 0) { if (e < -10) return s; const sh = 14 - e; return s | (((m | 0x800000) + (1 << (sh - 1))) >> sh); }
  if (e >= 31) return s | 0x7c00;
  const h = ((e << 10) | (m >> 13)) + ((m >> 12) & 1);   // a carry runs into the exponent, as it should
  return s | Math.min(h, 0x7c00);
}
// half -> float for every 16-bit pattern
let H2F;
export const halfToFloat = () => H2F ??= Float32Array.from({ length: 65536 }, (_, x) => {
  const s = x & 0x8000 ? -1 : 1, e = (x >> 10) & 31, m = x & 1023;
  if (e === 0) return s * m / 1024 / 16384;
  if (e === 31) return s * 65504;
  return s * Math.pow(2, e - 15) * (1 + m / 1024);
});

