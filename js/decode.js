// Opening pictures: RAW through LibRaw (WebAssembly, in a worker), everything
// else through the browser. Out comes scene-linear sRGB/Rec.709 light as
// RGBA half floats, 1.0 = the camera's white.
import LibRaw from '../vendor/libraw/index.js';
import { inspectTiff, exposureBias, fujiSim, dngLensOpcodes, gainTableMap, profileToneCurve } from './tiff.js';
import { toHalf, halfToFloat } from './half.js';
import { wbData } from './kelvin.js';
import { using } from './idle.js';
export { toHalf, halfToFloat };

export const RAW_EXT = new Set(['cr2', 'cr3', 'crw', 'nef', 'nrw', 'arw', 'srf', 'sr2', 'raf', 'dng', 'orf', 'rw2', 'pef', 'srw',
  'x3f', '3fr', 'fff', 'iiq', 'mos', 'mrw', 'erf', 'kdc', 'dcr', 'raw', 'rwl', 'gpr']);
export const isRaw = (file) => RAW_EXT.has(file.name.split('.').pop().toLowerCase());
// Both cases: some file pickers (e.g. Flatpak/portal ones on Linux) match the pattern
// case-sensitively, which hid camera files named like R0000737.DNG
export const ACCEPT = [...RAW_EXT, 'tif', 'tiff', 'heic', 'heif', 'hif'].flatMap((e) => ['.' + e, '.' + e.toUpperCase()]).join(',') + ',image/*';

