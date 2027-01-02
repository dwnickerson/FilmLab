// GLSL for the develop pipeline. The film stage follows M-Film's darkroom
// (ml-dev/DEVELOPING.md in HNGSeries/mfilm-canon-film-simulation): scene light ->
// halation -> Cineon code -> the film's 33^3 table (tetrahedral) -> grain.

export const VERT = `#version 300 es
in vec2 aPos;
uniform vec4 uUvRect;            // the part of the picture this draw covers (tiles)
out vec2 vUv;                    // picture uv, (0,0) = top-left
out vec2 vTex;                   // texture coords of the target (GL's, bottom-up)
void main() {
  vTex = aPos * 0.5 + 0.5;
  vUv = uUvRect.xy + vec2(vTex.x, 1.0 - vTex.y) * uUvRect.zw;
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

// Everything up to and including exposure: geometry, lens, white balance.
const COMMON = `
precision highp float;
precision highp int;
uniform sampler2D uSrc;
uniform float uSrcLod;   // mipmap level when drawn smaller (0 otherwise): set, not guessed from neighbours, so edges stay clean
uniform mat3 uGeo;          // output uv -> corrected image coords (half-diagonal = 1, source orientation)
uniform vec2 uSrcHalf;      // source half-size in the same units
uniform int uDistModel;     // 0 none, 1 poly3, 2 poly5, 3 ptlens
uniform vec3 uDistK;
uniform float uKd;          // half-diagonal units -> Hugin/Lensfun units
uniform float uLensScale;   // autoscale so no empty borders
uniform float uManDist;     // manual distortion
uniform int uTcaModel;      // 0 none, 1 linear, 2 poly3
uniform vec3 uTcaR, uTcaB;
uniform float uManCA;
uniform vec3 uVigK;
uniform float uKv;
uniform float uManVig;
uniform vec3 uWB;
uniform float uExpo;        // linear multiplier
uniform int uNegOn;         // scanned film negative: invert (after darktable's negadoctor)
uniform vec3 uNegBase;      // film base (unexposed) transmittance
uniform vec3 uNegLo, uNegHi;  // density range per layer that becomes the picture
uniform vec3 uAtm;          // haze colour (atmospheric light) in the source, for dehaze

// transmittance -> density above the base -> positive light, per layer
vec3 negInv(vec3 t) {
  vec3 d = log(uNegBase / max(t, vec3(1e-5))) * 0.4342944819;
  vec3 n = (d - uNegLo) / max(uNegHi - uNegLo, vec3(1e-3));
  return exp2(n * 7.0 - 7.2);
}

float distF(float r) {      // source radius / corrected radius
  float f = 1.0;
  float rh = r * uKd;
  if (uDistModel == 1) { float k = uDistK.x; f = 1.0 - k + k * rh * rh; }
  else if (uDistModel == 2) { f = 1.0 + uDistK.x * rh * rh + uDistK.y * rh * rh * rh * rh; }
  else if (uDistModel == 3) { float a = uDistK.x, b = uDistK.y, c = uDistK.z;
    f = a * rh * rh * rh + b * rh * rh + c * rh + 1.0 - a - b - c; }
  return f * (1.0 + uManDist * r * r);
}

float tcaF(int ch, float r) {
  float rh = r * uKd;
  vec3 t = ch == 0 ? uTcaR : uTcaB;
  float f = 1.0;
  if (uTcaModel == 1) f = t.x;
  else if (uTcaModel == 2) f = t.z * rh * rh + t.y * rh + t.x;
  return f * (1.0 + (ch == 0 ? 1.0 : -1.0) * uManCA);
}

vec2 toSrcUv(vec2 c) { return c / (2.0 * uSrcHalf) + 0.5; }

uniform int uBorderOn;     // a border round the picture: inner rect (picture) in output uv
uniform vec4 uBorderRect;

// picture uv -> corrected image coords (centred, half-diagonal = 1); masks live here.
// uGeo is projective (perspective correction), so divide by w. With a border the
// picture is the inner rect; the border itself samples the picture's edge.
vec2 corrAt(vec2 uv) {
  if (uBorderOn == 1) uv = clamp(uv, uBorderRect.xy, uBorderRect.xy + uBorderRect.zw);
  vec3 h = uGeo * vec3(uv, 1.0);
  return h.xy / h.z;
}

// Where a pixel samples the source, and the gain (vignetting, WB, exposure) it gets
vec2 srcUvAt(vec2 uv, out vec3 gain) {
  vec2 c = corrAt(uv) * uLensScale;
  vec2 cd = c * distF(length(c));
  float rv = length(cd) * uKv, r2 = rv * rv;
  float v = 1.0 + uVigK.x * r2 + uVigK.y * r2 * r2 + uVigK.z * r2 * r2 * r2;
  gain = uWB * uExpo * max(1.0 + uManVig * dot(cd, cd), 0.0) / max(v, 0.05);
  return toSrcUv(cd);
}

vec3 sceneC(vec2 cc) {
  vec2 c = cc * uLensScale;
  float r = length(c);
  vec2 cd = c * distF(r);
  vec2 g = toSrcUv(cd);
  vec3 col;
  col.g = textureLod(uSrc, g, uSrcLod).g;
  float rd = length(cd);
  col.r = textureLod(uSrc, toSrcUv(cd * tcaF(0, rd)), uSrcLod).r;
  col.b = textureLod(uSrc, toSrcUv(cd * tcaF(1, rd)), uSrcLod).b;
  if (any(lessThan(g, vec2(0.0))) || any(greaterThan(g, vec2(1.0)))) col = vec3(0.0);
  // vignetting: Lensfun "pa" model (r: half-diagonal of the calibration sensor), then the manual slider
  float rv = rd * uKv, r2 = rv * rv;
  float v = 1.0 + uVigK.x * r2 + uVigK.y * r2 * r2 + uVigK.z * r2 * r2 * r2;
  col /= max(v, 0.05);
  col *= max(1.0 + uManVig * rd * rd, 0.0);
  if (uNegOn == 1) col = negInv(col);
  return max(col * uWB * uExpo, 0.0);
}
vec3 sceneAt(vec2 uv) { return sceneC(corrAt(uv)); }

