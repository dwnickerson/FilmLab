// Export: decode each photo again at full size, develop it with its edits, save JPEGs
// (plain or with an HDR gain map), AVIF, WebP or 16-bit TIFFs.
// One photo downloads as a .jpg, several as one .zip. Originals are only ever read.
import { decodeRaw, decode, isRaw } from './decode.js';
import { upscale as aiUpscale, upscaleTiles } from './ai.js';
import { CAMERA_NAMES } from './cameranames.js';
const UP_MAX = 36e6;          // AI upscale: at most this many pixels out
// AI upscale of a sw × sh picture to `up`×: the factor it runs at (f, 1 when it doesn't) and why not:
// 'size' (the export isn't bigger than the picture) or 'mp' (even 2× would be past UP_MAX or the GPU's limit);
// 'less' when it runs, but at less than asked. The Export dialog's note says so (main.js upscaleNote).
export function upscalePlan(sw, sh, up, maxLong, limit) {
  const long = Math.max(sw, sh);
  let f = up;
  while (f > 1 && (sw * sh * f * f > UP_MAX || long * f > limit)) f /= 2;
  if (!(up > 1)) return { f: 1, why: '' };
  if (!(maxLong > long * 1.05)) return { f: 1, why: 'size', long };
  if (!(f > 1)) return { f: 1, why: 'mp', mp: sw * sh / 1e6, out: sw * sh * up * up / 1e6, max: UP_MAX / 1e6 };
  return { f, why: f < up ? 'less' : '', max: UP_MAX / 1e6 };
}
import { outputSize, geometry } from './geometry.js';
import { edgeName } from './contact.js';
import { halfToFloat, toHalf } from './half.js';
import { shotTime, exifFields, withShot, withLens, exifSegment, exifTiff, xmpSegment, xmpPacket, withExif, withPpi, tiffFile, webpWithMeta, avifWithMeta } from './exif.js';
import { Zip, ZipPassThrough } from '../vendor/fflate/fflate.js';

// the browser's own encoder: JPEG everywhere, WebP in Chrome, Edge and Firefox (null where it can't)
// free: px is not needed afterwards, so it is let go once the canvas has its own copy (a whole
// picture's memory less while the encoder works; ArrayBuffer.transfer, where the browser has it)
async function encodeJpeg(px, w, h, quality, type = 'image/jpeg', free = false) {
  const data = new ImageData(new Uint8ClampedArray(px.buffer, px.byteOffset, w * h * 4), w, h);
  const letGo = () => { if (free) try { px.buffer.transfer?.(0); } catch { /* keep it */ } };
  if (typeof OffscreenCanvas !== 'undefined') {
    const c = new OffscreenCanvas(w, h);
    const ctx = c.getContext('2d');
    if (ctx) {
      ctx.putImageData(data, 0, 0);
      letGo();
      const b = await c.convertToBlob({ type, quality });
      return b.type === type ? b : null;
    }
  }
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  c.getContext('2d').putImageData(data, 0, 0);
  letGo();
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
  // the rows above, at and below the one being sharpened, as they were: three rows, not a copy of the picture
  const n = w * stride, rows = [px.slice(0, n), px.slice(0, n), px.slice(Math.min(1, h - 1) * n, Math.min(1, h - 1) * n + n)];
  for (let y = 0; y < h; y++) {
    const [up, mid, dn] = rows;
    for (let x = 0; x < w; x++) {
      const l = Math.max(0, x - 1) * stride, r = Math.min(w - 1, x + 1) * stride, m = x * stride;
      for (let c = 0; c < 3; c++) {
        const v = mid[m + c];
        const blur = (4 * v + 2 * (mid[l + c] + mid[r + c] + up[m + c] + dn[m + c]) + up[l + c] + up[r + c] + dn[l + c] + dn[r + c]) / 16;
        px[y * n + m + c] = Math.max(0, Math.min(max, Math.round(v + (v - blur) * amount)));
      }
    }
    // move down a row: the old top row's buffer takes the next row below (as it was: not sharpened yet)
    const next = Math.min(h - 1, y + 2);
    rows[0] = mid; rows[1] = dn; rows[2] = up;
    if (y + 1 < h) up.set(px.subarray(next * n, next * n + n));
  }
}

// ---- 16-bit RGB TIFF, uncompressed, little-endian
// ---- watermark: text drawn with the browser's 2D canvas, blended into the pixels
// (stride 4 RGBA8 or 3 RGB16). Size is a fraction of the picture's long side.
// on: { bg: 'black' | 'white', x, y, w, h } the photo's place when the picture has a border: a watermark that
// sits wholly on the border is printed in the caption's colours, amber on black, dark grey on white
// The photo's place inside a border from the Film tab (Thin white, Instant…), drawn as part of the picture, for the
// watermark (v1.24.4: the owner's name came out white on a Wide white border, hardly seen): null without one.
function filmBorderOn(st, W, H, w, h) {
  const g = geometry(st, W, H);
  if (!g.border) return null;
  const [x, y, rw, rh] = g.border.rect, [r, gr, b] = g.border.col;
  return { bg: 0.2126 * r + 0.7152 * gr + 0.0722 * b > 0.5 ? 'white' : 'black', x: x * w, y: y * h, w: rw * w, h: rh * h };
}

function watermark(px, w, h, stride, max, { text, pos = 'br', size = 0.04, opacity = 0.75 }, on = null) {
  const fs = Math.max(8, Math.round(Math.max(w, h) * size * 0.6));
  const probe = new OffscreenCanvas(1, 1).getContext('2d');
  const font = `600 ${fs}px system-ui, -apple-system, "Segoe UI", sans-serif`;
  probe.font = font;
  const tw = Math.ceil(probe.measureText(text).width), pad = Math.round(fs * 0.6);
  const bw = Math.min(w, tw + pad * 2), bh = Math.min(h, Math.round(fs * 1.6) + pad);
  const margin = Math.round(Math.min(w, h) * 0.03);
  const x0 = pos.endsWith('l') ? margin - pad : pos.endsWith('r') ? w - bw - margin + pad : Math.round((w - bw) / 2);
  const y0 = pos.startsWith('t') ? margin - pad / 2 : pos === 'c' ? Math.round((h - bh) / 2) : h - bh - margin + pad / 2;
  // the text's own box (without the padding): on the border when it misses the photo
  const tx0 = x0 + pad, tx1 = x0 + pad + tw, ty0 = y0 + bh / 2 - fs * 0.6, ty1 = y0 + bh / 2 + fs * 0.6;
  const border = on && (tx1 <= on.x || tx0 >= on.x + on.w || ty1 <= on.y || ty0 >= on.y + on.h);
  const c = new OffscreenCanvas(bw, bh), ctx = c.getContext('2d');
  ctx.font = font; ctx.textBaseline = 'middle';
  if (border) { ctx.fillStyle = on.bg === 'black' ? '#e8a03c' : '#333333'; opacity = 1; }
  else { ctx.shadowColor = 'rgba(0,0,0,0.55)'; ctx.shadowBlur = fs * 0.12; ctx.fillStyle = '#fff'; }
  ctx.fillText(text, pad, bh / 2);
  const m = ctx.getImageData(0, 0, bw, bh).data;
  for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
    const X = Math.round(x0) + x, Y = Math.round(y0) + y;
    if (X < 0 || Y < 0 || X >= w || Y >= h) continue;
    const k = (y * bw + x) * 4, a = (m[k + 3] / 255) * opacity;
    if (!a) continue;
    const i = (Y * w + X) * stride;
    for (let ch = 0; ch < 3; ch++) px[i + ch] = Math.round(px[i + ch] * (1 - a) + (m[k + ch] / 255) * max * a);
  }
}