// float -> half, for the 65536 16-bit levels and the 256 8-bit sRGB levels
let HALF16, HALF8;
const half16 = () => HALF16 ??= Uint16Array.from({ length: 65536 }, (_, i) => toHalf(i / 65535));
// 16-bit sRGB-encoded levels (16-bit TIFFs) -> linear
let HALF16S;
const half16srgb = () => HALF16S ??= Uint16Array.from({ length: 65536 }, (_, i) => {
  const c = i / 65535;
  return toHalf(c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
});
const half8 = () => HALF8 ??= Uint16Array.from({ length: 256 }, (_, i) => {
  const c = i / 255;
  return toHalf(c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
});
const ONE = toHalf(1);

// Area-average downscale of interleaved RGB(A) to at most maxLong, into RGBA halves.
// Streams row by row (any scale, not only whole numbers) so a big RAW needs no big float copy.
function pack(data, w, h, channels, maxLong, table) {
  const s = Math.max(1, Math.max(w, h) / maxLong);
  const ow = Math.max(1, Math.round(w / s)), oh = Math.max(1, Math.round(h / s));
  const out = new Uint16Array(ow * oh * 4);
  if (ow === w && oh === h) {
    for (let p = 0, q = 0; p < ow * oh; p++, q += channels) {
      out[p * 4] = table[data[q]]; out[p * 4 + 1] = table[data[q + 1]]; out[p * 4 + 2] = table[data[q + 2]]; out[p * 4 + 3] = ONE;
    }
    return { width: ow, height: oh, half: out };
  }
  const h2f = halfToFloat();
  const lin = Float32Array.from(table, (x) => h2f[x]);
  const sx = w / ow, sy = h / oh;
  // horizontal taps: for each output column, the input columns and their weights
  const taps = [];
  for (let x = 0; x < ow; x++) {
    const a = x * sx, b = a + sx, list = [];
    for (let i = Math.floor(a); i < Math.min(w, Math.ceil(b)); i++) list.push(i, Math.min(b, i + 1) - Math.max(a, i));
    taps.push(list);
  }
  const row = new Float32Array(ow * 3), acc = new Float32Array(ow * 3);
  for (let y = 0; y < oh; y++) {
    acc.fill(0);
    const a = y * sy, b = a + sy;
    for (let iy = Math.floor(a); iy < Math.min(h, Math.ceil(b)); iy++) {
      const wy = Math.min(b, iy + 1) - Math.max(a, iy);
      const base = iy * w * channels;
      for (let x = 0; x < ow; x++) {
        const t = taps[x];
        let r = 0, g = 0, bl = 0;
        for (let k = 0; k < t.length; k += 2) {
          const q = base + t[k] * channels, wx = t[k + 1];
          r += lin[data[q]] * wx; g += lin[data[q + 1]] * wx; bl += lin[data[q + 2]] * wx;
        }
        row[x * 3] = r; row[x * 3 + 1] = g; row[x * 3 + 2] = bl;
      }
      for (let i = 0; i < row.length; i++) acc[i] += row[i] * wy;
    }
    const n = sx * sy;
    for (let x = 0; x < ow; x++) {
      const p = (y * ow + x) * 4;
      out[p] = toHalf(acc[x * 3] / n); out[p + 1] = toHalf(acc[x * 3 + 1] / n); out[p + 2] = toHalf(acc[x * 3 + 2] / n); out[p + 3] = ONE;
    }
  }
  return { width: ow, height: oh, half: out };
}

// Every RAW starts from the same exposure, as darktable's scene-referred default does
// (+0.7 EV into its sigmoid; our photo curve puts mid grey ~0.2 EV brighter than
// sigmoid, so +0.5 here looks the same), with the camera's exposure compensation
// undone. No metering: a night shot opens dark, a bright one bright. Auto meters.
export const BASE_EV = 0.5;

const RAW_SETTINGS = {
  // gamm must have all 6 entries or LibRaw-Wasm ignores it (and gamma-encodes the output)
  outputBps: 16, gamm: [1, 1, 0, 0, 0, 0], noAutoBright: 1, useCameraWb: true, outputColor: 1, highlight: 0, userFlip: -1,
};

function metaOf(m) {
  const lens = m?.lens;
  return {
    make: m?.camera_make || '', model: m?.camera_model || '',
    lens: (lens?.Lens || lens?.makernotes?.Lens || '').trim(), lensMake: lens?.LensMake || '',
    focal: m?.focal_len || 0, aperture: m?.aperture || 0, iso: m?.iso_speed || 0, shutter: m?.shutter || 0,
    focal35: lens?.FocalLengthIn35mmFormat || lens?.makernotes?.FocalLengthIn35mmFormat || 0,
    time: m?.timestamp instanceof Date && !isNaN(m.timestamp) ? m.timestamp.toISOString() : null,
    wb: wbData(m),       // for white balance in kelvin (kelvin.js)
  };
}

// RAW: preview (half size, quick) or full (demosaiced at full resolution)
async function libraw(file, bytes, { full, maxLong, recover }) {
  const lr = new LibRaw();
  try {
    // highlight 5: rebuild blown highlights from the channels that still hold detail (slower)
    await lr.open(bytes, { ...RAW_SETTINGS, halfSize: !full, userQual: full ? 3 : 0, highlight: recover ? 5 : 0 });
    const meta = await lr.metadata(true);
    const img = await lr.imageData();
    if (!img?.data || !img.width) throw new Error('LibRaw could not decode the picture data');
    lr.dispose();     // LibRaw's own memory (its worker) goes before the picture is packed, not after
    const scale = full ? 1 : 2;
    const packed = pack(img.data, img.width, img.height, img.colors, maxLong, half16());
    const out = { ...packed, raw: true, fullW: img.width * scale, fullH: img.height * scale, meta: metaOf(meta), flip: meta?.flip || 0 };
    return out;
  } finally {
    lr.dispose();
  }
}

// RAW: preview (half size, quick) or full (demosaiced at full resolution).
// When LibRaw can't decode a file (e.g. a JPEG XL compressed DNG, which LibRaw 0.22
// has no decoder for), fall back to the browser's own RAW support (Safari reads DNG),
// then to the full-size JPEG the camera embeds in the file. Those are 8-bit and
// already developed, so the result says so (fallback).
export async function decodeRaw(file, { full = false, maxLong = 2048, recover = false, toneMap = false } = {}) {
  let buf = await file.arrayBuffer();
  const bias = exposureBias(buf), sim = fujiSim(buf);
  let why;
  // a linear DNG with JPEG XL tiles (iPhone ProRAW saved as JPEG XL): developed here, LibRaw can't read it
  const pre = (() => { try { return inspectTiff(buf); } catch { return null; } })();
  // DNG BaselineExposure: how far the camera maker says the picture should be brightened for its default
  // look (Lightroom applies it; LibRaw doesn't). iPhone ProRAW: about +1.6 EV.
  const baseline = pre?.dng ? +(pre.raw?.[50730] ?? pre.ifd0?.[50730]) || 0 : 0;
  const dngLens = pre?.dng ? dngLensOpcodes(pre) : null;   // the file's own lens correction (iPhone ProRAW…), v1.27.1
  if (pre?.compression === 52546 && pre.raw?.[262] === 34892) {
    try {
      const img = await decodeLinearJxl(buf, pre, { maxLong, toneMap, baseline });
      if (dngLens) img.meta.dngLens = dngLens;
      img.meta.linearDng = true;
      img.recover = false;
      // Apple's look has the exposure in it already (BaselineExposure, before the curve): nothing added on top
      img.baseEV = img.toneMap ? 0 : BASE_EV - bias + baseline;
      return img;
    } catch (e) {
      why = e.message;
      buf = await file.arrayBuffer();
    }
  }
  try {
    // the file's bytes are handed to LibRaw's worker, not copied; read again if it fails
    const img = await libraw(file, new Uint8Array(buf), { full, maxLong, recover });
    img.recover = recover;
    img.baseEV = BASE_EV - bias + baseline;
    if (dngLens) img.meta.dngLens = dngLens;
    if (pre?.raw?.[262] === 34892) img.meta.linearDng = true;   // already demosaiced (and, from a phone, lens-corrected) in the camera
    if (sim) img.meta.sim = sim;          // the film simulation set in the camera (Fujifilm): its look is marked
    return img;
  } catch (e) {
    why = e.message;
  }
  if (!buf.byteLength) buf = await file.arrayBuffer();
  const info = (() => { try { return inspectTiff(buf); } catch { return null; } })();
  const cause = info?.compression === 52546
    ? 'it is compressed with JPEG XL, which the RAW decoder (LibRaw) cannot read yet'
    : `the RAW decoder could not read it (${why}${info?.compressionName ? `; raw data: ${info.compressionName}` : ''})`;
  const meta = { make: info?.make || '', model: info?.model || '' };
  // 1. the browser itself (Safari/macOS/iOS decode DNG and many RAWs through the system)
  try {
    const img = await decodeBitmap(file, { maxLong });
    if (img.width > 64) return { ...img, meta, fallback: `Opened with your browser's own RAW support, because ${cause}. Edits work, with less highlight headroom than a true RAW.` };
  } catch { /* not supported here */ }
  // 2. the camera's embedded full-size JPEG
  if (info?.preview) {
    const blob = new Blob([buf.slice(info.preview.offset, info.preview.offset + info.preview.length)], { type: 'image/jpeg' });
    try {
      const img = await decodeBitmap(blob, { maxLong });
      return { ...img, meta, fallback: `Editing the camera's embedded preview (${img.fullW} × ${img.fullH}, JPEG), because ${cause}.` };
    } catch { /* fall through */ }
  }
  throw new Error(cause.charAt(0).toUpperCase() + cause.slice(1) + ', and the file has no usable preview.');
}

export async function decodeBitmap(file, { maxLong = 2048 } = {}) {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const f = Math.min(1, maxLong / Math.max(bmp.width, bmp.height));
  const w = Math.max(1, Math.round(bmp.width * f)), h = Math.max(1, Math.round(bmp.height * f));
  const c = new OffscreenCanvas(w, h);
  const ctx = c.getContext('2d', { colorSpace: 'srgb' });
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bmp, 0, 0, w, h);
  const data = ctx.getImageData(0, 0, w, h).data;
  const fullW = bmp.width, fullH = bmp.height;
  bmp.close();
  return { ...pack(data, w, h, 4, maxLong, half8()), raw: false, fullW, fullH, meta: {}, baseEV: 0 };
}

export const isTiff = (file) => /\.tiff?$/i.test(file.name) || file.type === 'image/tiff';

// TIFF: browsers other than Safari can't decode it, so UTIF.js (MIT, with pako for
// Deflate) does. 16-bit RGB/grey keeps all its levels; anything else goes through
// UTIF's 8-bit RGBA conversion. Read as sRGB (an embedded ICC profile is not applied).
let utif = null;
function loadUtif() {
  const add = (src) => new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = new URL(src, import.meta.url).href; s.onload = res; s.onerror = () => rej(new Error('could not load the TIFF reader'));
    document.head.append(s);
  });
  return (utif ??= add('../vendor/utif/pako_inflate.min.js').then(() => add('../vendor/utif/UTIF.js')).then(() => self.UTIF));
}
export async function decodeTiff(file, { maxLong = 2048 } = {}) {
  const U = await loadUtif();
  const buf = await file.arrayBuffer();
  const ifds = U.decode(buf).filter((d) => d.t256 && d.t257);
  if (!ifds.length) throw new Error('no picture found in this TIFF');
  const ifd = ifds.reduce((a, b) => (b.t256[0] * b.t257[0] > a.t256[0] * a.t257[0] ? b : a));   // the full-size page
  U.decodeImage(buf, ifd);
  const w = ifd.width, h = ifd.height;
  const bps = ifd.t258?.[0] || 8, spp = ifd.t277?.[0] || 1, photo = ifd.t262?.[0];
  let icc = null;
  try { icc = photo === 2 ? parseIcc(ifd.t34675) : null; } catch { icc = null; }
  let packed;
  if (bps === 16 && (photo === 2 || photo === 1) && ifd.data.length >= w * h * spp * 2) {
    const src = new Uint16Array(ifd.data.buffer.slice(ifd.data.byteOffset, ifd.data.byteOffset + w * h * spp * 2));
    let data = src, ch = spp;
    if (spp < 3) {                              // grey (+ alpha) -> RGB
      data = new Uint16Array(w * h * 3);
      for (let i = 0, q = 0; i < w * h; i++, q += spp) { let v = src[q]; if (photo === 0) v = 65535 - v; data[i * 3] = data[i * 3 + 1] = data[i * 3 + 2] = v; }
      ch = 3;
    }
    packed = pack(data, w, h, ch, maxLong, icc ? iccTable(icc.trc, 65536) : half16srgb());
  } else {
    packed = pack(U.toRGBA8(ifd), w, h, 4, maxLong, icc && bps === 8 ? iccTable(icc.trc, 256) : half8());
  }
  if (icc?.M) applyMatrix(packed.half, icc.M);
  const str = (t) => (Array.isArray(t) ? t[0] : t) || '';
  return { ...packed, raw: false, fullW: w, fullH: h, meta: { make: str(ifd.t271), model: str(ifd.t272) }, baseEV: 0 };
}