float luma(vec3 c) { return dot(c, vec3(0.2126729, 0.7151522, 0.0721750)); }
`;

// Small "light" map in output space: log luminance (for local tone) and the
// light above the halation threshold (for the glow). Each texel averages taps
// over its footprint.
export const LIGHT_FRAG = `#version 300 es
${COMMON}
uniform vec2 uTexel;   // size of one light-map texel in output uv
uniform float uHalThr;
in vec2 vUv;
out vec4 oColor;
void main() {
  float sumLog = 0.0, sumGlow = 0.0, dark = 1.0;
  vec3 A = max(uAtm * uWB * uExpo, vec3(1e-4));
  const int N = 6;
  for (int j = 0; j < N; j++) for (int i = 0; i < N; i++) {
    vec2 o = (vec2(float(i), float(j)) + 0.5) / float(N) - 0.5;
    vec3 sc = sceneAt(vUv + o * uTexel);
    float l = luma(sc);
    vec3 q = sc / A;
    dark = min(dark, min(q.r, min(q.g, q.b)));
    sumLog += log2(max(l, 1.0 / 4096.0));
    sumGlow += max(min(l, 16.0) - uHalThr, 0.0);
  }
  float lg = sumLog / float(N * N);
  float gl = sumGlow / float(N * N);
  oColor = vec4((lg + 12.0) / 16.0, sqrt(min(gl, 4.0) / 4.0), clamp(dark, 0.0, 1.0), 1.0);
}`;

// Diffusion filters (v1.23.0): the scene as the lens sees it, in a small map like the light map.
// uMode 0: the light above a threshold (it blooms), 1: all the light (a little of it scatters).
// The bloom is darktable's (iop/bloom.c): gather the light over a threshold, blur it, add it back.
export const MIST_FRAG = `#version 300 es
${COMMON}
uniform vec2 uTexel;
uniform int uMode;
in vec2 vUv;
out vec4 oColor;
void main() {
  vec3 acc = vec3(0.0);
  const int N = 6;
  for (int j = 0; j < N; j++) for (int i = 0; i < N; i++) {
    vec2 o = (vec2(float(i), float(j)) + 0.5) / float(N) - 0.5;
    vec3 sc = min(sceneAt(vUv + o * uTexel), vec3(4.0));
    acc += uMode == 0 ? max(sc - 0.5, 0.0) * 2.0 : sc;
  }
  oColor = vec4(sqrt(min(acc / float(N * N), vec3(4.0)) / 4.0), 1.0);
}`;

export const BLUR_FRAG = `#version 300 es
precision highp float;
uniform sampler2D uTex;
uniform vec2 uDir;      // texel step * direction
uniform float uSigma;   // in texels
in vec2 vTex;
out vec4 oColor;
void main() {
  vec4 acc = vec4(0.0);
  float wsum = 0.0;
  int R = int(ceil(uSigma * 2.5));
  for (int i = -24; i <= 24; i++) {
    if (i < -R || i > R) continue;
    float w = exp(-0.5 * float(i * i) / (uSigma * uSigma));
    acc += texture(uTex, vTex + uDir * float(i)) * w;
    wsum += w;
  }
  oColor = acc / wsum;
}`;

export const MAIN_FRAG = `#version 300 es
${COMMON}
uniform sampler2D uTone;   // blurred light map (r: log lum)
uniform sampler2D uGlow;   // lightly blurred light map (g: glow)
uniform sampler2D uLut;    // films atlas
uniform sampler2D uNoise;
uniform sampler2D uMid;    // light map, medium blur (r: log lum) for clarity
uniform mediump sampler2DArray uBrush;   // painted / detected masks, one layer per filter (r add, g erase)
uniform float uClarity, uDehaze;
uniform int uMistOn;
uniform vec4 uMist;        // scattered share, bloom strength, share of the bloom that is narrow, lift of the blacks
uniform sampler2D uMistS, uMistW, uMistSc;   // bloom narrow / wide, all the light widely blurred (MIST_FRAG, encoded)
uniform float uLeak, uDust, uSeed, uDustSeed;   // light leak, dust and scratches; each has its own pattern seed
float fxSeedNow;                                 // the seed hash4 uses: the leak's, then the dust's
uniform float uShadows, uHighlights, uContrast, uWhites, uBlacks, uSat, uVib;
uniform int uFilm;         // -1: none
uniform int uLutCols;      // films per atlas row
uniform float uFilmEV, uStrength;
uniform int uBase;         // 0: sRGB curve (JPEG), 1: photo curve (RAW)
uniform vec4 uPhoto;       // photo curve: c0, a, b, c
uniform float uHal, uHalThr;
uniform vec3 uHalTint;
uniform float uGrain;      // grain strength after print-size resolve
uniform vec2 uGrainScale;  // output px -> noise texels
uniform vec2 uOutSize;
uniform float uMonoGrain;
uniform float uFilmVig;
uniform int uNeutral;      // 1: before/after "before"
uniform int uMixOn;        // colour mixer: hue, saturation, luminance per colour band
uniform vec3 uMix[8];
uniform int uCurveOn;      // tone curve, 33 samples over 0..1 of the display value
uniform float uCurve[33];
uniform int uMaskShow;     // >= 0: tint where this filter acts (red)
uniform float uDither;     // 0 for 16-bit exports
uniform float uSplitX;     // compare: left of this pixel column shows the original (-1: off)
uniform int uGradeOn;      // colour grading: shadows, midtones, highlights, global: hue (0..1), amount, luminance
uniform vec3 uGrade[4];
uniform vec2 uGradeBB;     // blending (0..1), balance (-1..1)
uniform vec4 uPcVig;       // vignette after crop: amount, midpoint, roundness, feather
uniform int uBW;           // black and white (the colour mixer's luminance is then the B&W mix)
uniform int uBake;         // LUT export: each pixel by its own colour only (no neighbourhood)
uniform vec3 uBorderCol;
uniform int uSpotN;        // spot removal: centre + radius, and where it copies from (corrected coords)
uniform vec4 uSpot[16];
uniform vec2 uSpotSrc[16];
uniform int uOutside;      // outside the picture (uv beyond 0..1): 0 draw, 1 background, 2 dim (crop view)
uniform vec3 uBg;
uniform int uClipWarn;     // 1: show clipped highlights red, crushed shadows blue
uniform float uNRL, uNRC, uSharp;   // noise reduction (luminance, colour), sharpening
uniform float uTexture;    // texture: medium-fine detail (skin, bark, fabric) up or down
uniform vec2 uTexPx;       // its spacing in source uv: a fixed share of the picture, so preview and export agree
uniform vec2 uPx;          // one full-resolution pixel in source uv
uniform int uMaskN;        // local adjustments (graduated / radial filters)
uniform int uMaskType[6];  // 0 graduated, 1 radial, 2 brush only
uniform vec4 uMaskA[6];    // graduated: full-effect point, no-effect point; radial: centre, radii
uniform vec4 uMaskB[6];    // x feather (radial), y invert, z has a painted layer
uniform vec4 uMaskAdj[6];  // exposure, contrast, temperature, saturation
uniform vec4 uMaskR[6];    // range: darkest, brightest (0..1), colour hue (OKLCh degrees, < 0 off), hue width
in vec2 vUv;
out vec4 oColor;