// Instagram keeps a photo as it is when it is between 1.91:1 and 3:4 (help.instagram.com/1631821640426723);
// anything else it crops. It shows photos 1080 px wide and shrinks a bigger one itself, sharpening as it goes:
// the owner found a full-size file posted that way kept more detail than our 1080 px one (December 2026). So the
// photo goes into the frame at its own pixels (width 'own': ownWidth), between 1080 and 4096 px wide (max: a
// phone's memory for a 45-60 MP photo), and Instagram does the shrinking. Sizes inside a frame are shares of its width.
// frame: { width, mode, bg }:
// mode 'fit' sizes the photo to that width and adds a border only when Instagram would crop it;
// '3:4' and '4:5' put the whole photo, with a margin, in a frame of that shape.
export const IG = { width: 1080, max: 4096, wide: 1.91, tall: 3 / 4 };

// Prints (v1.32.0; the owner picked mockup A: For print… in the Size menu, both fits, every size listed, a fine-art
// print on the chosen paper). The file is the paper at 300 pixels per inch, turned the way the photo is.
export const PPI = 300;
// Print sizes (v1.32.0; v1.34.1: every size CVS, Walgreens and Walmart print, from the owner's list), grouped as the shops do
export const PAPER_GROUPS = ['Wallets and small', 'Standard and digital ratios', 'Squares', 'Posters and panoramic', 'Office paper'];
// posters from 20 × 24 up are made at 200 ppi (a 24 × 36 at 300 would be 78 MP, too much for a phone; labs print posters
// from 150–200 ppi), everything else at PPI
const P = (key, name, w, h, g, ppi = PPI) => ({ key, name, in: [w, h], group: PAPER_GROUPS[g], ppi });
export const PAPERS = [
  P('2x3', '2 × 3 in (wallet)', 2, 3, 0), P('2.5x3.5', '2.5 × 3.5 in (wallet)', 2.5, 3.5, 0),
  P('4x5.3', '4 × 5.3 in (true digital, 3:4)', 4, 16 / 3, 1), P('4x6', '4 × 6 in', 4, 6, 1), P('5x7', '5 × 7 in', 5, 7, 1),
  P('6x8', '6 × 8 in', 6, 8, 1), P('8x10', '8 × 10 in', 8, 10, 1), P('8x12', '8 × 12 in', 8, 12, 1),
  P('4x4', '4 × 4 in', 4, 4, 2), P('5x5', '5 × 5 in', 5, 5, 2), P('6x6', '6 × 6 in', 6, 6, 2), P('8x8', '8 × 8 in', 8, 8, 2),
  P('12x12', '12 × 12 in', 12, 12, 2),
  P('11x14', '11 × 14 in', 11, 14, 3), P('12x16', '12 × 16 in', 12, 16, 3), P('12x18', '12 × 18 in', 12, 18, 3),
  P('16x20', '16 × 20 in', 16, 20, 3), P('20x24', '20 × 24 in', 20, 24, 3, 200), P('20x30', '20 × 30 in', 20, 30, 3, 200),
  P('24x36', '24 × 36 in', 24, 36, 3, 200), P('8x20', '8 × 20 in (panoramic)', 8, 20, 3),
  P('8.5x11', '8.5 × 11 in (Letter)', 8.5, 11, 4), P('a4', 'A4 (21 × 29.7 cm)', 210 / 25.4, 297 / 25.4, 4), P('a3', 'A3 (29.7 × 42 cm)', 297 / 25.4, 420 / 25.4, 4),
];
export const paperOf = (key) => PAPERS.find((p) => p.key === key) || PAPERS.find((p) => p.key === '8x10');
export const paperPpi = (key) => paperOf(key).ppi;
// the paper in pixels, upright for an upright photo (or a square one), on its side for a wide one
export function paperPx(key, pw, ph, scale = 1) {
  const [a, b] = paperOf(key).in, q = paperPpi(key), px = (v) => Math.max(1, Math.round(v * q * scale));
  return pw > ph ? [px(b), px(a)] : [px(a), px(b)];
}
// Where the photo goes on the paper. fill: the photo covers the paper (virt, the size it is drawn at; part, the piece of
// it the paper shows). whole: the whole photo inside an even white margin (5% of the paper's short side). With a caption
// or a fine-art print, that framed picture as big as fits, in the middle (frame.long set for frameLayout).
export function printLayout(pw, ph, print, frame = null, scale = 1) {
  const [PW, PH] = paperPx(print.paper, pw, ph, scale);
  if (frame) {
    const L1 = frameLayout(pw, ph, { ...frame, long: 1000 });
    return { PW, PH, frame: { ...frame, long: Math.floor(1000 * Math.min(PW / L1.FW, PH / L1.FH)) } };
  }
  if (print.fit === 'fill') {
    const s = Math.max(PW / pw, PH / ph), vw = Math.round(pw * s), vh = Math.round(ph * s);
    return { PW, PH, fill: true, virt: [vw, vh], part: [(vw - PW) / 2 / vw, (vh - PH) / 2 / vh, PW / vw, PH / vh], w: PW, h: PH, x: 0, y: 0, shownW: vw };
  }
  const m = Math.round(0.05 * Math.min(PW, PH)), s = Math.min((PW - 2 * m) / pw, (PH - 2 * m) / ph);
  const w = Math.max(1, Math.round(pw * s)), h = Math.max(1, Math.round(ph * s));
  return { PW, PH, w, h, x: Math.round((PW - w) / 2), y: Math.round((PH - h) / 2), shownW: w };
}
// a picture (RGBA 8-bit, or RGB 16-bit) put in the middle of the paper
function onPaper(px, w, h, PW, PH, x, y, ch, val) {
  const out = ch === 4 ? new Uint8ClampedArray(PW * PH * 4) : new Uint16Array(PW * PH * 3);
  out.fill(val);
  if (ch === 4) for (let i = 3; i < out.length; i += 4) out[i] = 255;
  for (let r = 0; r < h; r++) out.set(px.subarray(r * w * ch, (r + 1) * w * ch), ((y + r) * PW + x) * ch);
  return out;
}
// the frame's width when the photo (pw × ph, its own pixels) goes in at its own size
export function ownWidth(pw, ph, frame) {
  const at = frameLayout(pw, ph, { ...frame, width: IG.width });
  return Math.max(IG.width, Math.min(IG.max, Math.round(IG.width * pw / at.w)));
}
const sized = (pw, ph, frame) => (frame?.width === 'own' ? { ...frame, width: ownWidth(pw, ph, frame) } : frame);
export function frameLayout(pw, ph, { width = IG.width, mode = 'fit', caption = false, camera = false, long = 0 } = {}) {
  const a = pw / ph;
  // a caption: a band under the photo, with a margin round it, for any export size
  // a fine-art print (v1.25.0, the owner picked mockup B): white paper with an even margin round the photo and room
  // under it for the title and the name; shares of the photo's long side, from the mockup (52 and 96 px for 822)
  if (mode === 'art') {
    const M = 0.0632, B = 0.117, P = Math.max(pw, ph);
    const s = long / Math.max(pw + 2 * M * P, ph + (M + B) * P);
    const w = Math.round(pw * s), h = Math.round(ph * s), m = Math.round(M * P * s), band = Math.round(B * P * s);
    return { FW: w + 2 * m, FH: h + m + band, w, h, x: m, y: m, u: Math.max(w, h), band };
  }
  if (mode === 'caption') {
    const m = Math.round(long * 0.03), band = Math.round(long * 0.075);
    const s = Math.min((long - 2 * m) / pw, (long - m - band) / ph);
    const w = Math.round(pw * s), h = Math.round(ph * s);
    return { FW: w + 2 * m, FH: h + m + band, w, h, x: m, y: m, u: long };
  }
  let FW = width, FH, margin = 0;
  if (caption || camera) {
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

// The camera line from the photo's EXIF: "FUJIFILM X100 · 35MM" and "F/9 · 1/750 · ISO 200".
// null when the photo has none (a screenshot, a picture from the web).
// a focal length as printed: whole mm from 20 mm up, a tenth below (a compact's 4.6 mm, not 5)
export const mmText = (mm) => `${mm >= 20 ? Math.round(mm) : +mm.toFixed(1)}mm`;
// Cameras whose files carry a code instead of the name on the body: "FUJIFILM X-HF1" is the X half (v1.24.2), "SONY
// ILCE-7M2" the A7 II (v1.24.3; the names from Lensfun, js/cameranames.js). Only what's shown and printed; the exported
// file's Model tag stays the camera's own, which other apps look cameras up by.
export function modelName(model, make = '') {
  const m = String(model || '').trim(), mk = String(make || '').trim().toLowerCase().split(/[\s,]+/)[0];
  if (!mk) return m;
  const code = m.toLowerCase().startsWith(mk + ' ') ? m.slice(mk.length + 1) : m;
  return CAMERA_NAMES[`${mk}|${code.toLowerCase()}`] || m;
}

export function cameraLine(f = {}) {
  let make = String(f.make || '').replace(/\b(corporation|corp\.?|co\.,? ?ltd\.?|company|imaging|optical|electronics)\b/gi, '').replace(/[\s,]+$/, '').trim();
  let model = modelName(f.model, f.make);
  if (make && model.toLowerCase().startsWith(make.split(/\s/)[0].toLowerCase())) make = '';   // "Canon" + "Canon EOS R5"
  const body = [make, model].filter(Boolean).join(' ');
  // the 35 mm equivalent when the file gives it (a Fujifilm X half: 10.8 mm frames like 32 mm), else the lens's own,
  // to a tenth when it is short (v1.20.4)
  // (v1.24.1: or worked out from the sensor size when the file doesn't say, rounded to whole mm as the tag would be)
  const mm = f.focal35 > 0 ? f.focal35 : f.focal35est > 0 ? Math.round(f.focal35est) : f.focal > 0 ? f.focal : 0;
  const focal = mm ? mmText(mm).toUpperCase() : '';
  const ap = f.aperture > 0 ? `F/${+f.aperture.toFixed(1)}` : '';
  const sh = f.shutter > 0 ? (f.shutter < 0.3 ? `1/${Math.round(1 / f.shutter)}` : `${+f.shutter.toFixed(1)}S`) : '';
  const iso = f.iso > 0 ? `ISO ${Math.round(f.iso)}` : '';
  const camera = [body, focal].filter(Boolean).join(' · ').toUpperCase(), settings = [ap, sh, iso].filter(Boolean).join(' · ');
  return camera || settings ? { camera, settings } : null;
}

// The caption under the photo, like the printing on a film's edge, in capitals, lined up with
// the photo's edges, in the app's IBM Plex Mono; amber on a black frame, dark grey on a white one.
//   film caption:          FILMLAB ........................................ FILM
//   film and camera:       FILMLAB    FUJIFILM X100 · 35MM · F/9 · 1/750 · ISO 200    FILM
//   camera only:           FUJIFILM X100 · 35MM ........................ F/9 · 1/750 · ISO 200
//   half-frame diptych:    FILMLAB .......... HALF FRAME · 3 / 3A .......... FILM (one film, or none)
//   on two films:          FILMLAB .... FILM 1 .... HALF FRAME · 3 / 3A .... FILM 2 (each under its photo)
// The fine-art caption under the photo (v1.25.0, mockup B): the title centred in Cormorant Garamond italic, and under it
// the name and the year in spaced capitals, dark grey on white. Sizes are shares of the photo's long side (26 and 12 px
// for 822 in the mockup); a line too long for the paper is made smaller.
async function drawArt(px, L, { title = '', name = '', year = '' }) {
  const by = [name.toUpperCase(), year].filter(Boolean).join(' · ');
  if (!title && !by) return;
  const tf = (n) => `italic 500 ${n}px "Cormorant Garamond", Georgia, serif`, nf = (n) => `500 ${n}px "Cormorant Garamond", Georgia, serif`;
  let ts = Math.max(10, Math.round(L.u * 0.0316)), ns = Math.max(8, Math.round(L.u * 0.0146));
  try { await Promise.all([document.fonts?.load(tf(ts), title || 'A'), document.fonts?.load(nf(ns), by || 'A')]); } catch { /* the fallback font will do */ }
  const c = new OffscreenCanvas(L.FW, L.band), g = c.getContext('2d');
  g.fillStyle = '#333333'; g.textBaseline = 'middle';
  const room = L.FW - 2 * L.x;
  // spaced capitals drawn a letter at a time (canvas letterSpacing isn't in every Safari)
  const spaced = (text, size, y) => {
    g.font = nf(size);
    const sp = size * 0.28, ws = [...text].map((ch) => g.measureText(ch).width);
    const width = ws.reduce((a, b) => a + b, 0) + sp * (ws.length - 1);
    let x = (L.FW - width) / 2;
    [...text].forEach((ch, i) => { g.fillText(ch, x, y); x += ws[i] + sp; });
    return width;
  };
  if (title) {
    g.font = tf(ts);
    const tw = g.measureText(title).width;
    if (tw > room) { ts = Math.floor(ts * room / tw); g.font = tf(ts); }
    g.textAlign = 'center'; g.fillText(title, L.FW / 2, L.band * (by ? 0.42 : 0.5)); g.textAlign = 'left';
  }
  if (by) {
    g.font = nf(ns);
    const w0 = [...by].reduce((a, ch) => a + g.measureText(ch).width, 0) + ns * 0.28 * (by.length - 1);
    if (w0 > room) ns = Math.floor(ns * room / w0);
    spaced(by, ns, L.band * (title ? 0.69 : 0.5));
  }
  const d = g.getImageData(0, 0, L.FW, L.band).data, y0 = L.FH - L.band;
  for (let i = 0; i < d.length; i += 4) {
    const a = d[i + 3] / 255;
    if (!a) continue;
    const k = (y0 * L.FW) * 4 + i;
    for (let ch = 0; ch < 3; ch++) px[k + ch] = Math.round(px[k + ch] * (1 - a) + d[i + ch] * a);
  }
}

async function drawCaption(px, L, film, black, { caption = true, cam = null, mid = null, films = null, halves = null } = {}) {
  const both = caption && cam;
  const size = (k) => Math.max(9, Math.round(L.u * k)), font = (n) => `500 ${n}px "IBM Plex Mono", ui-monospace, monospace`;
  let fs = size(both ? 0.016 : 0.0205);
  try { await document.fonts?.load(font(fs), 'FILMLAB'); } catch { /* the fallback font will do */ }
  const c = new OffscreenCanvas(L.FW, L.FH), ctx = c.getContext('2d');
  ctx.putImageData(new ImageData(px, L.FW, L.FH), 0, 0);
  const y = L.y + L.h + Math.round(Math.min(L.u * 0.042, (L.FH - L.y - L.h) / 2));   // just under the photo
  // one colour for every line, as a film's edge printing (v1.20.8: the camera line was a dimmer shade; the owner found it distracting)
  const ink = black ? '#e8a03c' : '#333333';
  ctx.textBaseline = 'middle';
  const put = (text, x, align, color, n = fs) => { ctx.font = font(n); ctx.textAlign = align; ctx.fillStyle = color; ctx.fillText(text, x, y); };
  const wid = (text, n = fs) => { ctx.font = font(n); return ctx.measureText(text).width; };
  if (films?.length === 2 && halves?.length === 2 && mid) {
    // a diptych on two films (mockup R): each film centred under its own photo, the frame numbers under the gap
    //   FILMLAB ...... KODAK GOLD 200 ...... HALF FRAME · 1 / 1A ...... EKTACHROME 100 VS
    put('FILMLAB', L.x, 'left', ink);
    const gapC = (halves[0][0] + halves[0][1] + halves[1][0]) / 2, lw = wid('FILMLAB');
    const slots = (t, n) => { const w = wid(t, n); return [[L.x + lw + fs * 2, gapC - w / 2 - fs * 2], [gapC + w / 2 + fs * 2, L.x + L.w]]; };
    // the frame numbers: in full, or only the numbers when a film would get under a third of its photo
    let text = mid[0];
    if (slots(text, fs).some(([a, b]) => b - a < halves[0][1] / 3)) text = mid[1];
    put(text, gapC, 'center', ink);
    for (const [k, [a, b]] of slots(text, fs).entries()) {
      let n = fs;
      ctx.font = font(n);
      let name = edgeName(ctx, films[k], b - a);
      while (n > Math.round(fs * 0.7) && wid(name, n) > b - a) n--;
      const tw = wid(name, n), c = halves[k][0] + halves[k][1] / 2;
      put(name, Math.min(b - tw / 2, Math.max(a + tw / 2, c)), 'center', ink, n);   // centred under its photo, kept clear of the rest
    }
    px.set(ctx.getImageData(0, 0, L.FW, L.FH).data);
    return;
  }
  let right = caption ? (film || '').toUpperCase() : cam.settings;
  if (films?.length) {
    // two halves on different films: both names, each shortened (as on the contact sheet) if they don't fit
    ctx.font = font(fs);
    const each = (L.w * 0.42 - ctx.measureText(' / ').width * (films.length - 1)) / films.length;
    right = films.map((f) => edgeName(ctx, f, each)).join(' / ');
  }
  const left = caption ? 'FILMLAB' : cam.camera;
  if (!caption && (!left || !right)) {                      // camera only, one half missing: it goes on the left
    put(left || right, L.x, 'left', ink);
  } else {
    // camera only: both halves shrink together if they would meet
    if (!caption) while (fs > size(0.011) && wid(left) + wid(right) + fs * 2 > L.w) fs--;
    put(left, L.x, 'left', ink);
    if (right) put(right, L.x + L.w, 'right', ink);
  }
  if (mid) {
    // the frame numbers in the middle, smaller (down to 70%) or only the numbers if they must
    const lw = wid(left), rw = wid(right), room = L.w - lw - rw - fs * 4;
    let text = mid[0], n = fs;
    while (n > Math.round(fs * 0.7) && wid(text, n) > room) n--;
    if (wid(text, n) > room && mid[1]) { text = mid[1]; n = fs; while (n > Math.round(fs * 0.7) && wid(text, n) > room) n--; }
    if (wid(text, n) <= room) {
      // under the gap between the photos; between the two ends of the line if it would touch them there
      const tw = wid(text, n), c = L.x + L.w / 2;
      const fits = c - tw / 2 >= L.x + lw + fs * 2 && c + tw / 2 <= L.x + L.w - rw - fs * 2;
      put(text, fits ? c : L.x + lw + (L.w - lw - rw) / 2, 'center', ink, n);
    }
  }
  if (both) {
    // the camera in the middle, smaller (down to 70%) and then without the camera body if it must
    const room = L.w - wid('FILMLAB') - wid((film || '').toUpperCase()) - fs * 4;
    const full = [cam.camera, cam.settings].filter(Boolean).join(' · ');
    let text = full, n = fs;
    while (n > Math.round(fs * 0.7) && wid(text, n) > room) n--;
    if (wid(text, n) > room) { text = cam.settings || cam.camera; n = fs; while (n > Math.round(fs * 0.7) && wid(text, n) > room) n--; }
    if (wid(text, n) <= room) {
      const lw = wid('FILMLAB'), rw = wid((film || '').toUpperCase());
      put(text, L.x + lw + (L.w - lw - rw) / 2, 'center', ink, n);   // centred in the space between, smaller
    }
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
  // (not the full-size copies the editor keeps with it: they would stay in memory for nothing)
  const { base, den, denP, preBlur, ...rest } = img;
  return { ...rest, width: ow, height: oh, half: out, fullW: img.fullW || W, fullH: img.fullH || H };
}

// A half-frame diptych: two photos side by side, each cut to an upright 3:4 (its own crop, or the
// middle of it), in a black or white border with the caption line under them, as half-frame
// cameras put two pictures in one 35 mm frame. Sizes are shares of U, the width of a pair.
export const DIP = { m: 0.045, gap: 0.012, band: 0.085, half: (1 - 2 * 0.045 - 0.012) / 2 };
// The film names under a diptych: one name when both halves are on the same film, none when neither
// has one, otherwise each half's in order, left then right, "No film" for a half without one.
export function halfFrameFilms(names) {
  if (new Set(names).size === 1) return names[0] ? [names[0]] : [];
  return names.map((n) => n || 'No film');
}
// settings.half: [x, y] where the upright 3:4 piece sits in the photo's crop, -1..1 across the room left
// on each side (dragged on the Export preview, v1.22.0); none: the middle
export const halfOf = (item) => Object.assign(Object.create(item), { settings: { ...item.settings, aspect: 'halfframe', border: null,
  ...(item.settings.half ? { cropX: item.settings.half[0], cropY: item.settings.half[1] } : {}) } });

// one half's size: from the export size (the width of the pair), else the smaller photo's own 3:4 piece
function dipSize(R, halves, maxLong) {
  let hw = Number.isFinite(maxLong) && maxLong > 0 ? Math.round(maxLong * DIP.half)
    : Math.min(...halves.map((h) => outputSize(h.settings, h.img.fullW || h.img.width, h.img.fullH || h.img.height)[0]));
  hw = Math.max(16, Math.min(hw, Math.floor(R.maxTex * 3 / 4)));
  const hh = Math.round(hw * 4 / 3), U = hw / DIP.half;
  const m = Math.round(U * DIP.m), gap = Math.round(U * DIP.gap), band = Math.round(U * DIP.band);
  return { hw, hh, U, m, gap, W: 2 * m + halves.length * hw + (halves.length - 1) * gap, H: m + hh + band };
}

// preview: the same layout from the picture already open (item.img, with its AI fixes), at the
// size asked, and the pixels back instead of a file: for the preview in the Export dialog
// A fine-art print is its own white paper: the Film tab's border is left out (v1.25.1, the owner: a Wide white border
// doubled the margin). The same photo with noBorder, as the crop view draws it.
const artItem = (item, frame) => frame?.mode === 'art' && item.settings?.border
  ? Object.assign(Object.create(item), { settings: { ...item.settings, noBorder: true } }) : item;
async function developOne(R, item, opts) {
  if (!opts.halfFrame && !opts.pixels) item = artItem(item, opts.frame);
  let { maxLong, quality, format = 'jpeg', sharpen = 0, wm = null, fix = null, blur = null, up = 1, say = null, tags = null, frame = null, film = '', halfFrame = null, pixels = false, preview = false, print = null, printScale = 1 } = opts;   // (frame is filled in below)
  if (halfFrame || format === 'hdr') print = null;   // a print is one photo, not a diptych; not an HDR file
  let pl = null;      // where the photo goes on the paper
  if (halfFrame && format !== 'tiff16' && format !== 'hdr') {
    // halfFrame: { pair: the second photo or null (the last of an odd number), bg, n, films, camera }
    const halves = [item, halfFrame.pair].filter(Boolean).map(halfOf);
    const { hw, hh, U, m, gap, W, H } = dipSize(R, halves, maxLong);
    const c = new OffscreenCanvas(W, H), g = c.getContext('2d');
    g.fillStyle = halfFrame.bg === 'black' ? '#000' : '#fff'; g.fillRect(0, 0, W, H);
    for (const [k, h] of halves.entries()) {
      const pic = await developOne(R, h, { ...opts, halfFrame: null, frame: null, wm: null, pixels: true, maxLong: hh, print: null });
      const t = new OffscreenCanvas(pic.w, pic.h); t.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(pic.px.buffer, pic.px.byteOffset, pic.w * pic.h * 4), pic.w, pic.h), 0, 0);
      g.imageSmoothingQuality = 'high';
      g.drawImage(t, m + k * (hw + gap), m, hw, hh);     // (the same size, unless a photo is smaller than asked)
    }
    if (halfFrame.camera) {
      // camera info (mockup C): each photo's camera and exposure along the top edge, above it, like the
      // printing on a film's edge; in the caption's colour, one size for both, small enough to fit over its photo
      const lines = await Promise.all(halves.map(async (h) => {
        const cl = cameraLine(withShot(withLens(await exifFields(h.file, h.img).catch(() => ({})), h.settings), h.shot));
        return cl ? [cl.camera, cl.settings].filter(Boolean).join(' · ') : '';
      }));
      const font = (n) => `500 ${n}px "IBM Plex Mono", ui-monospace, monospace`;
      let fs = Math.max(9, Math.round(Math.round(U * 0.88 * 0.0205) * 0.78));
      try { await document.fonts?.load(font(fs), 'FILMLAB'); } catch { /* the fallback font will do */ }
      g.font = font(fs);
      while (fs > 8 && lines.some((t) => g.measureText(t).width > hw * 0.96)) g.font = font(--fs);
      g.fillStyle = halfFrame.bg === 'black' ? '#e8a03c' : '#333333';   // the caption's colour
      g.textBaseline = 'middle'; g.textAlign = 'left';
      for (const [k, t] of lines.entries()) if (t) g.fillText(t, m + k * (hw + gap), m / 2 + 0.008 * U);
    }
    const px = new Uint8ClampedArray(g.getImageData(0, 0, W, H).data.buffer);
    const L = { FW: W, FH: H, x: m, y: m, w: W - 2 * m, h: hh, u: U * 0.88 };
    const n = halfFrame.n, mid = halfFrame.pair ? [`HALF FRAME · ${n} / ${n}A`, `${n} / ${n}A`] : [`HALF FRAME · ${n}`, `${n}`];
    await drawCaption(px, L, '', halfFrame.bg === 'black', { caption: true, mid, films: halfFrame.films, halves: halves.map((_, k) => [m + k * (hw + gap), hw]) });
    if (wm) watermark(px, W, H, 4, 255, wm, { bg: halfFrame.bg, x: m, y: m, w: W - 2 * m, h: hh });
    return preview ? { px, w: W, h: H } : encode8(px, W, H);
  }
  const limit = R.maxTex;
  let img;
  // for a smaller RAW export the quick half-size decode has pixels enough
  const halfDecode = isRaw(item.file) && !item.img.fallback && Number.isFinite(maxLong) && maxLong * 1.15 <= Math.max(item.img.fullW, item.img.fullH) / 2;
  // zoomed in, the full-size picture is already here (main.js ensureFull): used again, not decoded a
  // second time beside it. Its unedited pixels (base), and AI denoise's, go through the fixes as a
  // fresh decode would. Not with lens blur, which hands its pixels to a worker (the copy would go).
  const full = item.full;
  if (preview) img = item.img;
  else if (full?.base && !halfDecode && !(item.settings.lensBlur?.amount > 0) && !!full.recover === !!(isRaw(item.file) && item.settings.recover) && !!full.toneMap === !!(item.settings.appleTone && full.meta?.toneMap)) {
    img = { ...full, half: full.base, fixSig: undefined, fixTok: undefined, preBlur: undefined, denP: undefined };
  } else if (isRaw(item.file)) {
    img = await decodeRaw(item.file, { full: !halfDecode, maxLong: Math.min(limit, halfDecode ? limit : Infinity), recover: !!item.settings.recover, toneMap: !!item.settings.appleTone });
  } else {
    img = await decode(item.file, { maxLong: limit });
  }
  if (!preview) img.baseEV = item.img.baseEV;   // the same metering as the preview, so it looks the same
  if (fix && !preview) await fix(item, img);   // AI denoise and removed objects (main.js); lens blur comes later
  if (up > 1 && !preview) {
    // only when the export is to be bigger than the picture, and not past UP_MAX or the GPU's limit
    const { f } = upscalePlan(img.width, img.height, up, maxLong, limit);
    if (f > 1) {
      const tiles = upscaleTiles(img.width, img.height);
      const big = await aiUpscale(img, f, (done, total, text) => say?.(text || `${item.file.name}: AI upscale ${f}×, ${done} of ${total || tiles}…`));
      big.baseEV = img.baseEV;
      img = big;
    }
  }
  {
    // how many source pixels go into one output pixel (across the picture as cropped)
    const [pw, ph] = outputSize(item.settings, img.width, img.height);
    if (frame?.mode === 'caption' || frame?.mode === 'art') frame = { ...frame, long: Number.isFinite(maxLong) && maxLong > 0 ? maxLong : Math.max(pw, ph) };
    frame = sized(pw, ph, frame);
    if (format === 'tiff16') frame = null;          // (no frames on a 16-bit TIFF, as before)
    if (print) { pl = printLayout(pw, ph, print, frame, printScale); if (pl.frame) frame = pl.frame; }
    const want = frame && format !== 'tiff16' && format !== 'hdr' ? frameLayout(pw, ph, frame).w : pl ? pl.shownW : outputSize(item.settings, img.width, img.height, maxLong)[0];
    const k = pw / want;
    if (k > 1.05 && !preview) img = resampleHalf(img, Math.max(1, Math.round(img.width / k)), Math.max(1, Math.round(img.height / k)));
  }
  // Lens blur at the size being exported: it scales with the picture (the same look), and a
  // phone has the memory for a 2048 px blur, not for a full-size one first (main.js)
  if (blur && !preview) img = (await blur(item, img)) || img;
  R.setImage(img);
  if (!preview) { R.letGo(item.settings); img = { width: img.width, height: img.height }; }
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
    if (frame.mode === 'art') {
      const year = String((await meta()).time || '').slice(0, 4);
      await drawArt(px, L, { title: String(item.shot?.title || '').trim(), name: String(frame.name || '').trim(), year: /^\d{4}$/.test(year) ? year : '' });
      if (wm) watermark(px, w, h, 4, 255, wm, { bg: 'white', x: L.x, y: L.y, w: L.w, h: L.h });
      return paper(px, w, h, 255);
    }
    let cam = frame.camera ? cameraLine(await meta()) : null;
    const caption = frame.caption !== false && (frame.caption || frame.mode === 'caption');
    // a film typed in (a film camera): in the film's place with the caption on, else after the ISO
    const stock = String(item.shot?.film || '').trim().toUpperCase();
    if (frame.camera && !caption && stock) cam = { camera: cam?.camera || '', settings: [cam?.settings, stock].filter(Boolean).join(' · ') };
    if (caption || cam) await drawCaption(px, L, film, frame.bg === 'black', { caption, cam });
    if (wm) watermark(px, w, h, 4, 255, wm, { bg: frame.bg === 'black' ? 'black' : 'white', x: L.x, y: L.y, w: L.w, h: L.h });
    return paper(px, w, h, bg);
  }
  if (pl) {
    // a print without a caption: the photo filling the paper, or whole in a white margin
    const [pw, ph] = outputSize(item.settings, img.width, img.height);
    const P = printLayout(pw, ph, print, null, printScale), flt = format === 'tiff16' && !preview, ch = flt ? 3 : 4, top = flt ? 65535 : 255;
    let px = R.render(item.settings, item.lens, P.fill ? { w: P.PW, h: P.PH, read: true, float: flt, virt: P.virt, part: P.part } : { w: P.w, h: P.h, read: true, float: flt });
    sharpenOut(px, P.w, P.h, ch, amount, top);
    if (!P.fill) px = onPaper(px, P.w, P.h, P.PW, P.PH, P.x, P.y, ch, top);
    if (wm) watermark(px, P.PW, P.PH, ch, top, wm, P.fill ? null : { bg: 'white', x: P.x, y: P.y, w: P.w, h: P.h });
    if (flt) return tiffFile(px, P.PW, P.PH, await meta(), xmpPacket(xmpTags()));
    if (!(px instanceof Uint8ClampedArray)) px = new Uint8ClampedArray(px.buffer, px.byteOffset, px.length);
    return preview ? { px, w: P.PW, h: P.PH } : encode8(px, P.PW, P.PH);
  }
  if (format === 'tiff16' && !preview) {
    const px = R.render(item.settings, item.lens, { w, h, read: true, float: true });
    sharpenOut(px, w, h, 3, amount, 65535);
    if (wm) watermark(px, w, h, 3, 65535, wm, filmBorderOn(item.settings, img.width, img.height, w, h));
    return tiffFile(px, w, h, await meta(), xmpPacket(xmpTags()));
  }
  const px = R.render(item.settings, item.lens, { w, h, read: true });
  sharpenOut(px, w, h, 4, amount, 255);
  if (pixels) return { px, w, h };          // one half of a diptych: put together by the caller
  if (wm) watermark(px, w, h, 4, 255, wm, filmBorderOn(item.settings, img.width, img.height, w, h));
  if (preview) return { px, w, h };
  return encode8(px, w, h);
  // the title typed for the photo and, on a fine-art print, the name: in the file's XMP too (dc:title, dc:creator)
  function xmpTags() { return { ...(tags || {}), title: String(item.shot?.title || '').trim(), creator: frame?.mode === 'art' ? String(frame.name || '').trim() : '' }; }
  // a framed picture (caption, fine-art print) on the paper, in its middle
  function paper(px, w, h, val) {
    if (pl) { px = onPaper(px, w, h, pl.PW, pl.PH, Math.floor((pl.PW - w) / 2), Math.floor((pl.PH - h) / 2), 4, val); w = pl.PW; h = pl.PH; }
    return preview ? { px, w, h } : encode8(px, w, h);
  }
  async function meta() {
    let f = {};
    try { f = await exifFields(item.file, item.img); } catch { /* none */ }
    return { ...withShot(withLens(f, item.settings), item.shot), caption: tags?.caption, comment: tags?.comment, artist: frame?.mode === 'art' ? String(frame.name || '').trim() : '', ppi: pl ? paperPpi(print.paper) : 0 };
  }
  async function encode8(px, w, h) {
  // the camera details, the film and the edits go into every format: EXIF and XMP
  if (format === 'avif' || format === 'webp') {
    const pic = format === 'avif' ? await encodeWasm(px, w, h, quality, 'avif')
      : (await encodeJpeg(px, w, h, quality, 'image/webp')) || await encodeWasm(px, w, h, quality, 'webp');
    try {
      const ex = exifTiff(await meta(), w, h), x = xmpPacket(xmpTags());
      return format === 'avif' ? await avifWithMeta(pic, ex, x) : await webpWithMeta(pic, ex, x, w, h);
    } catch { return pic; }      /* camera details are nice to have, not worth failing for */
  }
  let jpeg = await encodeJpeg(px, w, h, quality, 'image/jpeg', true);
  if (pl) jpeg = await withPpi(jpeg, paperPpi(print.paper));
  // (the HDR JPEG's XMP is the gain map's: a JPEG holds one XMP packet, so keywords stay out of it)
  try { jpeg = await withExif(jpeg, exifSegment(await meta(), w, h), format === 'hdr' ? null : xmpSegment(xmpTags())); }
  catch { /* camera details are nice to have, not worth failing for */ }
  if (format === 'hdr') return (await hdrJpeg(R, item, jpeg, w, h, quality)) || jpeg;
  return jpeg;
  }
}

