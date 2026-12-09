// Export: decode each photo again at full size, develop it with its edits, save JPEGs
// (or 16-bit TIFFs).
// One photo downloads as a .jpg, several as one .zip. Originals are only ever read.
import { decodeRaw, decode, isRaw } from './decode.js';
import { outputSize } from './geometry.js';
import { exifFields, exifSegment, withExif } from './exif.js';
import { Zip, ZipPassThrough } from '../vendor/fflate/fflate.js';

async function encodeJpeg(px, w, h, quality) {
  const data = new ImageData(new Uint8ClampedArray(px.buffer, px.byteOffset, w * h * 4), w, h);
  if (typeof OffscreenCanvas !== 'undefined') {
    const c = new OffscreenCanvas(w, h);
    const ctx = c.getContext('2d');
    if (ctx) {
      ctx.putImageData(data, 0, 0);
      return c.convertToBlob({ type: 'image/jpeg', quality });
    }
  }
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  c.getContext('2d').putImageData(data, 0, 0);
  const blob = await new Promise((res) => c.toBlob(res, 'image/jpeg', quality));
  c.width = c.height = 0;
  if (!blob) throw new Error('the picture is too large for this device; choose a smaller size');
  return blob;
}

function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}

// ---- file names: a pattern with {name} {film} {date} {n} {copy}
export const DEFAULT_PATTERN = '{name}-filmlab';
function fileName(item, { pattern = DEFAULT_PATTERN, n = 1, filmName, ext }) {
  const base = item.file.name.replace(/\.[^.]+$/, '');
  const t = item.img?.meta?.time;
  const date = (t ? String(t).replace(/:/g, '-').slice(0, 10) : new Date().toISOString().slice(0, 10));
  let s = (pattern || DEFAULT_PATTERN)
    .replace(/\{name\}/g, base)
    .replace(/\{film\}/g, filmName || 'no-film')
    .replace(/\{date\}/g, date)
    .replace(/\{n\}/g, String(n).padStart(3, '0'))
    .replace(/\{copy\}/g, item.copyNo ? `copy${item.copyNo}` : '');
  if (item.copyNo && !/\{copy\}/.test(pattern || '')) s += `-copy${item.copyNo}`;
  s = s.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-').replace(/-{2,}/g, '-').replace(/^[-. ]+|[-. ]+$/g, '') || base;
  return `${s}.${ext}`;
}

// ---- output sharpening: unsharp mask at the output size (stride 4 RGBA8 or 3 RGB16)
function sharpenOut(px, w, h, stride, amount, max) {
  if (!amount) return;
  const src = px.slice();
  const at = (x, y, c) => src[(Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))) * stride + c];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) {
    const i = (y * w + x) * stride + c, v = src[i];
    const blur = (4 * v + 2 * (at(x - 1, y, c) + at(x + 1, y, c) + at(x, y - 1, c) + at(x, y + 1, c))
      + at(x - 1, y - 1, c) + at(x + 1, y - 1, c) + at(x - 1, y + 1, c) + at(x + 1, y + 1, c)) / 16;
    px[i] = Math.max(0, Math.min(max, Math.round(v + (v - blur) * amount)));
  }
}

// ---- 16-bit RGB TIFF, uncompressed, little-endian
function encodeTiff16(px, w, h) {
  const tags = [], dataLen = w * h * 6;
  const entries = 14, ifdOff = 8, ifdLen = 2 + entries * 12 + 4;
  const bpsOff = ifdOff + ifdLen, resOff = bpsOff + 6, swOff = resOff + 16, soft = 'Filmlab\0';
  const imgOff = (swOff + soft.length + 1) & ~1;
  const buf = new ArrayBuffer(imgOff + dataLen), v = new DataView(buf);
  v.setUint16(0, 0x4949); v.setUint16(2, 42, true); v.setUint32(4, ifdOff, true);
  const tag = (id, type, count, value) => tags.push([id, type, count, value]);
  tag(256, 4, 1, w); tag(257, 4, 1, h); tag(258, 3, 3, bpsOff); tag(259, 3, 1, 1); tag(262, 3, 1, 2);
  tag(273, 4, 1, imgOff); tag(277, 3, 1, 3); tag(278, 4, 1, h); tag(279, 4, 1, dataLen);
  tag(282, 5, 1, resOff); tag(283, 5, 1, resOff + 8); tag(284, 3, 1, 1); tag(296, 3, 1, 2); tag(305, 2, soft.length, swOff);
  v.setUint16(ifdOff, entries, true);
  tags.forEach(([id, type, count, value], k) => {
    const o = ifdOff + 2 + k * 12;
    v.setUint16(o, id, true); v.setUint16(o + 2, type, true); v.setUint32(o + 4, count, true);
    if (type === 3 && count === 1) v.setUint16(o + 8, value, true); else v.setUint32(o + 8, value, true);
  });
  v.setUint32(ifdOff + 2 + entries * 12, 0, true);
  for (let i = 0; i < 3; i++) v.setUint16(bpsOff + i * 2, 16, true);
  v.setUint32(resOff, 300, true); v.setUint32(resOff + 4, 1, true); v.setUint32(resOff + 8, 300, true); v.setUint32(resOff + 12, 1, true);
  for (let i = 0; i < soft.length; i++) v.setUint8(swOff + i, soft.charCodeAt(i));
  new Uint16Array(buf, imgOff, w * h * 3).set(px);           // little-endian like the platform (every browser's)
  return new Blob([buf], { type: 'image/tiff' });
}