float srgbEnc(float x) { return x <= 0.0031308 ? 12.92 * x : 1.055 * pow(x, 1.0 / 2.4) - 0.055; }
vec3 srgbEnc(vec3 c) { c = clamp(c, 0.0, 1.0); return vec3(srgbEnc(c.r), srgbEnc(c.g), srgbEnc(c.b)); }

float photo(float x) {
  if (x <= 0.0) return 0.0;
  float s = log2(x / 0.11);
  return 1.0 / (1.0 + exp(-(uPhoto.x + uPhoto.y * s + uPhoto.z * s * s + uPhoto.w * s * s * s)));
}

vec3 baseCurve(vec3 c) {
  if (uBase == 1) return vec3(photo(c.r), photo(c.g), photo(c.b));
  return srgbEnc(c);
}

vec3 lutAt(ivec3 p) {
  return texelFetch(uLut, ivec2((uFilm % uLutCols) * 1089 + p.b * 33 + p.r, (uFilm / uLutCols) * 33 + p.g), 0).rgb;
}

// tetrahedral interpolation, as the camera's lut_apply does
vec3 lut(vec3 v) {
  vec3 x = clamp(v, 0.0, 1.0) * 32.0;
  ivec3 i = ivec3(min(floor(x), vec3(31.0)));
  vec3 f = x - vec3(i);
  vec3 c000 = lutAt(i), c111 = lutAt(i + ivec3(1));
  if (f.r > f.g) {
    if (f.g > f.b) { vec3 a = lutAt(i + ivec3(1,0,0)), b = lutAt(i + ivec3(1,1,0));
      return c000 + f.r * (a - c000) + f.g * (b - a) + f.b * (c111 - b); }
    if (f.r > f.b) { vec3 a = lutAt(i + ivec3(1,0,0)), b = lutAt(i + ivec3(1,0,1));
      return c000 + f.r * (a - c000) + f.b * (b - a) + f.g * (c111 - b); }
    vec3 a = lutAt(i + ivec3(0,0,1)), b = lutAt(i + ivec3(1,0,1));
    return c000 + f.b * (a - c000) + f.r * (b - a) + f.g * (c111 - b);
  }
  if (f.b > f.g) { vec3 a = lutAt(i + ivec3(0,0,1)), b = lutAt(i + ivec3(0,1,1));
    return c000 + f.b * (a - c000) + f.g * (b - a) + f.r * (c111 - b); }
  if (f.b > f.r) { vec3 a = lutAt(i + ivec3(0,1,0)), b = lutAt(i + ivec3(0,1,1));
    return c000 + f.g * (a - c000) + f.b * (b - a) + f.r * (c111 - b); }
  vec3 a = lutAt(i + ivec3(0,1,0)), b = lutAt(i + ivec3(1,1,0));
  return c000 + f.g * (a - c000) + f.r * (b - a) + f.b * (c111 - b);
}

float log10(float x) { return log(x) * 0.4342944819; }
float cineon(float x) { return (685.0 + 300.0 * log10(max(0.9892 * x + 0.0108, 1e-6))) / 1023.0; }

float maskWeight(int i, vec2 p) {
  vec4 a = uMaskA[i];
  float w = 0.0;
  if (uMaskType[i] == 2) w = 0.0;
  else if (uMaskType[i] == 0) {
    vec2 d = a.zw - a.xy;
    float t = dot(p - a.xy, d) / max(dot(d, d), 1e-8);
    w = 1.0 - smoothstep(0.0, 1.0, t);
  } else {
    float r = length((p - a.xy) / max(a.zw, vec2(1e-4)));
    float f = clamp(uMaskB[i].x, 0.01, 1.0);
    w = 1.0 - smoothstep(1.0 - f, 1.0, r);
  }
  if (uMaskB[i].z > 0.5) {
    vec2 m = texture(uBrush, vec3(toSrcUv(p), float(i))).rg;
    w = max(w, m.r) * (1.0 - m.g);
  }
  return uMaskB[i].y > 0.5 ? 1.0 - w : w;
}

