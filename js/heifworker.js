// HEIC / HEIF decoding off the main thread, by libheif (LGPL, vendor/libheif): for browsers that can't
// decode HEIC themselves (Chrome, Edge and Firefox on Windows, Linux, Android). In:
// { buf, thumb } (thumb: the small picture the file carries, when there is one). Out: { data (RGBA,
// 8-bit, rotated and mirrored as the file says), width, height, icc (the ICC profile's bytes) or
// nclx ({ primaries, transfer }), the colour description HEIF files have instead }.
importScripts('../vendor/libheif/libheif.js');
let L;
const ready = new Promise((ok, fail) => {
  L = libheif({ locateFile: (f) => new URL('../vendor/libheif/' + f, self.location.href).href, onRuntimeInitialized: () => ok(), onAbort: (e) => fail(new Error(String(e))) });
});
const fourcc = (s) => (s.charCodeAt(0) << 24) | (s.charCodeAt(1) << 16) | (s.charCodeAt(2) << 8) | s.charCodeAt(3);
const i32 = (p) => new DataView(L.HEAPU8.buffer).getInt32(p, true);
const u32 = (p) => new DataView(L.HEAPU8.buffer).getUint32(p, true);

// libheif-js wraps image handles (embind); its C functions want the pointer inside
const ptr = (h) => h?.$$?.ptr ?? h;

// The colour profile, through libheif's C functions (a struct heif_error comes back through a first
// pointer argument in WebAssembly). An ICC profile first when a file has both.
function profile(handle) {
  const h = ptr(handle), err = L._malloc(16), out = L._malloc(4);
  try {
    const n = L._heif_image_handle_get_raw_color_profile_size(h);
    if (n) {
      const p = L._malloc(n);
      try {
        L._heif_image_handle_get_raw_color_profile(err, h, p);
        if (!i32(err)) return { icc: L.HEAPU8.slice(p, p + n) };
      } finally { L._free(p); }
    }
    if ((L._heif_image_handle_get_color_profile_type(h) >>> 0) === fourcc('nclx')) {
      L._heif_image_handle_get_nclx_color_profile(err, h, out);
      if (i32(err)) return {};
      const p = u32(out);
      // struct heif_color_profile_nclx: uint8 version, then the enums primaries, transfer, matrix
      const nclx = { primaries: i32(p + 4), transfer: i32(p + 8) };
      L._heif_nclx_color_profile_free(p);
      return { nclx };
    }
    return {};
  } finally { L._free(err); L._free(out); }
}
// the file's own small picture (iPhones put one in each HEIC), decoded to RGBA; null when none
function thumbPixels(handle) {
  const h = ptr(handle);
  if (!L._heif_image_handle_get_number_of_thumbnails(h)) return null;
  const ids = L._malloc(4), err = L._malloc(16), out = L._malloc(4), stride = L._malloc(4);
  let th = 0, img = 0;
  try {
    if (L._heif_image_handle_get_list_of_thumbnail_IDs(h, ids, 1) < 1) return null;
    L._heif_image_handle_get_thumbnail(err, h, u32(ids), out);
    if (i32(err)) return null;
    th = u32(out);
    L._heif_decode_image(err, th, out, 1, 11, 0);   // heif_colorspace_RGB, heif_chroma_interleaved_RGBA (libheif's enums; embind's are objects)
    if (i32(err)) return null;
    img = u32(out);
    const ch = 10;                         // heif_channel_interleaved
    const width = L._heif_image_get_width(img, ch), height = L._heif_image_get_height(img, ch);
    const p = L._heif_image_get_plane_readonly(img, ch, stride), st = i32(stride);
    if (!p || width < 1 || height < 1) return null;
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) data.set(L.HEAPU8.subarray(p + y * st, p + y * st + width * 4), y * width * 4);
    return { data, width, height };
  } finally {
    if (img) L._heif_image_release(img);
    if (th) L._heif_image_handle_release(th);
    L._free(ids); L._free(err); L._free(out); L._free(stride);
  }
}
const pixels = (im) => new Promise((ok, fail) => {
  const width = im.get_width(), height = im.get_height(), data = new Uint8ClampedArray(width * height * 4);
  im.display({ data, width, height }, (d) => (d ? ok({ data, width, height }) : fail(new Error('the HEIC decoder could not read the picture'))));
});

onmessage = async ({ data: { buf, thumb } }) => {
  let dec = null, imgs = [];
  try {
    await ready;
    dec = new L.HeifDecoder();
    imgs = dec.decode(new Uint8Array(buf));
    const im = imgs.find((i) => i.is_primary()) || imgs[0];
    if (!im) throw new Error('no picture found in this HEIC file');
    const colour = profile(im.handle);
    const px = (thumb && thumbPixels(im.handle)) || await pixels(im);
    postMessage({ ...px, ...colour }, [px.data.buffer]);
  } catch (e) {
    postMessage({ error: e.message || String(e) });
  } finally {
    for (const i of imgs) i.free();
    if (dec?.decoder) L.heif_context_free(dec.decoder);
  }
};
