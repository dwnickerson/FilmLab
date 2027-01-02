// WebGL2 renderer: one picture (RGBA16F scene-linear) through the develop pipeline.
import { VERT, LIGHT_FRAG, BLUR_FRAG, MAIN_FRAG, MIST_FRAG } from './shaders.js';
import { geometry, colMajor } from './geometry.js';
import { NO_LENS, autoscale } from './lens.js';
import { halfToFloat, toHalf } from './decode.js';

const LIGHT_LONG = 192;      // light map: long side in texels
// Film format (v1.31.0): how much bigger the negative is than a 35 mm frame (by the diagonal, in mm), so the same
// film's grain and halation come out that much smaller on the picture; 35 mm is what the looks were made for
export const FORMAT_ORDER = ['half', '35', '645', '66', '67', '69', '45', '810'];
export const FORMATS = {
  half: { name: 'Half frame (18 × 24)', k: 30.0 / 43.27 }, '35': { name: '35 mm (24 × 36)', k: 1 },
  '645': { name: '645', k: 69.7 / 43.27 }, '66': { name: '6×6', k: 79.2 / 43.27 }, '67': { name: '6×7', k: 89.6 / 43.27 },
  '69': { name: '6×9', k: 100.9 / 43.27 }, '45': { name: '4×5 sheet', k: 162.9 / 43.27 }, '810': { name: '8×10 sheet', k: 325.2 / 43.27 },
};
const formatK = (st) => FORMATS[st.format]?.k || 1;
// Push / pull (v1.33.0; the owner picked strength X, gentler on colour film, with muddy shadows): the stops a roll
// was pushed (+1…+3) or pulled (−1, −2) in development, as amounts added to the existing tone, colour, grain and
// grading inputs (no shader change). Each stop counts more than the one before (u + u²/2: +1 1.5, +2 4, +3 7.5).
// Black and white: the negative's contrast up about 40% at +2 (Tri-X's contrast index 0.56 → ~0.8), shadows sunk,
// grain heavier and a little coarser. Colour negative gains less contrast (two thirds), keeps its highlights, and its
// thin shadows go flat and cool (a lift and a blue-cyan cast in the grading's shadows). Pulled: flatter, finer grain.
export const PUSH_STEPS = [-2, -1, 0, 1, 2, 3];
export function devOf(st, film) { return withExpired(devOf0(st, film), st, film); }
function devOf0(st, film) {
  const n = film ? Math.max(-2, Math.min(3, Math.round(st.push || 0))) : 0;
  const u = Math.max(n, 0), d = Math.max(-n, 0), e = u + u * u / 2, mono = !!film?.mono, cc = mono ? 1 : 2 / 3;
  return {
    n,
    contrast: cc * 0.22 * e - 0.3 * d,
    blacks: -cc * 0.08 * e + 0.1 * d,
    shadows: -(mono ? 0.05 : 0.03) * e + 0.15 * d,
    highlights: (mono ? 0.03 : -0.02) * e - 0.12 * d,
    sat: mono ? 0 : 0.05 * e - 0.12 * d,
    grain: 1 + 0.35 * e - 0.25 * d,
    size: 1 + 0.08 * e - 0.08 * d,
    mud: mono ? 0 : e,   // pushed colour: [hue°, amount, lift] added to the grading's shadows, per unit
  };
}
// Expired film (v1.34.0; the owner picked buttons by age, a random cast, the expiry year in the caption): years past
// the date, 0 / 5 / 15 / 30 → 0..3. Fog lifts the blacks and shadows, contrast and colour fade, grain grows; colour film
// takes a cast, strongest in the shadows. Set by eye (about a stop of fog and lost speed a decade, the rule of thumb).
export const EXPIRED = [0, 5, 15, 30];
const expiredLevel = (y) => (y >= 30 ? 3 : y >= 15 ? 2 : y >= 5 ? 1 : 0);
// the cast a roll took, from its seed: magenta the most often, then green, cyan, yellow-brown
const CAST_FAMILIES = [['magenta', 300, 335, 0.35], ['green', 110, 150, 0.3], ['cyan', 175, 200, 0.2], ['yellow-brown', 38, 58, 0.15]];
export function castOf(seed) {
  const r = (k) => { const x = Math.sin((seed || 1) * 12.9898 + k * 78.233) * 43758.5453; return x - Math.floor(x); };
  let u = r(1), f = CAST_FAMILIES[0];
  for (const c of CAST_FAMILIES) { if (u < c[3]) { f = c; break; } u -= c[3]; }
  return { name: f[0], hue: f[1] + (f[2] - f[1]) * r(2), amount: 0.8 + 0.4 * r(3) };
}
function withExpired(o, st, film) {
  const a = film ? expiredLevel(st.expired || 0) : 0;
  if (!a) return o;
  const mono = !!film.mono;
  o.contrast -= 0.12 * a; o.blacks += 0.1 * a; o.shadows += 0.05 * a; o.highlights -= 0.05 * a;
  if (!mono) o.sat -= 0.1 * a;
  o.grain *= 1 + 0.3 * a; o.size *= 1 + 0.06 * a;
  o.fog = a; o.cast = mono ? null : castOf(st.castSeed);
  return o;
}
const MUD = [205, 0.035, 0.03];
// the grading the shader gets: the photo's own, plus a pushed colour film's muddy shadows (chroma added as vectors)
export function gradeFor(st, film) {
  const gr = gradeOf(st), dv = devOf(st, film), m = dv.mud;
  const adds = [];   // [zone, hue°, amount, lift]
  if (m) adds.push(['shadows', MUD[0], MUD[1] * m, MUD[2] * m]);
  if (dv.fog) {
    adds.push(['shadows', 0, 0, 0.08 * dv.fog]);
    if (dv.cast) adds.push(['shadows', dv.cast.hue, 0.12 * dv.fog * dv.cast.amount, 0], ['global', dv.cast.hue, 0.05 * dv.fog * dv.cast.amount, 0]);
  }
  if (!adds.length) return gr;
  const g = gr ? { ...gr } : { shadows: [0, 0, 0], mids: [0, 0, 0], highs: [0, 0, 0], global: [0, 0, 0], blend: 0.5, balance: 0 };
  const r = Math.PI / 180;
  for (const [z, hue, amt, lift] of adds) {
    const [h, a, l] = g[z] || [0, 0, 0];
    const x = Math.cos(h * r) * a + Math.cos(hue * r) * amt, y = Math.sin(h * r) * a + Math.sin(hue * r) * amt;
    g[z] = [((Math.atan2(y, x) / r) + 360) % 360, Math.min(Math.hypot(x, y), 1), Math.max(-1, Math.min(1, l + lift))];
  }
  return g;
}
const REF_SHORT = 3456;      // M-Film's grain_size is in pixels of a ~3456 px short side