// Noise reduction and sharpening, at full-resolution pixel spacing in the source:
// an edge-aware (bilateral) average for luminance, a wider plain one for colour,
// and an unsharp mask on luminance. On a downsized preview the spacing is below one
// texel, so the effect shows (correctly) only when zoomed in and in the export.
vec3 srcPx(vec2 g, vec3 gain) {
  vec3 t = textureLod(uSrc, g, uSrcLod).rgb;
  if (uNegOn == 0) return t * gain;
  vec3 we = uWB * uExpo;
  return negInv(t * gain / we) * we;
}
vec3 detail(vec3 c, vec2 g, vec3 gain) {
  float L0 = max(luma(c), 1e-6);
  float q0 = sqrt(L0);
  float sig = 0.004 + 0.035 * uNRL;            // noise in sqrt(luminance): ~photon noise
  float sL = 0.0, wL = 0.0, b = 0.0, wb = 0.0;
  for (int j = -2; j <= 2; j++) for (int i = -2; i <= 2; i++) {
    vec3 n = srcPx(g + vec2(float(i), float(j)) * uPx, gain);
    float Ln = max(luma(n), 0.0);
    float ds = float(i * i + j * j);
    float d = (sqrt(Ln) - q0) / sig;
    float w = exp(-0.5 * d * d - ds / 4.5);
    sL += Ln * w; wL += w;
    if (ds <= 2.0) { float wg = exp(-ds / 1.5); b += Ln * wg; wb += wg; }
  }
  float L = uNRL > 0.0 ? mix(L0, sL / wL, min(1.0, uNRL * 1.5)) : L0;
  vec3 chroma = c / L0;
  if (uNRC > 0.0) {
    vec3 sc = vec3(0.0); float wc = 0.0;
    for (int j = -2; j <= 2; j++) for (int i = -2; i <= 2; i++) {
      vec3 n = srcPx(g + vec2(float(i), float(j)) * uPx * 2.5, gain);
      float Ln = max(luma(n), 1e-6);
      float d = (sqrt(Ln) - q0) / (sig * 3.0);
      float w = exp(-0.5 * d * d - float(i * i + j * j) / 6.0);
      sc += n / Ln * w; wc += w;
    }
    chroma = mix(chroma, sc / wc, min(1.0, uNRC * 1.3));
  }
  if (uTexture != 0.0) {
    // two blurs of the luminance, 3x3 at the texture spacing and a ring at 2.5x it:
    // their difference is the band of medium-fine detail, without the finest grain/noise
    float m1 = 0.0, m2 = 0.0;
    for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
      vec2 o = vec2(float(i), float(j));
      m1 += max(luma(srcPx(g + o * uTexPx, gain)), 0.0);
      m2 += max(luma(srcPx(g + o * uTexPx * 2.5, gain)), 0.0);
    }
    m1 /= 9.0; m2 /= 9.0;
    float q = sqrt(max(m2, 1e-6));
    float midw = smoothstep(0.03, 0.2, q) * (1.0 - smoothstep(0.75, 1.0, q));   // less in deep shadows and highlights
    if (uTexture > 0.0) {
      float band = m1 - m2, thr = sig * q * 1.2;
      band = sign(band) * max(abs(band) - thr, 0.0);
      L = max(L + uTexture * 1.6 * band * midw, 0.0);
    } else {
      L = max(L + uTexture * 0.9 * (m1 - m2) * midw, 0.0);   // take that band away; the finest detail stays
    }
  }
  if (uSharp > 0.0) {
    float hi = L0 - b / wb;
    float thr = sig * q0 * 1.5;                 // don't sharpen what is only noise
    hi = sign(hi) * max(abs(hi) - thr, 0.0);
    L = max(L + uSharp * 1.6 * hi, 0.0);
  }
  return chroma * L;
}

vec3 tempGains(float t) {
  vec3 g = vec3(exp2(0.6 * t), 1.0, exp2(-0.6 * t));
  return g / dot(g, vec3(0.2126729, 0.7151522, 0.0721750));
}


vec3 hue3(float h) { return clamp(abs(mod(h * 6.0 + vec3(0.0, 4.0, 2.0), 6.0) - 3.0) - 1.0, 0.0, 1.0); }
// colour grading (and the older split toning, which is its shadows and highlights at the
// default blending): tint and lighten or darken the shadows, midtones and highlights
vec3 gradeZone(vec3 c, vec3 z, float w) {
  vec3 t = hue3(z.x);
  c += (t - luma(t)) * z.y * w * 0.3;
  c += z.z * w * 0.25 * (z.z > 0.0 ? 1.0 - c : c);
  return c;
}
vec3 grade(vec3 c) {
  float l = luma(c), pivot = 0.5 - 0.25 * uGradeBB.y, k = 0.2 + 1.6 * uGradeBB.x;
  float ws = 1.0 - smoothstep(pivot - 0.45 * k, pivot + 0.15 * k, l);
  float wh = smoothstep(pivot - 0.15 * k, pivot + 0.45 * k, l);
  float wm = max(1.0 - ws - wh, 0.0);
  c = gradeZone(c, uGrade[0], ws);
  c = gradeZone(c, uGrade[1], wm);
  c = gradeZone(c, uGrade[2], wh);
  c = gradeZone(c, uGrade[3], 1.0);
  return clamp(c, 0.0, 1.0);
}
// vignette after crop: 0 in the middle, 1 at the darkened edge, following the cropped frame
float vigMask(vec2 q, float asp) {
  vec2 p = abs(q * 2.0 - 1.0);
  vec2 pc = asp >= 1.0 ? vec2(p.x, p.y / asp) : vec2(p.x * asp, p.y);    // a circle in pixels
  vec2 pp = mix(p, pc, max(uPcVig.z, 0.0));
  float n = 2.0 + 6.0 * max(-uPcVig.z, 0.0);                             // towards a rounded rectangle
  pp = max(pp, vec2(1e-4));
  float d = pow(pow(pp.x, n) + pow(pp.y, n), 1.0 / n);
  float m = 0.4 + 1.1 * uPcVig.y, f = 0.02 + 0.9 * uPcVig.w;
  return smoothstep(m - f, m + f, d);
}
// mean of a ring round p (for matching the brightness of a copied patch)
vec3 ring(vec2 p, float r) {
  vec3 s = vec3(0.0);
  for (int i = 0; i < 8; i++) { float a = float(i) * 0.785398; s += sceneC(p + r * vec2(cos(a), sin(a))); }
  return s / 8.0;
}
vec3 spots(vec3 c, vec2 p) {
  for (int i = 0; i < 16; i++) {
    if (i >= uSpotN) break;
    vec4 s = uSpot[i];
    float d = length(p - s.xy) / s.z;
    if (d >= 1.0) continue;
    float w = 1.0 - smoothstep(0.55, 1.0, d);
    vec2 q = uSpotSrc[i] + (p - s.xy);
    vec3 gain = (ring(s.xy, s.z * 1.15) + 1e-4) / (ring(uSpotSrc[i], s.z * 1.15) + 1e-4);
    c = mix(c, sceneC(q) * clamp(gain, 0.5, 2.0), w);
  }
  return c;
}

