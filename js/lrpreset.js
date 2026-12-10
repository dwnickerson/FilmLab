// Lightroom / Camera Raw presets (.xmp, older .lrtemplate, or a .zip of them) as Filmlab presets.
// Each Lightroom setting that Filmlab has goes onto the matching slider (Lightroom's -100..100
// is Filmlab's -1..1); settings Filmlab has no match for are left out and named.
import { unzipSync, strFromU8 } from '../vendor/fflate/fflate.js';

const BANDS = ['Red', 'Orange', 'Yellow', 'Green', 'Aqua', 'Blue', 'Purple', 'Magenta'];
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const r3 = (v) => Math.round(v * 1000) / 1000;

// crs:Key="value" attributes and <crs:Key>value</crs:Key> elements; the tone curve as points
function readXmp(text) {
  text = text.replace(/<crs:Look>[\s\S]*?<\/crs:Look>/g, '');     // the profile's own Name and Amount
  const v = {};
  for (const [, k, val] of text.matchAll(/crs:(\w+)="([^"]*)"/g)) if (!(k in v)) v[k] = val;
  for (const [, k, val] of text.matchAll(/<crs:(\w+)>([^<]*)<\/crs:\1>/g)) if (!(k in v)) v[k] = val;
  const name = text.match(/<crs:Name>\s*<rdf:Alt>\s*<rdf:li[^>]*>([^<]*)</)?.[1] || v.Name;
  const group = text.match(/<crs:Group>\s*<rdf:Alt>\s*<rdf:li[^>]*>([^<]*)</)?.[1] || v.Group;
  const curve = text.match(/<crs:ToneCurvePV2012>\s*<rdf:Seq>([\s\S]*?)<\/rdf:Seq>/)?.[1];
  const pts = (seq) => [...seq.matchAll(/<rdf:li>([^<]*)<\/rdf:li>/g)].map((m) => m[1].split(',').map(Number));
  if (curve) v.ToneCurvePV2012 = pts(curve);
  // per-channel curves: Filmlab has one curve; a channel that differs from it can't come along
  for (const ch of ['Red', 'Green', 'Blue']) {
    const seq = text.match(new RegExp(`<crs:ToneCurvePV2012${ch}>\\s*<rdf:Seq>([\\s\\S]*?)<\/rdf:Seq>`))?.[1];
    if (!seq) continue;
    const p = pts(seq), same = JSON.stringify(p) === JSON.stringify(v.ToneCurvePV2012 || []), flat = p.every(([x, y]) => x === y);
    if (!same && !flat) v.chanCurves = true;
  }
  return { v, name: unescapeXml(name || ''), group: unescapeXml(group || '') };
}
const unescapeXml = (s) => s.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

// .lrtemplate: a Lua table, s = { title = "…", value = { settings = { Key = value, … } } }
function readLrtemplate(text) {
  const v = {};
  const body = text.slice(text.indexOf('settings'));
  for (const [, k, val] of body.matchAll(/(\w+)\s*=\s*("(?:[^"\\]|\\.)*"|true|false|[-+]?[\d.]+)/g)) if (!(k in v)) v[k] = val.replace(/^"|"$/g, '');
  const curve = body.match(/ToneCurvePV2012\s*=\s*{([^}]*)}/)?.[1];
  if (curve) { const n = curve.split(',').map(Number).filter((x) => !Number.isNaN(x)); v.ToneCurvePV2012 = []; for (let i = 0; i + 1 < n.length; i += 2) v.ToneCurvePV2012.push([n[i], n[i + 1]]); }
  return { v, name: text.match(/title\s*=\s*"((?:[^"\\]|\\.)*)"/)?.[1] || '', group: '' };
}

