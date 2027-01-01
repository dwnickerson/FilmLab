// Lens correction from the Lensfun database (data/lensfun.json, CC BY-SA 3.0).
// Finds the camera (for its crop factor) and the lens from the RAW's metadata,
// then interpolates the lens' calibrations at the shot's focal length and aperture.

let dbPromise = null;
const loadDb = () => (dbPromise ??= fetch(new URL('../data/lensfun.json', import.meta.url)).then((r) => r.json()));

const norm = (s) => (s || '').toLowerCase().replace(/[^a-z0-9.]+/g, ' ').trim();
const compact = (s) => (s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
const words = (s) => new Set(norm(s.replace(/f\/(?=\d)/gi, ' ')).split(' ').filter((w) => /[a-z]/.test(w) && !['mm', 'f', 'lens'].includes(w)));
const nums = (s) => new Set((s.replace(',', '.').match(/\d+(\.\d+)?/g) || []).map((n) => String(parseFloat(n))));
const focals = (s) => {
  const m = s.replace(',', '.').match(/(\d+(?:\.\d+)?)(?:\s*-\s*(\d+(?:\.\d+)?))?\s*mm/i);
  return m ? [parseFloat(m[1]), parseFloat(m[2] || m[1])] : null;
};

// Cameras Lensfun lacks that share a listed one's lens and sensor
const SAME_AS = { 'ricoh gr ii': 'GR' };

function findCamera(db, make, model) {
  const mk = compact(make), first = norm(make).split(' ')[0];
  // the model without its maker's name ("Ricoh GR III" -> "griii"), so "GR II" can't match "GR III"
  const bare = (m) => { const c = compact(m); return c.startsWith(compact(first)) ? c.slice(compact(first).length) : c; };
  const alias = SAME_AS[`${first} ${norm(model)}`];
  const md = bare(alias || model);
  for (const [cmake, cmodel, crop, mount] of db.cameras) {
    if (!mk.includes(compact(cmake).slice(0, 4)) && !compact(cmake).includes(mk.slice(0, 4))) continue;
    if (bare(cmodel) === md) return { maker: cmake, model: cmodel, crop, mount };
  }
  return null;
}

// A compact's built-in lens: the lens on the camera's own mount (rather than a "+ converter" one)
function builtInLens(db, cam) {
  if (!cam?.mount) return null;
  const on = db.lenses.filter((l) => l.mounts.includes(cam.mount));
  if (!on.length || on.length > 4) return null;            // an interchangeable mount, not a compact
  // the shot's focal length picks between the bare lens and the converter in one entry
  return on.find((l) => !/\+|with |converter/i.test(l.model)) || (on.length === 1 ? on[0] : null);
}

function findLens(db, name, make, focal, mount) {
  if (!name || name.length < 3) return null;
  const nw = words(name), nn = nums(name), nf = focals(name);
  let best = null, bestScore = 0;
  for (const lens of db.lenses) {
    const lf = focals(lens.model);
    if (nf && lf && (Math.abs(nf[0] - lf[0]) > 0.6 || Math.abs(nf[1] - lf[1]) > 0.6)) continue;
    if (!nf && lf && focal && (focal < lf[0] - 0.6 || focal > lf[1] + 0.6)) continue;
    const lw = words(`${lens.model}`), ln = nums(lens.model);
    let score = 0;
    for (const n of ln) score += nn.has(n) ? 3 : -2;
    for (const w of lw) score += nw.has(w) ? 1 : -0.4;
    const lm = compact(lens.maker);
    if (compact(name).includes(lm) || compact(make).startsWith(lm.slice(0, 4))) score += 1.5;
    if (score > bestScore) { bestScore = score; best = lens; }
  }
  return bestScore >= 4 ? best : null;
}

const join = (maker, model) => (compact(model).startsWith(compact(norm(maker).split(' ')[0])) ? model : `${maker} ${model}`);
const lerp = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);

function byFocal(list, focal) {
  // list: [focal, model, terms]; linear between the two nearest focals with the same model
  if (!list?.length) return null;
  const s = [...list].sort((a, b) => a[0] - b[0]);
  if (focal <= s[0][0]) return { model: s[0][1], k: s[0][2] };
  if (focal >= s[s.length - 1][0]) { const e = s[s.length - 1]; return { model: e[1], k: e[2] }; }
  for (let i = 0; i < s.length - 1; i++) {
    const a = s[i], b = s[i + 1];
    if (focal >= a[0] && focal <= b[0]) {
      if (a[1] !== b[1]) return focal - a[0] < b[0] - focal ? { model: a[1], k: a[2] } : { model: b[1], k: b[2] };
      return { model: a[1], k: lerp(a[2], b[2], (focal - a[0]) / (b[0] - a[0] || 1)) };
    }
  }
  return null;
}

