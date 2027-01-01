// A small TIFF/DNG reader: what is inside a RAW file when LibRaw can't decode it.
// Finds the raw image's compression and the largest embedded JPEG preview.

const COMPRESSION = {
  1: 'uncompressed', 7: 'lossless JPEG', 8: 'Deflate', 34892: 'lossy JPEG', 52546: 'JPEG XL', 34713: 'Nikon', 32773: 'PackBits',
};

export function inspectTiff(buf) {
  const v = new DataView(buf);
  if (buf.byteLength < 16) return null;
  const order = v.getUint16(0);
  if (order !== 0x4949 && order !== 0x4d4d) return null;
  const le = order === 0x4949;
  const u16 = (o) => v.getUint16(o, le), u32 = (o) => v.getUint32(o, le);
  if (![42, 0x4f52, 0x5352, 0x55].includes(u16(2))) return null;   // TIFF, ORF, RW2 (CR3/RAF: see exposureBias)
  const ifds = [], seen = new Set();
  let exifAt;
  const size = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8, 11: 4, 13: 4, 16: 8 };
  const str = (o, n) => { let s = ''; for (let i = 0; i < n && o + i < buf.byteLength; i++) { const c = v.getUint8(o + i); if (!c) break; s += String.fromCharCode(c); } return s.trim(); };
  function walk(off, depth) {
    while (off && off + 2 <= buf.byteLength && !seen.has(off) && depth < 4) {
      seen.add(off);
      const n = u16(off), tags = {};
      if (off + 2 + n * 12 > buf.byteLength) return;
      for (let i = 0; i < n; i++) {
        const e = off + 2 + i * 12, tag = u16(e), type = u16(e + 2), count = u32(e + 4);
        const bytes = (size[type] || 1) * count;
        const at = bytes <= 4 ? e + 8 : u32(e + 8);
        const read = (k) => (type === 3 ? u16(at + k * 2) : type === 1 ? v.getUint8(at + k) : u32(at + k * 4));
        if (type === 2) tags[tag] = str(at, count);
        else if ((type === 5 || type === 10) && count >= 1 && at + 8 * Math.min(count, 64) <= buf.byteLength) {   // (S)RATIONAL
          const rat = (k) => {
            const den = type === 10 ? v.getInt32(at + k * 8 + 4, le) : u32(at + k * 8 + 4);
            return den ? (type === 10 ? v.getInt32(at + k * 8, le) : u32(at + k * 8)) / den : 0;
          };
          tags[tag] = count === 1 ? rat(0) : Array.from({ length: Math.min(count, 64) }, (_, k) => rat(k));   // e.g. DNG colour matrices
        }
        else if (type === 7 && (tag === 51008 || tag === 51009 || tag === 51022 || tag === 52525) && at + count <= buf.byteLength) {
          tags[tag] = new Uint8Array(buf.slice(at, at + count));   // DNG OpcodeList1/2/3: copied (the file's bytes go to LibRaw after)
        }
        else if (type === 11 && at + bytes <= buf.byteLength) {   // FLOAT: e.g. ProfileToneCurve
          tags[tag] = count === 1 ? v.getFloat32(at, le) : Array.from({ length: Math.min(count, 4096) }, (_, k) => v.getFloat32(at + k * 4, le));
        }
        else if (type === 1 || type === 3 || type === 4 || type === 13) {   // BYTE: e.g. DNGVersion
          if (at + bytes > buf.byteLength) continue;
          tags[tag] = count === 1 ? read(0) : Array.from({ length: Math.min(count, 4096) }, (_, k) => read(k));
        }
      }
      ifds.push(tags);
      const subs = tags[330];
      for (const s of [].concat(subs ?? [])) walk(s, depth + 1);
      if (tags[34665]) { exifAt ??= ifds.length; walk(tags[34665], depth + 1); }   // EXIF
      off = u32(off + 2 + n * 12);
    }
  }
  walk(u32(4), 0);
  const first = ifds[0] || {};
  const rawIfd = ifds.find((t) => t[254] === 0 && (t[50706] !== undefined || t[33421] || t[262] === 32803 || t[262] === 34892)) ||
    ifds.find((t) => t[262] === 32803 || t[262] === 34892);
  // JPEG previews: compression 6/7 strips with photometric RGB/YCbCr, or JPEGInterchangeFormat
  const previews = [];
  for (const t of ifds) {
    const photometric = t[262];
    const one = (x) => (Array.isArray(x) ? x : [x]);
    if (t[513] && t[514]) previews.push({ offset: t[513], length: t[514], width: t[256] || 0 });
    else if ((t[259] === 7 || t[259] === 6) && (photometric === 6 || photometric === 2) && t[273] && t[279] && one(t[273]).length === 1) {
      previews.push({ offset: one(t[273])[0], length: one(t[279])[0], width: t[256] || 0 });
    }
  }
  const valid = previews.filter((p) => p.offset + p.length <= buf.byteLength && v.getUint16(p.offset) === 0xffd8);
  valid.sort((a, b) => b.length - a.length);
  return {
    le,
    make: first[271] || '', model: first[272] || '', dng: first[50706] !== undefined,
    bias: ifds.find((t) => typeof t[37380] === 'number')?.[37380],   // EXIF ExposureBiasValue
    raw: rawIfd || null, ifd0: first,     // the raw picture's tags and IFD0's (a linear DNG is developed from them)
    compression: rawIfd ? rawIfd[259] : undefined,
    compressionName: rawIfd ? (COMPRESSION[rawIfd[259]] || `type ${rawIfd[259]}`) : undefined,
    preview: valid[0] || null,
    tags: { ...first, ...(exifAt !== undefined ? ifds[exifAt] : {}) },   // IFD0 + EXIF
  };
}