// Canon-Standard-like "photo" curve from M-Film's lut.py (PHOTO_FIT, pivot 0.11)
const PHOTO = (() => {
  const y = 1.055 * Math.pow(0.11, 1 / 2.4) - 0.055;
  return [Math.log(y / (1 - y)), 0.7155, 0.0256, 0.0104];
})();

// Diffusion filters (v1.23.0), per grade 1: the share of all light scattered widely (contrast down, blacks
// up), the bloom of the light over the threshold, how much of it is narrow, and a lift of the blacks.
// Set by eye on night photos; the grade (mistAmt, ⅛ … 2) scales them.
export const MISTS = {
  bpm: { veil: 0.06, bloom: 0.9, narrow: 0.55, lift: 0 },       // Black Pro-Mist: glow, blacks kept
  pm: { veil: 0.32, bloom: 0.8, narrow: 0.35, lift: 0.02 },       // Pro-Mist: haze, lifted blacks
  cb: { veil: 0, bloom: 0.9, narrow: 0.65, lift: 0 },           // CineBloom: glow only
};

export const DEFAULTS = Object.freeze({
  exposure: 0, contrast: 0, highlights: 0, shadows: 0, whites: 0, blacks: 0,
  temp: 0, tint: 0, vibrance: 0, saturation: 0,
  film: null, strength: 1, grain: 1, halation: 1, format: '35', push: 0, expired: 0, castSeed: null,
  lensAuto: true, distortion: 0, vignette: 0, fringe: 0,
  lensPick: null, lensFocal: 0, lensAperture: 0,   // a lens picked by hand (v1.27.0): its lensList id, the focal length and f-number typed
  rotate: 0, flip: false, straighten: 0, aspect: 'original', cropX: 0, cropY: 0, half: null,
  nrLuma: 0, nrColor: 0, sharpen: 0, recover: false, appleTone: false, texture: 0,
  curve: null,
  tone: null,     // split toning (older edits): [shadow hue°, shadow sat, highlight hue°, highlight sat, balance]
  grade: null,    // colour grading: { shadows, mids, highs, global: [hue°, amount 0..1, luminance -1..1], blend 0..1, balance -1..1 }
  bw: false,      // black and white: the mixer's luminance becomes the black-and-white mix
  vigAmount: 0, vigMid: 0.5, vigRound: 0, vigFeather: 0.5,   // vignette after crop
  lensBlur: null, // lens blur (ai.js): { amount 0..1, focus 0..1 depth kept sharp, range 0..1 depth of the sharp zone }
  aiDenoise: 0,   // AI denoise (ai.js), 0..1 mixed with the original
  removals: [],   // removed objects (ai.js): { r: [u0, v0, u1, v1] picture uv, png (data URL, alpha = where), k (exposure) }
  spots: [],      // spot removal: { x, y, r, sx, sy } in corrected coords (copies from sx, sy)
  vertical: 0, horizontal: 0,   // perspective
  border: null,   // a key of BORDERS (geometry.js)
  crop: null,     // part of the picture to keep, [x0, y0, x1, y1] in 0..1 (Find picture), null = all
  mix: null,      // colour mixer: { red: [hue, sat, lum], ... } each -1..1, null = off
  masks: [],      // graduated / radial filters: { type, a: [4], feather, invert, exposure, contrast, temp, saturation,
                  //   range: lo, hi (0..1 brightness), hue (OKLCh degrees, -1 any), hueW (degrees) }
  clarity: 0, dehaze: 0,
  negative: null, // scanned film negative: { base: [r,g,b], lo: [3], hi: [3] } densities (see estimateNegative)
  mist: null, mistAmt: 0.5,   // diffusion filter on the lens: 'bpm' Black Pro-Mist, 'pm' Pro-Mist, 'cb' CineBloom; its grade (⅛ … 2)
  leak: 0, dust: 0, fxSeed: 1, dustSeed: null,   // light leak, dust and scratches; fxSeed picks the leak (and the dust while dustSeed is null)
  auto: null,     // while Auto is on: { before, applied } so switching it off can undo it
});

export const BANDS = ['red', 'orange', 'yellow', 'green', 'aqua', 'blue', 'purple', 'magenta'];