// share: returns the files (no download, no zip) for the phone's share sheet
// layout 'halfframe': the photos in pairs, in order (1 and 2, 3 and 4…), one diptych a file;
// an odd last photo goes on its own, in the same border
// The files an export makes: [photo, null] each, or [photo, its pair] for half-frame diptychs
export function exportJobs(list, { layout = 'single', format = 'jpeg' } = {}) {
  const pairs = layout === 'halfframe' && list.length > 1 && format !== 'tiff16' && format !== 'hdr';
  return pairs ? Array.from({ length: Math.ceil(list.length / 2) }, (_, k) => [list[2 * k], list[2 * k + 1] || null]) : list.map((i) => [i, null]);
}
const filmOf = (R, i) => (i.settings.film ? R.filmByKey?.[i.settings.film]?.name || '' : '');
// the film printed on a border: the one typed in for a film camera, else the look's
// expired film (v1.34.0): " · exp. YEAR", the year the photo was taken less the years past the date (the owner: yes)
const takenYear = (i) => +(shotTime(i.shot?.time) || '').slice(0, 4) || (i.info?.time ? new Date(i.info.time).getFullYear() : 0) || new Date(i.file?.lastModified || Date.now()).getFullYear();
const expiredNote = (i) => (i.settings.film && i.settings.expired > 0 ? ` · exp. ${takenYear(i) - i.settings.expired}` : '');
export const printedFilm = (R, i) => { const f = String(i.shot?.film || '').trim() || filmOf(R, i); return f ? f + expiredNote(i) : f; };
const halfFrameOf = (R, [item, pair], n, bg, camera = false) => ({ pair, bg, n, camera, films: halfFrameFilms([item, pair].filter(Boolean).map((i) => printedFilm(R, i))) });

