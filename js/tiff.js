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
  const size = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8, 13: 4, 16: 8 };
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
        else if ((type === 5 || type === 10) && count === 1 && at + 8 <= buf.byteLength) {   // (S)RATIONAL
          const den = type === 10 ? v.getInt32(at + 4, le) : u32(at + 4);
          tags[tag] = den ? (type === 10 ? v.getInt32(at, le) : u32(at)) / den : 0;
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
    make: first[271] || '', model: first[272] || '', dng: first[50706] !== undefined,
    bias: ifds.find((t) => typeof t[37380] === 'number')?.[37380],   // EXIF ExposureBiasValue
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
