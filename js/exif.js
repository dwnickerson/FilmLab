// Camera details for exported JPEGs: read them from the original (LibRaw's metadata
// for RAWs, the file's own EXIF for JPEG/TIFF) and write a small EXIF block.
// Orientation is always 1: the export is already turned the right way.
import { inspectTiff } from './tiff.js';
import { cropFactor } from './lens.js';

// fields: { make, model, lens, focal, focal35, focal35est, aperture, shutter (s), iso, time ('YYYY:MM:DD HH:MM:SS') }

// The 35 mm equivalent when the file doesn't record it (many compacts, e.g. a Canon PowerShot SD800 IS: 4.6 mm, no
// FocalLengthIn35mmFormat), from the sensor's size as ExifTool works it out (CalcScaleFactor35efl in Exif.pm): the
// image's pixels over FocalPlaneX/YResolution give the sensor in mm; the scale factor is a full frame's diagonal over
// its diagonal. Only shown (border, details line), never written into the exported file's FocalLengthIn35mmFormat.
const PER_UNIT = { 1: 25.4, 2: 25.4, 3: 10, 4: 1, 5: 0.001 };   // FocalPlaneResolutionUnit → mm (1 "none": inches, as ExifTool)
export function focal35Estimate({ focal, xres, yres, unit, width, height }) {
  const k = PER_UNIT[+unit || 2];
  if (!(focal > 0 && xres > 0 && yres > 0 && width > 0 && height > 0 && k)) return 0;
  const diag = Math.hypot((width / xres) * k, (height / yres) * k);
  if (!(diag > 1 && diag < 100)) return 0;       // nonsense tags
  return focal * Math.hypot(36, 24) / diag;
}
export async function exifFields(file, img) {
  const f = await fileFields(file, img);
  // no 35 mm equivalent recorded (a Fujifilm X100's RAF, many compacts): the camera's crop factor from Lensfun,
  // else the sensor size worked out from the focal plane tags (focal35est, set above for JPEG/TIFF)
  // (v1.27.0: the crop factor kept too, for a lens picked by hand whose focal length the file doesn't have)
  if (f && !(f.focal35 > 0) && (f.focal > 0 || f.model)) {
    const crop = await cropFactor(f.make, f.model);
    if (crop) { f.crop = crop; if (f.focal > 0) f.focal35est = f.focal * crop; }
  }
  return f;
}

// A lens picked by hand on the Lens tab (v1.27.0; the owner: "The selection should also write to the files exif data"):
// its name as LensModel, the focal length typed (or a prime's own) and the f-number typed, in place of the file's.
// Typed camera details (withShot, applied after) still win.
export function withLens(f = {}, s = null) {
  if (!s?.lensPick) return f;
  const o = { ...f }, name = String(s.lensPick).split('|')[1] || '';
  if (name) o.lens = name;
  const m = name.replace(',', '.').match(/(\d+(?:\.\d+)?)(?:\s*-\s*(\d+(?:\.\d+)?))?\s*mm/i);
  const focal = s.lensFocal > 0 ? s.lensFocal : m && !m[2] ? parseFloat(m[1]) : 0;
  if (focal) { o.focal = focal; o.focal35 = undefined; o.focal35est = o.crop ? focal * o.crop : undefined; }
  if (s.lensAperture > 0) o.aperture = s.lensAperture;
  return o;
}
async function fileFields(file, img) {
  const m = img.meta || {};
  if (img.raw) {
    return {
      make: m.make, model: m.model, lens: m.lens, focal: m.focal, focal35: m.focal35,
      aperture: m.aperture, shutter: m.shutter, iso: m.iso,
      time: m.time ? m.time.slice(0, 19).replace(/-/g, ':').replace('T', ' ') : undefined,
    };
  }
  // JPEG: the TIFF block inside APP1 "Exif"; TIFF: the file itself
  const buf = await file.slice(0, 1 << 20).arrayBuffer();
  const b = new Uint8Array(buf);
  let tiff = null;
  if (b[0] === 0xff && b[1] === 0xd8) {
    for (let i = 2; i + 10 < b.length && b[i] === 0xff;) {
      const len = (b[i + 2] << 8) | b[i + 3];
      if (b[i + 1] === 0xe1 && String.fromCharCode(...b.subarray(i + 4, i + 8)) === 'Exif') { tiff = buf.slice(i + 10, i + 2 + len); break; }
      if (b[i + 1] === 0xda) break;
      i += 2 + len;
    }
  } else tiff = buf;
  const t = tiff ? (() => { try { return inspectTiff(tiff)?.tags; } catch { return null; } })() : null;
  if (!t) return { make: m.make, model: m.model };
  return {
    make: t[271], model: t[272], lens: t[42036], focal: t[37386], focal35: t[41989],
    focal35est: t[41989] ? 0 : focal35Estimate({ focal: +t[37386], xres: +t[41486], yres: +t[41487], unit: t[41488], width: +t[40962], height: +t[40963] }),
    aperture: t[33437], shutter: t[33434], iso: Array.isArray(t[34855]) ? t[34855][0] : t[34855],
    time: t[36867] || t[306],
  };
}