function vignetting(list, focal, aperture) {
  if (!list?.length) return null;
  const far = new Map();                     // focal -> aperture -> k (the farthest distance)
  for (const [f, ap, dist, k] of list) {
    const m = far.get(f) ?? new Map();
    const cur = m.get(ap);
    if (!cur || dist > cur.dist) m.set(ap, { dist, k });
    far.set(f, m);
  }
  const atFocal = (f) => {
    const aps = [...far.get(f).entries()].sort((a, b) => a[0] - b[0]);
    const a = aperture || aps[0][0];
    if (a <= aps[0][0]) return aps[0][1].k;
    if (a >= aps[aps.length - 1][0]) return aps[aps.length - 1][1].k;
    for (let i = 0; i < aps.length - 1; i++) {
      if (a >= aps[i][0] && a <= aps[i + 1][0]) {
        const t = (1 / a - 1 / aps[i][0]) / (1 / aps[i + 1][0] - 1 / aps[i][0]);
        return lerp(aps[i][1].k, aps[i + 1][1].k, t);
      }
    }
    return aps[0][1].k;
  };
  const fs = [...far.keys()].sort((a, b) => a - b);
  if (focal <= fs[0]) return atFocal(fs[0]);
  if (focal >= fs[fs.length - 1]) return atFocal(fs[fs.length - 1]);
  for (let i = 0; i < fs.length - 1; i++) {
    if (focal >= fs[i] && focal <= fs[i + 1]) return lerp(atFocal(fs[i]), atFocal(fs[i + 1]), (focal - fs[i]) / (fs[i + 1] - fs[i]));
  }
  return null;
}

// Fujifilm's older bodies are "FinePix X100" in Lensfun but "X100" in their files (LibRaw's name), and the other way;
// both lens correction and the crop factor look the camera up this way (v1.26.1: lens correction didn't, so an X100's
// built-in lens was never found)
function cameraIn(db, make, model) {
  if (!model) return null;
  const alt = /^finepix\s+/i.test(model) ? model.replace(/^finepix\s+/i, '') : `FinePix ${model}`;
  return findCamera(db, make || '', model) || findCamera(db, make || '', alt);
}

// The camera's crop factor from Lensfun (a Fujifilm X100: 1.523), for the 35 mm equivalent when a file doesn't record
// it (v1.24.1); 0 when Lensfun doesn't list the camera.
export async function cropFactor(make, model) {
  if (!model) return 0;
  try {
    return cameraIn(await loadDb(), make, model)?.crop || 0;
  } catch { return 0; }
}

export const NO_LENS = { name: null, distModel: 0, distK: [0, 0, 0], tcaModel: 0, tcaR: [1, 0, 0], tcaB: [1, 0, 0], vigK: [0, 0, 0], Kd: 1, Kv: 1 };

// A lens picked by hand (v1.27.0, the owner picked mockup C, like Lightroom's Setup / Make / Model): its id, as
// lensList() gives it, and the focal length and aperture typed (0: the file's, or a prime's own focal length)
export const lensId = (l) => `${l.maker}|${l.model}|${l.mounts[0] || ''}|${l.crop}`;
// makers as one name each for the Make menu ("NIKON CORPORATION", "Nikon Corporation" -> Nikon; Carl Zeiss -> Zeiss)
const MAKER = { 'carl zeiss': 'Zeiss', 'konica minolta': 'Konica Minolta', 'meyer-optik görlitz': 'Meyer-Optik Görlitz', 'om digital solutions': 'OM System',
  'slr magic': 'SLR Magic', 'steinheil münchen': 'Steinheil', 'schneider-kreuznach': 'Schneider' };
