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

vec3 sceneAt(vec2 uv) {
  vec2 c = (uGeo * vec3(uv, 1.0)).xy * uLensScale;
  float r = length(c);
  vec2 cd = c * distF(r);
  vec2 g = toSrcUv(cd);
  vec3 col;
  col.g = texture(uSrc, g).g;
  float rd = length(cd);
  col.r = texture(uSrc, toSrcUv(cd * tcaF(0, rd))).r;
  col.b = texture(uSrc, toSrcUv(cd * tcaF(1, rd))).b;
  if (any(lessThan(g, vec2(0.0))) || any(greaterThan(g, vec2(1.0)))) col = vec3(0.0);
  // vignetting: Lensfun "pa" model (r: half-diagonal of the calibration sensor), then the manual slider
  float rv = rd * uKv, r2 = rv * rv;
  float v = 1.0 + uVigK.x * r2 + uVigK.y * r2 * r2 + uVigK.z * r2 * r2 * r2;
  col /= max(v, 0.05);
  col *= max(1.0 + uManVig * rd * rd, 0.0);
  return max(col * uWB * uExpo, 0.0);
}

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
  float sumLog = 0.0, sumGlow = 0.0;
  const int N = 6;
  for (int j = 0; j < N; j++) for (int i = 0; i < N; i++) {
    vec2 o = (vec2(float(i), float(j)) + 0.5) / float(N) - 0.5;
    float l = luma(sceneAt(vUv + o * uTexel));
    sumLog += log2(max(l, 1.0 / 4096.0));
    sumGlow += max(min(l, 16.0) - uHalThr, 0.0);
  }
  float lg = sumLog / float(N * N);
  float gl = sumGlow / float(N * N);
  oColor = vec4((lg + 12.0) / 16.0, sqrt(min(gl, 4.0) / 4.0), 0.0, 1.0);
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

void main() {
  vec3 c = sceneAt(vUv);
  if (uNeutral == 1) { oColor = vec4(baseCurve(c), 1.0); return; }

  // --- tone, in stops around mid grey, driven partly by the neighbourhood (local) ---
  float L = max(luma(c), 1.0 / 65536.0);
  float s = log2(L / 0.18);
  float sb = mix(s, texture(uTone, vec2(vUv.x, 1.0 - vUv.y)).r * 16.0 - 12.0 - log2(0.18), 0.7);
  float d = uShadows * 1.6 * (1.0 - smoothstep(-6.0, -0.5, sb))
          + uHighlights * 1.6 * smoothstep(-1.0, 2.5, sb);
  float s2 = s + d;
  s2 = s2 + uContrast * 1.8 * tanh(s2 / 3.0);
  s2 += uWhites * 1.0 * smoothstep(-0.5, 3.0, s2);
  s2 += uBlacks * 1.5 * (1.0 - smoothstep(-7.5, -2.5, s2));
  c *= exp2(s2 - s);

  // --- colour ---
  float Y = luma(c);
  float mx = max(c.r, max(c.g, c.b)), mn = min(c.r, min(c.g, c.b));
  float satNow = mx > 0.0 ? (mx - mn) / mx : 0.0;
  c = max(vec3(Y) + (c - Y) * (1.0 + uSat) * (1.0 + uVib * (1.0 - satNow)), 0.0);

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

  if (uGrain > 0.0) {
    vec3 n = texture(uNoise, vUv * uOutSize * uGrainScale).rgb * 2.0 - 1.0;
    n *= 3.0;                                 // texture holds N(0,1)/3 around 0.5
    n = mix(n, n.rrr, uMonoGrain);
    vec3 w = 3.97 * outc * (1.0 - outc);
    outc += n * uGrain * w;
  }
  // tiny dither against banding
  float dn = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
  oColor = vec4(clamp(outc + dn / 255.0, 0.0, 1.0), 1.0);
}`;