// --- colour mixer, in OKLab (Björn Ottosson, public domain matrices) ---
vec3 toOklab(vec3 c) {
  vec3 lms = vec3(dot(c, vec3(0.4122214708, 0.5363325363, 0.0514459929)),
                  dot(c, vec3(0.2119034982, 0.6806995451, 0.1073969566)),
                  dot(c, vec3(0.0883024619, 0.2817188376, 0.6299787005)));
  lms = sign(lms) * pow(abs(lms), vec3(1.0 / 3.0));
  return vec3(dot(lms, vec3(0.2104542553, 0.7936177850, -0.0040720468)),
              dot(lms, vec3(1.9779984951, -2.4285922050, 0.4505937099)),
              dot(lms, vec3(0.0259040371, 0.7827717662, -0.8086757660)));
}
vec3 fromOklab(vec3 o) {
  vec3 lms = vec3(o.x + 0.3963377774 * o.y + 0.2158037573 * o.z,
                  o.x - 0.1055613458 * o.y - 0.0638541728 * o.z,
                  o.x - 0.0894841775 * o.y - 1.2914855480 * o.z);
  lms = lms * lms * lms;
  return vec3(dot(lms, vec3(4.0767416621, -3.3077115913, 0.2309699292)),
              dot(lms, vec3(-1.2684380046, 2.6097574011, -0.3413193965)),
              dot(lms, vec3(-0.0044196086, -0.7034186147, 1.7076549330)));
}
// band centres (OKLCh hue, degrees): red, orange, yellow, green, aqua, blue, purple, magenta
const float BAND[8] = float[8](25.0, 55.0, 100.0, 140.0, 195.0, 255.0, 295.0, 335.0);
vec3 mixer(vec3 c) {
  vec3 o = toOklab(c);
  float C = length(o.yz);
  if (C < 1e-5) return c;
  float h = degrees(atan(o.z, o.y));
  if (h < 0.0) h += 360.0;
  // linear between the neighbouring band centres, round the circle
  int j = 7;
  for (int i = 0; i < 8; i++) if (h >= BAND[i]) j = i;
  int k = (j + 1) % 8;
  float a = BAND[j], b = BAND[k];
  if (b <= a) b += 360.0;
  float hh = h < a ? h + 360.0 : h;
  float t = clamp((hh - a) / (b - a), 0.0, 1.0);
  t = t * t * (3.0 - 2.0 * t);
  vec3 adj = mix(uMix[j], uMix[k], t);
  float w = smoothstep(0.01, 0.08, C);          // greys stay as they are
  h = radians(h + adj.x * 30.0 * w);
  C *= max(1.0 + adj.y * w, 0.0);
  o.x *= 1.0 + adj.z * 0.3 * w;
  return max(fromOklab(vec3(o.x, C * cos(h), C * sin(h))), 0.0);
}
// range mask: how far a filter acts on this colour (its own level and hue, before any change)
float rangeW(int i, vec3 c) {
  vec4 r = uMaskR[i];
  float w = 1.0;
  if (r.x > 0.0 || r.y < 1.0) {
    float v = srgbEnc(clamp(luma(c), 0.0, 1.0));
    if (r.x > 0.0) w *= smoothstep(r.x - 0.06, r.x + 0.06, v);
    if (r.y < 1.0) w *= 1.0 - smoothstep(r.y - 0.06, r.y + 0.06, v);
  }
  if (r.z >= 0.0) {
    vec3 o = toOklab(max(c, 0.0));
    float C = length(o.yz) / max(o.x, 0.05);       // chroma for its lightness: dark colours count too
    float h = degrees(atan(o.z, o.y));
    float dh = abs(mod(h - r.z + 540.0, 360.0) - 180.0);
    w *= (1.0 - smoothstep(r.w * 0.5, r.w * 0.5 + 18.0, dh)) * smoothstep(0.03, 0.09, C);
  }
  return w;
}
float curve(float v) {
  float x = clamp(v, 0.0, 1.0) * 32.0;
  int i = min(int(x), 31);
  return mix(uCurve[i], uCurve[i + 1], x - float(i));
}

