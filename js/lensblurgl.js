// Lens blur on the graphics card (WebGL 2): the same method as lensBlur() in lensblur.js, so the
// two give the same picture. Depth layers from far to near, each one blurred by its own amount and
// laid over the ones behind, then divided by the coverage. A layer that is blurred a lot is made at
// a lower resolution first (a box filter while it is made), so even a big blur takes a few taps.
// Used for the preview (up to MAX_PX); full-size exports keep the worker (blurworker.js).
import { toHalf } from './half.js';
import { blurRadius, blurShare } from './lensblur.js';

const K = 14;                         // depth layers, as lensblur.js
export const MAX_PX = 9e6;
let G = null, failed = false;

const VS = `#version 300 es
in vec2 p; out vec2 uv;
void main() { uv = p * 0.5 + 0.5; gl_Position = vec4(p, 0.0, 1.0); }`;
// one layer: the picture times its tent weight for depth c, box-filtered down by s
const LAYER = `#version 300 es
precision highp float; in vec2 uv; out vec4 o;
uniform sampler2D src, dep; uniform float c, k; uniform int s; uniform vec2 srcPx;
void main() {
  vec4 a = vec4(0.0);
  vec2 base = gl_FragCoord.xy * float(s) - 0.5 * float(s);
  for (int j = 0; j < 16; j++) { if (j >= s) break;
    for (int i = 0; i < 16; i++) { if (i >= s) break;
      vec2 q = (base + vec2(float(i), float(j)) + 0.5) / srcPx;
      float w = max(0.0, 1.0 - abs(texture(dep, q).r - c) * k);
      a += vec4(texture(src, q).rgb * w, w);
    }
  }
  o = a / float(s * s);
}`;
// a separable Gaussian, sigma in the texture's own pixels
const BLUR = `#version 300 es
precision highp float; in vec2 uv; out vec4 o;
uniform sampler2D t; uniform vec2 dir; uniform float sigma;
void main() {
  vec2 px = dir / vec2(textureSize(t, 0));
  int n = int(ceil(sigma * 3.0));
  vec4 a = texture(t, uv); float ws = 1.0;
  for (int i = 1; i < 64; i++) { if (i > n) break;
    float w = exp(-0.5 * float(i * i) / (sigma * sigma));
    a += (texture(t, uv + px * float(i)) + texture(t, uv - px * float(i))) * w; ws += 2.0 * w;
  }
  o = a / ws;
}`;
// lay a blurred layer over what is behind it
const OVER = `#version 300 es
precision highp float; in vec2 uv; out vec4 o;
uniform sampler2D acc, lay; uniform int s;
void main() {
  // the layer may be smaller (s times) and a little wider than the picture: map by pixels
  vec4 b = texelFetch(acc, ivec2(gl_FragCoord.xy), 0), l = texture(lay, gl_FragCoord.xy / float(s) / vec2(textureSize(lay, 0)));
  float a = min(1.0, l.a);
  o = vec4(b.rgb * (1.0 - a) + l.rgb, b.a * (1.0 - a) + a);
}`;
const FINAL = `#version 300 es
precision highp float; in vec2 uv; out vec4 o;
uniform sampler2D acc, src;
void main() {
  ivec2 q = ivec2(gl_FragCoord.xy);
  vec4 b = texelFetch(acc, q, 0), s = texelFetch(src, q, 0);
  o = vec4(b.a > 1e-4 ? b.rgb / b.a : s.rgb, s.a);
}`;

function init() {
  if (G || failed) return G;
  try {
    const cv = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(1, 1) : document.createElement('canvas');
    const gl = cv.getContext('webgl2', { antialias: false, depth: false, alpha: false, premultipliedAlpha: false });
    if (!gl || !gl.getExtension('EXT_color_buffer_float')) throw new Error('no float render targets');
    // a software "graphics card" (no GPU, or it is blocked) is slower here than the worker
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    const name = info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : '';
    if (/swiftshader|llvmpipe|software/i.test(name) && !globalThis.localStorage?.getItem('filmlab.glblur')) throw new Error('software rendering: ' + name);
    const prog = (fs) => {
      const p = gl.createProgram();
      for (const [type, src] of [[gl.VERTEX_SHADER, VS], [gl.FRAGMENT_SHADER, fs]]) {
        const sh = gl.createShader(type); gl.shaderSource(sh, src); gl.compileShader(sh);
        if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh));
        gl.attachShader(p, sh);
      }
      gl.bindAttribLocation(p, 0, 'p'); gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
      const u = {}; const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
      for (let i = 0; i < n; i++) { const name = gl.getActiveUniform(p, i).name; u[name] = gl.getUniformLocation(p, name); }
      return { p, u };
    };
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    G = { gl, cv, layer: prog(LAYER), blur: prog(BLUR), over: prog(OVER), fin: prog(FINAL), tex: {}, fbo: gl.createFramebuffer() };
  } catch (e) { failed = true; console.warn('Lens blur on the graphics card is not available:', e.message); }
  return G;
}
export const glAvailable = () => !!init();