export const makerName = (m) => {
  const low = String(m || '').toLowerCase().trim();
  if (MAKER[low]) return MAKER[low];
  const w = low.split(/[\s,]+/)[0];
  return { '7artisans': '7Artisans', astrhori: 'AstrHori', ttartisan: 'TTArtisan', lg: 'LG', lzos: 'LZOS', kmz: 'KMZ', mto: 'MTO', dji: 'DJI', gopro: 'GoPro', 'voigtländer': 'Voigtländer' }[w] || (w[0] || '').toUpperCase() + w.slice(1);
};
// every lens for the menus: { id, maker, name, mount }, by maker then name. A name Lensfun has twice (other mounts, or
// measured on a full-frame and an APS-C body) says which: "(Pentax K)", "(full frame)", "(APS-C)"
const sensor = (c) => (Math.abs(c - 1) < 0.05 ? 'full frame' : c > 1.45 && c < 1.57 ? 'APS-C' : c >= 1.57 && c < 1.66 ? 'Canon APS-C' : `crop ${+c.toFixed(2)}`);
export async function lensList() {
  const db = await loadDb();
  const out = db.lenses.map((l) => ({ id: lensId(l), maker: makerName(l.maker), name: join(l.maker, l.model), mount: l.mounts[0] || '', crop: l.crop }));
  const by = new Map();
  for (const l of out) by.set(l.maker + l.name, [...(by.get(l.maker + l.name) || []), l]);
  for (const list of by.values()) {
    if (list.length < 2) continue;
    const mounts = new Set(list.map((l) => l.mount)).size > 1, crops = new Set(list.map((l) => sensor(l.crop))).size > 1;
    for (const l of list) l.note = [mounts && l.mount, crops && sensor(l.crop)].filter(Boolean).join(', ');
  }
  for (const l of out) { if (l.note) l.name += ` (${l.note})`; delete l.note; delete l.crop; }
  const ids = new Set();
  return out.filter((l) => !ids.has(l.id) && ids.add(l.id))
    .sort((a, b) => a.maker.localeCompare(b.maker) || a.name.localeCompare(b.name, 'en', { numeric: true }));
}
// a prime's focal length from its name ("Nikon AI-S Nikkor 50mm f/1.4" -> 50), 0 for a zoom
export const primeFocal = (name) => { const f = focals(String(name || '')); return f && f[0] === f[1] ? f[0] : 0; };

// v1.27.1: the correction a DNG carries for itself (dngLensOpcodes in tiff.js) as the shader's lens profile, in JavaScript
// only (shaders.js untouched). The DNG SDK maps each output pixel at radius r (r = 1 at the farthest corner from the
// optical centre, the picture's half-diagonal when the centre is the middle, as the shader's r) to the source at
// r·(k0 + k1 r² + k2 r⁴ + k3 r⁶) per colour, and multiplies the source by 1 + k0 r² + k1 r⁴ + … + k4 r¹⁰ for vignetting.
// The shader has 1 + a r² + b r⁴ for distortion (the green plane, k0 taken out: autoscale zooms it anyway), red and blue
// at c0 + c1 r + c2 r² times green's source radius, and divides by 1 + v1 r² + v2 r⁴ + v3 r⁶: each fitted by least squares
// over r in 0..1. Tangential terms and an off-centre optical centre are left out (the shader has neither).
function fit(xs, ys, terms) {         // least squares: ys ≈ Σ c_j · terms(x)_j
  const n = terms(0).length, A = Array.from({ length: n }, () => new Array(n + 1).fill(0));
  xs.forEach((x, i) => { const t = terms(x); for (let j = 0; j < n; j++) { for (let k = 0; k < n; k++) A[j][k] += t[j] * t[k]; A[j][n] += t[j] * ys[i]; } });
  for (let j = 0; j < n; j++) {       // Gauss-Jordan with partial pivoting
    let m = j; for (let k = j + 1; k < n; k++) if (Math.abs(A[k][j]) > Math.abs(A[m][j])) m = k;
    [A[j], A[m]] = [A[m], A[j]];
    const piv = A[j][j] || 1e-12;
    for (let k = j; k <= n; k++) A[j][k] /= piv;
    for (let r = 0; r < n; r++) if (r !== j) { const f = A[r][j]; for (let k = j; k <= n; k++) A[r][k] -= f * A[j][k]; }
  }
  return A.map((row) => row[n]);
}
export function dngProfile(op, camera = null) {
  if (!op) return null;
  const out = { ...NO_LENS, name: 'the correction saved in the file', camera, fromFile: true, has: { distortion: false, ca: false, vignetting: false } };
  const rs = Array.from({ length: 65 }, (_, i) => i / 64);
  const ratio = (K, r) => K[0] + r * r * (K[1] + r * r * (K[2] + r * r * K[3]));
  const w = op.warp;
  if (w) {
    const G = w.planes[Math.min(1, w.planes.length - 1)], k0 = G[0] || 1;
    const bent = rs.some((r) => Math.abs(ratio(G, r) / k0 - 1) > 1e-4);
    if (bent) {
      const [a, b] = fit(rs, rs.map((r) => ratio(G, r) / k0 - 1), (r) => [r * r, r ** 4]);
      out.distModel = 2; out.distK = [a, b, 0]; out.has.distortion = true;
    }
    if (w.planes.length >= 3) {
      const rd = rs.map((r) => r * ratio(G, r) / k0);
      const tca = (P) => fit(rd, rs.map((r) => ratio(P, r) / ratio(G, r)), (x) => [1, x, x * x]);
      const R = tca(w.planes[0]), B = tca(w.planes[2]);
      if ([...R, ...B].some((c, i) => Math.abs(c - (i % 3 === 0 ? 1 : 0)) > 1e-5)) { out.tcaModel = 2; out.tcaR = R; out.tcaB = B; out.has.ca = true; }
    }
  }
  if (op.vig && op.vig.k.some((k) => Math.abs(k) > 1e-6)) {
    const gain = (r) => { const x = r * r; let s = 0; for (let i = 4; i >= 0; i--) s = x * (op.vig.k[i] + s); return 1 + s; };
    out.vigK = fit(rs, rs.map((r) => 1 / Math.max(gain(r), 0.05) - 1), (r) => [r * r, r ** 4, r ** 6]);
    out.has.vignetting = true;
  }
  return out.has.distortion || out.has.ca || out.has.vignetting ? out : null;
}