// ICC profiles of the matrix + curve kind (sRGB, Adobe RGB, ProPhoto, Display P3…):
// a table for the curve (shared by the three channels: rTRC) and the matrix to linear sRGB.
function parseIcc(bytes) {
  if (!bytes || bytes.length < 132) return null;
  const b = bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes);
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const tags = {};
  const n = v.getUint32(128);
  for (let i = 0; i < n && 132 + i * 12 + 12 <= b.length; i++) {
    const o = 132 + i * 12;
    tags[String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3])] = [v.getUint32(o + 4), v.getUint32(o + 8)];
  }
  if (!tags.rXYZ || !tags.gXYZ || !tags.bXYZ || !tags.rTRC) return null;
  const s15 = (o) => v.getInt32(o) / 65536;
  const xyz = (t) => [s15(tags[t][0] + 8), s15(tags[t][0] + 12), s15(tags[t][0] + 16)];
  const [r, g, bl] = [xyz('rXYZ'), xyz('gXYZ'), xyz('bXYZ')];
  // XYZ (D50) -> linear sRGB, Bradford-adapted
  const S = [3.1338561, -1.6168667, -0.4906146, -0.9787684, 1.9161415, 0.0334540, 0.0719453, -0.2289914, 1.4052427];
  const P = [r[0], g[0], bl[0], r[1], g[1], bl[1], r[2], g[2], bl[2]];
  const M = Array.from({ length: 9 }, (_, k) => { const i = Math.floor(k / 3), j = k % 3; return S[i * 3] * P[j] + S[i * 3 + 1] * P[3 + j] + S[i * 3 + 2] * P[6 + j]; });
  // the curve
  const o = tags.rTRC[0], type = String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);
  let trc;
  if (type === 'curv') {
    const cnt = v.getUint32(o + 8);
    if (cnt === 0) trc = (x) => x;
    else if (cnt === 1) { const gm = v.getUint16(o + 12) / 256; trc = (x) => Math.pow(x, gm); }
    else {
      const t = Array.from({ length: cnt }, (_, k) => v.getUint16(o + 12 + k * 2) / 65535);
      trc = (x) => { const f = x * (cnt - 1), k = Math.min(cnt - 2, Math.floor(f)); return t[k] + (t[k + 1] - t[k]) * (f - k); };
    }
  } else if (type === 'para') {
    const fn = v.getUint16(o + 8), p = Array.from({ length: 7 }, (_, k) => (o + 12 + k * 4 + 4 <= b.length ? s15(o + 12 + k * 4) : 0));
    const [G, a, bb, c, d, e, f] = p;
    trc = fn === 0 ? (x) => Math.pow(x, G)
      : fn === 1 ? (x) => (x >= -bb / a ? Math.pow(a * x + bb, G) : 0)
      : fn === 2 ? (x) => (x >= -bb / a ? Math.pow(a * x + bb, G) + c : c)
      : fn === 3 ? (x) => (x >= d ? Math.pow(a * x + bb, G) : c * x)
      : (x) => (x >= d ? Math.pow(a * x + bb, G) + e : c * x + f);
  } else return null;
  const identity = M.every((m, k) => Math.abs(m - (k % 4 === 0 ? 1 : 0)) < 0.02);
  return { trc, M: identity ? null : M };
}
const iccTable = (trc, size) => Uint16Array.from({ length: size }, (_, i) => toHalf(Math.max(0, trc(i / (size - 1)))));
function applyMatrix(half, M) {
  const h2f = halfToFloat();
  for (let p = 0; p < half.length; p += 4) {
    const r = h2f[half[p]], g = h2f[half[p + 1]], b = h2f[half[p + 2]];
    half[p] = toHalf(Math.max(0, M[0] * r + M[1] * g + M[2] * b));
    half[p + 1] = toHalf(Math.max(0, M[3] * r + M[4] * g + M[5] * b));
    half[p + 2] = toHalf(Math.max(0, M[6] * r + M[7] * g + M[8] * b));
  }
}