// Lightroom settings -> { settings, skipped: [names] }
export function toFilmlab(v) {
  const s = {}, skipped = new Set();
  const num = (k) => (k in v && v[k] !== '' && !Number.isNaN(parseFloat(v[k])) ? parseFloat(v[k]) : null);
  const pct = (k, key, lo = -1, hi = 1) => { const x = num(k); if (x !== null) s[key] = r3(clamp(x / 100, lo, hi)); };
  const ex = num('Exposure2012') ?? num('Exposure');
  if (ex !== null) s.exposure = r3(clamp(ex, -4, 4));
  pct('Contrast2012', 'contrast'); pct('Highlights2012', 'highlights'); pct('Shadows2012', 'shadows');
  pct('Whites2012', 'whites'); pct('Blacks2012', 'blacks'); pct('Clarity2012', 'clarity'); pct('Dehaze', 'dehaze');
  pct('Vibrance', 'vibrance'); pct('Saturation', 'saturation');
  pct('IncrementalTemperature', 'temp'); pct('IncrementalTint', 'tint');
  // white balance in kelvin: turned into temp/tint with each RAW's own colour data when applied
  // (main.js set()); JPEGs and TIFFs have no as-shot white balance to start from, so they skip it
  if (v.WhiteBalance === 'Custom' && num('Temperature') !== null && num('IncrementalTemperature') === null) {
    s.kelvin = clamp(num('Temperature'), 2000, 25000);
    s.kelvinTint = r3(clamp((num('Tint') ?? 0) / 150, -1, 1));
  }
  pct('LuminanceSmoothing', 'nrLuma', 0, 1);
  // black and white: Lightroom's B&W mix is the colour mixer's luminance
  const mono = v.ConvertToGrayscale === 'True' || v.ConvertToGrayscale === 'true' || v.Treatment === 'Monochrome';
  if (mono) s.bw = true; else if (v.Treatment === 'Color' || 'ConvertToGrayscale' in v) s.bw = false;
  const mix = {};
  for (const b of BANDS) {
    const a = mono ? [0, 0, (num('GrayMixer' + b) ?? 0) / 100]
      : [num('HueAdjustment' + b) ?? 0, num('SaturationAdjustment' + b) ?? 0, num('LuminanceAdjustment' + b) ?? 0].map((x) => x / 100);
    if (a.some((x) => x)) mix[b.toLowerCase()] = a.map((x) => r3(clamp(x, -1, 1)));
  }
  const hasMix = BANDS.some((b) => (mono ? 'GrayMixer' : 'HueAdjustment') + b in v || 'SaturationAdjustment' + b in v);
  if (Object.keys(mix).length || hasMix) s.mix = Object.keys(mix).length ? mix : null;
  // tone curve (the combined one; per-channel curves are left out)
  const c = v.ToneCurvePV2012;
  if (Array.isArray(c) && c.length >= 2) {
    const pts = c.filter((p) => p.length === 2 && p.every((x) => !Number.isNaN(x))).map(([x, y]) => [r3(x / 255), r3(y / 255)]);
    s.curve = pts.every(([x, y]) => Math.abs(x - y) < 1e-3) ? null : pts;
  }
  if (v.chanCurves) skipped.add('red, green and blue curves');
  // colour grading (Lightroom 10+), else the older split toning
  const zone = (z) => [num(`ColorGrade${z}Hue`) ?? 0, clamp((num(`ColorGrade${z}Sat`) ?? 0) / 100, 0, 1), clamp((num(`ColorGrade${z}Lum`) ?? 0) / 100, -1, 1)];
  if (['Shadow', 'Midtone', 'Highlight', 'Global'].some((z) => num(`ColorGrade${z}Sat`) || num(`ColorGrade${z}Lum`)) || num('ColorGradeBlending') !== null) {
    s.grade = { shadows: zone('Shadow'), mids: zone('Midtone'), highs: zone('Highlight'), global: zone('Global'),
      blend: clamp((num('ColorGradeBlending') ?? 50) / 100, 0, 1), balance: clamp((num('SplitToningBalance') ?? 0) / 100, -1, 1) };
    s.tone = null;
  } else if (num('SplitToningShadowSaturation') || num('SplitToningHighlightSaturation')) {
    s.grade = { shadows: [num('SplitToningShadowHue') ?? 0, (num('SplitToningShadowSaturation') ?? 0) / 100, 0], mids: [0, 0, 0],
      highs: [num('SplitToningHighlightHue') ?? 0, (num('SplitToningHighlightSaturation') ?? 0) / 100, 0], global: [0, 0, 0],
      blend: 0.5, balance: clamp((num('SplitToningBalance') ?? 0) / 100, -1, 1) };
    s.tone = null;
  }
  if (s.grade && ['shadows', 'mids', 'highs', 'global'].every((z) => !s.grade[z][1] && !s.grade[z][2])) s.grade = null;
  // vignettes
  pct('PostCropVignetteAmount', 'vigAmount');
  if (num('PostCropVignetteAmount')) {
    pct('PostCropVignetteMidpoint', 'vigMid', 0, 1); pct('PostCropVignetteRoundness', 'vigRound'); pct('PostCropVignetteFeather', 'vigFeather', 0, 1);
  }
  pct('VignetteAmount', 'vignette');
  // what Filmlab has nothing for
  if (num('GrainAmount')) skipped.add('grain (pick a film look for grain)');
  pct('Texture', 'texture');
  if (['ParametricShadows', 'ParametricDarks', 'ParametricLights', 'ParametricHighlights'].some((k) => num(k))) skipped.add('parametric curve');
  if (v.CameraProfile && !/^Adobe Standard$/i.test(v.CameraProfile)) skipped.add('camera profile');
  if (num('ShadowTint') || num('RedHue') || num('RedSaturation') || num('GreenHue') || num('BlueHue') || num('BlueSaturation')) skipped.add('calibration');
  return { settings: s, skipped: [...skipped] };
}

// files: File list -> { presets: [{ name, settings }], skipped: [names], failed: n }
export async function readPresets(files) {
  const texts = [];
  for (const f of files) {
    if (/\.zip$/i.test(f.name)) {
      let entries = {};
      try { entries = unzipSync(new Uint8Array(await f.arrayBuffer()), { filter: (e) => /\.(xmp|lrtemplate)$/i.test(e.name) && !/(^|\/)(__MACOSX|\.)/.test(e.name) }); } catch { continue; }
      for (const [name, data] of Object.entries(entries)) texts.push([name.split('/').pop(), strFromU8(data)]);
    } else texts.push([f.name, await f.text()]);
  }
  const presets = [], skipped = new Set();
  let failed = 0;
  for (const [file, text] of texts) {
    const lrt = /\.lrtemplate$/i.test(file);
    if (!lrt && !/camera-raw-settings/.test(text)) { failed++; continue; }
    const { v, name } = lrt ? readLrtemplate(text) : readXmp(text);
    const { settings, skipped: sk } = toFilmlab(v);
    if (!Object.keys(settings).length) { failed++; continue; }
    sk.forEach((x) => skipped.add(x));
    presets.push({ name: (name || file.replace(/\.(xmp|lrtemplate)$/i, '')).trim(), settings });
  }
  return { presets, skipped: [...skipped], failed };
}
