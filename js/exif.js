// Camera details for exported JPEGs: read them from the original (LibRaw's metadata
// for RAWs, the file's own EXIF for JPEG/TIFF) and write a small EXIF block.
// Orientation is always 1: the export is already turned the right way.
import { inspectTiff } from './tiff.js';

// fields: { make, model, lens, focal, focal35, aperture, shutter (s), iso, time ('YYYY:MM:DD HH:MM:SS') }
export async function exifFields(file, img) {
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
    aperture: t[33437], shutter: t[33434], iso: Array.isArray(t[34855]) ? t[34855][0] : t[34855],
    time: t[36867] || t[306],
  };
}

// A JPEG APP1 segment with IFD0 + EXIF IFD (little-endian TIFF)
export function exifSegment(f, w, h) {
  const ifd0 = [], exif = [];
  const str = (s) => (s ? String(s).trim() : '');
  const add = (list, tag, type, value) => { if (value !== undefined && value !== '' && value !== null && !(typeof value === 'number' && !isFinite(value))) list.push({ tag, type, value }); };
  add(ifd0, 270, 2, str(f.caption));
  add(ifd0, 271, 2, str(f.make));
  add(ifd0, 272, 2, str(f.model));
  add(ifd0, 274, 3, 1);
  add(ifd0, 305, 2, 'Filmlab');
  add(ifd0, 282, 5, 72);                      // the tags the EXIF standard requires of a JPEG:
  add(ifd0, 283, 5, 72);                      // resolution 72 dpi, in inches,
  add(ifd0, 296, 3, 2);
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

  // layout: header(8) | IFD0 | EXIF IFD | data
  const ifdSize = (n) => 2 + n * 12 + 4;
  ifd0.push({ tag: 34665, type: 4, value: 0 });   // pointer, filled below
  ifd0.sort((a, b) => a.tag - b.tag);
  exif.sort((a, b) => a.tag - b.tag);
  const exifAt = 8 + ifdSize(ifd0.length);
  let dataAt = exifAt + ifdSize(exif.length);
  const data = [];
  const enc = new TextEncoder();
  const bytes = (e) => {
    if (e.type === 2) return enc.encode(e.value + '\0');      // UTF-8, as most readers take it
    if (e.type === 7 && e.value instanceof Uint8Array) return e.value;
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
    return null;
  };
  const out = new Uint8Array(65000);
  const v = new DataView(out.buffer);
  out.set([0x49, 0x49, 42, 0, 8, 0, 0, 0]);
  const writeIfd = (at, list) => {
    v.setUint16(at, list.length, true);
    list.forEach((e, i) => {
      const p = at + 2 + i * 12;
      if (e.tag === 34665) e.value = exifAt;
      v.setUint16(p, e.tag, true); v.setUint16(p + 2, e.type, true);
      const raw = bytes(e);
      if (raw) {
        v.setUint32(p + 4, e.type === 2 || e.type === 7 ? raw.length : 1, true);
        if (raw.length <= 4) out.set(raw, p + 8);
        else { v.setUint32(p + 8, dataAt, true); data.push([dataAt, raw]); dataAt += raw.length + (raw.length & 1); }
      } else {
        v.setUint32(p + 4, 1, true);
        if (e.type === 3) v.setUint16(p + 8, e.value, true); else v.setUint32(p + 8, e.value, true);
      }
    });
    v.setUint32(at + 2 + list.length * 12, 0, true);
  };
  writeIfd(8, ifd0);
  writeIfd(exifAt, exif);
  for (const [at, raw] of data) out.set(raw, at);
  const tiff = out.subarray(0, dataAt);
  const seg = new Uint8Array(4 + 6 + tiff.length);
  seg.set([0xff, 0xe1, (seg.length - 2) >> 8, (seg.length - 2) & 255, 0x45, 0x78, 0x69, 0x66, 0, 0]);
  seg.set(tiff, 10);
  return seg;
}

// Keywords and caption as XMP (dc:subject, dc:description), which Lightroom, Bridge,
// Photos and the file managers read. null when there are none.
const xmlEsc = (s) => String(s).replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));
// The film look and the edit go in as filmlab:Film and filmlab:Edits, with xmp:CreatorTool.
export function xmpPacket({ keywords = [], caption = '', film = '', edits = [] } = {}) {
  if (!keywords.length && !caption && !film && !edits.length) return null;
  return `<?xpacket begin="\ufeff" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">`
    + `<rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmlns:filmlab="https://dwnickerson.github.io/FilmLab/ns/1.0/">`
    + `<xmp:CreatorTool>Filmlab</xmp:CreatorTool>`
    + (film ? `<filmlab:Film>${xmlEsc(film)}</filmlab:Film>` : '')
    + (edits.length ? `<filmlab:Edits><rdf:Seq>${edits.map((e) => `<rdf:li>${xmlEsc(e)}</rdf:li>`).join('')}</rdf:Seq></filmlab:Edits>` : '')
    + (keywords.length ? `<dc:subject><rdf:Bag>${keywords.map((k) => `<rdf:li>${xmlEsc(k)}</rdf:li>`).join('')}</rdf:Bag></dc:subject>` : '')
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

// Put the segments into a JPEG blob, after its APP0 (JFIF) if it has one
export async function withExif(blob, ...segs) {
  const b = new Uint8Array(await blob.arrayBuffer());
  let at = 2;
  if (b[2] === 0xff && b[3] === 0xe0) at = 4 + ((b[4] << 8) | b[5]);
  return new Blob([b.subarray(0, at), ...segs.filter(Boolean), b.subarray(at)], { type: 'image/jpeg' });
}