// The preview of file k of an export (its pictures must be open: item.img), about `long` px:
// { px, w, h } RGBA, and the size the real file will have
export async function previewExport(R, jobs, k, opts, long = 1000) {
  const job = jobs[k], dip = !!job[1] || (opts.layout === 'halfframe' && jobs.length > 1 && opts.format !== 'tiff16' && opts.format !== 'hdr');
  const ig = opts.frame && opts.frame.mode !== 'caption';
  const pr = !dip && opts.print && opts.format !== 'hdr' ? opts.print : null;
  const o = { format: opts.format, sharpen: opts.sharpen, wm: opts.watermark, frame: dip ? null : ig ? { ...opts.frame, width: IG.width } : opts.frame, preview: true,   // (the same frame, drawn smaller)
    print: pr, printScale: pr ? long / (Math.max(...paperOf(pr.paper).in) * paperPpi(pr.paper)) : 1,
    maxLong: ig ? opts.maxLong : long, film: printedFilm(R, job[0]), halfFrame: dip ? halfFrameOf(R, job, k + 1, opts.bg, !!opts.frame?.camera) : null };
  const pic = await developOne(R, job[0], o);
  return { ...pic, size: exportSize(R, job, opts, dip) };
}
// the width and height the exported file will have
function exportSize(R, [item, pair], { maxLong, frame = null, format = 'jpeg', up = 1, print = null }, dip) {
  if (!dip) item = artItem(item, frame);
  const flat = format === 'tiff16' || format === 'hdr';
  if (dip && !flat) { const { W, H } = dipSize(R, [item, pair].filter(Boolean).map(halfOf), maxLong); return [W, H]; }
  const limit = R.maxTex;
  let sw = item.img.fullW || item.img.width, sh = item.img.fullH || item.img.height;
  const c = Math.min(1, limit / Math.max(sw, sh)); sw = Math.round(sw * c); sh = Math.round(sh * c);
  if (up > 1) {   // as developOne: only when the export is to be bigger than the picture
    const { f } = upscalePlan(sw, sh, up, maxLong, limit);
    if (f > 1) { sw *= f; sh *= f; }
  }
  if (print && !dip && format !== 'hdr') return paperPx(print.paper, ...outputSize(item.settings, sw, sh));
  if (frame && !flat) {
    const [pw, ph] = outputSize(item.settings, sw, sh);
    const fr = frame.mode === 'caption' || frame.mode === 'art' ? { ...frame, long: Number.isFinite(maxLong) && maxLong > 0 ? maxLong : Math.max(pw, ph) } : sized(pw, ph, frame);
    const L = frameLayout(pw, ph, fr);
    return [L.FW, L.FH];
  }
  return outputSize(item.settings, sw, sh, maxLong);
}