// A linear DNG (demosaiced: PhotometricInterpretation LinearRaw) whose tiles are JPEG XL. The tiles are
// decoded in js/dngworker.js (jxl-oxide); the colour is set up here as dcraw/LibRaw set it up for a DNG, so
// the picture comes out as LibRaw would give the same file uncompressed: black level off, the as-shot white
// balance (1 / AsShotNeutral, the smallest multiplier 1), the camera matrix for D65 (ColorMatrix with
// CameraCalibration and AnalogBalance) to linear sRGB, rows normalised so a neutral stays neutral.
const XYZ_RGB = [[0.412453, 0.357580, 0.180423], [0.212671, 0.715160, 0.072169], [0.019334, 0.119193, 0.950227]];
function inv3(m) {
  const [a, b, c, d, e, f, g, h, i] = m.flat(), A = e * i - f * h, B = f * g - d * i, C = d * h - e * g, det = a * A + b * B + c * C;
  if (!det) throw new Error('the DNG colour matrix cannot be inverted');
  return [[A / det, (c * h - b * i) / det, (b * f - c * e) / det], [B / det, (a * i - c * g) / det, (c * d - a * f) / det], [C / det, (b * g - a * h) / det, (a * e - b * d) / det]];
}
function linearDngColour(t) {
  const m3 = (a) => (Array.isArray(a) && a.length >= 9 ? [a.slice(0, 3), a.slice(3, 6), a.slice(6, 9)] : null);
  // the matrix for D65 (CalibrationIlluminant 21), else the second, else the first
  const k = t[50779] === 21 && t[50722] ? 2 : t[50778] === 21 && t[50721] ? 1 : t[50722] ? 2 : 1;
  const cm = m3(t[k === 2 ? 50722 : 50721]);
  if (!cm) throw new Error('the DNG has no colour matrix');
  const cc = m3(t[k === 2 ? 50724 : 50723]) || [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  const ab = Array.isArray(t[50727]) ? t[50727] : [1, 1, 1];
  const ccab = cc.map((r, i) => r.map((v) => v * ab[i]));
  const camXyz = [0, 1, 2].map((c) => [0, 1, 2].map((i) => ccab[c][0] * cm[0][i] + ccab[c][1] * cm[1][i] + ccab[c][2] * cm[2][i]));
  const camRgb = camXyz.map((r) => [0, 1, 2].map((j) => r[0] * XYZ_RGB[0][j] + r[1] * XYZ_RGB[1][j] + r[2] * XYZ_RGB[2][j]));
  const norm = camRgb.map((r) => { const n = r[0] + r[1] + r[2]; return r.map((v) => v / n); });
  const rgbCam = inv3(norm);
  const asn = Array.isArray(t[50728]) && t[50728].every((v) => v > 0) ? t[50728] : [1, 1, 1];
  const mul = asn.map((v) => 1 / v);
  return { camXyz, rgbCam, mul };
}
// Several workers share a file's tiles (each tile is its own JPEG XL picture): about 4x faster on a phone.
// Kept while photos are being opened, let go after a minute unused.
let dngWs = [];
const DNG_WORKERS = Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 1));
function linearJxlTiles(jobs) {
  return using('dngjxl', () => { for (const w of dngWs) w.terminate(); dngWs = []; }, () => Promise.all(jobs.map((job, k) => new Promise((ok, fail) => {
    const w = dngWs[k] ??= new Worker(new URL('./dngworker.js', import.meta.url), { type: 'module' });
    w.onmessage = ({ data }) => (data.error ? fail(new Error(data.error)) : ok(data.tiles));
    w.onerror = (e) => { dngWs[k] = undefined; w.terminate(); fail(new Error(e.message || 'the JPEG XL decoder could not start')); };
    w.postMessage(job, job.tiles.map((t) => t.bytes.buffer));
  }))).then((parts) => parts.flat()));
}
// where a pixel goes for each EXIF orientation, and the upright size
const placeOf = (o, W, H) => ({
  1: [W, H, (x, y) => y * W + x], 2: [W, H, (x, y) => y * W + (W - 1 - x)], 3: [W, H, (x, y) => (H - 1 - y) * W + (W - 1 - x)],
  4: [W, H, (x, y) => (H - 1 - y) * W + x], 5: [H, W, (x, y) => x * H + y], 6: [H, W, (x, y) => x * H + (H - 1 - y)],
  7: [H, W, (x, y) => (W - 1 - x) * H + (H - 1 - y)], 8: [H, W, (x, y) => (W - 1 - x) * H + y],
}[o] || [W, H, (x, y) => y * W + x]);
// v1.28.0: Apple's look for a ProRAW (the Light tab's "Apple's tone map" box), the DNG SDK's order as MOD-ISP (MIT) ports it
// (src/modisp/pipelines/standard.py): linear ProPhoto → ProfileGainTableMap → exposure (BaselineExposure) → ProfileToneCurve.
// The map (gainTableMap in tiff.js; profile_gain_table_map.py): for each pixel, its place in the picture as stored (pixel centres,
// in shares of the width and height) picks a point of the grid, and its weight (the five input weights · r, g, b, min, max of its
// linear ProPhoto RGB, times 2^BaselineExposure, clipped to 0..1) picks a gain along that point's N; trilinear between the
// neighbours; the gain multiplies all three channels. Then 2^BaselineExposure, clipped to 0..1 (no SupportOverrange), and the
// curve by the SDK's RGBTone (tone_map.py): the largest and smallest channel through the curve, the middle one kept in the same
// place between them, so hues hold. Back to linear sRGB; the Exposure slider and the rest work on the result.
const SRGB_PROPHOTO = [0.5293, 0.3300, 0.1407, 0.0983, 0.8734, 0.0283, 0.0169, 0.1177, 0.8654];   // linear, D65 → D50 (Bradford)
const PROPHOTO_SRGB = (() => {
  const [a, b, c, d, e, f, g, h, i] = SRGB_PROPHOTO, A = e * i - f * h, B = f * g - d * i, C = d * h - e * g, det = a * A + b * B + c * C;
  return [A, c * h - b * i, b * f - c * e, B, a * i - c * g, c * d - a * f, C, b * g - a * h, a * e - b * d].map((x) => x / det);
})();
function curveAt(c, v) {                 // the curve's points joined by straight lines (257 of them in a ProRAW)
  const x = c.x, y = c.y, n = x.length;
  if (v <= x[0]) return y[0];
  if (v >= x[n - 1]) return y[n - 1];
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (x[m] <= v) lo = m; else hi = m; }
  return y[lo] + (y[hi] - y[lo]) * (v - x[lo]) / (x[hi] - x[lo]);
}
// one pixel, linear sRGB 0..1 in, linear sRGB 0..1 out (into o)
function appleLook(m, curve, X, Y, W, H, r, g, b, ew, o) {
  const M = SRGB_PROPHOTO;
  let pr = M[0] * r + M[1] * g + M[2] * b, pg = M[3] * r + M[4] * g + M[5] * b, pb = M[6] * r + M[7] * g + M[8] * b;
  const f = gainAt(m, X, Y, W, H, pr, pg, pb, ew) * ew;
  pr = Math.min(1, Math.max(0, pr * f)); pg = Math.min(1, Math.max(0, pg * f)); pb = Math.min(1, Math.max(0, pb * f));
  if (curve) {
    const hi = Math.max(pr, pg, pb), lo = Math.min(pr, pg, pb), th = curveAt(curve, hi), tl = curveAt(curve, lo);
    const k = hi > lo ? (th - tl) / (hi - lo) : 0, mid = (v) => (v === hi ? th : v === lo ? tl : tl + (v - lo) * k);
    pr = mid(pr); pg = mid(pg); pb = mid(pb);
  }
  const I = PROPHOTO_SRGB;
  o[0] = I[0] * pr + I[1] * pg + I[2] * pb; o[1] = I[3] * pr + I[4] * pg + I[5] * pb; o[2] = I[6] * pr + I[7] * pg + I[8] * pb;
}
function gainAt(m, X, Y, W, H, pr, pg, pb, ew) {   // linear ProPhoto in
  const w = m.weights;
  let t = (w[0] * pr + w[1] * pg + w[2] * pb + w[3] * Math.min(pr, pg, pb) + w[4] * Math.max(pr, pg, pb)) * ew;
  t = Math.min(1, Math.max(0, t)) * m.pn;
  const xm = Math.min(m.ph - 1, Math.max(0, ((X + 0.5) / W - m.oh) / m.sh)), ym = Math.min(m.pv - 1, Math.max(0, ((Y + 0.5) / H - m.ov) / m.sv));
  const x0 = Math.floor(xm), y0 = Math.floor(ym), x1 = Math.min(x0 + 1, m.ph - 1), y1 = Math.min(y0 + 1, m.pv - 1);
  const n0 = Math.max(0, Math.min(Math.floor(t), m.pn - 1)), n1 = Math.min(n0 + 1, m.pn - 1);
  const xf = xm - x0, yf = ym - y0, nf = t - n0, G = m.gains, N = m.pn, P = m.ph * N;
  const at = (y, x, n) => G[y * P + x * N + n];
  const lerpN = (y, x) => at(y, x, n0) + (at(y, x, n1) - at(y, x, n0)) * nf;
  const top = lerpN(y0, x0) + (lerpN(y0, x1) - lerpN(y0, x0)) * xf, bot = lerpN(y1, x0) + (lerpN(y1, x1) - lerpN(y1, x0)) * xf;
  return top + (bot - top) * yf;
}
async function decodeLinearJxl(buf, info, { maxLong, toneMap = false, baseline = 0 }) {
  const t = info.raw, W = t[256], H = t[257], spp = t[277] || 1;
  if (!W || !H || (spp !== 3 && spp !== 1)) throw new Error('an unusual linear DNG');
  const list = (x) => [].concat(x ?? []);
  let tiles;
  if (t[322] && t[324]) {                     // tiles, across then down
    const tw = t[322], th = t[323], across = Math.ceil(W / tw), offs = list(t[324]), lens = list(t[325]);
    tiles = offs.map((off, i) => ({ x: (i % across) * tw, y: Math.floor(i / across) * th, off, len: lens[i] }));
  } else {                                     // strips
    const rows = t[278] || H, offs = list(t[273]), lens = list(t[279]);
    tiles = offs.map((off, i) => ({ x: 0, y: i * rows, off, len: lens[i] }));
  }
  if (tiles.some((x) => !x.len || x.off + x.len > buf.byteLength)) throw new Error('the DNG is cut short');
  const per = (x, d) => { const a = list(x); return [0, 1, 2].map((c) => a[Math.min(c, a.length - 1)] ?? d); };
  const black = per(t[50714], 0), white = per(t[50717], 65535);
  const lin = Array.isArray(t[50712]) ? Uint16Array.from(t[50712]) : null;
  // colour tags (matrices, AsShotNeutral…) live in IFD0 by the DNG spec; the raw image's own come first
  const { camXyz, rgbCam, mul } = linearDngColour({ ...info.ifd0, ...t });
  const dmin = Math.min(...mul);
  // LibRaw-Wasm takes the black level off but scales by the white level itself (checked against it with the
  // same DNG uncompressed: a uniform WhiteLevel / (WhiteLevel - BlackLevel) apart otherwise), so the same here
  const scale = mul.map((m, c) => (m / dmin) * 65535 / Math.max(1, white[c]));
  const orient = info.ifd0?.[274] || t[274] || 1;
  const n = Math.min(DNG_WORKERS, tiles.length), common = { W, H, spp, black, scale, lin, rgbCam: rgbCam.flat() };
  const jobs = Array.from({ length: n }, (_, k) => ({ ...common, tiles: tiles.filter((_, i) => i % n === k).map((x) => ({ x: x.x, y: x.y, bytes: new Uint8Array(buf.slice(x.off, x.off + x.len)) })) }));
  const done = await linearJxlTiles(jobs);
  const [ow, oh, at] = placeOf(orient, W, H), data = new Uint16Array(ow * oh * 3);
  const gmap = gainTableMap(info), curve = profileToneCurve(info), tm = !!(toneMap && gmap), ew = 2 ** baseline, k = 1 / 65535, o = [0, 0, 0];
  const q = (v) => (v <= 0 ? 0 : v >= 1 ? 65535 : v * 65535 + 0.5);
  for (const t of done) {
    for (let y = 0; y < t.h; y++) for (let x = 0; x < t.w; x++) {
      const s = (y * t.w + x) * 3, d = at(t.x + x, t.y + y) * 3;
      if (tm) {
        appleLook(gmap, curve, t.x + x, t.y + y, W, H, t.data[s] * k, t.data[s + 1] * k, t.data[s + 2] * k, ew, o);
        data[d] = q(o[0]); data[d + 1] = q(o[1]); data[d + 2] = q(o[2]);
      } else { data[d] = t.data[s]; data[d + 1] = t.data[s + 1]; data[d + 2] = t.data[s + 2]; }
    }
  }
  const r = { data, width: ow, height: oh };
  const packed = pack(r.data, r.width, r.height, 3, maxLong, half16());
  const e = info.tags || {};
  const meta = {
    make: info.make, model: info.model, lens: String(e[42036] || '').trim(), lensMake: String(e[42035] || '').trim(),
    focal: +e[37386] || 0, aperture: +e[33437] || 0, iso: +[].concat(e[34855] ?? 0)[0] || 0, shutter: +e[33434] || 0, focal35: +e[41989] || 0,
    time: null,
    wb: wbData({ color_data: { cam_mul: [...mul, 0], cam_xyz: camXyz, rgb_cam: rgbCam } }),
  };
  if (gmap) meta.toneMap = true;          // Apple's tone map is in the file (the switch shows)
  return { ...packed, raw: true, fullW: r.width, fullH: r.height, meta, flip: 0, toneMap: tm };
}

