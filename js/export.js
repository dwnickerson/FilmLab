// Export: decode each photo again at full size, develop it with its edits, save JPEGs
// (plain or with an HDR gain map), AVIF, WebP or 16-bit TIFFs.
// One photo downloads as a .jpg, several as one .zip. Originals are only ever read.
import { decodeRaw, decode, isRaw } from './decode.js';
import { upscale as aiUpscale, upscaleTiles } from './ai.js';
const UP_MAX = 36e6;          // AI upscale: at most this many pixels out
import { outputSize } from './geometry.js';
import { halfToFloat, toHalf } from './half.js';
import { exifFields, exifSegment, xmpSegment, withExif } from './exif.js';
import { Zip, ZipPassThrough } from '../vendor/fflate/fflate.js';

// the browser's own encoder: JPEG everywhere, WebP in Chrome, Edge and Firefox (null where it can't)
async function encodeJpeg(px, w, h, quality, type = 'image/jpeg') {
  const data = new ImageData(new Uint8ClampedArray(px.buffer, px.byteOffset, w * h * 4), w, h);
  if (typeof OffscreenCanvas !== 'undefined') {
    const c = new OffscreenCanvas(w, h);
    const ctx = c.getContext('2d');
    if (ctx) {
      ctx.putImageData(data, 0, 0);
      const b = await c.convertToBlob({ type, quality });
      return b.type === type ? b : null;
    }
  }
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  c.getContext('2d').putImageData(data, 0, 0);
  const blob = await new Promise((res) => c.toBlob(res, type, quality));
  c.width = c.height = 0;
  if (!blob) throw new Error('the picture is too large for this device; choose a smaller size');
  return blob.type === type ? blob : null;
}

// AVIF (no browser can write it) and WebP where the browser can't: jSquash's encoders
// (libavif / libwebp in WebAssembly, vendor/jsquash), loaded the first time
async function encodeWasm(px, w, h, quality, format) {
  const data = { data: new Uint8ClampedArray(px.buffer, px.byteOffset, w * h * 4), width: w, height: h };
  if (format === 'avif') {
    const { default: enc } = await import('../vendor/jsquash/avif/encode.js');
    // libavif's quality runs 0..100 like JPEG's but looks the same at a lower number
    return new Blob([await enc(data, { quality: Math.round(Math.max(30, quality * 100 - 22)), speed: 7, subsample: 1 })], { type: 'image/avif' });
  }
  const { default: enc } = await import('../vendor/jsquash/webp/encode.js');
  return new Blob([await enc(data, { quality: Math.round(quality * 100) })], { type: 'image/webp' });
}