// How sharp a print of this photo will be: its own pixels (after AI upscale, if it runs) per inch of the photo on paper
export function printPpi(R, item, { print, frame = null, up = 1 }) {
  item = artItem(item, frame);
  const limit = R.maxTex;
  let sw = item.img.fullW || item.img.width, sh = item.img.fullH || item.img.height;
  const c = Math.min(1, limit / Math.max(sw, sh)); sw = Math.round(sw * c); sh = Math.round(sh * c);
  if (up > 1) { const { f } = upscalePlan(sw, sh, up, Infinity, limit); if (f > 1) { sw *= f; sh *= f; } }
  const [pw, ph] = outputSize(item.settings, sw, sh);
  const pl = printLayout(pw, ph, print, frame);
  const shown = pl.frame ? frameLayout(pw, ph, pl.frame).w : pl.shownW;
  return Math.round(pw / (shown / paperPpi(print.paper)));
}

// Each file's extension and type, and the file names an export makes, in order (one per photo or
// diptych): worked out before the export, for the Save dialog's suggested name
export const formatFile = (format) => ({ ext: { tiff16: 'tif', avif: 'avif', webp: 'webp' }[format] || 'jpg', type: { tiff16: 'image/tiff', avif: 'image/avif', webp: 'image/webp' }[format] || 'image/jpeg' });
export function exportNames(R, list, { layout = 'single', format = 'jpeg', pattern } = {}) {
  const pairs = layout === 'halfframe' && list.length > 1 && format !== 'tiff16' && format !== 'hdr';
  const { ext } = formatFile(format), used = new Set();
  return exportJobs(list, { layout, format }).map(([item], n) => {
    const named = () => fileName(item, { pattern, n: n + 1, filmName: filmOf(R, item), ext }).replace(/(\.\w+)$/, pairs ? '-halfframe$1' : '$1');
    let name = named();
    for (let k = 2; used.has(name); k++) name = named().replace(/(\.\w+)$/, `-${k}$1`);
    used.add(name);
    return name;
  });
}