function freeTextures() {
  for (const t of Object.values(G.tex)) G.gl.deleteTexture(t.t);
  G.tex = {}; depthSrc = null;
}

// a texture kept between runs (same name, same size: reused)
function tex(name, w, h, fmt = 'RGBA16F') {
  const { gl } = G, t = G.tex[name];
  if (t && t.w === w && t.h === h) return t.t;
  if (t) gl.deleteTexture(t.t);
  const tt = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tt);
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl[fmt], w, h);
  for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
  G.tex[name] = { t: tt, w, h };
  return tt;
}
function draw(pr, target, w, h, uniforms, textures) {
  const { gl } = G;
  gl.useProgram(pr.p);
  gl.bindFramebuffer(gl.FRAMEBUFFER, G.fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target, 0);
  gl.viewport(0, 0, w, h);
  Object.entries(textures).forEach(([name, t], i) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, t); gl.uniform1i(pr.u[name], i); });
  for (const [name, v] of Object.entries(uniforms)) {
    const loc = pr.u[name]; if (!loc) continue;
    if (Array.isArray(v)) gl.uniform2f(loc, v[0], v[1]); else if (name === 's') gl.uniform1i(loc, v); else gl.uniform1f(loc, v);
  }
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
}

let depthSrc = null;
// half: RGBA halves W x H; depth: { data 0..1, w, h }. Returns new halves, or null if it can't run here.
// release: free the textures afterwards (export: a phone needs that memory for the rest of it)
export function lensBlurGL(half, W, H, depth, lb, release = false) {
  if (W * H > MAX_PX || !init()) return null;
  const maxR = blurRadius(lb, Math.max(W, H));
  if (maxR < 0.5) return half;
  const { gl } = G;
  try {
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    const src = tex('src', W, H);
    gl.bindTexture(gl.TEXTURE_2D, src);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, W, H, gl.RGBA, gl.HALF_FLOAT, half);
    const dep = tex('dep', depth.w, depth.h, 'R16F');
    if (depthSrc !== depth) {
      const d16 = new Uint16Array(depth.data.length);
      for (let i = 0; i < d16.length; i++) d16[i] = toHalf(depth.data[i]);
      gl.bindTexture(gl.TEXTURE_2D, dep);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, depth.w, depth.h, gl.RED, gl.HALF_FLOAT, d16);
      depthSrc = depth;
    }
    let acc = tex('accA', W, H), acc2 = tex('accB', W, H);
    gl.bindFramebuffer(gl.FRAMEBUFFER, G.fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, acc, 0);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    for (let k = 0; k < K; k++) {
      const c = (k + 0.5) / K, r = maxR * blurShare(lb, c), sigma = r >= 0.5 ? r / 2 : 0;
      // scale so the blur left to do is about 2 px; at most 16x down
      const s = sigma > 3 ? Math.min(16, Math.floor(sigma / 2)) : 1;
      const w = Math.max(1, Math.ceil(W / s)), h = Math.max(1, Math.ceil(H / s));
      const L = tex('L' + s, w, h), T = tex('T' + s, w, h);
      draw(G.layer, L, w, h, { c, k: K, s, srcPx: [W, H] }, { src, dep });
      if (sigma) {
        const sg = Math.sqrt(Math.max(0.25, sigma * sigma - (s * s - 1) / 12)) / s;   // the box already did some
        draw(G.blur, T, w, h, { dir: [1, 0], sigma: sg }, { t: L });
        draw(G.blur, L, w, h, { dir: [0, 1], sigma: sg }, { t: T });
      }
      draw(G.over, acc2, W, H, { s }, { acc, lay: L });
      [acc, acc2] = [acc2, acc];
    }
    const out = tex('out', W, H);
    draw(G.fin, out, W, H, {}, { acc, src });
    gl.bindFramebuffer(gl.FRAMEBUFFER, G.fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, out, 0);
    let res;
    if (gl.getParameter(gl.IMPLEMENTATION_COLOR_READ_TYPE) === gl.HALF_FLOAT && gl.getParameter(gl.IMPLEMENTATION_COLOR_READ_FORMAT) === gl.RGBA) {
      res = new Uint16Array(W * H * 4);
      gl.readPixels(0, 0, W, H, gl.RGBA, gl.HALF_FLOAT, res);
    } else {
      const f = new Float32Array(W * H * 4);
      gl.readPixels(0, 0, W, H, gl.RGBA, gl.FLOAT, f);
      res = new Uint16Array(f.length);
      for (let i = 0; i < f.length; i++) res[i] = toHalf(f[i]);
    }
    if (gl.getError() === gl.OUT_OF_MEMORY) throw new Error('out of memory');
    // rows go in top-first and come out top-first: the same order as the halves
    for (let i = 3; i < res.length; i += 4) res[i] = half[i];
    if (release) freeTextures();
    return res;
  } catch (e) {
    console.warn('Lens blur on the graphics card failed, using the processor:', e.message);
    failed = true; G = null;
    return null;
  }
}