// Ultra HDR JPEG: the SDR picture plus a gain map (a quarter-size grey JPEG, rendered by the
// shader: hdrRecovery) and its metadata, assembled by gainmap-js (MIT, vendor/gainmap-js)
const HDR_STOPS = 2;          // up to 4x SDR white
async function hdrJpeg(R, item, sdr, w, h, quality) {
  const gw = Math.max(1, Math.round(w / 4)), gh = Math.max(1, Math.round(h / 4));
  const g = R.render(item.settings, item.lens, { w: gw, h: gh, read: true, hdr: HDR_STOPS });
  let top = 0;
  for (let i = 0; i < g.length; i += 4) top = Math.max(top, g[i]);
  if (top < 3) return null;                  // nothing above SDR white: a plain JPEG is the same
  const map = await encodeJpeg(g, gw, gh, 0.9);
  const { encodeJPEGMetadata } = await import('../vendor/gainmap-js/libultrahdr.js');
  const bytes = encodeJPEGMetadata({
    sdr: { data: new Uint8Array(await sdr.arrayBuffer()), mimeType: 'image/jpeg', width: w, height: h },
    gainMap: { data: new Uint8Array(await map.arrayBuffer()), mimeType: 'image/jpeg', width: gw, height: gh },
    gainMapMin: [0, 0, 0], gainMapMax: [HDR_STOPS, HDR_STOPS, HDR_STOPS], gamma: [1, 1, 1],
    offsetSdr: [1 / 64, 1 / 64, 1 / 64], offsetHdr: [1 / 64, 1 / 64, 1 / 64],
    hdrCapacityMin: 0, hdrCapacityMax: HDR_STOPS,
  });
  return new Blob([bytes], { type: 'image/jpeg' });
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

// ---- watermark: text drawn with the browser's 2D canvas, blended into the pixels
// (stride 4 RGBA8 or 3 RGB16). Size is a fraction of the picture's long side.
function watermark(px, w, h, stride, max, { text, pos = 'br', size = 0.04, opacity = 0.75 }) {
  const fs = Math.max(8, Math.round(Math.max(w, h) * size * 0.6));
  const probe = new OffscreenCanvas(1, 1).getContext('2d');
  const font = `600 ${fs}px system-ui, -apple-system, "Segoe UI", sans-serif`;
  probe.font = font;
  const tw = Math.ceil(probe.measureText(text).width), pad = Math.round(fs * 0.6);
  const bw = Math.min(w, tw + pad * 2), bh = Math.min(h, Math.round(fs * 1.6) + pad);
  const c = new OffscreenCanvas(bw, bh), ctx = c.getContext('2d');
  ctx.font = font; ctx.textBaseline = 'middle';
  ctx.shadowColor = 'rgba(0,0,0,0.55)'; ctx.shadowBlur = fs * 0.12;
  ctx.fillStyle = '#fff';
  ctx.fillText(text, pad, bh / 2);
  const m = ctx.getImageData(0, 0, bw, bh).data;
  const margin = Math.round(Math.min(w, h) * 0.03);
  const x0 = pos.endsWith('l') ? margin - pad : pos.endsWith('r') ? w - bw - margin + pad : Math.round((w - bw) / 2);
  const y0 = pos.startsWith('t') ? margin - pad / 2 : pos === 'c' ? Math.round((h - bh) / 2) : h - bh - margin + pad / 2;
  for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
    const X = Math.round(x0) + x, Y = Math.round(y0) + y;
    if (X < 0 || Y < 0 || X >= w || Y >= h) continue;
    const k = (y * bw + x) * 4, a = (m[k + 3] / 255) * opacity;
    if (!a) continue;
    const i = (Y * w + X) * stride;
    for (let ch = 0; ch < 3; ch++) px[i + ch] = Math.round(px[i + ch] * (1 - a) + (m[k + ch] / 255) * max * a);
  }
}

// Instagram keeps a photo as it is when it is 1080 px wide and between 1.91:1 and 3:4
// (help.instagram.com/1631821640426723); anything else it crops. frame: { width, mode, bg }:
// mode 'fit' sizes the photo to that width and adds a border only when Instagram would crop it;
// '3:4' and '4:5' put the whole photo, with a margin, in a frame of that shape.
export const IG = { width: 1080, wide: 1.91, tall: 3 / 4 };
export function frameLayout(pw, ph, { width = IG.width, mode = 'fit', caption = false, long = 0 } = {}) {
  const a = pw / ph;
  // a caption: a band under the photo, with a margin round it, for any export size
  if (mode === 'caption') {
    const m = Math.round(long * 0.03), band = Math.round(long * 0.075);
    const s = Math.min((long - 2 * m) / pw, (long - m - band) / ph);
    const w = Math.round(pw * s), h = Math.round(ph * s);
    return { FW: w + 2 * m, FH: h + m + band, w, h, x: m, y: m, u: long };
  }
  let FW = width, FH, margin = 0;
  if (caption) {
    const m = Math.round(width * 0.03), band = Math.round(width * 0.08);
    if (mode === '3:4' || mode === '4:5') FH = Math.round(width * (mode === '3:4' ? 4 / 3 : 5 / 4));
    else FH = Math.min(Math.round(width / IG.tall), Math.max(Math.round(width / IG.wide), Math.round((width - 2 * m) / a) + m + band));
    const s = Math.min((FW - 2 * m) / pw, (FH - m - band) / ph);
    const w = Math.round(pw * s), h = Math.round(ph * s);
    return { FW, FH, w, h, x: Math.round((FW - w) / 2), y: m + Math.round((FH - m - band - h) / 2), u: width };
  }
  if (mode === '3:4' || mode === '4:5') { FH = Math.round(width * (mode === '3:4' ? 4 / 3 : 5 / 4)); margin = Math.round(width * 0.03); }
  else if (a > IG.wide) FH = Math.round(width / IG.wide);
  else if (a < IG.tall) FH = Math.round(width / IG.tall);
  else return { FW: width, FH: Math.round(width / a), w: width, h: Math.round(width / a), x: 0, y: 0 };
  const s = Math.min((FW - 2 * margin) / pw, (FH - 2 * margin) / ph);
  const w = Math.round(pw * s), h = Math.round(ph * s);
  return { FW, FH, w, h, x: Math.round((FW - w) / 2), y: Math.round((FH - h) / 2) };
}