// HEIC / HEIF (iPhone photos): the browser when it can (Safari), otherwise libheif (LGPL, vendor/libheif)
// in a worker, kept while photos are being read and let go after a minute unused. libheif gives the
// file's own values, so its colour profile is applied here: an ICC profile as for TIFFs, or the HEIF
// colour description (nclx): Display P3 (iPhones) or BT.2020 primaries to sRGB, an sRGB-like curve.
export const isHeif = (file) => /\.(heic|heif|hif)$/i.test(file.name) || /^image\/hei[cf]/i.test(file.type);
let heifW = null;
function heifPixels(buf, thumb = false) {
  return using('heif', () => { heifW?.terminate(); heifW = null; }, () => new Promise((ok, fail) => {
    const w = heifW ??= new Worker(new URL('./heifworker.js', import.meta.url));
    w.onmessage = ({ data }) => (data.error ? fail(new Error(data.error)) : ok(data));
    w.onerror = (e) => { heifW = null; w.terminate(); fail(new Error(e.message || 'the HEIC decoder could not start')); };
    w.postMessage({ buf, thumb }, [buf]);
  }));
}
let heifQueue = Promise.resolve();     // one picture at a time through the worker
const heifOne = (buf, thumb) => (heifQueue = heifQueue.then(() => heifPixels(buf, thumb), () => heifPixels(buf, thumb)));
const NCLX_M = {
  12: [1.2249401, -0.2249404, 0, -0.0420569, 1.0420571, 0, -0.0196376, -0.0786361, 1.0982735],   // Display P3
  9: [1.6604910, -0.5876411, -0.0728499, -0.1245505, 1.1328999, -0.0083494, -0.0181508, -0.1005789, 1.1187297], // BT.2020
};
function heifColour(r) {
  try { if (r.icc) { const icc = parseIcc(r.icc); if (icc) return icc; } } catch { /* fall through */ }
  const M = NCLX_M[r.nclx?.primaries];
  return M ? { trc: null, M } : null;
}
export async function decodeHeif(file, { maxLong = 2048 } = {}) {
  try { return await decodeBitmap(file, { maxLong }); } catch { /* not in this browser */ }
  const r = await heifOne(await file.arrayBuffer());
  const c = heifColour(r);
  const packed = pack(r.data, r.width, r.height, 4, maxLong, c?.trc ? iccTable(c.trc, 256) : half8());
  if (c?.M) applyMatrix(packed.half, c.M);
  return { ...packed, raw: false, fullW: r.width, fullH: r.height, meta: {}, baseEV: 0 };
}
// a small picture for the library: the one the file carries, colour-managed, as a canvas
async function heifThumb(file, size) {
  const r = await heifOne(await file.arrayBuffer(), true);
  const c = heifColour(r);
  const packed = pack(r.data, r.width, r.height, 4, size, c?.trc ? iccTable(c.trc, 256) : half8());
  if (c?.M) applyMatrix(packed.half, c.M);
  return halfCanvas(packed);
}
function halfCanvas(img) {
  const h2f = halfToFloat(), px = new Uint8ClampedArray(img.width * img.height * 4);
  const enc = (v) => 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055);
  for (let i = 0; i < px.length; i++) px[i] = (i & 3) === 3 ? 255 : enc(Math.min(1, Math.max(0, h2f[img.half[i]])));
  const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
  c.getContext('2d').putImageData(new ImageData(px, img.width, img.height), 0, 0);
  return c;
}