vec4 hash4(vec2 p) {
  vec4 q = fract(vec4(p.xyxy) * vec4(0.1031, 0.1030, 0.0973, 0.1099) + fxSeedNow * 0.6180339);
  q += dot(q, q.wzxy + 33.33);
  return fract((q.xxyz + q.yzzw) * q.zywx);
}
// light leak (screen blend): one to three per frame, each its own kind, colour, size and strength, all picked by
// the photo's pattern seed: a glow along part of an edge, a flare from a corner, or a soft band reaching in
// from an edge at a slant (light through the film gate)
vec3 leak(vec3 c, vec2 q, float asp) {
  fxSeedNow = uSeed;
  vec3 acc = vec3(0.0);
  vec4 h0 = hash4(vec2(3.7, 9.1));
  int n = 1 + int(h0.x * 2.999);
  for (int k = 0; k < 3; k++) {
    if (k >= n) break;
    vec4 h = hash4(vec2(float(k) * 7.1 + 1.3, 4.7)), g = hash4(vec2(2.3, float(k) * 5.3 + 8.9));
    int kind = int(g.x * 2.999);                         // 0 edge glow, 1 corner flare, 2 band
    float I;
    if (kind == 1) {
      vec2 cn = vec2(step(0.5, h.x), step(0.5, h.y));      // a corner
      vec2 d = (q - cn) * vec2(asp, 1.0);
      float s = 0.25 + 0.4 * h.z;
      I = exp(-dot(d, d) / (2.0 * s * s * 0.5));
    } else {
      int side = int(h.x * 3.999);
      vec2 e = side == 0 ? vec2(0.0, h.y) : side == 1 ? vec2(1.0, h.y) : side == 2 ? vec2(h.y, 0.0) : vec2(h.y, 1.0);
      vec2 d = (q - e) * vec2(asp, 1.0);
      vec2 along = side < 2 ? vec2(0.0, 1.0) : vec2(1.0, 0.0), inward = side == 0 ? vec2(1.0, 0.0) : side == 1 ? vec2(-1.0, 0.0) : side == 2 ? vec2(0.0, 1.0) : vec2(0.0, -1.0);
      if (kind == 2) {                                   // a band: narrow along the edge, long inward, slanted
        float t = (g.y - 0.5) * 0.9;
        along = normalize(along + inward * t);
        float a = dot(d, along), b = max(dot(d, inward), 0.0);
        float w = 0.05 + 0.12 * h.z, reach = 0.35 + 0.6 * g.z;
        I = exp(-a * a / (2.0 * w * w)) * exp(-b / reach);
      } else {                                           // a glow along part of the edge
        float a = dot(d, along), b = length(d - a * along);
        float s = 0.15 + 0.3 * h.z;
        I = exp(-b * b / (2.0 * s * s * 0.35)) * exp(-a * a / (2.0 * s * s * (1.0 + 3.0 * g.y)));
      }
    }
    float pc = h.w * 3.999;                              // orange, red, magenta, gold, and in between
    vec3 col = pc < 1.0 ? mix(vec3(1.0, 0.45, 0.1), vec3(1.0, 0.18, 0.12), pc)
             : pc < 2.0 ? mix(vec3(1.0, 0.18, 0.12), vec3(1.0, 0.25, 0.55), pc - 1.0)
             : pc < 3.0 ? mix(vec3(1.0, 0.75, 0.25), vec3(1.0, 0.45, 0.1), pc - 2.0)
             : mix(vec3(1.0, 0.3, 0.35), vec3(1.0, 0.75, 0.25), pc - 3.0);
    col = mix(col, vec3(1.0, 0.88, 0.65), I * I * 0.6);    // a hot centre goes yellow-white
    acc += col * I * (k == 0 ? 0.9 : 0.35 + 0.5 * g.w);
  }
  vec3 l = clamp(acc * uLeak * 1.3, 0.0, 1.0);
  return 1.0 - (1.0 - c) * (1.0 - l);
}
float segDist(vec2 p, vec2 a, vec2 b) { vec2 pa = p - a, ba = b - a; return length(pa - ba * clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0)); }
// dust specks and a few hairs, as on a scanned negative: white on the picture
vec3 dust(vec3 c, vec2 q, float asp, float px) {
  fxSeedNow = uDustSeed;
  vec2 p = q * vec2(asp, 1.0);           // short side = 1 (landscape) units
  float cell = 1.0 / 26.0, a = 0.0;
  vec2 g = floor(p / cell);
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec2 id = g + vec2(float(i), float(j));
    vec4 h = hash4(id);
    if (h.x > uDust * 0.45) continue;
    vec2 ctr = (id + h.yz) * cell;
    float r = 0.0004 + 0.0022 * h.w * h.w * h.w;
    float dd = length(p - ctr);
    a = max(a, (1.0 - smoothstep(r - px, r + px, dd)) * (0.55 + 0.45 * h.y));
  }
  vec4 hc = hash4(vec2(13.1, 7.7));
  int hairs = int(uDust * (1.0 + 3.0 * hc.x) + 0.2);       // none to four, by the seed
  for (int k = 0; k < 4; k++) {
    if (k >= hairs) break;
    vec4 h = hash4(vec2(19.7 + float(k) * 3.3, 2.9));
    vec4 h2 = hash4(vec2(5.1, 11.3 + float(k) * 1.7));
    vec2 o = vec2(h.x * asp, h.y), dir = normalize(h2.xy - 0.5 + 1e-3);
    float len = 0.04 + 0.08 * h.z, bend = (h.w - 0.5) * 0.6, w = 0.0005;
    vec2 prev = o; float m = 1e9;
    for (int s = 1; s <= 8; s++) {
      float t = float(s) / 8.0;
      float ang = bend * t * 3.0;
      vec2 dr = vec2(dir.x * cos(ang) - dir.y * sin(ang), dir.x * sin(ang) + dir.y * cos(ang));
      vec2 nx = prev + dr * len / 8.0;
      m = min(m, segDist(p, prev, nx));
      prev = nx;
    }
    a = max(a, (1.0 - smoothstep(w - px, w + px, m)) * 0.8);
  }
  // scratches: long thin lines along the film (along the frame's long side), some broken, on some frames only
  int scr = int(uDust * 2.6 * hc.y + 0.15);
  for (int k = 0; k < 2; k++) {
    if (k >= scr) break;
    vec4 h = hash4(vec2(31.3 + float(k) * 4.1, 17.9));
    bool horiz = asp >= 1.0;
    float across = horiz ? p.y : p.x, along = horiz ? p.x : p.y, span = horiz ? asp : 1.0, side = horiz ? 1.0 : asp;
    float pos = (0.08 + 0.84 * h.x) * side + 0.004 * sin(along * (6.0 + 10.0 * h.y) + h.z * 6.3);
    float from = h.z * span * 0.5, to = from + span * (0.4 + 0.6 * h.w);
    float on = step(from, along) * step(along, to) * step(0.25, fract(along * (1.5 + 3.0 * h.y) + h.x));
    float w = 0.0004 + 0.0003 * h.y;
    a = max(a, (1.0 - smoothstep(w - px, w + px, abs(across - pos))) * on * (0.45 + 0.3 * h.w));
  }
  return mix(c, vec3(0.97, 0.96, 0.93), clamp(a * min(1.0, uDust * 1.5 + 0.3), 0.0, 1.0));
}