// The caption under the photo, like the printing on a film's edge: FILMLAB on the left, the
// film on the right, in capitals, lined up with the photo's edges, in the app's IBM Plex Mono.
// Amber on a black frame, dark grey on a white one.
async function drawCaption(px, L, film, black) {
  const fs = Math.max(10, Math.round(L.u * 0.0205)), font = `500 ${fs}px "IBM Plex Mono", ui-monospace, monospace`;
  try { await document.fonts?.load(font, 'FILMLAB'); } catch { /* the fallback font will do */ }
  const c = new OffscreenCanvas(L.FW, L.FH), ctx = c.getContext('2d');
  ctx.putImageData(new ImageData(px, L.FW, L.FH), 0, 0);
  const y = L.y + L.h + Math.round(Math.min(L.u * 0.042, (L.FH - L.y - L.h) / 2));   // just under the photo
  ctx.textBaseline = 'middle';
  ctx.font = font;
  ctx.fillStyle = black ? '#e8a03c' : '#333333';
  ctx.textAlign = 'left';
  ctx.fillText('FILMLAB', L.x, y);
  if (film) {
    ctx.fillStyle = black ? '#e8a03c' : '#333333';
    ctx.textAlign = 'right';
    ctx.fillText(film.toUpperCase(), L.x + L.w, y);
  }
  px.set(ctx.getImageData(0, 0, L.FW, L.FH).data);
}