// Monotone cubic (Fritsch-Carlson) through the curve points, sampled n times over 0..1
export function curveSamples(pts, n = 33) {
  const p = [...pts].sort((a, b) => a[0] - b[0]);
  const m = p.length, out = new Float32Array(n);
  if (m < 2) { for (let i = 0; i < n; i++) out[i] = i / (n - 1); return out; }
  const d = [], t = new Array(m).fill(0);
  for (let i = 0; i < m - 1; i++) d.push((p[i + 1][1] - p[i][1]) / Math.max(p[i + 1][0] - p[i][0], 1e-6));
  t[0] = d[0]; t[m - 1] = d[m - 2];
  for (let i = 1; i < m - 1; i++) t[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2;
  for (let i = 0; i < m - 1; i++) {
    if (d[i] === 0) { t[i] = t[i + 1] = 0; continue; }
    const a = t[i] / d[i], b = t[i + 1] / d[i], h = a * a + b * b;
    if (h > 9) { const k = 3 / Math.sqrt(h); t[i] = k * a * d[i]; t[i + 1] = k * b * d[i]; }
  }
  for (let j = 0; j < n; j++) {
    const x = j / (n - 1);
    let y;
    if (x <= p[0][0]) y = p[0][1];
    else if (x >= p[m - 1][0]) y = p[m - 1][1];
    else {
      let i = 0; while (x > p[i + 1][0]) i++;
      const h = p[i + 1][0] - p[i][0], u = (x - p[i][0]) / h, u2 = u * u, u3 = u2 * u;
      y = (2 * u3 - 3 * u2 + 1) * p[i][1] + (u3 - 2 * u2 + u) * h * t[i] + (-2 * u3 + 3 * u2) * p[i + 1][1] + (u3 - u2) * h * t[i + 1];
    }
    out[j] = Math.min(1, Math.max(0, y));
  }
  return out;
}
// up to n pixels of the decoded picture, evenly spread: Float32Array RGB
function samplePixels(image, n = 60000, region = null) {   // region: [u0, v0, u1, v1] of the source, 0..1
  const h2f = halfToFloat(), { width: W, height: H, half } = image;
  const [x0, y0, x1, y1] = region ? [region[0] * W, region[1] * H, region[2] * W, region[3] * H].map(Math.round) : [0, 0, W, H];
  const step = Math.max(1, Math.floor(Math.sqrt(((x1 - x0) * (y1 - y0)) / n)));
  const out = [];
  for (let y = y0 + (step >> 1); y < y1; y += step) for (let x = x0 + (step >> 1); x < x1; x += step) {
    const p = (y * W + x) * 4;
    out.push(h2f[half[p]], h2f[half[p + 1]], h2f[half[p + 2]]);
  }
  return Float32Array.from(out);
}
const pctl = (arr, q) => { const a = Float32Array.from(arr).sort(); return a[Math.min(a.length - 1, Math.max(0, Math.round(q * (a.length - 1))))]; };
// Film negative: the base (clearest film, e.g. the rebate) and the density range per layer.
// base: given (picked), else the brightest 0.2 % of the scan that is not bare light (the scanner's
// margin, sprocket holes). region: the picture itself (Find picture), for the density range.
export function estimateNegative(image, base = null, region = null) {
  if (!base) {
    const all = samplePixels(image), M = all.length / 3;
    const bare = (i) => all[i * 3] > 0.9 && all[i * 3 + 1] > 0.9 && all[i * 3 + 2] > 0.9;
    let idx = Array.from({ length: M }, (_, i) => i).filter((i) => !bare(i));
    if (idx.length < M * 0.05) idx = Array.from({ length: M }, (_, i) => i);
    const lum = Float32Array.from(idx, (i) => all[i * 3] + all[i * 3 + 1] + all[i * 3 + 2]);
    const thr = pctl(lum, 0.998);
    base = [0, 0, 0]; let n = 0;
    idx.forEach((i, j) => { if (lum[j] >= thr) { for (let c = 0; c < 3; c++) base[c] += all[i * 3 + c]; n++; } });
    base = base.map((v) => v / Math.max(n, 1));
  }
  const px = samplePixels(image, 60000, region);
  const N = px.length / 3;
  base = base.map((v) => Math.max(v, 1e-4));
  const lo = [], hi = [];
  for (let c = 0; c < 3; c++) {
    const d = Float32Array.from({ length: N }, (_, i) => Math.log10(base[c] / Math.max(px[i * 3 + c], 1e-5)));
    lo.push(Math.max(0, pctl(d, 0.005)));
    hi.push(Math.max(lo[c] + 0.05, pctl(d, 0.997)));
  }
  const r3 = (a) => a.map((v) => Math.round(v * 1e4) / 1e4);
  return { base: r3(base), lo: r3(lo), hi: r3(hi) };
}
export const negInv = (neg, v, c) => {
  const d = Math.log10(neg.base[c] / Math.max(v, 1e-5));
  return 2 ** (((d - neg.lo[c]) / Math.max(neg.hi[c] - neg.lo[c], 1e-3)) * 7 - 7.2);
};
// haze colour for dehaze: the mean of the 0.1 % pixels with the brightest dark channel (He et al.)
function atmosphere(image, neg) {
  const px = samplePixels(image, 30000), N = px.length / 3;
  if (neg) for (let i = 0; i < px.length; i++) px[i] = negInv(neg, px[i], i % 3);
  const dark = Float32Array.from({ length: N }, (_, i) => Math.min(px[i * 3], px[i * 3 + 1], px[i * 3 + 2]));
  const thr = pctl(dark, 0.999);
  const A = [0, 0, 0]; let n = 0;
  for (let i = 0; i < N; i++) if (dark[i] >= thr) { for (let c = 0; c < 3; c++) A[c] += px[i * 3 + c]; n++; }
  return A.map((v) => Math.max(v / Math.max(n, 1), 0.02));
}

// colour grading as the shader takes it; older edits' split toning is grading's shadows and highlights
export const GRADE_ZONES = ['shadows', 'mids', 'highs', 'global'];
export function gradeOf(st) {
  if (st.grade) return st.grade;
  const t = st.tone;
  if (!t || !(t[1] || t[3])) return null;
  return { shadows: [t[0], t[1], 0], mids: [0, 0, 0], highs: [t[2], t[3], 0], global: [0, 0, 0], blend: 0.5, balance: -(t[4] || 0) };
}
const curveIsStraight = (c) => !c || c.length < 2 || c.every(([x, y]) => Math.abs(x - y) < 1e-4);

export function wbGains(temp, tint) {
  const g = [Math.pow(2, 0.6 * temp), Math.pow(2, -0.4 * tint), Math.pow(2, -0.6 * temp)];
  const y = 0.2126729 * g[0] + 0.7151522 * g[1] + 0.072175 * g[2];
  return g.map((v) => v / y);
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    const gl = canvas.getContext('webgl2', { antialias: false, premultipliedAlpha: false, preserveDrawingBuffer: false });
    if (!gl) throw new Error('This browser has no WebGL2.');
    this.gl = gl;
    this.maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE);
    this.progs = {
      light: this.program(LIGHT_FRAG),
      mist: this.program(MIST_FRAG),
      blur: this.program(BLUR_FRAG),
      main: this.program(MAIN_FRAG),
    };
    const vbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    this.vao = gl.createVertexArray();
    gl.bindVertexArray(this.vao);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    this.noise = this.makeNoise();
    this.targets = {};
    this.films = [];
    this.lut = null;
    this.src = null;
    this.brush = this.makeBrushArray(1, 1);
    this.brushSig = [];
    this.maskImgs = new Map();     // detected-mask PNG (data URL) -> Image
    this.onNeedsRedraw = null;
  }

  makeBrushArray(w, h) {
    const gl = this.gl, t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, t);
    gl.texImage3D(gl.TEXTURE_2D_ARRAY, 0, gl.RG8, w, h, 6, 0, gl.RG, gl.UNSIGNED_BYTE, null);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D_ARRAY, k, v);
    t.w = w; t.h = h;
    return t;
  }

  // Painted (and detected) parts of the filters, drawn into the layers of a texture array
  // laid over the source picture. Strokes are in corrected coords, like the filters.
  syncBrushes(masks, srcHalf) {
    const gl = this.gl, img = this.image;
    const long = 1024, W = img.width >= img.height ? long : Math.round(long * img.width / img.height);
    const H = img.width >= img.height ? Math.round(long * img.height / img.width) : long;
    if (this.brush.w !== W || this.brush.h !== H) { gl.deleteTexture(this.brush); this.brush = this.makeBrushArray(W, H); this.brushSig = []; }
    const has = [];
    masks.forEach((m, i) => {
      const strokes = m.strokes || [];
      const on = !!(m.base || strokes.length);
      has.push(on);
      if (!on) return;
      let ck = 0;
      for (const s of strokes) { ck = (ck * 31 + s.r * 1e4 + (s.erase ? 7 : 3) + s.pts.length) % 1e9; for (let k = 0; k < s.pts.length; k += 7) ck = (ck * 17 + s.pts[k] * 1e5) % 1e9; }
      let bimg = null;
      if (m.base) {
        bimg = this.maskImgs.get(m.base);
        if (!bimg) {
          bimg = new Image(); bimg.src = m.base; this.maskImgs.set(m.base, bimg);
          bimg.onload = () => { this.brushSig = []; this.onNeedsRedraw?.(); };
        }
        if (!bimg.complete) bimg = null;
      }
      const sig = `${W}x${H}|${m.base ? m.base.length : 0}|${bimg ? 1 : 0}|${strokes.length}|${ck}|${srcHalf.join(',')}`;
      if (this.brushSig[i] === sig) return;
      this.brushSig[i] = sig;
      const layer = (erase) => {
        const cv = new OffscreenCanvas(W, H), ctx = cv.getContext('2d');
        if (!erase && bimg) ctx.drawImage(bimg, 0, 0, W, H);
        const sx = W / (2 * srcHalf[0]), sy = H / (2 * srcHalf[1]);
        for (const s of strokes) {
          if (!!s.erase !== erase) continue;
          const r = s.r * sx, soft = s.soft ?? 0.5, flow = s.flow ?? 1;
          const dab = (x, y) => {
            const X = (x + srcHalf[0]) * sx, Y = (y + srcHalf[1]) * sy;
            const g = ctx.createRadialGradient(X, Y, r * (1 - soft), X, Y, r);
            g.addColorStop(0, `rgba(255,255,255,${flow})`); g.addColorStop(1, 'rgba(255,255,255,0)');
            ctx.fillStyle = g; ctx.beginPath(); ctx.arc(X, Y, r, 0, 7); ctx.fill();
          };
          const p = s.pts;
          dab(p[0], p[1]);
          for (let k = 2; k < p.length; k += 2) {
            const dx = (p[k] - p[k - 2]) * sx, dy = (p[k + 1] - p[k - 1]) * sy, L = Math.hypot(dx, dy);
            const n = Math.max(1, Math.ceil(L / Math.max(r * 0.25, 0.5)));
            for (let t = 1; t <= n; t++) dab(p[k - 2] + (p[k] - p[k - 2]) * t / n, p[k - 1] + (p[k + 1] - p[k - 1]) * t / n);
          }
        }
        return ctx.getImageData(0, 0, W, H).data;
      };
      const add = layer(false), er = layer(true), rg = new Uint8Array(W * H * 2);
      for (let k = 0; k < W * H; k++) { rg[k * 2] = add[k * 4 + 3] * add[k * 4] / 255; rg[k * 2 + 1] = er[k * 4 + 3]; }
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.brush);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, i, W, H, 1, gl.RG, gl.UNSIGNED_BYTE, rg);
    });
    return has;
  }

  atmFor(neg) {
    const k = JSON.stringify(neg);
    if (this.atmKey !== k && this.image.half) { this.atm = atmosphere(this.image, neg); this.atmKey = k; }
    return this.atm;
  }

  program(frag) {
    const gl = this.gl;
    const sh = (type, code) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, code);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      return s;
    };
    const p = gl.createProgram();
    gl.attachShader(p, sh(gl.VERTEX_SHADER, VERT));
    gl.attachShader(p, sh(gl.FRAGMENT_SHADER, frag));
    gl.bindAttribLocation(p, 0, 'aPos');
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    const loc = {};
    const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) {
      const name = gl.getActiveUniform(p, i).name.replace(/\[0\]$/, '');
      loc[name] = gl.getUniformLocation(p, name);
    }
    return { p, loc };
  }

  tex(w, h, { internal, format, type, data = null, filter, wrap }) {
    const gl = this.gl;
    const t = gl.createTexture();
    t.w = w; t.h = h; t.filter = filter;
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    // a big picture goes up in bands: the browser stages each call's pixels in memory shared with the
    // GPU process, so one call for a 24 MP picture staged all 192 MB of it at once
    const band = data && w * h > 4e6 ? Math.max(1, Math.floor(2 ** 22 / w)) : 0;
    gl.texImage2D(gl.TEXTURE_2D, 0, internal, w, h, 0, format, type, band ? null : data);
    if (band) {
      const per = data.length / (w * h);
      for (let y = 0; y < h; y += band) {
        const n = Math.min(band, h - y);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, y, w, n, format, type, data.subarray(y * w * per, (y + n) * w * per));
      }
    }
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter ?? gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter ?? gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap ?? gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap ?? gl.CLAMP_TO_EDGE);
    return t;
  }

  makeNoise() {
    // N(0,1) per channel, slightly smoothed so a linear lookup keeps its strength, stored as 0.5 + n/6
    const N = 256, ch = 4, a = new Float32Array(N * N * ch);
    for (let i = 0; i < a.length; i += 2) {
      const u = Math.random() || 1e-9, v = Math.random();
      const r = Math.sqrt(-2 * Math.log(u));
      a[i] = r * Math.cos(2 * Math.PI * v);
      a[i + 1] = r * Math.sin(2 * Math.PI * v);
    }
    const b = new Float32Array(a.length), k = [0.25, 0.5, 0.25];
    for (let pass = 0; pass < 2; pass++) {
      const from = pass ? b : a, to = pass ? a : b;
      for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) for (let c = 0; c < ch; c++) {
        let s = 0;
        for (let d = -1; d <= 1; d++) {
          const xx = pass ? x : (x + d + N) % N, yy = pass ? (y + d + N) % N : y;
          s += k[d + 1] * from[(yy * N + xx) * ch + c];
        }
        to[(y * N + x) * ch + c] = s;
      }
    }
    let sd = 0;
    for (const v of a) sd += v * v;
    sd = Math.sqrt(sd / a.length);
    const out = new Uint8Array(a.length);
    for (let i = 0; i < a.length; i++) out[i] = Math.max(0, Math.min(255, Math.round((0.5 + a[i] / sd / 6) * 255)));
    const gl = this.gl;
    return this.tex(N, N, { internal: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE, data: out, wrap: gl.REPEAT });
  }

  async loadFilms(base) {
    const atlas = (url, init) => fetch(url, init).then((r) => r.blob())
      .then((b) => createImageBitmap(b, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' }));
    const [meta, img0] = await Promise.all([fetch(new URL('films.json', base)).then((r) => r.json()), atlas(new URL('films.png', base))]);
    const cols = meta.cols || 1;
    // a film is in the image if its block is there and not empty: white in must give something, not black
    const fits = (im) => {
      const c = new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true });
      return (f) => {
        const row = Math.floor(f.index / cols);
        if ((row + 1) * 33 > im.height) return false;
        if ((row + 2) * 33 <= im.height) return true;          // only the last row can have empty places
        c.clearRect(0, 0, 1, 1);
        c.drawImage(im, (f.index % cols) * 33 * 33 + 32 * 33 + 32, row * 33 + 32, 1, 1, 0, 0, 1, 1);
        const d = c.getImageData(0, 0, 1, 1).data;
        return d[0] + d[1] + d[2] > 0;
      };
    };
    let img = img0;
    // The list and the image can come from different versions (an older image kept offline, or a
    // network too slow for it): ask again past every cache, and if that fails too, leave out the
    // looks the image doesn't have yet rather than show them black.
    if (!meta.films.every(fits(img))) {
      img = await atlas(new URL('films.png?fresh=' + Date.now(), base), { cache: 'reload' }).catch(() => img0);
      if (img.height < img0.height) img = img0;
    }
    this.same = meta.same || {};          // a look dropped as an exact copy of another -> that look
    const films = meta.films.filter(fits(img));
    this.missingFilms = meta.films.length - films.length;
    this.atlas = img;
    this.builtin = films;
    this.lutCols = cols;
    this.setCustomFilms([]);
    return films;
  }

  // custom: [{ key, name, table: Uint8Array 33^3*3 }] appended after the built-in films
  setCustomFilms(custom) {
    const gl = this.gl, G = 33, cols = this.lutCols;
    const total = this.builtin.length + custom.length;
    const W = this.atlas.width, H = Math.ceil(total / cols) * G;
    if (this.lut) gl.deleteTexture(this.lut);
    this.lut = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.lut);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB8, W, H, 0, gl.RGB, gl.UNSIGNED_BYTE, null);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGB, gl.UNSIGNED_BYTE, this.atlas);
    const block = new Uint8Array(G * G * G * 3);
    const films = [...this.builtin];
    custom.forEach((c, k) => {
      const index = this.builtin.length + k;
      // a table is red fastest, then green, then blue; in the atlas a film is 33 rows (green) of blue*33 + red
      for (let g = 0; g < G; g++) for (let b = 0; b < G; b++) {
        block.set(c.table.subarray(((b * G + g) * G) * 3, ((b * G + g) * G + G) * 3), (g * G * G + b * G) * 3);
      }
      gl.texSubImage2D(gl.TEXTURE_2D, 0, (index % cols) * G * G, Math.floor(index / cols) * G, G * G, G, gl.RGB, gl.UNSIGNED_BYTE, block);
      films.push({ key: c.key, name: c.name, kind: 'mine', source: 'custom', index, ev: 0, mono: false,
        halation: 0, hal_thr: 0.93, hal_tint: [1, 0.28, 0.06], grain: 0, grain_size: 1 });
    });
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    this.films = films;
    this.filmByKey = Object.fromEntries(films.map((f) => [f.key, f]));
    for (const [gone, to] of Object.entries(this.same || {})) if (this.filmByKey[to] && !this.filmByKey[gone]) this.filmByKey[gone] = this.filmByKey[to];
    return films;
  }

  // image: { width, height, half: Uint16Array RGBA half floats, raw: bool, fullW, fullH }
  setImage(image) {
    const gl = this.gl;
    if (this.src) gl.deleteTexture(this.src);
    this.src = this.tex(image.width, image.height, { internal: gl.RGBA16F, format: gl.RGBA, type: gl.HALF_FLOAT, data: image.half });
    this.image = image;
    this.atmKey = null;
    this.brushSig = [];
    this.setFull(null);
  }

  // Export: the picture is on the GPU now, so the page lets go of its copy (192 MB for 24 MP).
  // Dehaze's haze colour, the one thing worked out from it, is worked out first.
  letGo(st) {
    if (st.dehaze) this.atmFor(st.negative || null);
    this.image = { ...this.image, half: null };
  }

  // The same picture at full resolution, for viewing zoomed in (the preview stays for everything else)
  setFull(image) {
    const gl = this.gl;
    if (this.full) gl.deleteTexture(this.full);
    this.full = image ? this.tex(image.width, image.height, { internal: gl.RGBA16F, format: gl.RGBA, type: gl.HALF_FLOAT, data: image.half }) : null;
  }

  // Drawn much smaller than the texture (the fitted view, film thumbnails), one texel in two or more is
  // skipped and fine patterns (fabric, screens) turn into blotches (moiré). Then the picture is sampled
  // from a mipmap chain (trilinear), made the first time it is needed. At about 1:1 (exports, zoomed in)
  // and for the small light map, plain linear sampling as before. RGBA16F mipmaps need a float colour
  // buffer; without one, or for very large textures, it stays as before.
  shrinkSmooth(tex, on) {
    const gl = this.gl;
    if (on && !tex.mips) {
      if (tex.mips === false || tex.w * tex.h > 16e6 || !gl.getExtension('EXT_color_buffer_float') && !gl.getExtension('EXT_color_buffer_half_float')) { tex.mips = false; on = false; }
      else {
        gl.generateMipmap(gl.TEXTURE_2D);
        tex.mips = gl.getError() === gl.NO_ERROR;
        on = tex.mips;
      }
    }
    on = on && !!tex.mips;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, on ? gl.LINEAR_MIPMAP_LINEAR : tex.filter ?? gl.LINEAR);
    return on;
  }

  target(name, w, h) {
    const gl = this.gl;
    let t = this.targets[name];
    if (t && t.w === w && t.h === h) return t;
    if (t) { gl.deleteTexture(t.tex); gl.deleteFramebuffer(t.fb); }
    const tex = this.tex(w, h, { internal: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE });
    const fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    this.targets[name] = t = { tex, fb, w, h };
    return t;
  }

  // 32-bit float target, for 16-bit exports (needs EXT_color_buffer_float)
  targetF(name, w, h) {
    const gl = this.gl;
    if (!gl.getExtension('EXT_color_buffer_float')) throw new Error('this browser cannot export 16-bit files');
    let t = this.targets[name];
    if (t && t.w === w && t.h === h) return t;
    if (t) { gl.deleteTexture(t.tex); gl.deleteFramebuffer(t.fb); }
    const tex = this.tex(w, h, { internal: gl.RGBA32F, format: gl.RGBA, type: gl.FLOAT, filter: gl.NEAREST });
    const fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    this.targets[name] = t = { tex, fb, w, h };
    return t;
  }

  clear(bg = [0.08, 0.08, 0.08]) {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(bg[0], bg[1], bg[2], 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
  }
  draw(prog, fb, w, h, set, uvRect = [0, 0, 1, 1], at = null) {      // at: [x, y] of a w × h part of the canvas
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.viewport(at ? at[0] : 0, at ? at[1] : 0, w, h);
    gl.useProgram(prog.p);
    gl.uniform4fv(prog.loc.uUvRect, uvRect);
    set(prog.loc);
    gl.bindVertexArray(this.vao);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  bindTex(unit, tex, loc) {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    if (loc) gl.uniform1i(loc, unit);
  }

  // uniforms shared by the light and main passes
  common(loc, st, lens, src = this.src) {
    const gl = this.gl, img = this.image;
    const g = geometry(st, img.width, img.height);
    const p = st.lensAuto && lens ? lens : NO_LENS;
    const manDist = -(st.distortion || 0) * 0.25;
    const scale = autoscale(p, manDist, g.srcHalf);
    this.bindTex(0, src, loc.uSrc);
    gl.uniformMatrix3fv(loc.uGeo, false, colMajor(g.m));
    gl.uniform2fv(loc.uSrcHalf, g.srcHalf);
    gl.uniform1i(loc.uBorderOn, g.border ? 1 : 0);
    gl.uniform4fv(loc.uBorderRect, g.border ? g.border.rect : [0, 0, 1, 1]);
    gl.uniform1i(loc.uDistModel, p.distModel);
    gl.uniform3fv(loc.uDistK, p.distK);
    gl.uniform1f(loc.uKd, p.Kd);
    gl.uniform1f(loc.uLensScale, scale);
    gl.uniform1f(loc.uManDist, manDist);
    gl.uniform1i(loc.uTcaModel, p.tcaModel);
    gl.uniform3fv(loc.uTcaR, p.tcaR);
    gl.uniform3fv(loc.uTcaB, p.tcaB);
    gl.uniform1f(loc.uManCA, (st.fringe || 0) * 0.002);
    gl.uniform3fv(loc.uVigK, p.vigK);
    gl.uniform1f(loc.uKv, p.Kv);
    gl.uniform1f(loc.uManVig, (st.vignette || 0) * 0.8);
    gl.uniform3fv(loc.uWB, wbGains(st.temp || 0, st.tint || 0));
    gl.uniform1f(loc.uExpo, Math.pow(2, (st.exposure || 0) + (img.baseEV || 0)));
    const neg = st.negative;
    gl.uniform1i(loc.uNegOn, neg ? 1 : 0);
    if (neg) { gl.uniform3fv(loc.uNegBase, neg.base); gl.uniform3fv(loc.uNegLo, neg.lo); gl.uniform3fv(loc.uNegHi, neg.hi); }
    gl.uniform3fv(loc.uAtm, st.dehaze ? this.atmFor(neg || null) : [1, 1, 1]);
    return g;
  }

  // The edit's colour as a 3D table, for a .cube file (video editors): Float32Array RGB, red fastest.
  // Input is sRGB-coded, as in video work; only what depends on a pixel's own colour is in it
  // (no crop, lens, filters, clarity, dehaze, grain, glow, vignettes, leaks or dust).
  bakeTable(st, N = 33) {
    const keep = { src: this.src, image: this.image, full: this.full, atmKey: this.atmKey, atm: this.atm };
    const W = N * N, H = N, half = new Uint16Array(W * H * 4);
    const f2h = toHalf;
    const dec = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    for (let b = 0; b < N; b++) for (let g = 0; g < N; g++) for (let r = 0; r < N; r++) {
      const p = (g * W + b * N + r) * 4;      // row = green, column = blue * N + red
      half[p] = f2h(dec(r / (N - 1))); half[p + 1] = f2h(dec(g / (N - 1))); half[p + 2] = f2h(dec(b / (N - 1))); half[p + 3] = 0x3c00;
    }
    const gl = this.gl;
    this.src = this.tex(W, H, { internal: gl.RGBA16F, format: gl.RGBA, type: gl.HALF_FLOAT, data: half, filter: gl.NEAREST });
    this.image = { width: W, height: H, half, raw: false, baseEV: 0 };
    this.full = null; this.atmKey = null;
    const flat = { ...st, crop: null, aspect: 'original', rotate: 0, flip: false, straighten: 0, vertical: 0, horizontal: 0, cropX: 0, cropY: 0,
      lensAuto: false, distortion: 0, vignette: 0, fringe: 0, masks: [], spots: [], clarity: 0, dehaze: 0, leak: 0, dust: 0,
      border: null, nrLuma: 0, nrColor: 0, sharpen: 0, grain: 0, halation: 0, vigAmount: 0, negative: null, mist: null };
    let px;
    try { px = this.render(flat, null, { w: W, h: H, read: true, float: true, bake: true }); }
    finally {
      gl.deleteTexture(this.src);
      Object.assign(this, keep);
    }
    const out = new Float32Array(N * N * N * 3);
    for (let b = 0; b < N; b++) for (let g = 0; g < N; g++) for (let r = 0; r < N; r++) {
      const p = (g * W + b * N + r) * 3, q = ((b * N + g) * N + r) * 3;
      for (let c = 0; c < 3; c++) out[q + c] = px[p + c] / 65535;
    }
    return out;
  }

  // Render to the canvas or to pixels ({ w, h, read } -> Uint8Array RGBA, top row first).
  // Viewing: view is the part of the picture (uv rect, may reach outside 0..1) drawn
  // onto the w x h canvas, and virt the size the whole picture has at this zoom.
  render(st, lens, { w, h, neutral = false, read = false, tile = 2048, onTile, view, virt, outside = 1, bg = [0.08, 0.08, 0.08], clipWarn = false, hires = false, splitX = -1, float = false, maskShow = -1, bake = false, hdr = 0, box = null, part = null } = {}) {
    const gl = this.gl;
    if (!this.src) return null;
    const film = st.film ? this.filmByKey?.[st.film] : null;
    const g = geometry(st, this.image.width, this.image.height);
    const aspect = g.aspect;

    // 1. light map, 2. its two blurs
    const lw = aspect >= 1 ? LIGHT_LONG : Math.max(8, Math.round(LIGHT_LONG * aspect));
    const lh = aspect >= 1 ? Math.max(8, Math.round(LIGHT_LONG / aspect)) : LIGHT_LONG;
    const L = this.target('light', lw, lh), A = this.target('blurA', lw, lh);
    let glow = this.target('glow', lw, lh);
    const tone = this.target('tone', lw, lh), mid = this.target('mid', lw, lh);
    this.draw(this.progs.light, L.fb, lw, lh, (loc) => {
      this.common(loc, st, lens);
      this.shrinkSmooth(this.src, false);
      gl.uniform1f(loc.uSrcLod, 0);
      gl.uniform2f(loc.uTexel, 1 / lw, 1 / lh);
      gl.uniform1f(loc.uHalThr, film ? film.hal_thr : 0.9);
    });
    const blur = (from, to, sigma) => {
      this.draw(this.progs.blur, A.fb, lw, lh, (loc) => {
        this.bindTex(0, from.tex, loc.uTex);
        gl.uniform2f(loc.uDir, 1 / lw, 0);
        gl.uniform1f(loc.uSigma, sigma);
      });
      this.draw(this.progs.blur, to.fb, lw, lh, (loc) => {
        this.bindTex(0, A.tex, loc.uTex);
        gl.uniform2f(loc.uDir, 0, 1 / lh);
        gl.uniform1f(loc.uSigma, sigma);
      });
    };
    blur(L, tone, LIGHT_LONG * 0.03);
    const fk = formatK(st);
    if (fk > 1 && film && film.halation * (st.halation ?? 1) > 0) {
      // a bigger negative: its halo is under a texel of the light map, so the glow gets a finer map of its own
      // (at most 4× finer, then a narrower blur on it)
      const up = Math.min(fk, 4), gw = Math.round(lw * up), gh = Math.round(lh * up);
      const LB = this.target('lightBig', gw, gh), AB = this.target('blurBigA', gw, gh);
      this.draw(this.progs.light, LB.fb, gw, gh, (loc) => {
        this.common(loc, st, lens);
        this.shrinkSmooth(this.src, false);
        gl.uniform1f(loc.uSrcLod, 0);
        gl.uniform2f(loc.uTexel, 1 / gw, 1 / gh);
        gl.uniform1f(loc.uHalThr, film.hal_thr);
      });
      glow = this.target('glowBig', gw, gh);
      const sg = LIGHT_LONG / 180 * up / fk;
      this.draw(this.progs.blur, AB.fb, gw, gh, (loc) => { this.bindTex(0, LB.tex, loc.uTex); gl.uniform2f(loc.uDir, 1 / gw, 0); gl.uniform1f(loc.uSigma, sg); });
      this.draw(this.progs.blur, glow.fb, gw, gh, (loc) => { this.bindTex(0, AB.tex, loc.uTex); gl.uniform2f(loc.uDir, 0, 1 / gh); gl.uniform1f(loc.uSigma, sg); });
    } else blur(L, glow, LIGHT_LONG / 180 / fk);
    if (st.clarity || (st.masks || []).some((m) => m.clarity)) blur(L, mid, LIGHT_LONG * 0.012);
    const mist = MISTS[st.mist];
    let mS, mW, mSc;
    if (mist) {
      const raw = this.target('mistRaw', lw, lh);
      mS = this.target('mistS', lw, lh); mW = this.target('mistW', lw, lh); mSc = this.target('mistSc', lw, lh);
      const gather = (mode) => this.draw(this.progs.mist, raw.fb, lw, lh, (loc) => {
        this.common(loc, st, lens);
        this.shrinkSmooth(this.src, false);
        gl.uniform1f(loc.uSrcLod, 0);
        gl.uniform2f(loc.uTexel, 1 / lw, 1 / lh);
        gl.uniform1i(loc.uMode, mode);
      });
      gather(0);
      blur(raw, mS, LIGHT_LONG * 0.008);
      blur(raw, mW, LIGHT_LONG * 0.04);
      gather(1);
      blur(raw, mSc, LIGHT_LONG * 0.05);
    }

    // 3. the picture
    const outW = virt ? virt[0] : w ?? this.canvas.width, outH = virt ? virt[1] : h ?? this.canvas.height;
    const fs = (this.image.fullW || this.image.width) / this.image.width;
    const fullShort = Math.min(g.outW, g.outH) * fs;
    const k = fullShort / Math.min(outW, outH);             // full-res pixels per output pixel
    // grain under the smallest size drawn (0.3 px) fades instead; a bigger film format only ever makes it finer
    const dev = devOf(st, film);
    const base = film ? film.grain_size * dev.size * fullShort / REF_SHORT : 1, fine = base / formatK(st);
    const clump = film ? Math.max(0.3, fine) : 1;
    const grain = film ? film.grain * dev.grain * (st.grain ?? 1) * Math.min(1, clump / k) * Math.min(1, fine / Math.min(base, 0.3)) : 0;
    const masks = (st.masks || []).slice(0, 6);
    const painted = masks.length ? this.syncBrushes(masks, g.srcHalf) : [];
    const mainSrc = hires && this.full ? this.full : this.src;
    const tp = mainSrc === this.full ? k : k / fs;            // texture pixels per output pixel
    const setMain = (loc) => {
      this.common(loc, st, lens, mainSrc);
      gl.uniform1f(loc.uSrcLod, this.shrinkSmooth(mainSrc, tp > 1.25) ? Math.log2(tp) : 0);
      gl.uniform1i(loc.uOutside, view ? outside : 0);
      gl.uniform3fv(loc.uBg, bg);
      gl.uniform1i(loc.uClipWarn, clipWarn ? 1 : 0);
      gl.uniform1f(loc.uNRL, st.nrLuma || 0);
      gl.uniform1f(loc.uNRC, st.nrColor || 0);
      gl.uniform1f(loc.uSharp, st.sharpen || 0);
      gl.uniform2f(loc.uPx, 1 / (this.image.width * fs), 1 / (this.image.height * fs));
      gl.uniform1f(loc.uTexture, st.texture || 0);
      const tx = Math.max(1.5, 0.0006 * Math.max(this.image.width, this.image.height) * fs);   // full-size pixels
      gl.uniform2f(loc.uTexPx, tx / (this.image.width * fs), tx / (this.image.height * fs));
      gl.uniform1i(loc.uMaskN, masks.length);
      if (masks.length) {
        const pad = (f) => { const a = new Float32Array(24); masks.forEach((m, i) => a.set(f(m), i * 4)); return a; };
        gl.uniform1iv(loc.uMaskType, Int32Array.from({ length: 6 }, (_, i) => ({ radial: 1, brush: 2 })[masks[i]?.type] ?? 0));
        gl.uniform4fv(loc.uMaskA, pad((m) => m.a));
        const q8 = (v) => Math.round(Math.max(-1, Math.min(1, v || 0)) * 127) + 127;
        gl.uniform4fv(loc.uMaskB, pad((m) => [m.feather ?? 0.5, m.invert ? 1 : 0, painted[masks.indexOf(m)] ? 1 : 0, q8(m.highlights) + q8(m.shadows) * 256 + q8(m.clarity) * 65536]));
        gl.uniform4fv(loc.uMaskAdj, pad((m) => [m.exposure || 0, m.contrast || 0, m.temp || 0, m.saturation || 0]));
        gl.uniform4fv(loc.uMaskR, pad((m) => [m.lo ?? 0, m.hi ?? 1, m.hue ?? -1, m.hueW ?? 60]));
      }
      this.bindTex(1, tone.tex, loc.uTone);
      this.bindTex(2, glow.tex, loc.uGlow);
      this.bindTex(3, this.lut, loc.uLut);
      this.bindTex(4, this.noise, loc.uNoise);
      this.bindTex(5, mid.tex, loc.uMid);
      gl.uniform1i(loc.uMistOn, mist ? 1 : 0);
      if (mist) {
        const k = st.mistAmt ?? 0.5;
        gl.uniform4f(loc.uMist, Math.min(mist.veil * k, 0.6), mist.bloom * k, mist.narrow, mist.lift * k);
        this.bindTex(7, mS.tex, loc.uMistS); this.bindTex(8, mW.tex, loc.uMistW); this.bindTex(9, mSc.tex, loc.uMistSc);
      }
      gl.activeTexture(gl.TEXTURE6); gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.brush); gl.uniform1i(loc.uBrush, 6);
      gl.uniform1f(loc.uClarity, st.clarity || 0);
      gl.uniform1f(loc.uDehaze, st.dehaze || 0);
      gl.uniform1f(loc.uLeak, st.leak || 0);
      gl.uniform1f(loc.uDust, st.dust || 0);
      gl.uniform1f(loc.uSeed, st.fxSeed ?? 1);
      gl.uniform1f(loc.uDustSeed, st.dustSeed ?? st.fxSeed ?? 1);
      gl.uniform1f(loc.uShadows, (st.shadows || 0) + dev.shadows);
      gl.uniform1f(loc.uHighlights, (st.highlights || 0) + dev.highlights);
      gl.uniform1f(loc.uContrast, (st.contrast || 0) + dev.contrast);
      gl.uniform1f(loc.uWhites, st.whites || 0);
      gl.uniform1f(loc.uBlacks, (st.blacks || 0) + dev.blacks);
      gl.uniform1f(loc.uSat, (st.saturation || 0) + dev.sat);
      gl.uniform1f(loc.uVib, st.vibrance || 0);
      gl.uniform1i(loc.uFilm, film ? film.index : -1);
      gl.uniform1i(loc.uLutCols, this.lutCols || 1);
      gl.uniform1f(loc.uFilmEV, film ? film.ev : 0);
      gl.uniform1f(loc.uStrength, st.strength ?? 1);
      gl.uniform1i(loc.uBase, this.image.raw ? 1 : 0);
      gl.uniform4fv(loc.uPhoto, PHOTO);
      gl.uniform1f(loc.uHal, film ? film.halation * (st.halation ?? 1) : 0);
      gl.uniform1f(loc.uHalThr, film ? film.hal_thr : 0.9);
      gl.uniform3fv(loc.uHalTint, film ? film.hal_tint : [1, 0.28, 0.06]);
      gl.uniform1f(loc.uGrain, grain);
      gl.uniform2f(loc.uGrainScale, k / clump / 256, k / clump / 256);
      gl.uniform2f(loc.uOutSize, outW, outH);
      gl.uniform1f(loc.uMonoGrain, film?.mono ? 1 : 0.7);
      gl.uniform1f(loc.uFilmVig, film && !bake ? 0.06 : 0);
      gl.uniform1i(loc.uNeutral, neutral ? 1 : 0);
      gl.uniform1f(loc.uSplitX, splitX);
      gl.uniform1f(loc.uDither, float || hdr ? 0 : 1);
      gl.uniform1i(loc.uHdr, hdr ? 1 : 0);               // hdr: log2 of the most HDR boost; renders the gain map
      gl.uniform1f(loc.uHdrMax, hdr || 1);
      gl.uniform1i(loc.uMaskShow, maskShow);
      gl.uniform3fv(loc.uBorderCol, g.border ? g.border.col : [1, 1, 1]);
      const gr = gradeFor(st, film);
      const grOn = !!gr && GRADE_ZONES.some((z) => gr[z]?.[1] || gr[z]?.[2]);
      gl.uniform1i(loc.uGradeOn, grOn ? 1 : 0);
      if (grOn) {
        gl.uniform3fv(loc.uGrade, Float32Array.from(GRADE_ZONES.flatMap((z) => { const v = gr[z] || [0, 0, 0]; return [v[0] / 360, v[1], v[2]]; })));
        gl.uniform2f(loc.uGradeBB, gr.blend ?? 0.5, gr.balance || 0);
      }
      gl.uniform4f(loc.uPcVig, st.vigAmount || 0, st.vigMid ?? 0.5, st.vigRound || 0, st.vigFeather ?? 0.5);
      gl.uniform1i(loc.uBW, st.bw ? 1 : 0);
      gl.uniform1i(loc.uBake, bake ? 1 : 0);
      const spots = (st.spots || []).slice(0, 16);
      gl.uniform1i(loc.uSpotN, spots.length);
      if (spots.length) {
        gl.uniform4fv(loc.uSpot, Float32Array.from({ length: 64 }, (_, i) => { const q = spots[i >> 2]; return q ? [q.x, q.y, q.r, 0][i & 3] : 0; }));
        gl.uniform2fv(loc.uSpotSrc, Float32Array.from({ length: 32 }, (_, i) => { const q = spots[i >> 1]; return q ? [q.sx, q.sy][i & 1] : 0; }));
      }
      const mixOn = st.mix && BANDS.some((b) => st.mix[b]?.some((v) => v));
      gl.uniform1i(loc.uMixOn, mixOn ? 1 : 0);
      if (mixOn) gl.uniform3fv(loc.uMix, Float32Array.from(BANDS.flatMap((b) => st.mix[b] || [0, 0, 0])));
      const curveOn = !curveIsStraight(st.curve);
      gl.uniform1i(loc.uCurveOn, curveOn ? 1 : 0);
      if (curveOn) gl.uniform1fv(loc.uCurve, curveSamples(st.curve));
    };
    if (!read) {
      this.draw(this.progs.main, null, w ?? this.canvas.width, h ?? this.canvas.height, setMain, view, box);
      return null;
    }
    // a small window of the picture (view, in output uv) at the size virt gives, w × h pixels: the loupe
    if (view) {
      const T = this.target('loupe', w, h), buf = new Uint8Array(w * h * 4), out = new Uint8Array(w * h * 4);
      this.draw(this.progs.main, T.fb, w, h, setMain, view);
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, buf);
      for (let y = 0; y < h; y++) out.set(buf.subarray((h - 1 - y) * w * 4, (h - y) * w * 4), y * w * 4);
      return out;
    }
    // tiled render into a pixel buffer, top row first: RGBA 8-bit, or RGB 16-bit (float)
    // part (v1.32.0, a print that fills the paper): only that uv rect of an output virt big, as w × h pixels
    const bw = part ? w : outW, bh = part ? h : outH, P = part || [0, 0, 1, 1];
    const out = float ? new Uint16Array(bw * bh * 3) : new Uint8Array(bw * bh * 4);
    // one buffer for every tile's pixels (a new one per tile left up to 64 MB a tile to be collected)
    const most = Math.min(tile, bw) * Math.min(tile, bh) * 4;
    const tileBuf = float ? new Float32Array(most) : new Uint8Array(most);
    for (let ty = 0; ty < bh; ty += tile) {
      for (let tx = 0; tx < bw; tx += tile) {
        const tw = Math.min(tile, bw - tx), th = Math.min(tile, bh - ty);
        const T = float ? this.targetF('tilef', tw, th) : this.target('tile', tw, th);
        this.draw(this.progs.main, T.fb, tw, th, setMain, [P[0] + tx / bw * P[2], P[1] + ty / bh * P[3], tw / bw * P[2], th / bh * P[3]]);
        if (float) {
          const buf = tileBuf.subarray(0, tw * th * 4);
          gl.readPixels(0, 0, tw, th, gl.RGBA, gl.FLOAT, buf);
          for (let y = 0; y < th; y++) {
            const src = (th - 1 - y) * tw * 4, dst = ((ty + y) * bw + tx) * 3;
            for (let x = 0; x < tw; x++) for (let c = 0; c < 3; c++) out[dst + x * 3 + c] = Math.round(Math.min(1, Math.max(0, buf[src + x * 4 + c])) * 65535);
          }
          onTile?.();
          continue;
        }
        const buf = tileBuf.subarray(0, tw * th * 4);
        gl.readPixels(0, 0, tw, th, gl.RGBA, gl.UNSIGNED_BYTE, buf);
        for (let y = 0; y < th; y++) {
          // GL rows are bottom-up; picture row ty+y is the tile's row th-1-y
          out.set(buf.subarray((th - 1 - y) * tw * 4, (th - y) * tw * 4), ((ty + y) * bw + tx) * 4);
        }
        onTile?.();
      }
    }
    return out;
  }
}
