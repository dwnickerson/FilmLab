// Half floats (the pictures are kept as RGBA halves, as the GPU takes them)
const F1 = new Float32Array(1), U1 = new Uint32Array(F1.buffer);
export function toHalf(v) {
  F1[0] = v;
  const i = U1[0];
  const s = (i >>> 16) & 0x8000, e = ((i >>> 23) & 0xff) - 112, m = i & 0x7fffff;
  if (e <= 0) return s | ((m | 0x800000) >> (1 - e + 13));
  if (e >= 31) return s | 0x7c00;
  return s | (e << 10) | (m >> 13);
}
// half -> float for every 16-bit pattern
let H2F;
export const halfToFloat = () => H2F ??= Float32Array.from({ length: 65536 }, (_, x) => {
  const s = x & 0x8000 ? -1 : 1, e = (x >> 10) & 31, m = x & 1023;
  if (e === 0) return s * m / 1024 / 16384;
  if (e === 31) return s * 65504;
  return s * Math.pow(2, e - 15) * (1 + m / 1024);
});