// Camera details typed in by hand (a film camera, a scan), kept per photo (store.js 'shot|'):
// { camera, lens, focal, aperture, shutter, iso, film, time } as typed. A field typed is used
// instead of the file's own; an empty one leaves the file's.
const shotNum = (v) => { const n = parseFloat(String(v ?? '').replace(',', '.').replace(/^\s*f\s*\/?\s*/i, '')); return n > 0 && isFinite(n) ? n : 0; };
export function shotShutter(v) {
  const t = String(v ?? '').trim().replace(',', '.').replace(/\s*(s|sec|″|")$/i, '');
  const m = t.match(/^1\s*\/\s*(\d+(?:\.\d+)?)$/);
  if (m) return +m[1] > 0 ? 1 / +m[1] : 0;
  return shotNum(t);
}
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
// "2026-10-12 14:30", "12 Oct 2026", "Oct 12, 2026", "Oct 2026", "2026-10" → EXIF "YYYY:MM:DD HH:MM:SS"
// (a month alone: its 1st). '' when it can't be read.
export function shotTime(v) {
  const t = String(v ?? '').trim().toLowerCase();
  if (!t) return '';
  const p2 = (n) => String(n).padStart(2, '0');
  const out = (y, mo, d = 1, h = 0, mi = 0) => (y >= 1800 && y <= 2200 && mo >= 1 && mo <= 12 && d >= 1 && d <= 31 && h < 24 && mi < 60 ? `${y}:${p2(mo)}:${p2(d)} ${p2(h)}:${p2(mi)}:00` : '');
  const hm = t.match(/(\d{1,2})[:.](\d{2})\s*(am|pm)?\s*$/);
  let h = 0, mi = 0;
  if (hm) { h = +hm[1] % (hm[3] ? 12 : 24) + (hm[3] === 'pm' ? 12 : 0); mi = +hm[2]; }
  const day = hm ? t.slice(0, hm.index).replace(/[\s,t]+$/, '') : t;
  let m = day.match(/^(\d{4})[-:/.](\d{1,2})(?:[-:/.](\d{1,2}))?$/);
  if (m) return out(+m[1], +m[2], +(m[3] || 1), h, mi);
  const mon = (w) => MONTHS.indexOf(w.slice(0, 3)) + 1;
  m = day.match(/^(\d{1,2})\.?\s+([a-z]+)\.?,?\s+(\d{4})$/);
  if (m && mon(m[2])) return out(+m[3], mon(m[2]), +m[1], h, mi);
  m = day.match(/^([a-z]+)\.?\s+(?:(\d{1,2}),?\s+)?(\d{4})$/);
  if (m && mon(m[1])) return out(+m[3], mon(m[1]), +(m[2] || 1), h, mi);
  return '';
}
export function withShot(f = {}, s = null) {
  if (!s) return f;
  const o = { ...f };
  const str = (v) => String(v ?? '').trim();
  if (str(s.camera)) { o.make = ''; o.model = str(s.camera); }
  if (str(s.lens)) o.lens = str(s.lens);
  if (shotNum(s.focal)) { o.focal = shotNum(s.focal); o.focal35 = undefined; o.focal35est = undefined; }
  if (shotNum(s.aperture)) o.aperture = shotNum(s.aperture);
  if (shotShutter(s.shutter)) o.shutter = shotShutter(s.shutter);
  if (shotNum(s.iso)) o.iso = Math.round(shotNum(s.iso));
  if (shotTime(s.time)) o.time = shotTime(s.time);
  return o;
}

// The camera details as TIFF tags: IFD0 (the picture) and the EXIF IFD (how it was taken)
function exifEntries(f, w, h) {
  const ifd0 = [], exif = [];
  const str = (s) => (s ? String(s).trim() : '');
  const add = (list, tag, type, value) => { if (value !== undefined && value !== '' && value !== null && !(typeof value === 'number' && !isFinite(value))) list.push({ tag, type, value }); };
  add(ifd0, 270, 2, str(f.caption));
  add(ifd0, 271, 2, str(f.make));
  add(ifd0, 272, 2, str(f.model));
  add(ifd0, 274, 3, 1);
  add(ifd0, 282, 5, f.ppi || 72);             // the tags the EXIF standard requires of a JPEG:
  add(ifd0, 283, 5, f.ppi || 72);             // resolution 72 dpi (a print: 300), in inches,
  add(ifd0, 296, 3, 2);
  add(ifd0, 305, 2, 'Filmlab');
  add(ifd0, 315, 2, str(f.artist));          // Artist: the name on a fine-art print (v1.25.0)
  add(ifd0, 306, 2, f.time);
  add(ifd0, 531, 3, 1);                       // YCbCr centred
  add(exif, 36864, 7, Uint8Array.of(48, 50, 51, 50));   // EXIF version 2.32
  add(exif, 37121, 7, Uint8Array.of(1, 2, 3, 0));       // components Y Cb Cr
  add(exif, 40960, 7, Uint8Array.of(48, 49, 48, 48));   // FlashPix version 1.0
  if (f.shutter > 0) add(exif, 33434, 5, f.shutter);
  if (f.aperture > 0) add(exif, 33437, 5, f.aperture);
  if (f.iso > 0) add(exif, 34855, 3, Math.min(65535, Math.round(f.iso)));
  add(exif, 36867, 2, f.time);
  // User Comment: the film look and the edit, in plain words (exiftool, file managers, Lightroom show it)
  if (f.comment) add(exif, 37510, 7, f.comment);
  if (f.focal > 0) add(exif, 37386, 5, f.focal);
  add(exif, 40961, 3, 1);                     // colour space: sRGB
  add(exif, 40962, 4, w);
  add(exif, 40963, 4, h);
  if (f.focal35 > 0) add(exif, 41989, 3, Math.round(f.focal35));
  add(exif, 42036, 2, str(f.lens));
  return { ifd0, exif };
}

// A little-endian TIFF block: header, IFD0, the EXIF IFD (when it has tags), their data, then
// `tail` bytes of room at the end (a TIFF file's pixels; tag 273 points there).
// Values: numbers (types 3, 4, 5), arrays of numbers (3, 4), strings (2, UTF-8), bytes (1, 7),
// or the User Comment text (7).
function buildTiff(ifd0, exif, tail = 0) {
  ifd0 = [...ifd0]; exif = [...exif];
  const ifdSize = (n) => 2 + n * 12 + 4;
  if (exif.length) ifd0.push({ tag: 34665, type: 4, value: 0 });   // pointer, filled below
  ifd0.sort((a, b) => a.tag - b.tag);
  exif.sort((a, b) => a.tag - b.tag);
  const enc = new TextEncoder();
  const bytes = (e) => {
    if (e.type === 2) return enc.encode(e.value + '\0');      // UTF-8, as most readers take it
    if ((e.type === 7 || e.type === 1) && e.value instanceof Uint8Array) return e.value;
    if (e.type === 7) {                         // User Comment: 8-byte character code, then the text
      const ascii = /^[\x20-\x7e]*$/.test(e.value);
      const body = ascii ? enc.encode(e.value) : new Uint8Array(new Uint16Array([...e.value].flatMap((c) => { const n = c.codePointAt(0); return n > 0xffff ? [0xd800 + ((n - 0x10000) >> 10), 0xdc00 + ((n - 0x10000) & 0x3ff)] : [n]; })).buffer);
      const a = new Uint8Array(8 + body.length);
      a.set(enc.encode(ascii ? 'ASCII\0\0\0' : 'UNICODE\0')); a.set(body, 8);
      return a;
    }
    if (e.type === 5) {                         // unsigned rational
      let n = e.value, d = 1;
      if (n < 1 && n > 0) { d = Math.round(1 / n); n = 1; if (Math.abs(1 / d - e.value) > e.value * 0.01) { d = 1000000; n = Math.round(e.value * d); } }
      else { d = 1000; n = Math.round(n * d); }
      const a = new Uint8Array(8), v = new DataView(a.buffer);
      v.setUint32(0, n, true); v.setUint32(4, d, true);
      return a;
    }
    if (Array.isArray(e.value)) {               // several shorts or longs
      const size = e.type === 3 ? 2 : 4, a = new Uint8Array(e.value.length * size), v = new DataView(a.buffer);
      e.value.forEach((x, i) => (size === 2 ? v.setUint16(i * 2, x, true) : v.setUint32(i * 4, x, true)));
      return a;
    }
    return null;
  };
  const count = (e, raw) => (e.type === 3 || e.type === 4 ? (Array.isArray(e.value) ? e.value.length : 1) : e.type === 5 ? 1 : raw.length);
  const exifAt = 8 + ifdSize(ifd0.length);
  let dataAt = exifAt + (exif.length ? ifdSize(exif.length) : 0);
  const raws = new Map([...ifd0, ...exif].map((e) => [e, bytes(e)]));
  const data = [];
  for (const [e, raw] of raws) if (raw && raw.length > 4) { data.push([dataAt, raw, e]); e.at = dataAt; dataAt += raw.length + (raw.length & 1); }
  const tailAt = dataAt;
  const out = new Uint8Array(dataAt + tail);
  const v = new DataView(out.buffer);
  out.set([0x49, 0x49, 42, 0, 8, 0, 0, 0]);
  const writeIfd = (at, list) => {
    v.setUint16(at, list.length, true);
    list.forEach((e, i) => {
      const p = at + 2 + i * 12, raw = raws.get(e);
      if (e.tag === 34665) e.value = exifAt;
      if (e.value === 'tail') e.value = tailAt;
      v.setUint16(p, e.tag, true); v.setUint16(p + 2, e.type, true);
      if (raw) {
        v.setUint32(p + 4, count(e, raw), true);
        if (raw.length <= 4) out.set(raw, p + 8); else v.setUint32(p + 8, e.at, true);
      } else {
        v.setUint32(p + 4, 1, true);
        if (e.type === 3) v.setUint16(p + 8, e.value, true); else v.setUint32(p + 8, e.value, true);
      }
    });
    v.setUint32(at + 2 + list.length * 12, 0, true);
  };
  writeIfd(8, ifd0);
  if (exif.length) writeIfd(exifAt, exif);
  for (const [at, raw] of data) out.set(raw, at);
  return { bytes: out, tailAt };
}

// The EXIF block itself (a small TIFF): what WebP's EXIF chunk and AVIF's Exif item hold
export function exifTiff(f, w, h) {
  const { ifd0, exif } = exifEntries(f, w, h);
  return buildTiff(ifd0, exif).bytes;
}

// A JPEG APP1 segment with IFD0 + EXIF IFD (little-endian TIFF)
export function exifSegment(f, w, h) {
  const tiff = exifTiff(f, w, h);
  const seg = new Uint8Array(4 + 6 + tiff.length);
  seg.set([0xff, 0xe1, (seg.length - 2) >> 8, (seg.length - 2) & 255, 0x45, 0x78, 0x69, 0x66, 0, 0]);
  seg.set(tiff, 10);
  return seg;
}

// A whole 16-bit RGB TIFF file: the picture's tags, the camera details, XMP (tag 700), then
// the pixels (little-endian, as every browser's platform is)
export function tiffFile(px, w, h, f = {}, xmp = null) {
  const { ifd0, exif } = exifEntries(f, w, h);
  const skip = new Set([274, 282, 283, 296, 531]);              // the JPEG-only values, set below for a TIFF
  const pic = [
    { tag: 256, type: 4, value: w }, { tag: 257, type: 4, value: h }, { tag: 258, type: 3, value: [16, 16, 16] },
    { tag: 259, type: 3, value: 1 }, { tag: 262, type: 3, value: 2 }, { tag: 273, type: 4, value: 'tail' },
    { tag: 274, type: 3, value: 1 }, { tag: 277, type: 3, value: 3 }, { tag: 278, type: 4, value: h },
    { tag: 279, type: 4, value: w * h * 6 }, { tag: 282, type: 5, value: f.ppi || 300 }, { tag: 283, type: 5, value: f.ppi || 300 },
    { tag: 284, type: 3, value: 1 }, { tag: 296, type: 3, value: 2 },
  ];
  if (xmp) pic.push({ tag: 700, type: 1, value: new TextEncoder().encode(xmp) });
  const ex = exif.filter((e) => ![37121, 40962, 40963].includes(e.tag));   // Y Cb Cr and pixel size: a JPEG's, not a TIFF's
  const { bytes, tailAt } = buildTiff([...pic, ...ifd0.filter((e) => !skip.has(e.tag))], ex, w * h * 6);
  // (buildTiff pads its data to even lengths, so the 16-bit samples start on an even byte)
  new Uint16Array(bytes.buffer, tailAt, w * h * 3).set(px);
  return new Blob([bytes.subarray(0, tailAt + w * h * 6)], { type: 'image/tiff' });
}

// Keywords and caption as XMP (dc:subject, dc:description), which Lightroom, Bridge,
// Photos and the file managers read. null when there are none.
const xmlEsc = (s) => String(s).replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));
// The film look and the edit go in as filmlab:Film and filmlab:Edits, with xmp:CreatorTool.
export function xmpPacket({ keywords = [], caption = '', film = '', stock = '', edits = [], title = '', creator = '' } = {}) {
  if (!keywords.length && !caption && !film && !stock && !edits.length && !title && !creator) return null;
  return `<?xpacket begin="\ufeff" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">`
    + `<rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmlns:filmlab="https://dwnickerson.github.io/FilmLab/ns/1.0/">`
    + `<xmp:CreatorTool>Filmlab</xmp:CreatorTool>`
    + (film ? `<filmlab:Film>${xmlEsc(film)}</filmlab:Film>` : '')
    + (stock ? `<filmlab:FilmStock>${xmlEsc(stock)}</filmlab:FilmStock>` : '')
    + (edits.length ? `<filmlab:Edits><rdf:Seq>${edits.map((e) => `<rdf:li>${xmlEsc(e)}</rdf:li>`).join('')}</rdf:Seq></filmlab:Edits>` : '')
    + (keywords.length ? `<dc:subject><rdf:Bag>${keywords.map((k) => `<rdf:li>${xmlEsc(k)}</rdf:li>`).join('')}</rdf:Bag></dc:subject>` : '')
    + (title ? `<dc:title><rdf:Alt><rdf:li xml:lang="x-default">${xmlEsc(title)}</rdf:li></rdf:Alt></dc:title>` : '')
    + (creator ? `<dc:creator><rdf:Seq><rdf:li>${xmlEsc(creator)}</rdf:li></rdf:Seq></dc:creator>` : '')
    + (caption ? `<dc:description><rdf:Alt><rdf:li xml:lang="x-default">${xmlEsc(caption)}</rdf:li></rdf:Alt></dc:description>` : '')
    + `</rdf:Description></rdf:RDF></x:xmpmeta><?xpacket end="w"?>`;
}
export function xmpSegment(tags) {
  const x = xmpPacket(tags);
  if (!x) return null;
  const head = new TextEncoder().encode('http://ns.adobe.com/xap/1.0/\0'), body = new TextEncoder().encode(x);
  const len = 2 + head.length + body.length;
  if (len > 65535) return null;
  const seg = new Uint8Array(2 + len);
  seg.set([0xff, 0xe1, len >> 8, len & 255]);
  seg.set(head, 4); seg.set(body, 4 + head.length);
  return seg;
}

