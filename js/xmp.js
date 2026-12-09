// XMP sidecars, so edits travel to and from other programs.
// Write: Adobe Camera Raw / Lightroom settings (crs:), which Lightroom, ACR and
// darktable (its Lightroom import) read, plus Filmlab's own full settings.
// Read: Filmlab's own, crs: from Lightroom/ACR, and the basics of a darktable
// history (exposure, white balance, crop).
import { BANDS } from './renderer.js';
import { ASPECTS } from './geometry.js';

const CRS = 'http://ns.adobe.com/camera-raw-settings/1.0/';
const FL = 'https://github.com/dwnickerson/FilmLab/ns/1.0/';
const LR_BANDS = { red: 'Red', orange: 'Orange', yellow: 'Yellow', green: 'Green', aqua: 'Aqua', blue: 'Blue', purple: 'Purple', magenta: 'Magenta' };
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const r100 = (v) => Math.round((v || 0) * 100);

// sidecar name: Lightroom and darktable's Lightroom import look for IMG_1234.xmp
export const xmpName = (file) => file.name.replace(/\.[^.]+$/, '') + '.xmp';

export function toXmp(st) {
  const a = {
    Version: '15.0', ProcessVersion: '11.0',
    WhiteBalance: 'As Shot',
    Exposure2012: (st.exposure || 0).toFixed(2),
    Contrast2012: r100(st.contrast), Highlights2012: r100(st.highlights), Shadows2012: r100(st.shadows),
    Whites2012: r100(st.whites), Blacks2012: r100(st.blacks),
    Vibrance: r100(st.vibrance), Saturation: r100(st.saturation),
    Sharpness: Math.round((st.sharpen || 0) * 150), LuminanceSmoothing: r100(st.nrLuma), ColorNoiseReduction: r100(st.nrColor),
    LensProfileEnable: st.lensAuto ? 1 : 0, VignetteAmount: r100(st.vignette),
    PerspectiveVertical: r100(st.vertical), PerspectiveHorizontal: r100(st.horizontal),
    HasCrop: 'False',
  };
  for (const b of BANDS) {
    const m = st.mix?.[b] || [0, 0, 0];
    a['HueAdjustment' + LR_BANDS[b]] = r100(m[0]);
    a['SaturationAdjustment' + LR_BANDS[b]] = r100(m[1]);
    a['LuminanceAdjustment' + LR_BANDS[b]] = r100(m[2]);
  }
  if (st.tone) {
    a.SplitToningShadowHue = Math.round(st.tone[0]); a.SplitToningShadowSaturation = r100(st.tone[1]);
    a.SplitToningHighlightHue = Math.round(st.tone[2]); a.SplitToningHighlightSaturation = r100(st.tone[3]);
    a.SplitToningBalance = r100(st.tone[4]);
  }
  if (st.straighten) a.CropAngle = (st.straighten || 0).toFixed(2);
  if (st.aspect !== 'original' || st.straighten) a.HasCrop = 'True';
  const attrs = Object.entries(a).map(([k, v]) => `\n   crs:${k}="${esc(v)}"`).join('');
  const curve = st.curve && st.curve.length > 1
    ? `\n   <crs:ToneCurveName2012>Custom</crs:ToneCurveName2012>\n   <crs:ToneCurvePV2012><rdf:Seq>${st.curve.map(([x, y]) => `\n    <rdf:li>${Math.round(x * 255)}, ${Math.round(y * 255)}</rdf:li>`).join('')}\n   </rdf:Seq></crs:ToneCurvePV2012>` : '';
  const mine = JSON.stringify({ ...st, auto: null });
  return `<?xpacket begin="﻿" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/" x:xmptk="Filmlab">
 <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
  <rdf:Description rdf:about=""
   xmlns:crs="${CRS}"
   xmlns:filmlab="${FL}"${attrs}
   filmlab:settings="${esc(mine)}">${curve}
  </rdf:Description>
 </rdf:RDF>
</x:xmpmeta>
<?xpacket end="w"?>
`;
}