// HDR export (gain map, see export.js): how much brighter than the SDR picture each pixel
// may be shown on an HDR screen. The SDR picture rolls the highlights off below white; the
// HDR one follows the light in the scene further up, to exp2(uHdrMax) times SDR white,
// with a soft knee. Midtones and shadows stay as they are. Out: the gain map value,
// log2(boost) / uHdrMax with the ISO 21496-1 / Adobe offsets of 1/64.
uniform int uHdr;
uniform float uHdrMax;
float srgbDec(float x) { return x <= 0.04045 ? x / 12.92 : pow((x + 0.055) / 1.055, 2.4); }
float hdrRecovery(vec3 sdr, vec3 scene) {
  float ys = luma(vec3(srgbDec(sdr.r), srgbDec(sdr.g), srgbDec(sdr.b)));
  float k = uBase == 1 ? srgbDec(photo(0.18)) / 0.18 : 1.0;    // the scene on the SDR picture's scale at mid grey
  float H = exp2(uHdrMax), yl = luma(max(scene, 0.0)) * k;
  float yt = H * tanh(yl / H);
  float boost = clamp(mix(1.0, (yt + 1.0 / 64.0) / (ys + 1.0 / 64.0), smoothstep(0.25, 0.8, ys)), 1.0, H);
  return log2(boost) / uHdrMax;
}