// A print (v1.32.0): the JFIF header's density too, as pixels per inch, for apps that read only that
export async function withPpi(blob, ppi) {
  const b = new Uint8Array(await blob.arrayBuffer());
  if (b[2] === 0xff && b[3] === 0xe0 && String.fromCharCode(...b.subarray(6, 10)) === 'JFIF') {
    b[13] = 1; b[14] = ppi >> 8; b[15] = ppi & 255; b[16] = ppi >> 8; b[17] = ppi & 255;
  }
  return new Blob([b], { type: blob.type });
}

// Put the segments into a JPEG blob, after its APP0 (JFIF) if it has one
export async function withExif(blob, ...segs) {
  const b = new Uint8Array(await blob.arrayBuffer());
  let at = 2;
  if (b[2] === 0xff && b[3] === 0xe0) at = 4 + ((b[4] << 8) | b[5]);
  return new Blob([b.subarray(0, at), ...segs.filter(Boolean), b.subarray(at)], { type: 'image/jpeg' });
}

// ---- the same EXIF block and XMP in WebP and AVIF files, put in after encoding ----

// WebP (RIFF): an extended header (VP8X) that says there is EXIF / XMP, and the two chunks
// after the picture, as Google's container spec lays out.
export async function webpWithMeta(blob, exif, xmp, w, h) {
  const b = new Uint8Array(await blob.arrayBuffer()), dv = new DataView(b.buffer);
  const tag = (i) => String.fromCharCode(...b.subarray(i, i + 4));
  if (tag(0) !== 'RIFF' || tag(8) !== 'WEBP') return blob;
  let chunks = [];
  for (let i = 12; i + 8 <= b.length;) {
    const size = dv.getUint32(i + 4, true);
    chunks.push([tag(i), b.subarray(i + 8, i + 8 + size)]);
    i += 8 + size + (size & 1);
  }
  chunks = chunks.filter(([t]) => t !== 'EXIF' && t !== 'XMP ');
  let x = chunks.find(([t]) => t === 'VP8X')?.[1];
  if (!x) {
    x = new Uint8Array(10);
    const put24 = (at, v) => { x[at] = v & 255; x[at + 1] = (v >> 8) & 255; x[at + 2] = (v >> 16) & 255; };
    put24(4, w - 1); put24(7, h - 1);
    const l = chunks.find(([t]) => t === 'VP8L')?.[1];      // lossless: its own header says if it uses alpha
    if (l && l.length > 4 && ((l[1] | (l[2] << 8) | (l[3] << 16) | (l[4] << 24)) >>> 28) & 1) x[0] |= 0x10;
    chunks.unshift(['VP8X', x]);
  }
  const xb = xmp ? new TextEncoder().encode(xmp) : null;
  x[0] |= (exif ? 0x08 : 0) | (xb ? 0x04 : 0);
  if (exif) chunks.push(['EXIF', exif]);
  if (xb) chunks.push(['XMP ', xb]);
  const len = 4 + chunks.reduce((n, [, d]) => n + 8 + d.length + (d.length & 1), 0);
  const out = new Uint8Array(8 + len), ov = new DataView(out.buffer), te = new TextEncoder();
  out.set(te.encode('RIFF')); ov.setUint32(4, len, true); out.set(te.encode('WEBP'), 8);
  let at = 12;
  for (const [t, d] of chunks) { out.set(te.encode(t), at); ov.setUint32(at + 4, d.length, true); out.set(d, at + 8); at += 8 + d.length + (d.length & 1); }
  return new Blob([out], { type: 'image/webp' });
}