async function developOne(R, item, { maxLong, quality, format = 'jpeg', sharpen = 0 }) {
  const limit = R.maxTex;
  let img;
  if (isRaw(item.file)) {
    // for a smaller export the quick half-size decode has pixels enough
    const half = !item.img.fallback && Number.isFinite(maxLong) && maxLong * 1.15 <= Math.max(item.img.fullW, item.img.fullH) / 2;
    img = await decodeRaw(item.file, { full: !half, maxLong: Math.min(limit, half ? limit : Infinity), recover: !!item.settings.recover });
  } else {
    img = await decode(item.file, { maxLong: limit });
  }
  img.baseEV = item.img.baseEV;              // the same metering as the preview, so it looks the same
  R.setImage(img);
  const [w, h] = outputSize(item.settings, img.width, img.height, maxLong);
  const amount = [0, 0.45, 0.9][sharpen] || 0;
  if (format === 'tiff16') {
    const px = R.render(item.settings, item.lens, { w, h, read: true, float: true });
    sharpenOut(px, w, h, 3, amount, 65535);
    return encodeTiff16(px, w, h);
  }
  const px = R.render(item.settings, item.lens, { w, h, read: true });
  sharpenOut(px, w, h, 4, amount, 255);
  const jpeg = await encodeJpeg(px, w, h, quality);
  try { return await withExif(jpeg, exifSegment(await exifFields(item.file, item.img), w, h)); }
  catch { return jpeg; }                    // camera details are nice to have, not worth failing for
}

// share: returns the files (no download, no zip) for the phone's share sheet
export async function exportItems(R, list, { maxLong, quality, progress, ensurePreview, share = false, format = 'jpeg', sharpen = 0, pattern, sidecar = null }) {
  const ext = format === 'tiff16' ? 'tif' : 'jpg', type = format === 'tiff16' ? 'image/tiff' : 'image/jpeg';
  const files = [], used = new Set();
  const zipping = list.length > 1 && !share;
  const parts = [];
  const zip = zipping ? new Zip((err, chunk) => { if (err) throw err; parts.push(chunk); }) : null;
  for (const [n, item] of list.entries()) {
    progress(n / list.length, list.length > 1 ? `Developing ${n + 1} of ${list.length}: ${item.file.name}` : `Developing ${item.file.name} at full quality…`);
    await ensurePreview(item);
    const blob = await developOne(R, item, { maxLong, quality, format, sharpen });
    const filmName = item.settings.film ? R.filmByKey?.[item.settings.film]?.name : '';
    let name = fileName(item, { pattern, n: n + 1, filmName, ext });
    for (let k = 2; used.has(name); k++) name = fileName(item, { pattern, n: n + 1, filmName, ext }).replace(/(\.\w+)$/, `-${k}$1`);
    used.add(name);
    const side = sidecar?.(item, name);
    if (zipping) {
      const entry = new ZipPassThrough(name);
      zip.add(entry);
      entry.push(new Uint8Array(await blob.arrayBuffer()), true);
      if (side) { const e2 = new ZipPassThrough(side.name); zip.add(e2); e2.push(new TextEncoder().encode(side.text), true); }
    } else {
      files.push(new File([blob], name, { type, lastModified: Date.now() }));
      if (side) setTimeout(() => download(new Blob([side.text], { type: 'application/rdf+xml' }), side.name), 400);
    }
  }
  progress(1, 'Done');
  if (share) return files;
  if (zipping) {
    zip.end();
    download(new Blob(parts, { type: 'application/zip' }), `filmlab-${new Date().toISOString().slice(0, 10)}.zip`);
  } else download(files[0], files[0].name);
  return null;
}

export { download };