// The camera's exposure compensation (EXIF ExposureBiasValue) in stops, 0 if unknown.
// TIFF-based RAWs carry EXIF in their own structure; CR3 and RAF hold a TIFF block
// (CR3's CMT2 box, RAF's JPEG "Exif" segment) near the start, so look for one there.
export function exposureBias(buf) {
  const ok = (b) => (typeof b === 'number' && isFinite(b) && Math.abs(b) <= 6 ? b : undefined);
  try { const b = ok(inspectTiff(buf)?.bias); if (b !== undefined) return b; } catch { /* not TIFF */ }
  const bytes = new Uint8Array(buf, 0, Math.min(buf.byteLength, 1 << 20));
  for (let i = 8; i + 8 < bytes.length; i++) {
    const ii = bytes[i] === 0x49 && bytes[i + 1] === 0x49 && bytes[i + 2] === 42 && bytes[i + 3] === 0;
    const mm = bytes[i] === 0x4d && bytes[i + 1] === 0x4d && bytes[i + 2] === 0 && bytes[i + 3] === 42;
    if (!ii && !mm) continue;
    try { const b = ok(inspectTiff(buf.slice(i, Math.min(buf.byteLength, i + (1 << 20))))?.bias); if (b !== undefined) return b; } catch { /* keep looking */ }
  }
  return 0;
}

// The film simulation a Fujifilm camera was set to, from the RAF's maker notes, as the key of the
// matching look (the G'MIC X-Trans III set) and the camera's name for it; null for none, another
// make, or a simulation with no look here (Eterna, Classic Neg., Bleach Bypass, Nostalgic Neg., Reala ACE…).
// Tag numbers and values from ExifTool's FujiFilm tags (Phil Harvey): Saturation 0x1003 says black & white
// (and its filter), 0x1424 holds the colour film on cameras such as the X100 (where FilmMode 0x1401 is
// always Provia), 0x1401 FilmMode on the others.
const XT3 = 'gmic-fujixtransiii-fuji-xtrans-iii-';
const SIM_BW = {
  0x300: ['mono', 'Monochrome'], 0x301: ['mono-r', 'Monochrome + R filter'], 0x302: ['mono-ye', 'Monochrome + Ye filter'],
  0x303: ['mono-g', 'Monochrome + G filter'], 0x310: ['sepia', 'Sepia'],
  0x500: ['acros', 'Acros'], 0x501: ['acros-r', 'Acros + R filter'], 0x502: ['acros-ye', 'Acros + Ye filter'], 0x503: ['acros-g', 'Acros + G filter'],
};
const SIM_1424 = { 0x1000: ['provia', 'Provia (Standard)'], 0x1120: ['velvia', 'Velvia (Vivid)'], 0x1200: ['astia', 'Astia (Soft)'] };
const SIM_MODE = {
  0x000: ['provia', 'Provia (Standard)'], 0x120: ['astia', 'Astia (Soft)'], 0x200: ['velvia', 'Velvia (Vivid)'], 0x400: ['velvia', 'Velvia'],
  0x500: ['pro-neg-std', 'Pro Neg. Std'], 0x501: ['pro-neg-hi', 'Pro Neg. Hi'], 0x600: ['classic-chrome', 'Classic Chrome'],
};
export function fujiSim(buf) {
  try {
    const head = new Uint8Array(buf, 0, Math.min(buf.byteLength, 1 << 20));
    if (String.fromCharCode(...head.subarray(0, 8)) !== 'FUJIFILM') return null;     // a RAF
    // the maker notes: "FUJIFILM", then where their IFD starts (from here), little-endian
    let at = -1;
    for (let i = 8; i + 12 < head.length; i++) {
      if (head[i] === 0x46 && head[i + 8] === 12 && head[i + 9] === 0 && String.fromCharCode(...head.subarray(i, i + 8)) === 'FUJIFILM') { at = i; break; }
    }
    if (at < 0) return null;
    const v = new DataView(buf, at), ifd = v.getUint32(8, true), n = v.getUint16(ifd, true), tags = {};
    for (let k = 0; k < n; k++) {
      const e = ifd + 2 + 12 * k;
      if (v.getUint16(e + 2, true) === 3 && v.getUint32(e + 4, true) === 1) tags[v.getUint16(e, true)] = v.getUint16(e + 8, true);
    }
    // 0x1424 with a value not known here: FilmMode, unless it is the 0 (Provia) it always is on the X100
    const sim = SIM_BW[tags[0x1003]] || SIM_1424[tags[0x1424]] || (0x1424 in tags && !tags[0x1401] ? null : SIM_MODE[tags[0x1401]]);
    return sim ? { film: XT3 + sim[0], name: sim[1] } : null;
  } catch { return null; }
}