// Shrink to exactly ow x oh with a Lanczos-3 filter (the one Photoshop, ImageMagick and
// Lightroom use for downsizing), in two passes, rows then columns, on the linear halves.
// The renderer then draws the picture about 1:1. Its own bilinear sampling, asked to shrink
// by 2-4x, turns fine repeats (brick) into moiré and fine print (signs) into a blur.
function lanczosTaps(n, on) {
  const sc = n / on, sup = 3 * Math.max(1, sc), taps = [];
  const L = (x) => { if (x === 0) return 1; if (Math.abs(x) >= 3) return 0; const px = Math.PI * x; return 3 * Math.sin(px) * Math.sin(px / 3) / (px * px); };
  for (let o = 0; o < on; o++) {
    const c = (o + 0.5) * sc - 0.5, a = Math.max(0, Math.ceil(c - sup)), b = Math.min(n - 1, Math.floor(c + sup));
    const idx = [], wt = [];
    let sum = 0;
    for (let k = a; k <= b; k++) { const v = L((k - c) / Math.max(1, sc)); idx.push(k); wt.push(v); sum += v; }
    taps.push({ idx, wt: wt.map((v) => v / sum) });
  }
  return taps;
}
function resampleHalf(img, ow, oh) {
  const { width: W, height: H, half } = img, h2f = halfToFloat();
  const tx = lanczosTaps(W, ow), ty = lanczosTaps(H, oh);
  const mid = new Float32Array(ow * H * 4);
  for (let y = 0; y < H; y++) {
    const row = y * W * 4;
    for (let x = 0; x < ow; x++) {
      const { idx, wt } = tx[x];
      let r = 0, g = 0, b = 0, a = 0;
      for (let t = 0; t < idx.length; t++) { const p = row + idx[t] * 4, w = wt[t]; r += w * h2f[half[p]]; g += w * h2f[half[p + 1]]; b += w * h2f[half[p + 2]]; a += w * h2f[half[p + 3]]; }
      const q = (y * ow + x) * 4; mid[q] = r; mid[q + 1] = g; mid[q + 2] = b; mid[q + 3] = a;
    }
  }
  const out = new Uint16Array(ow * oh * 4);
  for (let y = 0; y < oh; y++) {
    const { idx, wt } = ty[y];
    for (let x = 0; x < ow; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let t = 0; t < idx.length; t++) { const p = (idx[t] * ow + x) * 4, w = wt[t]; r += w * mid[p]; g += w * mid[p + 1]; b += w * mid[p + 2]; a += w * mid[p + 3]; }
      const q = (y * ow + x) * 4;
      out[q] = toHalf(Math.max(0, r)); out[q + 1] = toHalf(Math.max(0, g)); out[q + 2] = toHalf(Math.max(0, b)); out[q + 3] = toHalf(Math.min(1, Math.max(0, a)));
    }
  }
  return { ...img, width: ow, height: oh, half: out, fullW: img.fullW || W, fullH: img.fullH || H };
}

async function developOne(R, item, { maxLong, quality, format = 'jpeg', sharpen = 0, wm = null, fix = null, up = 1, say = null, tags = null, frame = null, film = '' }) {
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
  if (fix) await fix(item, img);             // AI denoise and removed objects (main.js)
  if (up > 1) {
    // only when the export is to be bigger than the picture, and not past UP_MAX or the GPU's limit
    const long = Math.max(img.width, img.height);
    let f = up;
    while (f > 1 && (img.width * img.height * f * f > UP_MAX || long * f > limit)) f /= 2;
    if (f > 1 && maxLong > long * 1.05) {
      const tiles = upscaleTiles(img.width, img.height);
      const big = await aiUpscale(img, f, (done, total, text) => say?.(text || `${item.file.name}: AI upscale ${f}×, ${done} of ${total || tiles}…`));
      big.baseEV = img.baseEV;
      img = big;
    }
  }
  {
    // how many source pixels go into one output pixel (across the picture as cropped)
    const [pw, ph] = outputSize(item.settings, img.width, img.height);
    if (frame?.mode === 'caption') frame = { ...frame, long: Number.isFinite(maxLong) && maxLong > 0 ? maxLong : Math.max(pw, ph) };
    const want = frame && format !== 'tiff16' && format !== 'hdr' ? frameLayout(pw, ph, frame).w : outputSize(item.settings, img.width, img.height, maxLong)[0];
    const k = pw / want;
    if (k > 1.05) img = resampleHalf(img, Math.max(1, Math.round(img.width / k)), Math.max(1, Math.round(img.height / k)));
  }
  R.setImage(img);
  let [w, h] = outputSize(item.settings, img.width, img.height, maxLong);
  const amount = [0, 0.45, 0.9][sharpen] || 0;
  if (frame && format !== 'tiff16' && format !== 'hdr') {
    const [pw, ph] = outputSize(item.settings, img.width, img.height);
    const L = frameLayout(pw, ph, frame);
    const pic = R.render(item.settings, item.lens, { w: L.w, h: L.h, read: true });
    sharpenOut(pic, L.w, L.h, 4, amount, 255);
    const px = new Uint8ClampedArray(L.FW * L.FH * 4), bg = frame.bg === 'black' ? 0 : 255;
    for (let i = 0; i < px.length; i += 4) { px[i] = px[i + 1] = px[i + 2] = bg; px[i + 3] = 255; }
    for (let y = 0; y < L.h; y++) px.set(pic.subarray(y * L.w * 4, (y + 1) * L.w * 4), ((L.y + y) * L.FW + L.x) * 4);
    [w, h] = [L.FW, L.FH];
    if (frame.caption || frame.mode === 'caption') await drawCaption(px, L, film, frame.bg === 'black');
    if (wm) watermark(px, w, h, 4, 255, wm);
    return encode8(px, w, h);
  }
  if (format === 'tiff16') {
    const px = R.render(item.settings, item.lens, { w, h, read: true, float: true });
    sharpenOut(px, w, h, 3, amount, 65535);
    if (wm) watermark(px, w, h, 3, 65535, wm);
    return encodeTiff16(px, w, h);
  }
  const px = R.render(item.settings, item.lens, { w, h, read: true });
  sharpenOut(px, w, h, 4, amount, 255);
  if (wm) watermark(px, w, h, 4, 255, wm);
  return encode8(px, w, h);
  async function encode8(px, w, h) {
  if (format === 'avif') return encodeWasm(px, w, h, quality, 'avif');
  if (format === 'webp') return (await encodeJpeg(px, w, h, quality, 'image/webp')) || encodeWasm(px, w, h, quality, 'webp');
  let jpeg = await encodeJpeg(px, w, h, quality);
  // (the HDR JPEG's XMP is the gain map's: a JPEG holds one XMP packet, so keywords stay out of it)
  try { jpeg = await withExif(jpeg, exifSegment({ ...(await exifFields(item.file, item.img)), caption: tags?.caption, comment: tags?.comment }, w, h), format === 'hdr' ? null : xmpSegment(tags)); }
  catch { /* camera details are nice to have, not worth failing for */ }
  if (format === 'hdr') return (await hdrJpeg(R, item, jpeg, w, h, quality)) || jpeg;
  return jpeg;
  }
}