// meta: { make, model, lens, lensMake, focal, aperture, focal35, dngLens }; pick: { lens: id, focal, aperture } or null (Auto)
export async function lensProfile(meta, pick = null) {
  if (!pick?.lens && meta?.dngLens) {     // Auto: the file's own correction first (as Lightroom does for a DNG)
    const p = dngProfile(meta.dngLens, join(meta.make || '', meta.model || '').trim() || null);
    if (p) return p;
  }
  const db = await loadDb();
  const cam = cameraIn(db, meta?.make, meta?.model);
  let lens, focal = meta?.focal, aperture = meta?.aperture;
  if (pick?.lens) {
    lens = db.lenses.find((l) => lensId(l) === pick.lens);
    if (lens) { focal = pick.focal || primeFocal(lens.model) || focal; aperture = pick.aperture || aperture; }
  } else {
    if (!focal) return NO_LENS;
    lens = findLens(db, meta.lens, meta.lensMake || meta.make, focal) || builtInLens(db, cam);
  }
  if (!lens || !focal) return { ...NO_LENS, camera: cam?.model, picked: !!pick?.lens };
  let crop = cam?.crop;
  if (!crop && meta?.focal35 && meta?.focal) crop = meta.focal35 / meta.focal;
  crop ||= lens.crop;
  const out = { ...NO_LENS, name: join(lens.maker, lens.model), camera: cam ? join(cam.maker, cam.model) : null, picked: !!pick?.lens, focal, aperture };
  out.Kd = lens.crop * Math.hypot(lens.aspect || 1.5, 1) / crop;
  out.Kv = lens.crop / crop;
  const d = byFocal(lens.dist, focal);
  if (d) {
    out.distModel = { poly3: 1, poly5: 2, ptlens: 3 }[d.model] || 0;
    out.distK = [...d.k, 0, 0, 0].slice(0, 3);
  }
  const t = byFocal(lens.tca, focal);
  if (t) {
    if (t.model === 'linear') { out.tcaModel = 1; out.tcaR = [t.k[0], 0, 0]; out.tcaB = [t.k[1], 0, 0]; }
    else { out.tcaModel = 2; out.tcaR = [t.k[0], t.k[2], t.k[4]]; out.tcaB = [t.k[1], t.k[3], t.k[5]]; }
  }
  const v = vignetting(lens.vig, focal, aperture);
  if (v) out.vigK = v;
  out.has = { distortion: !!d, ca: !!t, vignetting: !!v };
  return out;
}

// Source radius / corrected radius, as the shader's distF (for autoscale)
export function distF(p, manual, r) {
  const rh = r * p.Kd;
  let f = 1;
  const [a, b, c] = p.distK;
  if (p.distModel === 1) f = 1 - a + a * rh * rh;
  else if (p.distModel === 2) f = 1 + a * rh * rh + b * rh ** 4;
  else if (p.distModel === 3) f = a * rh ** 3 + b * rh * rh + c * rh + 1 - a - b - c;
  return f * (1 + manual * r * r);
}

// The largest scale <= 1 at which the corrected frame samples only inside the source
export function autoscale(p, manual, half) {
  const [hx, hy] = half;
  const inside = (s) => {
    for (let i = 0; i <= 32; i++) {
      const t = i / 32 * 2 - 1;
      for (const [x, y] of [[t * hx, -hy], [t * hx, hy], [-hx, t * hy], [hx, t * hy]]) {
        const r = Math.hypot(x, y) * s;
        const f = distF(p, manual, r) * s;
        if (Math.abs(x * f) > hx * 1.0005 || Math.abs(y * f) > hy * 1.0005) return false;
      }
    }
    return true;
  };
  if (inside(1)) return 1;
  let lo = 0.5, hi = 1;
  for (let i = 0; i < 20; i++) { const m = (lo + hi) / 2; if (inside(m)) lo = m; else hi = m; }
  return lo;
}
