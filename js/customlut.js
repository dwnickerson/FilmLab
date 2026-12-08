// Your own looks: .cube files (Resolve/Adobe layout, optional 1D shaper) and
// HaldCLUT images (.png, as G'MIC and RawTherapee ship them). Each is baked into
// the same 33^3 table over Cineon code as the built-in films, feeding the LUT a
// finished photo's tone curve, the way M-Film bakes G'MIC's tables ("photo", lut.py).

const GRID = 33;
const PHOTO = (() => {
  const y = 1.055 * Math.pow(0.11, 1 / 2.4) - 0.055;
  return [Math.log(y / (1 - y)), 0.7155, 0.0256, 0.0104];
})();
const CIN_BLACK = Math.pow(10, ((95 - 685) * 0.002) / 0.6);

const fromCineon = (v) => (Math.pow(10, (v * 1023 - 685) / 300) - CIN_BLACK) / (1 - CIN_BLACK);
const photo = (x) => {
  if (x <= 0) return 0;
  const s = Math.log2(x / 0.11);
  return 1 / (1 + Math.exp(-(PHOTO[0] + PHOTO[1] * s + PHOTO[2] * s * s + PHOTO[3] * s * s * s)));
};

// lut: { n, data: Float32Array n^3*3 (red fastest), shaper?: {n, data}, dmin, dmax }
export function parseCube(text) {
  let n3 = 0, n1 = 0, dmin = [0, 0, 0], dmax = [1, 1, 1], title = '';
  const vals = [];
  for (let line of text.split(/\r?\n/)) {
    line = line.split('#')[0].trim();
    if (!line) continue;
    const [k, ...rest] = line.split(/\s+/);
    const K = k.toUpperCase();
    if (K === 'TITLE') title = rest.join(' ').replace(/"/g, '');
    else if (K === 'LUT_3D_SIZE') n3 = parseInt(rest[0], 10);
    else if (K === 'LUT_1D_SIZE') n1 = parseInt(rest[0], 10);
    else if (K === 'DOMAIN_MIN') dmin = rest.map(Number);
    else if (K === 'DOMAIN_MAX') dmax = rest.map(Number);
    else if (K === 'LUT_3D_INPUT_RANGE') { dmin = [+rest[0], +rest[0], +rest[0]]; dmax = [+rest[1], +rest[1], +rest[1]]; }
    else if (/^[-+.\d]/.test(k)) vals.push(+k, +rest[0], +rest[1]);
  }
  if (!n3 || vals.length !== (n1 + n3 ** 3) * 3) throw new Error('not a 3D .cube file this app can read');
  return {
    title, n: n3, data: Float32Array.from(vals.slice(n1 * 3)), dmin, dmax,
    shaper: n1 ? { n: n1, data: Float32Array.from(vals.slice(0, n1 * 3)) } : null,
  };
}

export async function parseHald(blob) {
  const bmp = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const size = bmp.width;
  const level = Math.round(Math.cbrt(size));
  if (bmp.width !== bmp.height || level ** 3 !== size) throw new Error('not a HaldCLUT image (it must be square, e.g. 512 x 512 or 1728 x 1728)');
  const c = new OffscreenCanvas(size, size);
  const ctx = c.getContext('2d');
  ctx.drawImage(bmp, 0, 0);
  const px = ctx.getImageData(0, 0, size, size).data;
  const n = level * level;
  const data = new Float32Array(n ** 3 * 3);
  for (let i = 0; i < n ** 3; i++) {             // HaldCLUT order: red fastest, then green, then blue
    data[i * 3] = px[i * 4] / 255; data[i * 3 + 1] = px[i * 4 + 1] / 255; data[i * 3 + 2] = px[i * 4 + 2] / 255;
  }
  return { n, data, dmin: [0, 0, 0], dmax: [1, 1, 1], shaper: null };
}

function apply(lut, rgb) {
  let v = rgb.map((x, c) => (x - lut.dmin[c]) / (lut.dmax[c] - lut.dmin[c]));
  if (lut.shaper) {
    const { n, data } = lut.shaper;
    v = v.map((x, c) => {
      const f = Math.min(Math.max(x, 0), 1) * (n - 1), i = Math.min(Math.floor(f), n - 2), t = f - i;
      return data[i * 3 + c] * (1 - t) + data[(i + 1) * 3 + c] * t;
    });
  }
  const n = lut.n, d = lut.data;
  const f = v.map((x) => Math.min(Math.max(x, 0), 1) * (n - 1));
  const i = f.map((x) => Math.min(Math.floor(x), n - 2));
  const t = f.map((x, k) => x - i[k]);
  const out = [0, 0, 0];
  for (let db = 0; db < 2; db++) for (let dg = 0; dg < 2; dg++) for (let dr = 0; dr < 2; dr++) {
    const w = (dr ? t[0] : 1 - t[0]) * (dg ? t[1] : 1 - t[1]) * (db ? t[2] : 1 - t[2]);
    if (!w) continue;
    const o = (((i[2] + db) * n + i[1] + dg) * n + i[0] + dr) * 3;
    out[0] += d[o] * w; out[1] += d[o + 1] * w; out[2] += d[o + 2] * w;
  }
  return out;
}

// -> Uint8Array 33^3*3, red fastest: the format of the films atlas
export function bake(lut) {
  const out = new Uint8Array(GRID ** 3 * 3);
  const enc = Array.from({ length: GRID }, (_, k) => photo(fromCineon(k / (GRID - 1))));
  let o = 0;
  for (let b = 0; b < GRID; b++) for (let g = 0; g < GRID; g++) for (let r = 0; r < GRID; r++) {
    const rgb = apply(lut, [enc[r], enc[g], enc[b]]);
    for (const x of rgb) out[o++] = Math.round(Math.min(Math.max(x, 0), 1) * 255);
  }
  return out;
}

export async function readLutFile(file) {
  const name = file.name.replace(/\.(cube|png|tif|tiff)$/i, '').replace(/[_]+/g, ' ');
  const lut = /\.cube$/i.test(file.name) ? parseCube(await file.text()) : await parseHald(file);
  return { name: lut.title && lut.title.length < 60 ? lut.title : name, table: bake(lut) };
}