export const decode = (file, opts) => (isRaw(file) ? decodeRaw(file, opts) : isTiff(file) ? decodeTiff(file, opts) : isHeif(file) ? decodeHeif(file, opts) : decodeBitmap(file, opts));

// A small picture for the library strip: the RAW's embedded JPEG when it has one
export async function thumbnail(file, size = 240) {
  let blob = file, flip = 0;
  if (isRaw(file)) {
    const lr = new LibRaw();
    try {
      await lr.open(new Uint8Array(await file.arrayBuffer()), { ...RAW_SETTINGS, halfSize: true, userQual: 0 });
      flip = (await lr.metadata())?.flip || 0;
      const t = await lr.thumbnailData();
      if (t?.format === 'jpeg') blob = new Blob([t.data], { type: 'image/jpeg' });
      else blob = null;
    } catch { blob = null; } finally { lr.dispose(); }
    if (!blob) return null;
  }
  if (isTiff(file)) {                 // most browsers can't make a bitmap from a TIFF
    try { await createImageBitmap(file); } catch {
      return halfCanvas(await decodeTiff(file, { maxLong: size }));
    }
  }
  if (isHeif(file)) {                 // only Safari makes a bitmap from a HEIC
    try { (await createImageBitmap(file)).close(); } catch {
      try { return await heifThumb(file, size); } catch { return null; }
    }
  }
  try {
    const bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' });
    const f = size / Math.max(bmp.width, bmp.height);
    const w = Math.round(bmp.width * f), h = Math.round(bmp.height * f);
    const turn = flip === 6 ? 1 : flip === 5 ? -1 : flip === 3 ? 2 : 0;   // LibRaw's flip: 6 = 90 CW, 5 = 90 CCW, 3 = 180
    const c = document.createElement('canvas');
    c.width = turn % 2 ? h : w; c.height = turn % 2 ? w : h;
    const ctx = c.getContext('2d');
    ctx.translate(c.width / 2, c.height / 2);
    ctx.rotate(turn * Math.PI / 2);
    ctx.drawImage(bmp, -w / 2, -h / 2, w, h);
    bmp.close();
    return c;
  } catch { return null; }
}