// v1.27.1: the lens correction a DNG carries for itself (iPhone ProRAW, phones, drones, Adobe's converter): OpcodeList3's
// WarpRectilinear (opcode 1: distortion, and lateral colour fringing when it has a plane per colour) and FixVignetteRadial
// (opcode 3). Layout from the DNG specification 1.4, chapter 6, as Adobe's DNG SDK reads it (dng_lens_correction.cpp):
// big-endian; a count, then each opcode's id, DNG version, flags, byte count and parameters (doubles).
// Returns { warp: { planes: [[kr0, kr1, kr2, kr3, kt0, kt1], …], cx, cy }, vig: { k: [k0…k4], cx, cy }, gainMap } or null.
export function dngLensOpcodes(info) {
  const bytes = info?.raw?.[51022] || info?.ifd0?.[51022];
  if (!(bytes instanceof Uint8Array) || bytes.length < 4) return null;
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out = {};
  let at = 4;
  for (let n = v.getUint32(0); n > 0 && at + 16 <= bytes.length; n--) {
    const id = v.getUint32(at), size = v.getUint32(at + 12), p = at + 16;
    if (p + size > bytes.length) break;
    const d = (k) => v.getFloat64(p + k * 8);
    if (id === 1 && size >= 4) {
      const planes = v.getUint32(p);
      if (planes >= 1 && planes <= 4 && size === 4 + planes * 48 + 16) {
        const q = (k) => v.getFloat64(p + 4 + k * 8);
        out.warp = { planes: Array.from({ length: planes }, (_, i) => Array.from({ length: 6 }, (_, j) => q(i * 6 + j))), cx: q(planes * 6), cy: q(planes * 6 + 1) };
      }
    } else if (id === 3 && size === 56) {
      out.vig = { k: [0, 1, 2, 3, 4].map(d), cx: d(5), cy: d(6) };
    } else if (id === 9) out.gainMap = true;        // colour shading: not applied (yet)
    at = p + size;
  }
  return out.warp || out.vig ? out : null;
}

// v1.28.0: Apple's local tone map in a ProRAW, DNG 1.6's ProfileGainTableMap (52525, in the raw picture's IFD): a grid over the
// picture (MapPointsV × MapPointsH) with MapPointsN gains per point, picked by how bright the pixel is. Layout as the DNG SDK and
// MOD-ISP (MIT, src/modisp/metadata/tag_readers.py) read it, in the file's byte order: points V, H (uint32), spacing V, H and
// origin V, H (double, in shares of the picture), points N (uint32), the five input weights (float: r, g, b, min, max), then the
// gains (float) row by row, N per point.
export function gainTableMap(info) {
  const bytes = info?.raw?.[52525];
  if (!(bytes instanceof Uint8Array) || bytes.length < 64) return null;
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), le = !!info.le;
  const pv = v.getUint32(0, le), ph = v.getUint32(4, le), pn = v.getUint32(40, le);
  if (!(pv > 0 && ph > 0 && pn > 0) || 64 + pv * ph * pn * 4 > bytes.length) return null;
  const gains = new Float32Array(pv * ph * pn);
  for (let i = 0; i < gains.length; i++) gains[i] = v.getFloat32(64 + i * 4, le);
  return {
    pv, ph, pn, sv: v.getFloat64(8, le), sh: v.getFloat64(16, le), ov: v.getFloat64(24, le), oh: v.getFloat64(32, le),
    weights: [0, 1, 2, 3, 4].map((k) => v.getFloat32(44 + k * 4, le)), gains,
  };
}

// ProfileToneCurve (50940, FLOAT pairs in → out, 0..1, in IFD0 in a ProRAW): the curve a DNG profile puts after exposure
export function profileToneCurve(info) {
  const c = info?.raw?.[50940] ?? info?.ifd0?.[50940];
  if (!Array.isArray(c) || c.length < 4 || c.length % 2) return null;
  const x = c.filter((_, i) => i % 2 === 0), y = c.filter((_, i) => i % 2 === 1);
  for (let i = 1; i < x.length; i++) if (!(x[i] > x[i - 1])) return null;
  return { x, y };
}