// ---- reading
const f32 = (hex, i) => { const b = new Uint8Array(4); for (let k = 0; k < 4; k++) b[k] = parseInt(hex.substr((i + k) * 2, 2), 16); return new DataView(b.buffer).getFloat32(0, true); };
const i32 = (hex, i) => { const b = new Uint8Array(4); for (let k = 0; k < 4; k++) b[k] = parseInt(hex.substr((i + k) * 2, 2), 16); return new DataView(b.buffer).getInt32(0, true); };
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const r2 = (v) => Math.round(v * 100) / 100;

// Returns { settings patch, source: 'Filmlab' | 'Lightroom' | 'darktable', notes } or null
export function fromXmp(text, img) {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.querySelector('parsererror')) return null;
  const all = [...doc.getElementsByTagName('*')];
  const attr = (ns, name) => {
    for (const el of all) {
      const v = el.getAttributeNS(ns, name);
      if (v != null && v !== '') return v;
      const child = [...el.children].find((c) => c.namespaceURI === ns && c.localName === name);
      if (child && !child.children.length) return child.textContent;
    }
    return null;
  };
  // 1. Filmlab's own: everything, exactly
  const mine = attr(FL, 'settings');
  if (mine) { try { return { patch: { ...JSON.parse(mine), auto: null }, source: 'Filmlab' }; } catch { /* fall through */ } }

  // 2. darktable
  const DT = 'http://darktable.sf.net/';
  const hist = all.filter((el) => el.namespaceURI === 'http://www.w3.org/1999/02/22-rdf-syntax-ns#' && el.localName === 'li' && el.getAttributeNS(DT, 'operation'));
  if (hist.length) {
    const end = parseInt(attr(DT, 'history_end') ?? hist.length, 10);
    const last = {};
    hist.slice(0, end).forEach((el) => {
      const op = el.getAttributeNS(DT, 'operation');
      const key = op + '|' + (el.getAttributeNS(DT, 'multi_priority') || '0');
      last[key] = { op, on: el.getAttributeNS(DT, 'enabled') === '1', v: +el.getAttributeNS(DT, 'modversion'), p: el.getAttributeNS(DT, 'params') || '' };
    });
    const patch = {}, notes = [];
    const ex = last['exposure|0'];
    if (ex && ex.on && !ex.p.startsWith('gz') && ex.v >= 5) {
      // darktable's +0.7 EV default is where Filmlab starts (see decode.js BASE_EV)
      patch.exposure = r2(clamp(f32(ex.p, 8) - 0.7, -4, 4));
    }
    const wb = last['temperature|0'];
    const cm = img?.meta?.camMul;
    if (wb && wb.on && !wb.p.startsWith('gz') && cm?.[0] && cm?.[1] && cm?.[2]) {
      const preset = wb.v >= 3 && wb.p.length >= 40 ? i32(wb.p, 16) : 2;
      if (preset === 1 || preset === 2) {              // set by hand (spot or user), not "camera reference"
        const R = (f32(wb.p, 0) / cm[0]) / (f32(wb.p, 4) / cm[1]), B = (f32(wb.p, 8) / cm[2]) / (f32(wb.p, 4) / cm[1]);
        patch.temp = r2(clamp((Math.log2(R) - Math.log2(B)) / 1.2, -1, 1));
        patch.tint = r2(clamp((Math.log2(R) + Math.log2(B)) / 0.8, -1, 1));
      }
    }
    const cr = last['crop|0'];
    if (cr && cr.on && !cr.p.startsWith('gz') && img) {
      const cx = f32(cr.p, 0), cy = f32(cr.p, 4), cw = f32(cr.p, 8), ch = f32(cr.p, 12);
      const W = img.fullW || img.width, H = img.fullH || img.height;
      const ratio = ((cw - cx) * W) / ((ch - cy) * H);
      let best = 'original', bd = Math.abs(Math.log(ratio / (W / H)));
      for (const [k, q] of Object.entries(ASPECTS)) {
        if (!q) continue;
        for (const rr of [q, 1 / q]) { const d = Math.abs(Math.log(ratio / rr)); if (d < bd - 1e-3) { bd = d; best = k; } }
      }
      patch.aspect = best;
      if ((cw - cx) < 0.98 || (ch - cy) < 0.98) notes.push('crop size is approximate');
      const midX = (cx + cw) / 2 - 0.5, midY = (cy + ch) / 2 - 0.5;
      const sx = (1 - (cw - cx)) / 2, sy = (1 - (ch - cy)) / 2;
      patch.cropX = sx > 0.005 ? r2(clamp(midX / sx, -1, 1)) : 0;
      patch.cropY = sy > 0.005 ? r2(clamp(midY / sy, -1, 1)) : 0;
    }
    const ash = last['ashift|0'];
    if (ash && ash.on && !ash.p.startsWith('gz')) patch.straighten = r2(clamp(f32(ash.p, 0), -45, 45));
    if (!Object.keys(patch).length) return { patch, source: 'darktable', notes: ['nothing Filmlab can use (other modules are darktable-only)'] };
    notes.push('other darktable modules have no Filmlab equivalent');
    return { patch, source: 'darktable', notes };
  }

  // 3. Lightroom / Camera Raw (crs:)
  const c = (n) => { const v = attr(CRS, n); return v == null ? null : parseFloat(String(v).replace('+', '')); };
  if (attr(CRS, 'Version') == null && attr(CRS, 'ProcessVersion') == null) return null;
  const patch = {};
  const set = (k, v, f = (x) => x / 100, lo = -1, hi = 1) => { if (v != null && !isNaN(v)) patch[k] = r2(clamp(f(v), lo, hi)); };
  set('exposure', c('Exposure2012') ?? c('Exposure'), (x) => x, -4, 4);
  set('contrast', c('Contrast2012')); set('highlights', c('Highlights2012')); set('shadows', c('Shadows2012'));
  set('whites', c('Whites2012')); set('blacks', c('Blacks2012'));
  set('vibrance', c('Vibrance')); set('saturation', c('Saturation'));
  set('sharpen', c('Sharpness'), (x) => x / 150, 0, 1);
  set('nrLuma', c('LuminanceSmoothing'), undefined, 0, 1); set('nrColor', c('ColorNoiseReduction'), undefined, 0, 1);
  set('vertical', c('PerspectiveVertical')); set('horizontal', c('PerspectiveHorizontal'));
  set('vignette', c('VignetteAmount'));
  set('straighten', c('CropAngle'), (x) => x, -45, 45);
  const lp = c('LensProfileEnable'); if (lp != null) patch.lensAuto = lp === 1;
  const mix = {};
  for (const b of BANDS) {
    const v = ['Hue', 'Saturation', 'Luminance'].map((k) => clamp((c(`${k}Adjustment${LR_BANDS[b]}`) || 0) / 100, -1, 1));
    if (v.some((x) => x)) mix[b] = v;
  }
  if (Object.keys(mix).length) patch.mix = mix;
  if (c('SplitToningShadowSaturation') || c('SplitToningHighlightSaturation')) {
    patch.tone = [c('SplitToningShadowHue') || 0, (c('SplitToningShadowSaturation') || 0) / 100, c('SplitToningHighlightHue') || 0, (c('SplitToningHighlightSaturation') || 0) / 100, (c('SplitToningBalance') || 0) / 100];
  }
  // tone curve: <crs:ToneCurvePV2012><rdf:Seq><rdf:li>x, y</rdf:li>…
  const tc = all.find((el) => el.namespaceURI === CRS && el.localName === 'ToneCurvePV2012');
  if (tc) {
    const pts = [...tc.getElementsByTagNameNS('http://www.w3.org/1999/02/22-rdf-syntax-ns#', 'li')].map((li) => li.textContent.split(',').map((x) => clamp(parseFloat(x) / 255, 0, 1)));
    if (pts.length >= 2 && !pts.every(([x, y]) => Math.abs(x - y) < 1e-3)) patch.curve = pts;
  }
  const notes = [];
  if (attr(CRS, 'WhiteBalance') && attr(CRS, 'WhiteBalance') !== 'As Shot') notes.push('white balance was left as shot');
  if (attr(CRS, 'HasCrop') === 'True' && !patch.straighten) notes.push('the crop was not read');
  return { patch, source: 'Lightroom', notes };
}

