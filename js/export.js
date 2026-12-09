// Export: decode each photo again at full size, develop it with its edits, save JPEGs.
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

const outName = (file) => file.name.replace(/\.[^.]+$/, '') + '-filmlab.jpg';

async function developOne(R, item, { maxLong, quality }) {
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
  let [w, h] = outputSize(item.settings, img.width, img.height, maxLong);
  const px = R.render(item.settings, item.lens, { w, h, read: true });
  const jpeg = await encodeJpeg(px, w, h, quality);
  try { return await withExif(jpeg, exifSegment(await exifFields(item.file, item.img), w, h)); }
  catch { return jpeg; }                    // camera details are nice to have, not worth failing for
}

// share: returns the JPEGs as Files (no download, no zip) for the phone's share sheet
export async function exportItems(R, list, { maxLong, quality, progress, ensurePreview, share = false }) {
  if (list.length === 1 || share) {
    const files = [], used = new Set();
    for (const [n, item] of list.entries()) {
      progress(n / list.length, list.length > 1 ? `Developing ${n + 1} of ${list.length}: ${item.file.name}` : `Developing ${item.file.name} at full quality…`);
      await ensurePreview(item);
      const blob = await developOne(R, item, { maxLong, quality });
      let name = outName(item.file);
      for (let k = 2; used.has(name); k++) name = outName(item.file).replace(/\.jpg$/, `-${k}.jpg`);
      used.add(name);
      files.push(new File([blob], name, { type: 'image/jpeg', lastModified: Date.now() }));
    }
    progress(1, 'Done');
    if (share) return files;
    download(files[0], files[0].name);
    return null;
  }
  const parts = [];
  const zip = new Zip((err, chunk) => { if (err) throw err; parts.push(chunk); });
  const used = new Set();
  for (const [n, item] of list.entries()) {
    progress(n / list.length, `Developing ${n + 1} of ${list.length}: ${item.file.name}`);
    await ensurePreview(item);
    const blob = await developOne(R, item, { maxLong, quality });
    let name = outName(item.file);
    for (let k = 2; used.has(name); k++) name = outName(item.file).replace(/\.jpg$/, `-${k}.jpg`);
    used.add(name);
    const entry = new ZipPassThrough(name);
    zip.add(entry);
    entry.push(new Uint8Array(await blob.arrayBuffer()), true);
  }
  zip.end();
  progress(1, 'Done');
  download(new Blob(parts, { type: 'application/zip' }), `filmlab-${new Date().toISOString().slice(0, 10)}.zip`);
  return null;
}

export { download };