// Into a folder the person picked (File System Access, Chrome/Edge): never over a file already there
async function saveInto(dir, name, blob) {
  let n = name;
  for (let k = 2; await dir.getFileHandle(n).then(() => true, () => false); k++) n = name.replace(/(\.\w+)$/, `-${k}$1`);
  const w = await (await dir.getFileHandle(n, { create: true })).createWritable();
  await w.write(blob);
  await w.close();
  return n;
}

// dir: a folder to save the files into (separate files, no zip); file: the one file the Save dialog
// named. Returns the files for share, { saved: [names] } for a folder or a file, null for a download.
export async function exportItems(R, list, { maxLong, quality, progress, ensurePreview, fix = null, blur = null, tags = null, up = 1, share = false, dir = null, file = null, format = 'jpeg', sharpen = 0, pattern, watermark: wm = null, frame = null, layout = 'single', bg = 'black', last = null, print = null }) {
  const pairs = layout === 'halfframe' && list.length > 1 && format !== 'tiff16' && format !== 'hdr';
  const jobs = exportJobs(list, { layout, format }), names = exportNames(R, list, { layout, format, pattern });
  const { type } = formatFile(format);
  const files = [], saved = [];
  const zipping = jobs.length > 1 && !share && !dir;
  const parts = [];
  const zip = zipping ? new Zip((err, chunk) => { if (err) throw err; parts.push(chunk); }) : null;
  for (const [n, [item, pair]] of jobs.entries()) {
    const what = pair ? `${item.file.name} + ${pair.file.name}` : item.file.name;
    progress(n / jobs.length, jobs.length > 1 ? `Developing ${n + 1} of ${jobs.length}: ${what}` : `Developing ${what} at full quality…`);
    await ensurePreview(item);
    if (pair) await ensurePreview(pair);
    const filmName = printedFilm(R, item);
    const halfFrame = pairs ? halfFrameOf(R, [item, pair], n + 1, bg, !!frame?.camera) : null;
    const blob = await developOne(R, item, { maxLong, quality, format, sharpen, wm, fix, blur, up, frame, print, film: filmName || '', tags: tags?.(item), halfFrame, say: (t) => progress(n / jobs.length, t) });
    const name = names[n];
    if (jobs.length === 1 && !share) last?.(blob, name);
    if (dir) saved.push(await saveInto(dir, name, blob));
    else if (file) {
      const w = await file.createWritable();
      await w.write(blob); await w.close();
      saved.push(file.name);
    } else if (zipping) {
      const entry = new ZipPassThrough(name);
      zip.add(entry);
      entry.push(new Uint8Array(await blob.arrayBuffer()), true);
    } else files.push(new File([blob], name, { type, lastModified: Date.now() }));
  }
  progress(1, 'Done');
  if (share) return files;
  if (dir || file) return { saved };
  if (zipping) {
    zip.end();
    download(new Blob(parts, { type: 'application/zip' }), `filmlab-${new Date().toISOString().slice(0, 10)}.zip`);
  } else download(files[0], files[0].name);
  return null;
}
export { download };