// AVIF (ISO BMFF / HEIF): an 'Exif' item and an XMP ('mime') item that describe ('cdsc') the
// picture, as the HEIF standard (ISO/IEC 23008-12) lays out. Their bytes go in a second 'mdat'
// at the end; the item list (iinf), locations (iloc) and references (iref) in 'meta' get the
// new items, and the picture's own locations move by however much 'meta' grew.
export async function avifWithMeta(blob, exif, xmp) {
  const b = new Uint8Array(await blob.arrayBuffer());
  try { return new Blob([avifInsert(b, exif, xmp ? new TextEncoder().encode(xmp) : null)], { type: 'image/avif' }); }
  catch { return blob; }                                          // an unexpected layout: the picture, without them
}
function avifInsert(b, exif, xmp) {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength), str = (i) => String.fromCharCode(...b.subarray(i, i + 4));
  const boxes = (from, to) => {
    const list = [];
    for (let i = from; i + 8 <= to;) {
      let size = dv.getUint32(i), head = 8;
      if (size === 1) { size = Number(dv.getBigUint64(i + 8)); head = 16; }
      if (size === 0) size = to - i;
      list.push({ type: str(i + 4), at: i, size, head, body: i + head });
      i += size;
    }
    return list;
  };
  const top = boxes(0, b.length);
  const meta = top.find((x) => x.type === 'meta');
  if (!meta) throw new Error('no meta');
  const kids = boxes(meta.body + 4, meta.at + meta.size);
  const kid = (t) => kids.find((x) => x.type === t);
  const pitm = kid('pitm'), iinf = kid('iinf'), iloc = kid('iloc');
  if (!pitm || !iinf || !iloc) throw new Error('missing boxes');
  const primary = b[pitm.body] === 0 ? dv.getUint16(pitm.body + 4) : dv.getUint32(pitm.body + 4);
  // iinf: the items there are
  const iv = b[iinf.body], nItems = iv === 0 ? dv.getUint16(iinf.body + 4) : dv.getUint32(iinf.body + 4);
  const infes = boxes(iinf.body + 4 + (iv === 0 ? 2 : 4), iinf.at + iinf.size).filter((x) => x.type === 'infe');
  let maxId = primary;
  for (const e of infes) { const v = b[e.body]; maxId = Math.max(maxId, v >= 3 ? dv.getUint32(e.body + 4) : dv.getUint16(e.body + 4)); }
  // iloc: read every item's place
  let p = iloc.body;
  const lv = b[p]; p += 4;
  const offSize = b[p] >> 4, lenSize = b[p] & 15, baseSize = b[p + 1] >> 4, idxSize = lv >= 1 ? b[p + 1] & 15 : 0; p += 2;
  const rd = (n) => { let v = 0; for (let k = 0; k < n; k++) v = v * 256 + b[p + k]; p += n; return v; };
  const count = lv < 2 ? rd(2) : rd(4);
  const locs = [];
  for (let k = 0; k < count; k++) {
    const id = lv < 2 ? rd(2) : rd(4), method = lv >= 1 ? rd(2) & 15 : 0, dref = rd(2), base = rd(baseSize), n = rd(2), ext = [];
    for (let j = 0; j < n; j++) ext.push({ index: idxSize ? rd(idxSize) : 0, off: rd(offSize), len: rd(lenSize) });
    locs.push({ id, method, dref, base, ext });
  }
  if (nItems !== infes.length || maxId + 2 > 65535) throw new Error('unexpected items');
  const add = [];
  if (exif) { const d = new Uint8Array(4 + exif.length); d.set(exif, 4); add.push({ id: ++maxId, type: 'Exif', data: d }); }
  if (xmp) add.push({ id: ++maxId, type: 'mime', mime: 'application/rdf+xml', data: xmp });
  if (!add.length) return b;
  // the new boxes
  const box = (type, ...parts) => {
    const len = 8 + parts.reduce((n, x) => n + x.length, 0), out = new Uint8Array(len);
    new DataView(out.buffer).setUint32(0, len); out.set(new TextEncoder().encode(type), 4);
    let at = 8; for (const x of parts) { out.set(x, at); at += x.length; }
    return out;
  };
  const u = (n, v) => { const a = new Uint8Array(n); for (let k = n - 1; k >= 0; k--) { a[k] = v % 256; v = Math.floor(v / 256); } return a; };
  const cstr = (s) => new TextEncoder().encode(s + '\0');
  const newInfes = add.map((it) => box('infe', u(4, 2 << 24), u(2, it.id), u(2, 0), new TextEncoder().encode(it.type), cstr(''), ...(it.mime ? [cstr(it.mime)] : [])));
  const iinfNew = box('iinf', u(4, iv << 24), iv === 0 ? u(2, nItems + add.length) : u(4, nItems + add.length),
    b.subarray(iinf.body + 4 + (iv === 0 ? 2 : 4), iinf.at + iinf.size), ...newInfes);
  const refs = add.map((it) => box('cdsc', u(2, it.id), u(2, 1), u(2, primary)));
  const iref = kid('iref');
  const irefNew = iref ? box('iref', b.subarray(iref.body, iref.at + iref.size), ...refs)
    : box('iref', u(4, 0), ...refs);
  if (iref && b[iref.body] !== 0) throw new Error('iref v1');
  const ilocFor = (shift, at) => {                     // version 1 keeps construction methods; 4-byte fields
    const parts = [u(4, 1 << 24), Uint8Array.of(0x44, 0x40), u(2, locs.length + add.length)];
    for (const l of locs) {
      parts.push(u(2, l.id), u(2, l.method), u(2, l.dref), u(4, l.base + (l.method === 0 ? shift : 0)), u(2, l.ext.length));
      for (const e of l.ext) parts.push(u(4, e.off), u(4, e.len));
    }
    let o = at;
    for (const it of add) { parts.push(u(2, it.id), u(2, 0), u(2, 0), u(4, 0), u(2, 1), u(4, o), u(4, it.data.length)); o += it.data.length; }
    return box('iloc', ...parts);
  };
  if (locs.some((l) => l.method === 0 && l.ext.some((e) => e.index))) throw new Error('extent index');
  const build = (shift, at) => box('meta', b.subarray(meta.body, meta.body + 4), ...kids.map((k) =>
    k === iinf ? iinfNew : k === iloc ? ilocFor(shift, at) : k === iref ? irefNew : b.subarray(k.at, k.at + k.size)),
  ...(iref ? [] : [irefNew]));
  const metaLen = build(0, 0).length, shift = metaLen - meta.size;
  if (meta.head !== 8) throw new Error('large meta');
  const before = b.subarray(0, meta.at);
  // a box sized "to the end" (0) gets its real size, as something now follows it
  const after = b.slice(meta.at + meta.size);
  for (const x of boxes(meta.at + meta.size, b.length)) if (dv.getUint32(x.at) === 0) new DataView(after.buffer).setUint32(x.at - meta.at - meta.size, x.size);
  const dataLen = add.reduce((n, it) => n + it.data.length, 0);
  const dataAt = before.length + metaLen + after.length + 8;
  const metaNew = build(shift, dataAt);
  const out = new Uint8Array(before.length + metaNew.length + after.length + 8 + dataLen);
  out.set(before); out.set(metaNew, before.length); out.set(after, before.length + metaNew.length);
  const m2 = box('mdat', ...add.map((it) => it.data));
  out.set(m2, before.length + metaNew.length + after.length);
  return out;
}