// share: returns the files (no download, no zip) for the phone's share sheet
export async function exportItems(R, list, { maxLong, quality, progress, ensurePreview, fix = null, tags = null, up = 1, share = false, format = 'jpeg', sharpen = 0, pattern, watermark: wm = null, frame = null }) {
  const ext = { tiff16: 'tif', avif: 'avif', webp: 'webp' }[format] || 'jpg';
  const type = { tiff16: 'image/tiff', avif: 'image/avif', webp: 'image/webp' }[format] || 'image/jpeg';
  const files = [], used = new Set();
  const zipping = list.length > 1 && !share;
  const parts = [];
  const zip = zipping ? new Zip((err, chunk) => { if (err) throw err; parts.push(chunk); }) : null;
  for (const [n, item] of list.entries()) {
    progress(n / list.length, list.length > 1 ? `Developing ${n + 1} of ${list.length}: ${item.file.name}` : `Developing ${item.file.name} at full quality…`);
    await ensurePreview(item);
    const filmName = item.settings.film ? R.filmByKey?.[item.settings.film]?.name : '';
    const blob = await developOne(R, item, { maxLong, quality, format, sharpen, wm, fix, up, frame, film: filmName || '', tags: tags?.(item), say: (t) => progress(n / list.length, t) });
    let name = fileName(item, { pattern, n: n + 1, filmName, ext });
    for (let k = 2; used.has(name); k++) name = fileName(item, { pattern, n: n + 1, filmName, ext }).replace(/(\.\w+)$/, `-${k}$1`);
    used.add(name);
    if (zipping) {
      const entry = new ZipPassThrough(name);
      zip.add(entry);
      entry.push(new Uint8Array(await blob.arrayBuffer()), true);
    } else files.push(new File([blob], name, { type, lastModified: Date.now() }));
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