void main() {
  bool outside = any(lessThan(vUv, vec2(0.0))) || any(greaterThan(vUv, vec2(1.0)));
  if (outside && uOutside == 1) { oColor = vec4(uBg, 1.0); return; }
  if (outside) {                       // crop view: beyond the photo itself, plain background
    vec2 su = toSrcUv(corrAt(vUv));
    if (any(lessThan(su, vec2(0.0))) || any(greaterThan(su, vec2(1.0)))) { oColor = vec4(uBg, 1.0); return; }
  }
  if (uBorderOn == 1 && !outside && (any(lessThan(vUv, uBorderRect.xy)) || any(greaterThan(vUv, uBorderRect.xy + uBorderRect.zw)))) {
    oColor = uHdr == 1 ? vec4(0.0, 0.0, 0.0, 1.0) : vec4(uBorderCol, 1.0); return;
  }
  vec3 c = sceneAt(vUv);
  vec4 dust_q = vec4(0.0);
  if (uNeutral == 1 || gl_FragCoord.x < uSplitX) { oColor = vec4(baseCurve(c) * (outside ? 0.35 : 1.0), 1.0); return; }
  if (uNRL > 0.0 || uNRC > 0.0 || uSharp > 0.0 || uTexture != 0.0) {
    vec3 gain;
    vec2 g = srcUvAt(vUv, gain);
    c = detail(c, g, gain);
  }
  if (uSpotN > 0) c = spots(c, corrAt(vUv));
  if (uMistOn == 1) {               // a diffusion filter on the lens
    vec2 mu = vec2(vUv.x, 1.0 - vUv.y);
    vec3 hs = texture(uMistS, mu).rgb, hw = texture(uMistW, mu).rgb, sw = texture(uMistSc, mu).rgb;
    hs = 4.0 * hs * hs; hw = 4.0 * hw * hw; sw = 4.0 * sw * sw;
    c = c * (1.0 - uMist.x) + uMist.x * sw + uMist.y * mix(hw, hs, uMist.z) + uMist.w;
  }
  if (uDehaze != 0.0) {
    vec3 A = uAtm * uWB * uExpo;
    if (uDehaze > 0.0) {
      float dk = texture(uGlow, vec2(vUv.x, 1.0 - vUv.y)).b;
      float t = max(1.0 - 0.6 * uDehaze * dk, 0.3);
      vec3 d = max((c - A) / t + A, 0.0);
      c = d * mix(1.0, 1.0 / mix(1.0, t, 0.6), 0.5);    // keep some of the brightness the haze gave
    } else c = mix(c, A * 0.9, -uDehaze * 0.3);
  }

  // local adjustments
  vec4 loc = vec4(0.0);
  vec3 loc2 = vec3(0.0);
  vec3 cPre = c;
  if (uMaskN > 0) {
    vec2 p = corrAt(vUv);
    for (int i = 0; i < 6; i++) { if (i >= uMaskN) break; float mw = maskWeight(i, p) * rangeW(i, cPre); loc += mw * uMaskAdj[i];
      float v = uMaskB[i].w; vec3 k = vec3(mod(v, 256.0), mod(floor(v / 256.0), 256.0), floor(v / 65536.0));
      loc2 += mw * (k - 127.0) / 127.0; }
    c *= exp2(loc.x) * tempGains(loc.z);
  }

  // --- tone, in stops around mid grey, driven partly by the neighbourhood (local) ---
  float L = max(luma(c), 1.0 / 65536.0);
  float s = log2(L / 0.18);
  float sb = uBake == 1 ? s : mix(s, texture(uTone, vec2(vUv.x, 1.0 - vUv.y)).r * 16.0 - 12.0 - log2(0.18), 0.7);
  float d = (uShadows + loc2.y) * 1.6 * (1.0 - smoothstep(-6.0, -0.5, sb))
          + (uHighlights + loc2.x) * 1.6 * smoothstep(-1.0, 2.5, sb);
  float s2 = s + d;
  if (uClarity + loc2.z != 0.0) {
    float lm = texture(uMid, vec2(vUv.x, 1.0 - vUv.y)).r * 16.0 - 12.0;
    float det = clamp(log2(L) - lm, -2.5, 2.5);
    float mid = smoothstep(-8.0, -4.0, s) * (1.0 - smoothstep(1.0, 3.5, s));
    s2 += (uClarity + loc2.z) * 0.55 * det * mid;
  }
  s2 = s2 + (uContrast + loc.y) * 1.8 * tanh(s2 / 3.0);
  s2 += uWhites * 1.0 * smoothstep(-0.5, 3.0, s2);
  s2 += uBlacks * 1.5 * (1.0 - smoothstep(-7.5, -2.5, s2));
  c *= exp2(s2 - s);

  // --- colour ---
  float Y = luma(c);
  float mx = max(c.r, max(c.g, c.b)), mn = min(c.r, min(c.g, c.b));
  float satNow = mx > 0.0 ? (mx - mn) / mx : 0.0;
  c = max(vec3(Y) + (c - Y) * max(1.0 + uSat + loc.w, 0.0) * (1.0 + uVib * (1.0 - satNow)), 0.0);

  if (uMixOn == 1) c = mixer(c);
  if (uBW == 1) c = vec3(luma(c));
  if (uPcVig.x != 0.0) {
    vec2 q = uBorderOn == 1 ? (vUv - uBorderRect.xy) / uBorderRect.zw : vUv;
    float asp = (uOutSize.x * (uBorderOn == 1 ? uBorderRect.z : 1.0)) / (uOutSize.y * (uBorderOn == 1 ? uBorderRect.w : 1.0));
    c *= exp2(uPcVig.x * 2.5 * vigMask(q, asp));
  }

  vec3 base = baseCurve(c);
  vec3 outc = base;
  if (uFilm >= 0) {
    // halation: glow from bright neighbours, not from the pixel itself
    float own = max(min(luma(c), 16.0) - uHalThr, 0.0);
    float g = texture(uGlow, vec2(vUv.x, 1.0 - vUv.y)).g;
    float glow = max(g * g * 4.0 - own, 0.0);
    vec3 f = (c + glow * uHal * uHalTint) * exp2(uFilmEV);
    vec2 xy = vUv * 2.0 - 1.0;
    f *= 1.0 - uFilmVig * (xy.x * xy.x + xy.y * xy.y);
    vec3 code = vec3(cineon(f.r), cineon(f.g), cineon(f.b));
    vec3 film = lut(code);
    outc = mix(base, film, uStrength);
  }

  if (uLeak > 0.0 || uDust > 0.0) {
    vec2 q = uBorderOn == 1 ? (vUv - uBorderRect.xy) / uBorderRect.zw : vUv;
    float asp = (uOutSize.x * (uBorderOn == 1 ? uBorderRect.z : 1.0)) / (uOutSize.y * (uBorderOn == 1 ? uBorderRect.w : 1.0));
    if (uLeak > 0.0) outc = leak(outc, q, asp);
    if (uDust > 0.0) dust_q = vec4(q, asp, 1.0);
  }
  if (uCurveOn == 1) outc = vec3(curve(outc.r), curve(outc.g), curve(outc.b));
  if (uGradeOn == 1) outc = grade(outc);

  if (uGrain > 0.0) {
    vec3 n = texture(uNoise, vUv * uOutSize * uGrainScale).rgb * 2.0 - 1.0;
    n *= 3.0;                                 // texture holds N(0,1)/3 around 0.5
    n = mix(n, n.rrr, uMonoGrain);
    vec3 w = 3.97 * outc * (1.0 - outc);
    outc += n * uGrain * w;
  }
  if (dust_q.w > 0.0) {
    float asp = dust_q.z, shortPx = asp >= 1.0 ? uOutSize.y : uOutSize.x;
    vec2 qq = asp >= 1.0 ? dust_q.xy : dust_q.yx;          // dust lives on the frame's long side
    outc = dust(outc, qq, max(asp, 1.0 / asp), 1.0 / max(shortPx * (uBorderOn == 1 ? min(uBorderRect.z, uBorderRect.w) : 1.0), 1.0));
  }
  // tiny dither against banding
  float dn = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
  outc = clamp(outc + uDither * dn / 255.0, 0.0, 1.0);
  if (uHdr == 1) { oColor = vec4(vec3(hdrRecovery(outc, c)), 1.0); return; }
  if (uClipWarn == 1) {
    if (max(outc.r, max(outc.g, outc.b)) >= 0.995) outc = vec3(1.0, 0.15, 0.1);
    else if (max(outc.r, max(outc.g, outc.b)) <= 0.008) outc = vec3(0.1, 0.35, 1.0);
  }
  if (uMaskShow >= 0 && uMaskShow < uMaskN) outc = mix(outc, vec3(1.0, 0.12, 0.08), 0.6 * clamp(maskWeight(uMaskShow, corrAt(vUv)) * rangeW(uMaskShow, cPre), 0.0, 1.0));
  if (outside) outc *= 0.35;
  oColor = vec4(outc, 1.0);
}`;
