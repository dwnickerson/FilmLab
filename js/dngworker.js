// Linear DNGs whose tiles are JPEG XL (iPhone ProRAW saved as JPEG XL, Lightroom/Adobe "JPEG XL" DNGs of
// demosaiced pictures), which LibRaw can't read. Each tile is decoded by jxl-oxide (MIT/Apache-2.0,
// vendor/jxl-oxide); jxl-oxide gives a PNG, read here with fflate's inflate (vendor/fflate). The values are
// then developed the way LibRaw develops a linear DNG (dcraw's scale_colors and convert_to_rgb), so the
// result matches what the same file uncompressed gives through LibRaw: 16-bit linear sRGB. decode.js turns it upright.
import init, { JxlImage } from '../vendor/jxl-oxide/jxl_oxide_wasm.js';
import { unzlibSync } from '../vendor/fflate/fflate.js';

const ready = init();

// A PNG as jxl-oxide writes it (not interlaced): its samples, 16-bit (8-bit ones scaled up)
function png16(png) {
  const v = new DataView(png.buffer, png.byteOffset, png.byteLength), idat = [];
  let w = 0, h = 0, depth = 8, ctype = 2;
  for (let o = 8; o + 8 <= png.length;) {
    const len = v.getUint32(o), type = String.fromCharCode(png[o + 4], png[o + 5], png[o + 6], png[o + 7]);
    if (type === 'IHDR') { w = v.getUint32(o + 8); h = v.getUint32(o + 12); depth = png[o + 16]; ctype = png[o + 17]; if (png[o + 20]) throw new Error('interlaced PNG'); }
    else if (type === 'IDAT') idat.push(png.subarray(o + 8, o + 8 + len));
    else if (type === 'IEND') break;
    o += 12 + len;
  }
  const ch = { 0: 1, 2: 3, 4: 2, 6: 4 }[ctype];
  if (!ch || (depth !== 8 && depth !== 16)) throw new Error(`PNG type ${ctype}/${depth} from the JPEG XL decoder`);
  let n = 0; for (const c of idat) n += c.length;
  const z = new Uint8Array(n); n = 0; for (const c of idat) { z.set(c, n); n += c.length; }
  const raw = unzlibSync(z), bpp = ch * depth / 8, stride = w * bpp;
  const out = new Uint16Array(w * h * ch), prev = new Uint8Array(stride), row = new Uint8Array(stride);
  // the five PNG row filters (PNG spec, section 9)
  for (let y = 0, p = 0; y < h; y++) {
    const f = raw[p++];
    for (let i = 0; i < stride; i++, p++) {
      const a = i >= bpp ? row[i - bpp] : 0, b = prev[i], c = i >= bpp ? prev[i - bpp] : 0;
      let x = raw[p];
      if (f === 1) x += a;
      else if (f === 2) x += b;
      else if (f === 3) x += (a + b) >> 1;
      else if (f === 4) { const q = a + b - c, pa = Math.abs(q - a), pb = Math.abs(q - b), pc = Math.abs(q - c); x += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      row[i] = x;
    }
    const o = y * w * ch;
    if (depth === 16) for (let i = 0; i < w * ch; i++) out[o + i] = (row[i * 2] << 8) | row[i * 2 + 1];
    else for (let i = 0; i < w * ch; i++) out[o + i] = row[i] * 257;
    prev.set(row);
  }
  return { w, h, ch, data: out };
}

function jxlTile(bytes) {
  const im = new JxlImage();
  try {
    im.feedBytes(bytes);
    if (!im.tryInit()) throw new Error('a JPEG XL tile is incomplete');
    return png16(im.render().encodeToPng());
  } finally { im.free(); }
}

// job: { tiles: [{ x, y, bytes }], W, H, spp, black[3], scale[3], lin (table or null), rgbCam (9) } →
// each tile developed: { x, y, w, h, data (16-bit RGB) }. Several of these workers share a file's tiles.
function develop({ tiles, W, H, spp, black, scale, lin, rgbCam: M }) {
  const clip = (v) => (v < 0 ? 0 : v > 65535 ? 65535 : v), cam = [0, 0, 0], out = [];
  for (const t of tiles) {
    const px = jxlTile(t.bytes);
    if (px.ch < spp) throw new Error('a JPEG XL tile has too few channels');
    const w = Math.min(px.w, W - t.x), h = Math.min(px.h, H - t.y), data = new Uint16Array(w * h * 3);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const s = (y * px.w + x) * px.ch, d = (y * w + x) * 3;
        for (let c = 0; c < 3; c++) {
          const r = px.data[s + (spp === 1 ? 0 : c)];
          cam[c] = clip(((lin ? lin[Math.min(r, lin.length - 1)] : r) - black[c]) * scale[c]);
        }
        data[d] = clip(Math.round(M[0] * cam[0] + M[1] * cam[1] + M[2] * cam[2]));
        data[d + 1] = clip(Math.round(M[3] * cam[0] + M[4] * cam[1] + M[5] * cam[2]));
        data[d + 2] = clip(Math.round(M[6] * cam[0] + M[7] * cam[1] + M[8] * cam[2]));
      }
    }
    out.push({ x: t.x, y: t.y, w, h, data });
  }
  return out;
}

onmessage = async ({ data: job }) => {
  try {
    await ready;
    const tiles = develop(job);
    postMessage({ tiles }, tiles.map((t) => t.data.buffer));
  } catch (e) {
    postMessage({ error: e.message || String(e) });
  }
};
