import { Renderer, DEFAULTS, BANDS, curveSamples } from './renderer.js';
import { decode, thumbnail, isRaw, isTiff, ACCEPT } from './decode.js';
import { lensProfile, NO_LENS } from './lens.js';
import { autoAdjust, autoWhiteBalance } from './auto.js';
import { geometry, outputSize, ASPECTS, BORDERS, apply, invert } from './geometry.js';
import { loadEdit, saveEdit, fileKey, loadLuts, saveLut, deleteLut, loadRating, saveRating, dumpAll, restoreAll } from './store.js';
import { readLutFile } from './customlut.js';
import { exportItems, download, DEFAULT_PATTERN } from './export.js';
import { toXmp, fromXmp, xmpName } from './xmp.js';

const $ = (s) => document.querySelector(s);
const canvas = $('#canvas');
let R;
try { R = new Renderer(canvas); } catch (e) { alert('Filmlab needs WebGL2, which this browser does not offer.\n' + e.message); throw e; }

// ------------------------------------------------------------------ controls
const pct = (v) => `${v > 0 ? '+' : ''}${Math.round(v * 100)}`;
const SLIDERS = {
  film: [
    { key: 'strength', label: 'Film strength', min: 0, max: 1, step: 0.01, fmt: (v) => `${Math.round(v * 100)}%` },
    { key: 'grain', label: 'Grain', min: 0, max: 2, step: 0.01, fmt: (v) => `${Math.round(v * 100)}%` },
    { key: 'halation', label: 'Halation (glow)', min: 0, max: 2, step: 0.01, fmt: (v) => `${Math.round(v * 100)}%` },
  ],
  light: [
    { key: 'exposure', label: 'Exposure', min: -4, max: 4, step: 0.05, fmt: (v) => `${v > 0 ? '+' : ''}${v.toFixed(2)} EV` },
    { key: 'contrast', label: 'Contrast', min: -1, max: 1, step: 0.01, fmt: pct },
    { key: 'highlights', label: 'Highlights', min: -1, max: 1, step: 0.01, fmt: pct },
    { key: 'shadows', label: 'Shadows', min: -1, max: 1, step: 0.01, fmt: pct },
    { key: 'whites', label: 'Whites', min: -1, max: 1, step: 0.01, fmt: pct },
    { key: 'blacks', label: 'Blacks', min: -1, max: 1, step: 0.01, fmt: pct },
  ],
  color: [
    { key: 'temp', label: 'Temperature (cool – warm)', min: -1, max: 1, step: 0.01, fmt: pct },
    { key: 'tint', label: 'Tint (green – magenta)', min: -1, max: 1, step: 0.01, fmt: pct },
    { key: 'vibrance', label: 'Vibrance', min: -1, max: 1, step: 0.01, fmt: pct },
    { key: 'saturation', label: 'Saturation', min: -1, max: 1, step: 0.01, fmt: pct },
  ],
  lens: [
    { key: 'distortion', label: 'Distortion (barrel – pincushion)', min: -1, max: 1, step: 0.01, fmt: pct },
    { key: 'vignette', label: 'Vignette (darken – lighten corners)', min: -1, max: 1, step: 0.01, fmt: pct },
    { key: 'fringe', label: 'Color fringing', min: -1, max: 1, step: 0.01, fmt: pct },
  ],
  detail: [
    { key: 'nrLuma', label: 'Noise reduction', min: 0, max: 1, step: 0.01, fmt: (v) => `${Math.round(v * 100)}` },
    { key: 'nrColor', label: 'Color noise reduction', min: 0, max: 1, step: 0.01, fmt: (v) => `${Math.round(v * 100)}` },
    { key: 'sharpen', label: 'Sharpening', min: 0, max: 1, step: 0.01, fmt: (v) => `${Math.round(v * 100)}` },
  ],
  crop: [
    { key: 'straighten', label: 'Straighten', min: -45, max: 45, step: 0.1, fmt: (v) => `${v.toFixed(1)}°` },
    { key: 'vertical', label: 'Vertical perspective', min: -1, max: 1, step: 0.01, fmt: pct },
    { key: 'horizontal', label: 'Horizontal perspective', min: -1, max: 1, step: 0.01, fmt: pct },
    { key: 'cropX', label: 'Crop position ← →', min: -1, max: 1, step: 0.01, fmt: pct },
    { key: 'cropY', label: 'Crop position ↑ ↓', min: -1, max: 1, step: 0.01, fmt: pct },
  ],
};
const GEOMETRY_KEYS = ['rotate', 'flip', 'straighten', 'aspect', 'cropX', 'cropY', 'vertical', 'horizontal', 'spots'];
const sliderEls = {};

for (const [group, list] of Object.entries(SLIDERS)) {
  const box = document.querySelector(`.sliders[data-group="${group}"]`);
  for (const d of list) {
    const el = document.createElement('div');
    el.className = 'slider';
    el.innerHTML = `<label for="s-${d.key}">${d.label}</label><output></output>
      <input type="range" id="s-${d.key}" min="${d.min}" max="${d.max}" step="${d.step}">`;
    const input = el.querySelector('input'), out = el.querySelector('output');
    input.addEventListener('input', () => set({ [d.key]: parseFloat(input.value) }, false));
    input.addEventListener('change', () => commit());
    const reset = () => { set({ [d.key]: DEFAULTS[d.key] }); };
    input.addEventListener('dblclick', reset);
    el.querySelector('label').addEventListener('dblclick', reset);
    box.append(el);
    sliderEls[d.key] = { el, input, out, d };
  }
}

const KINDS = [['all', 'All'], ['fav', '★ Favorites'], ['fuji', 'Fujifilm camera'], ['neg', 'Color negative'], ['slide', 'Slide'], ['bw', 'Black & white'], ['instant', 'Instant'], ['xpro', 'Cross-process'], ['cine', 'Cinema'], ['mine', 'Mine']];
let filmKind = 'all';
const filmTiles = new Map();     // key (or '' for none) -> { btn, canvas }

function buildKinds() {
  const kinds = $('#filmkinds');
  for (const [k, label] of KINDS) {
    const b = document.createElement('button');
    b.textContent = label; b.dataset.kind = k; b.className = k === filmKind ? 'on' : '';
    b.onclick = () => { filmKind = k; kinds.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b)); showKinds(); queueFilmThumbs(); };
    kinds.append(b);
  }
}
function buildFilms(films) {
  const grid = $('#films');
  grid.textContent = '';
  filmTiles.clear();
  for (const f of [{ key: '', name: 'No film', kind: 'all' }, ...films]) {
    const btn = document.createElement('button');
    btn.className = 'film'; btn.title = f.name + (f.iso ? ` · ISO ${f.iso}` : '');
    const c = document.createElement('canvas'); c.width = 3; c.height = 2;
    btn.append(c);
    const span = document.createElement('span'); span.textContent = f.name.replace(/^(Kodak|Fujifilm|Fujicolor|Ilford|Agfa|Lomography|Rollei) /, ''); btn.append(span);
    btn.dataset.kind = f.kind;
    btn.onclick = () => { set({ film: f.key || null }); };
    if (f.key) {
      const star = document.createElement('i');
      star.className = 'star'; star.title = 'Favorite';
      star.onclick = (e) => { e.stopPropagation(); toggleFav(f.key); };
      btn.append(star);
      btn.classList.toggle('fav', favs.has(f.key));
    }
    grid.append(btn);
    filmTiles.set(f.key, { btn, canvas: c });
  }
  $('#kindcount').textContent = `${films.length} looks`;
  showKinds();
  syncUi();
  queueFilmThumbs();
}
function showKinds() {
  for (const [key, t] of filmTiles) t.btn.hidden = !(filmKind === 'all' || key === '' || t.btn.dataset.kind === filmKind || (filmKind === 'fav' && favs.has(key)));
}

// favorite looks and your own presets: small lists kept in this browser (localStorage)
const keep = (name, fallback) => { try { return JSON.parse(localStorage.getItem('filmlab.' + name)) ?? fallback; } catch { return fallback; } };
const store = (name, v) => { try { localStorage.setItem('filmlab.' + name, JSON.stringify(v)); } catch { /* private mode */ } };
const favs = new Set(keep('favs', []));
function toggleFav(key) {
  favs.has(key) ? favs.delete(key) : favs.add(key);
  store('favs', [...favs]);
  filmTiles.get(key)?.btn.classList.toggle('fav', favs.has(key));
  showKinds();
  syncUi();
  toast(favs.has(key) ? 'Added to ★ Favorites.' : 'Removed from Favorites.', 2000);
}
$('#favbtn').onclick = () => { if (cur?.settings.film) toggleFav(cur.settings.film); };
let presets = keep('presets', []);
const PRESET_SKIP = new Set(['auto', 'masks', 'rotate', 'flip', 'straighten', 'aspect', 'cropX', 'cropY']);
function buildPresets() {
  const box = $('#presets');
  box.textContent = '';
  presets.forEach((p, i) => {
    const b = document.createElement('button');
    b.textContent = p.name; b.title = 'Apply this preset (right-click or long-press to delete)';
    b.onclick = () => set({ ...p.settings, auto: null });
    const del = () => { if (confirm(`Delete the preset "${p.name}"?`)) { presets.splice(i, 1); store('presets', presets); buildPresets(); } };
    b.oncontextmenu = (e) => { e.preventDefault(); del(); };
    let t; b.onpointerdown = (e) => { if (e.pointerType !== 'mouse') t = setTimeout(del, 700); };
    b.onpointerup = b.onpointerleave = () => clearTimeout(t);
    box.append(b);
  });
  const add = document.createElement('button');
  add.textContent = '+ Save as preset'; add.className = 'add';
  add.onclick = () => {
    if (!cur) return;
    const name = prompt('Name this preset (film look, grain, light, color and detail; not crop or filters):', st().film ? filmTiles.get(st().film)?.btn.title.split(' · ')[0] : 'My look');
    if (!name) return;
    const settings = Object.fromEntries(Object.entries(st()).filter(([k]) => !PRESET_SKIP.has(k)));
    presets = [...presets.filter((p) => p.name !== name), { name, settings }];
    store('presets', presets); buildPresets();
    toast(`Saved "${name}". Click it to apply to any photo.`);
  };
  box.append(add);
}
buildPresets();

for (const [name] of Object.entries(ASPECTS)) {
  const b = document.createElement('button');
  b.textContent = name === 'original' ? 'Original' : name; b.dataset.aspect = name;
  b.onclick = () => set({ aspect: name, cropX: 0, cropY: 0 });
  $('#aspects').append(b);
}
for (const [key, label] of [[null, 'None'], ...Object.entries(BORDERS).map(([k, b]) => [k, b.label])]) {
  const b = document.createElement('button');
  b.textContent = label; b.dataset.border = key ?? '';
  b.onclick = () => set({ border: key });
  $('#borders').append(b);
}

document.querySelectorAll('.tabs button').forEach((b) => b.onclick = () => {
  document.querySelectorAll('.tabs button').forEach((x) => x.classList.toggle('on', x === b));
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('on', t.id === 'tab-' + b.dataset.tab));
  if (b.dataset.tab === 'film') queueFilmThumbs();
  requestRender();
});

// ------------------------------------------------------------------ state
const items = [];          // { id, file, key, settings, img, lens, thumb, el, history, future, selected }
let cur = null;
let clip = null;           // copied edits
let neutral = false;

const st = () => cur.settings;

function set(patch, record = true) {
  if (!cur) return;
  cur.settings = { ...cur.settings, ...patch };
  if ('recover' in patch && cur.img?.raw && !!cur.img.recover !== !!cur.settings.recover) redecode(cur);
  syncUi();
  requestRender();
  if (record) commit();
  else if ('film' in patch || 'halation' in patch) queueFilmThumbs();
}

function commit() {
  if (!cur) return;
  const last = cur.history[cur.history.length - 1];
  if (JSON.stringify(last) !== JSON.stringify(cur.settings)) {
    cur.history.push({ ...cur.settings });
    cur.future = [];
  }
  persist(cur);
  queueFilmThumbs();
  updateUndo();
}

const saveTimers = new Map();
function persist(item) {
  clearTimeout(saveTimers.get(item));
  saveTimers.set(item, setTimeout(() => {
    saveEdit(item.key, item.settings);
    item.el.querySelector('.edited').hidden = !isEdited(item.settings);
    refreshStripThumb(item);
  }, 500));
}
const isEdited = (s) => Object.keys(DEFAULTS).some((k) => k !== 'lensAuto' && k !== 'auto' && JSON.stringify(s[k] ?? DEFAULTS[k]) !== JSON.stringify(DEFAULTS[k]));

function updateUndo() {
  $('#undo').disabled = !cur || cur.history.length < 2;
  $('#redo').disabled = !cur || !cur.future.length;
}
function undo() {
  if (!cur || cur.history.length < 2) return;
  cur.future.push(cur.history.pop());
  cur.settings = { ...cur.history[cur.history.length - 1] };
  after();
}
function redo() {
  if (!cur || !cur.future.length) return;
  cur.history.push(cur.future.pop());
  cur.settings = { ...cur.history[cur.history.length - 1] };
  after();
}
function after() {
  if (cur.img?.raw && !!cur.img.recover !== !!cur.settings.recover) redecode(cur);
  syncUi(); requestRender(); persist(cur); queueFilmThumbs(); updateUndo();
}

function syncUi() {
  if (!cur) return;
  const s = st();
  for (const { el, input, out, d } of Object.values(sliderEls)) {
    const v = s[d.key] ?? DEFAULTS[d.key];
    if (document.activeElement !== input || input.value != v) input.value = v;
    out.textContent = d.fmt(v);
    el.classList.toggle('changed', v !== DEFAULTS[d.key]);
  }
  const cropMoves = s.aspect !== 'original';
  sliderEls.cropX.el.hidden = sliderEls.cropY.el.hidden = !cropMoves;
  for (const [key, t] of filmTiles) t.btn.classList.toggle('on', (s.film || '') === key);
  for (const k of ['strength', 'grain', 'halation']) sliderEls[k].el.hidden = !s.film;
  $('#removelut').hidden = !s.film?.startsWith('custom-');
  $('#favbtn').hidden = !s.film;
  $('#favbtn').textContent = favs.has(s.film) ? '★ In favorites (tap to remove)' : '☆ Add to favorites';
  $('#favbtn').classList.toggle('on', favs.has(s.film));
  $('#aspects').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.aspect === s.aspect));
  $('#borders').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.border === (s.border || '')));
  $('#flip').classList.toggle('on', !!s.flip);
  $('#lensAuto').checked = s.lensAuto;
  $('#recover').checked = !!s.recover;
  $('#recoverrow').hidden = !cur.img?.raw;
  syncMasks();
  drawCurve();
  syncMix();
  syncTone();
  syncSpots();
  $('#auto').classList.toggle('on', !!s.auto);
  $('#auto').setAttribute('aria-pressed', String(!!s.auto));
  $('#auto').textContent = s.auto ? 'Auto ✓' : 'Auto';
  $('#paste').disabled = !clip;
  $('#pastesel').disabled = !clip;
}

// ------------------------------------------------------------------ rendering
let renderQueued = false;
function requestRender() {
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(frame);
}

// The viewer: the canvas fills the area; view says which part of the picture it shows.
// zoom 'fit' or device pixels per full-resolution pixel (1 = 100%); cx, cy: centre (uv).
const view = { zoom: 'fit', cx: 0.5, cy: 0.5 };
let shown = null;          // the last frame's mapping, for pointers and overlays
let clipWarn = false;
let onKey = null;          // set by the library (ratings)
const activeTab = () => document.querySelector('.tabs button.on')?.dataset.tab;
const cropMode = () => activeTab() === 'crop';

function layout() {
  const box = $('#viewer').getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const W = Math.max(1, Math.round(box.width * dpr)), H = Math.max(1, Math.round(box.height * dpr));
  if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
  const s = viewSt(), img = cur.img;
  const g = geometry(s, img.width, img.height);
  const fs = (img.fullW || img.width) / img.width;
  const FW = g.outW * fs, FH = g.outH * fs;              // the whole output at full resolution
  // crop view: show the whole picture around the frame, so it can be dragged into place
  let ex = 1, ey = 1;
  if (cropMode()) {
    ex = Math.max(1, (2 * g.Wo - g.cw) * g.z / g.cw);
    ey = Math.max(1, (2 * g.Ho - g.ch) * g.z / g.ch);
  }
  const pad = 16 * dpr;
  const fit = Math.min((W - pad) / (FW * ex), (H - pad) / (FH * ey));
  const zoomed = view.zoom !== 'fit' && !cropMode();
  const scale = zoomed ? view.zoom : fit;
  const uw = W / (FW * scale), uh = H / (FH * scale);
  let cx = 0.5, cy = 0.5;
  if (zoomed) {
    cx = uw >= 1 ? 0.5 : Math.min(1 - uw / 2, Math.max(uw / 2, view.cx));
    cy = uh >= 1 ? 0.5 : Math.min(1 - uh / 2, Math.max(uh / 2, view.cy));
    view.cx = cx; view.cy = cy;
  }
  return { W, H, dpr, g, fs, FW, FH, fit, scale, zoomed, rect: [cx - uw / 2, cy - uh / 2, uw, uh] };
}

// canvas CSS pixels <-> picture uv
const toUv = (x, y) => [shown.rect[0] + (x * shown.dpr / shown.W) * shown.rect[2], shown.rect[1] + (y * shown.dpr / shown.H) * shown.rect[3]];
const fromUv = (u, v) => [((u - shown.rect[0]) / shown.rect[2]) * shown.W / shown.dpr, ((v - shown.rect[1]) / shown.rect[3]) * shown.H / shown.dpr];

function frame() {
  renderQueued = false;
  if (!cur?.img) return;
  shown = layout();
  const hires = shown.scale * shown.FW > shown.g.outW * 1.15;
  if (hires) ensureFull(cur);
  if (thumbJobs.length) runThumbJobs();
  R.render(viewSt(), cur.lens, {
    w: shown.W, h: shown.H, view: shown.rect, virt: [shown.FW * shown.scale, shown.FH * shown.scale],
    outside: cropMode() ? 2 : 1, neutral, clipWarn, hires: hires && cur.full === R.fullOf,
    splitX: compare && !cropMode() ? Math.round(splitAt * shown.W) : -1,
  });
  placeSplit();
  drawOverlays();
  updateZoomUi();
  queueHistogram();
  if (thumbJobs.length) requestRender();
}
window.addEventListener('resize', requestRender);

// full resolution for zooming in: decoded once per photo, dropped when you move on
async function ensureFull(item) {
  if (item.full || item.fullLoading) return;
  item.fullLoading = true;
  updateZoomUi();
  try {
    const img = await decode(item.file, { full: true, maxLong: R.maxTex, recover: !!item.settings.recover });
    if (item !== cur) return;
    img.baseEV = item.img.baseEV;
    R.setFull(img);
    item.full = R.fullOf = img;
    requestRender();
  } catch (e) {
    toast('Could not load the full resolution: ' + e.message);
  } finally { item.fullLoading = false; updateZoomUi(); }
}

function updateZoomUi() {
  if (!shown) return;
  const pctNow = Math.round(shown.scale * 100 / 1);
  $('#zoomlevel').textContent = cur?.fullLoading ? 'Loading full size…' : shown.zoomed ? `${pctNow}%` : '';
  $('#zoomfit').classList.toggle('on', !shown.zoomed);
  $('#zoom100').classList.toggle('on', shown.zoomed && Math.abs(shown.scale - 1) < 0.01);
  $('#zoombar').hidden = cropMode();
}

function zoomAt(z, x, y) {        // z: new zoom ('fit' or scale), x/y: CSS px in the canvas that stays put
  if (!shown || cropMode()) return;
  if (z !== 'fit') {
    z = Math.min(8, Math.max(shown.fit, z));
    if (z <= shown.fit * 1.001) z = 'fit';
  }
  if (z === 'fit') { view.zoom = 'fit'; requestRender(); return; }
  const [u, v] = x == null ? [shown.rect[0] + shown.rect[2] / 2, shown.rect[1] + shown.rect[3] / 2] : toUv(x, y);
  const uw = shown.W / (shown.FW * z), uh = shown.H / (shown.FH * z);
  const fx = x == null ? 0.5 : x * shown.dpr / shown.W, fy = y == null ? 0.5 : y * shown.dpr / shown.H;
  view.zoom = z;
  view.cx = u - (fx - 0.5) * uw; view.cy = v - (fy - 0.5) * uh;
  requestRender();
}
$('#zoomfit').onclick = () => zoomAt('fit');
$('#zoom100').onclick = () => zoomAt(1);
$('#zoomin').onclick = () => zoomAt((shown.zoomed ? shown.scale : shown.fit) * 1.5);
$('#zoomout').onclick = () => zoomAt(shown.scale / 1.5);
$('#clipwarn').onclick = () => { clipWarn = !clipWarn; $('#clipwarn').classList.toggle('on', clipWarn); requestRender(); };

// crop frame (crop tab): the picture's own edges in the view, with thirds
function drawOverlays() {
  const f = $('#cropframe');
  f.hidden = !cropMode();
  if (cropMode()) {
    const [x0, y0] = fromUv(0, 0), [x1, y1] = fromUv(1, 1);
    Object.assign(f.style, { left: `${x0}px`, top: `${y0}px`, width: `${x1 - x0}px`, height: `${y1 - y0}px` });
  }
  drawMaskOverlay();
}

// pointers on the picture: drag = move the crop (crop tab), move a filter (local tab),
// or pan (zoomed); wheel / pinch / double-click = zoom
const pointers = new Map();
let drag = null;
const pos = (e) => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
canvas.addEventListener('pointerdown', (e) => {
  if (!shown) return;
  canvas.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, pos(e));
  if (pointers.size === 2) {               // pinch
    const [a, b] = [...pointers.values()];
    drag = { pinch: true, d0: Math.hypot(a[0] - b[0], a[1] - b[1]), z0: shown.zoomed ? shown.scale : shown.fit };
    return;
  }
  const [x, y] = pos(e);
  if (picking) { pickWhite(x, y); pointers.delete(e.pointerId); return; }
  if (spotMode && activeTab() === 'local') { drag = spotPointerDown(x, y) ? { spot: true } : null; canvas.classList.toggle('grabbing', !!drag); return; }
  if (cropMode()) drag = { crop: true, x, y, cx: st().cropX || 0, cy: st().cropY || 0 };
  else if (activeTab() === 'local' && maskPointerDown(x, y)) drag = { mask: true };
  else if (shown.zoomed) drag = { pan: true, x, y, cx: view.cx, cy: view.cy };
  canvas.classList.toggle('grabbing', !!drag);
});
canvas.addEventListener('pointermove', (e) => {
  if (!pointers.has(e.pointerId)) { hoverCursor(e); return; }
  pointers.set(e.pointerId, pos(e));
  if (!drag) return;
  const [x, y] = pos(e);
  if (drag.pinch && pointers.size === 2) {
    const [a, b] = [...pointers.values()];
    zoomAt(drag.z0 * Math.hypot(a[0] - b[0], a[1] - b[1]) / drag.d0, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
  } else if (drag.crop) {
    const g = shown.g, k = shown.dpr / shown.scale / shown.fs;  // CSS px -> preview px in the oriented picture
    const sx = (g.Wo - g.cw) / 2, sy = (g.Ho - g.ch) / 2;
    set({
      cropX: sx > 0.5 ? Math.max(-1, Math.min(1, drag.cx - (x - drag.x) * k / sx)) : 0,
      cropY: sy > 0.5 ? Math.max(-1, Math.min(1, drag.cy - (y - drag.y) * k / sy)) : 0,
    }, false);
  } else if (drag.mask) maskPointerMove(x, y);
  else if (drag.spot) spotPointerMove(x, y);
  else if (drag.pan) {
    view.cx = drag.cx - (x - drag.x) * shown.dpr / (shown.FW * shown.scale);
    view.cy = drag.cy - (y - drag.y) * shown.dpr / (shown.FH * shown.scale);
    requestRender();
  }
});
const endPointer = (e) => {
  pointers.delete(e.pointerId);
  if (drag && pointers.size === 0) {
    if (drag.crop || drag.mask || drag.spot) commit();
    drag = null;
    canvas.classList.remove('grabbing');
  }
};
canvas.addEventListener('pointerup', endPointer);
canvas.addEventListener('pointercancel', endPointer);
canvas.addEventListener('dblclick', (e) => { const [x, y] = pos(e); zoomAt(shown?.zoomed ? 'fit' : 1, x, y); });
canvas.addEventListener('wheel', (e) => {
  if (!shown || cropMode()) return;
  e.preventDefault();
  const [x, y] = pos(e);
  zoomAt((shown.zoomed ? shown.scale : shown.fit) * Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.0015)), x, y);
}, { passive: false });
function hoverCursor(e) {
  if (!shown) return;
  const [x, y] = pos(e);
  canvas.style.cursor = picking || (spotMode && activeTab() === 'local') ? 'crosshair' : cropMode() ? 'move' : activeTab() === 'local' && maskHit(x, y) ? 'move' : shown.zoomed ? 'grab' : 'zoom-in';
}

// highlight recovery changes how the RAW is decoded: decode the preview again
async function redecode(item) {
  busy(cur.settings.recover ? 'Rebuilding blown highlights…' : 'Decoding…');
  try {
    const img = await decode(item.file, { maxLong: Math.min(2048, R.maxTex), recover: !!item.settings.recover });
    img.baseEV = item.img.baseEV;
    item.img = img; item.full = null;
    if (item === cur) { restoreCur(); queueFilmThumbs(); refreshStripThumb(item); }
  } catch (e) { toast(e.message); } finally { busy(null); }
}

function restoreCur() {
  R.setImage(cur.img);
  R.fullOf = null;
  if (cur.full) { R.setFull(cur.full); R.fullOf = cur.full; }
  requestRender();
}

// ------------------------------------------------------------------ local adjustments
// Filters live in corrected-image coordinates (see shaders: corrAt), so they stay put
// on the picture when you crop or rotate. a: graduated [x0, y0, x1, y1] (full effect at
// the first point, none past the second); radial [cx, cy, rx, ry].
let activeMask = -1;
const MASK_SLIDERS = [
  { key: 'exposure', label: 'Exposure', min: -3, max: 3, step: 0.05, fmt: (v) => `${v > 0 ? '+' : ''}${v.toFixed(2)} EV` },
  { key: 'contrast', label: 'Contrast', min: -1, max: 1, step: 0.01, fmt: pct },
  { key: 'temp', label: 'Temperature', min: -1, max: 1, step: 0.01, fmt: pct },
  { key: 'saturation', label: 'Saturation', min: -1, max: 1, step: 0.01, fmt: pct },
  { key: 'feather', label: 'Feather (soft edge)', min: 0.05, max: 1, step: 0.01, fmt: (v) => `${Math.round(v * 100)}%`, radial: true },
];
const maskEls = {};
for (const d of MASK_SLIDERS) {
  const el = document.createElement('div');
  el.className = 'slider';
  el.innerHTML = `<label for="m-${d.key}">${d.label}</label><output></output><input type="range" id="m-${d.key}" min="${d.min}" max="${d.max}" step="${d.step}">`;
  const input = el.querySelector('input');
  input.addEventListener('input', () => setMask({ [d.key]: parseFloat(input.value) }, false));
  input.addEventListener('change', () => commit());
  input.addEventListener('dblclick', () => setMask({ [d.key]: d.key === 'feather' ? 0.5 : 0 }));
  $('#maskSliders').append(el);
  maskEls[d.key] = { el, input, out: el.querySelector('output'), d };
}
function setMask(patch, record = true) {
  const masks = (st().masks || []).map((m, i) => (i === activeMask ? { ...m, ...patch } : m));
  set({ masks }, record);
}
const M = () => geometry(viewSt(), cur.img.width, cur.img.height).m;
const uvToC = (u, v) => apply(M(), u, v);
const cToUv = (x, y) => apply(invert(M()), x, y);
const cToScreen = (x, y) => fromUv(...cToUv(x, y));
const screenToC = (x, y) => uvToC(...toUv(x, y));
function addMask(type) {
  if ((st().masks || []).length >= 6) { toast('Up to 6 filters per photo.'); return; }
  const m = type === 'grad'
    ? { type, a: [...uvToC(0.5, 0.05), ...uvToC(0.5, 0.5)], exposure: -0.7, contrast: 0, temp: 0, saturation: 0, invert: false }
    : (() => { const c = uvToC(0.5, 0.5), e = uvToC(0.75, 0.5); const r = Math.hypot(e[0] - c[0], e[1] - c[1]);
      return { type, a: [...c, r, r], feather: 0.5, exposure: 0.5, contrast: 0, temp: 0, saturation: 0, invert: false }; })();
  activeMask = (st().masks || []).length;
  set({ masks: [...(st().masks || []), m] });
}
$('#addgrad').onclick = () => addMask('grad');
$('#addradial').onclick = () => addMask('radial');
$('#maskdel').onclick = () => { const masks = st().masks.filter((_, i) => i !== activeMask); activeMask = masks.length - 1; set({ masks }); };
$('#maskinv').onchange = (e) => setMask({ invert: e.target.checked });
function syncMasks() {
  const masks = st().masks || [];
  if (activeMask >= masks.length) activeMask = masks.length - 1;
  const list = $('#masklist');
  list.textContent = '';
  masks.forEach((m, i) => {
    const b = document.createElement('button');
    b.textContent = `${m.type === 'grad' ? 'Graduated' : 'Radial'} ${i + 1}`;
    b.className = i === activeMask ? 'on' : '';
    b.onclick = () => { activeMask = i; syncUi(); requestRender(); };
    list.append(b);
  });
  const m = masks[activeMask];
  $('#maskedit').hidden = !m;
  if (!m) return;
  for (const { el, input, out, d } of Object.values(maskEls)) {
    el.hidden = d.radial && m.type !== 'radial';
    const v = m[d.key] ?? (d.key === 'feather' ? 0.5 : 0);
    if (document.activeElement !== input) input.value = v;
    out.textContent = d.fmt(v);
  }
  $('#maskinv').checked = !!m.invert;
}
// on-picture handles for the active filter
function maskHandles() {
  const m = st().masks?.[activeMask];
  if (!m || !shown) return null;
  const [a0, a1, a2, a3] = m.a;
  if (m.type === 'grad') {
    const p0 = cToScreen(a0, a1), p1 = cToScreen(a2, a3);
    return { m, pts: { p0, p1, mid: [(p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2] } };
  }
  return { m, pts: { c: cToScreen(a0, a1), rx: cToScreen(a0 + a2, a1), ry: cToScreen(a0, a1 + a3) } };
}
function maskHit(x, y) {
  const h = maskHandles();
  if (!h) return null;
  let best = null, bd = 22;
  for (const [k, p] of Object.entries(h.pts)) { const d = Math.hypot(p[0] - x, p[1] - y); if (d < bd) { bd = d; best = k; } }
  if (!best && h.m.type === 'radial') {
    const [cx, cy] = screenToC(x, y), [a0, a1, a2, a3] = h.m.a;
    if (Math.hypot((cx - a0) / a2, (cy - a1) / a3) < 1) best = 'c';
  }
  return best;
}
let maskDrag = null;
function maskPointerDown(x, y) {
  const k = maskHit(x, y);
  if (!k) return false;
  maskDrag = { k, c0: screenToC(x, y), a: [...st().masks[activeMask].a] };
  return true;
}
function maskPointerMove(x, y) {
  if (!maskDrag) return;
  const [cx, cy] = screenToC(x, y), [dx, dy] = [cx - maskDrag.c0[0], cy - maskDrag.c0[1]];
  const a = [...maskDrag.a], { k } = maskDrag;
  if (k === 'p0') { a[0] += dx; a[1] += dy; }
  else if (k === 'p1') { a[2] += dx; a[3] += dy; }
  else if (k === 'mid' || k === 'c') { a[0] += dx; a[1] += dy; if (k === 'mid') { a[2] += dx; a[3] += dy; } }
  else if (k === 'rx') a[2] = Math.max(0.01, Math.abs(cx - a[0]));
  else if (k === 'ry') a[3] = Math.max(0.01, Math.abs(cy - a[1]));
  setMask({ a }, false);
}
function drawMaskOverlay() {
  const svg = $('#maskov');
  if (spotMode && activeTab() === 'local') { drawSpotOverlay(svg); return; }
  const h = activeTab() === 'local' ? maskHandles() : null;
  svg.toggleAttribute('hidden', !h);
  if (!h) return;
  const r = canvas.getBoundingClientRect();
  svg.setAttribute('viewBox', `0 0 ${r.width} ${r.height}`);
  const dot = ([x, y], big) => `<circle cx="${x}" cy="${y}" r="${big ? 7 : 5}"/>`;
  let out = '';
  if (h.m.type === 'grad') {
    const { p0, p1 } = h.pts;
    const dx = p1[0] - p0[0], dy = p1[1] - p0[1], L = Math.hypot(dx, dy) || 1;
    const nx = -dy / L * 3000, ny = dx / L * 3000;
    for (const p of [p0, p1]) out += `<line x1="${p[0] - nx}" y1="${p[1] - ny}" x2="${p[0] + nx}" y2="${p[1] + ny}"/>`;
    out += `<line class="axis" x1="${p0[0]}" y1="${p0[1]}" x2="${p1[0]}" y2="${p1[1]}"/>` + dot(p0) + dot(p1) + dot(h.pts.mid, true);
  } else {
    const [a0, a1, a2, a3] = h.m.a;
    const ring = (k) => Array.from({ length: 64 }, (_, i) => { const t = i / 64 * 2 * Math.PI; return cToScreen(a0 + a2 * k * Math.cos(t), a1 + a3 * k * Math.sin(t)).join(','); }).join(' ');
    out += `<polygon points="${ring(1)}"/><polygon class="axis" points="${ring(1 - (h.m.feather ?? 0.5))}"/>` + dot(h.pts.c, true) + dot(h.pts.rx) + dot(h.pts.ry);
  }
  svg.innerHTML = out;
}

// ------------------------------------------------------------------ histogram
let histTimer = 0;
function queueHistogram() {             // at most every 150 ms, and always after the last change
  if (histTimer) return;
  histTimer = setTimeout(() => { histTimer = 0; drawHistogram(); }, 150);
}
function drawHistogram() {
  if (!cur?.img) return;
  const hs = { ...st(), noBorder: true };
  const g = geometry(hs, cur.img.width, cur.img.height);
  const w = 240, h = Math.max(1, Math.round(w / g.aspect));
  const px = R.render(hs, cur.lens, { w, h, read: true, neutral });
  const bins = [new Uint32Array(128), new Uint32Array(128), new Uint32Array(128)];
  let lo = 0, hi = 0;
  for (let i = 0; i < px.length; i += 4) {
    for (let c = 0; c < 3; c++) bins[c][px[i + c] >> 1]++;
    const mx = Math.max(px[i], px[i + 1], px[i + 2]);
    if (mx >= 254) hi++; else if (mx <= 2) lo++;
  }
  const n = px.length / 4;
  const cv = $('#histo'), ctx = cv.getContext('2d');
  const W = cv.width, H = cv.height;
  ctx.clearRect(0, 0, W, H);
  let peak = 1;
  for (const b of bins) for (let i = 1; i < 127; i++) peak = Math.max(peak, b[i]);
  ctx.globalCompositeOperation = 'lighter';
  ['#e04a3a', '#4ac04a', '#4a7ae0'].forEach((col, c) => {
    ctx.fillStyle = col;
    ctx.beginPath(); ctx.moveTo(0, H);
    for (let i = 0; i < 128; i++) ctx.lineTo(i / 127 * W, H - Math.min(1, Math.sqrt(bins[c][i] / peak)) * (H - 2));
    ctx.lineTo(W, H); ctx.closePath(); ctx.globalAlpha = 0.75; ctx.fill();
  });
  ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1;
  $('#cliplo').classList.toggle('hot', lo / n > 0.002);
  $('#cliphi').classList.toggle('hot', hi / n > 0.002);
}

// film thumbnails: every film on the current photo, a few per frame
let thumbJobs = [];
let thumbTimer = 0;
function queueFilmThumbs() {
  clearTimeout(thumbTimer);
  thumbTimer = setTimeout(() => {
    if (!cur?.img || !$('#tab-film').classList.contains('on')) return;
    thumbJobs = [...filmTiles.keys()];
    requestRender();
  }, 350);
}
function runThumbJobs() {
  const t0 = performance.now();
  const g = geometry(st(), cur.img.width, cur.img.height);
  const tw = 150, th = Math.max(1, Math.round(tw / g.aspect));
  while (thumbJobs.length && performance.now() - t0 < 24) {
    const key = thumbJobs.shift();
    const tile = filmTiles.get(key);
    if (!tile || tile.btn.hidden) continue;
    const px = R.render({ ...st(), film: key || null, strength: key ? st().strength : 1 }, cur.lens, { w: tw, h: th, read: true });
    tile.canvas.width = tw; tile.canvas.height = th;
    tile.canvas.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(px.buffer), tw, th), 0, 0);
  }
}

async function refreshStripThumb(item) {
  if (item !== cur || !cur.img) return;
  const g = geometry(item.settings, item.img.width, item.img.height);
  const th = 120, tw = Math.max(1, Math.round(th * g.aspect));
  const px = R.render(item.settings, item.lens, { w: tw, h: th, read: true });
  const c = item.el.querySelector('canvas');
  item.thumbDone = true;
  c.width = tw; c.height = th;
  c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(px.buffer), tw, th), 0, 0);
  requestRender();
}

// ------------------------------------------------------------------ library
let nextId = 1;
const busy = (text) => { $('#busy').hidden = !text; $('#busytext').textContent = text || ''; };
const toast = (text, ms = 3500) => { const t = $('#toast'); t.textContent = text; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => (t.hidden = true), ms); };

async function openFiles(list) {
  const xmps = [...list].filter((f) => /\.xmp$/i.test(f.name));
  const files = [...list].filter((f) => !/\.xmp$/i.test(f.name) && (isRaw(f) || isTiff(f) || f.type.startsWith('image/')));
  if (!files.length && !xmps.length) { toast('Those files are not photos Filmlab can open.'); return; }
  if (!files.length) { await readSidecars(xmps); return; }
  const fresh = [];
  for (const file of files) {
    const key = fileKey(file);
    if (items.some((i) => i.key === key)) continue;
    const item = { id: nextId++, file, key, settings: { ...DEFAULTS }, history: [], future: [], selected: false };
    const saved = await loadEdit(key);
    if (saved) item.settings = { ...DEFAULTS, ...saved };
    item.rate = await loadRating(key);
    item.history.push({ ...item.settings });
    addThumb(item);
    items.push(item);
    fresh.push(item);
    for (const n of (await loadEdit('copies|' + key)) || []) fresh.push(await addCopy(item, n));
  }
  $('#library').hidden = false;
  $('#empty').hidden = true;
  updateSelection();
  if (xmps.length) await readSidecars(xmps);
  if (fresh.length) await select(fresh[0]);
  // strip thumbnails, one at a time so phones are not swamped
  for (const item of fresh) {
    if (item.thumbDone) continue;
    const c = await thumbnail(item.file).catch(() => null);
    if (c && !item.thumbDone) { const t = item.el.querySelector('canvas'); t.width = c.width; t.height = c.height; t.getContext('2d').drawImage(c, 0, 0); }
  }
}

function addThumb(item) {
  const el = document.createElement('div');
  el.className = 'thumb';
  el.innerHTML = `<canvas width="114" height="76"></canvas><input type="checkbox" title="Select"><span class="edited" hidden></span><span class="stars"></span><span class="name"></span>`;
  el.querySelector('.name').textContent = item.copyNo ? `${item.file.name} (${item.copyNo})` : item.file.name;
  el.querySelector('.edited').hidden = !isEdited(item.settings);
  const box = el.querySelector('input');
  box.onclick = (e) => { e.stopPropagation(); item.selected = box.checked; updateSelection(); };
  el.onclick = () => select(item);
  item.el = el;
  $('#strip').append(el);
  showRating(item);
}

// ------------------------------------------------------------------ ratings and filter
function showRating(item) {
  const r = item.rate || { rating: 0, rejected: false };
  item.el.querySelector('.stars').textContent = r.rejected ? '✕' : '★'.repeat(r.rating);
  item.el.classList.toggle('rejected', r.rejected);
  if (item === cur) {
    $('#rating').querySelectorAll('button[data-r]').forEach((b) => b.classList.toggle('on', +b.dataset.r <= r.rating && !r.rejected));
    $('#reject').classList.toggle('on', r.rejected);
  }
  applyFilter();
}
function rate(item, patch) {
  if (!item) return;
  item.rate = { ...(item.rate || { rating: 0, rejected: false }), ...patch };
  saveRating(item.key, item.rate);
  showRating(item);
}
for (let r = 1; r <= 5; r++) {
  const b = document.createElement('button');
  b.dataset.r = r; b.textContent = '★'; b.title = `${r} star${r > 1 ? 's' : ''} (${r})`;
  b.onclick = () => rate(cur, { rating: cur?.rate?.rating === r ? 0 : r, rejected: false });
  $('#rating').insertBefore(b, $('#reject'));
}
$('#reject').onclick = () => rate(cur, { rejected: !cur?.rate?.rejected });
const passes = (i) => {
  const f = $('#libfilter').value, r = i.rate || { rating: 0, rejected: false };
  if (f === 'all') return true;
  if (f === 'rejected') return r.rejected;
  if (f === 'unrejected') return !r.rejected;
  return !r.rejected && r.rating >= +f;
};
function applyFilter() {
  for (const i of items) {
    const ok = passes(i);
    i.el.hidden = !ok;
    if (!ok && i.selected) { i.selected = false; i.el.querySelector('input').checked = false; }
  }
  updateSelection();
}
$('#libfilter').onchange = applyFilter;
onKey = (e) => {
  if (!cur) return;
  if (/^[0-5]$/.test(e.key)) rate(cur, { rating: +e.key, rejected: false });
  else if (e.key === 'x' || e.key === 'X') rate(cur, { rejected: !cur.rate?.rejected });
  else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
    const vis = items.filter((i) => !i.el.hidden), k = vis.indexOf(cur) + (e.key === 'ArrowRight' ? 1 : -1);
    if (vis[k]) { e.preventDefault(); select(vis[k]); }
  }
};

function updateSelection() {
  const n = items.filter((i) => i.selected).length, shownN = items.filter((i) => !i.el.hidden).length;
  $('#selcount').textContent = `${shownN < items.length ? `${shownN} of ` : ''}${items.length} photo${items.length === 1 ? '' : 's'}${n ? `, ${n} selected` : ''}`;
  $('#selall').checked = n > 0 && n === shownN;
  for (const b of ['#autosel', '#pastesel', '#exportsel', '#removesel']) $(b).disabled = !n || (b === '#pastesel' && !clip);
}

const cache = [];          // previews kept in memory (most recent last)
async function ensurePreview(item) {
  if (item.img) return item.img;
  const twin = items.find((i) => i !== item && i.file === item.file && i.img && !!i.img.recover === !!item.settings.recover);
  if (twin) { item.img = twin.img; item.lens = twin.lens; return item.img; }
  item.img = await decode(item.file, { maxLong: Math.min(2048, R.maxTex), recover: !!item.settings.recover });
  item.lens = item.img.raw ? await lensProfile(item.img.meta).catch(() => NO_LENS) : NO_LENS;
  cache.push(item);
  while (cache.length > 4) { const old = cache.shift(); if (old !== cur) old.img = null; }
  return item.img;
}

let selecting = 0;
async function select(item) {
  const token = ++selecting;
  busy(`Opening ${item.file.name}…`);
  try {
    await ensurePreview(item);
  } catch (e) {
    busy(null);
    toast(`Could not open ${item.file.name}: ${e.message}`, 6000);
    return;
  }
  if (token !== selecting) return;
  busy(null);
  if (cur && cur !== item) cur.full = null;
  cur = item;
  R.setImage(item.img);
  R.fullOf = null;
  view.zoom = 'fit';
  items.forEach((i) => i.el.classList.toggle('current', i === item));
  item.el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  $('#panel').classList.remove('disabled');
  for (const b of ['#before', '#export']) $(b).disabled = false;
  showInfo();
  showRating(item);
  if (item.img.fallback && !item.warned) { item.warned = true; toast(item.img.fallback, 9000); }
  syncUi();
  updateUndo();
  requestRender();
  queueFilmThumbs();
  refreshStripThumb(item);
}

function showInfo() {
  const m = cur.img.meta || {};
  const parts = [];
  if (m.model) { const brand = (m.make || '').split(/[\s,]/)[0]; parts.push(m.model.toLowerCase().startsWith(brand.toLowerCase()) ? m.model : `${brand} ${m.model}`); }
  if (m.lens) parts.push(m.lens);
  if (m.focal) parts.push(`${Math.round(m.focal)} mm`);
  if (m.aperture) parts.push(`f/${+m.aperture.toFixed(1)}`);
  if (m.shutter) parts.push(m.shutter >= 1 ? `${m.shutter} s` : `1/${Math.round(1 / m.shutter)} s`);
  if (m.iso) parts.push(`ISO ${m.iso}`);
  $('#info').textContent = parts.join(' · ') || cur.file.name;
  const L = cur.lens;
  $('#lensinfo').textContent = !cur.img.raw
    ? 'JPEGs carry the camera\'s own corrections already. Use the sliders below if needed.'
    : L?.name ? `Profile: ${L.name}${L.camera ? ` on ${L.camera}` : ''} — corrects ${Object.entries(L.has).filter(([, v]) => v).map(([k]) => k === 'ca' ? 'color fringing' : k).join(', ')}.`
    : m.lens ? `No Lensfun profile found for "${m.lens}". Use the sliders below.` : 'This file does not name its lens. Use the sliders below.';
}

// ------------------------------------------------------------------ actions
$('#open').addEventListener('change', (e) => { openFiles(e.target.files); e.target.value = ''; });
$('#open2').addEventListener('change', (e) => { openFiles(e.target.files); e.target.value = ''; });
$('#open').accept = $('#open2').accept = ACCEPT;

// Auto is a switch. On: remember what it replaces. Off: put that back, except
// where you have moved a slider since (your change stays).
function autoOn(s, img) {
  const applied = autoAdjust(img);
  const before = Object.fromEntries(Object.keys(applied).map((k) => [k, s[k] ?? DEFAULTS[k]]));
  return { ...applied, auto: { before, applied } };
}
function autoOff(s) {
  const patch = { auto: null };
  if (!s.auto) return patch;
  for (const [k, v] of Object.entries(s.auto.before)) if (s[k] === s.auto.applied[k]) patch[k] = v;
  return patch;
}
$('#auto').onclick = () => {
  if (!cur?.img) return;
  const s = st();
  set(s.auto ? autoOff(s) : autoOn(s, cur.img));
  toast(s.auto ? 'Auto off.' : 'Auto on: exposure, highlights, shadows, contrast, whites, blacks and lens. Click again to undo.');
};
$('#autowb').onclick = () => { if (cur) set(autoWhiteBalance(cur.img)); };
$('#lensAuto').onchange = (e) => set({ lensAuto: e.target.checked });
$('#recover').onchange = (e) => set({ recover: e.target.checked });
$('#rotl').onclick = () => set({ rotate: ((st().rotate || 0) + 3) % 4, cropX: 0, cropY: 0 });
$('#rotr').onclick = () => set({ rotate: ((st().rotate || 0) + 1) % 4, cropX: 0, cropY: 0 });
$('#flip').onclick = () => set({ flip: !st().flip });
$('#reset').onclick = () => set({ ...DEFAULTS });
$('#undo').onclick = undo;
$('#redo').onclick = redo;

const pasteable = (s) => Object.fromEntries(Object.entries(s).filter(([k]) => !GEOMETRY_KEYS.includes(k) && k !== 'auto'));
$('#copy').onclick = () => { if (!cur) return; clip = pasteable(st()); syncUi(); updateSelection(); toast('Edits copied (not crop or rotation). Paste onto other photos.'); };
$('#paste').onclick = () => { if (clip) set(clip); };
$('#pastesel').onclick = () => {
  if (!clip) return;
  for (const i of items.filter((x) => x.selected)) {
    i.settings = { ...i.settings, ...clip };
    i.history.push({ ...i.settings }); i.future = [];
    if (i === cur) { syncUi(); requestRender(); queueFilmThumbs(); }
    persist(i);
    i.el.querySelector('.edited').hidden = !isEdited(i.settings);
  }
  toast('Pasted onto the selected photos.');
};
$('#selall').onchange = (e) => { items.filter((i) => !i.el.hidden).forEach((i) => { i.selected = e.target.checked; i.el.querySelector('input').checked = i.selected; }); updateSelection(); };
$('#autosel').onclick = async () => {
  const list = items.filter((i) => i.selected);
  for (const [n, i] of list.entries()) {
    busy(`Auto ${n + 1} of ${list.length}…`);
    try {
      await ensurePreview(i);
      if (!i.settings.auto) i.settings = { ...i.settings, ...autoOn(i.settings, i.img) };
      i.history.push({ ...i.settings }); i.future = [];
      persist(i);
    } catch (e) { toast(`${i.file.name}: ${e.message}`); }
  }
  busy(null);
  if (cur) { restoreCur(); syncUi(); queueFilmThumbs(); }
};
$('#removesel').onclick = () => {
  for (const i of items.filter((x) => x.selected)) {
    if (i.copyNo) forgetCopy(i);
    i.el.remove(); items.splice(items.indexOf(i), 1);
    if (i === cur) cur = null;
  }
  updateSelection();
  if (!cur && items.length) select(items[0]);
  if (!items.length) { $('#library').hidden = true; $('#empty').hidden = false; $('#panel').classList.add('disabled'); canvas.width = canvas.height = 1; $('#info').textContent = ''; }
};

// your own LUTs
$('#addlut').addEventListener('change', async (e) => {
  const files = [...e.target.files];
  e.target.value = '';
  let last = null;
  for (const f of files) {
    try {
      busy(`Reading ${f.name}…`);
      const { name, table } = await readLutFile(f);
      last = { key: 'custom-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), name, table };
      await saveLut(last);
    } catch (err) { toast(`${f.name}: ${err.message}`, 6000); }
  }
  busy(null);
  if (!last) return;
  buildFilms(R.setCustomFilms(await loadLuts()));
  filmKind = 'mine';
  $('#filmkinds').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x.dataset.kind === 'mine'));
  showKinds();
  if (cur) set({ film: last.key });
  toast(`Added ${files.length === 1 ? last.name : files.length + ' looks'}. Kept in this browser only.`);
});
$('#removelut').onclick = async () => {
  const key = cur?.settings.film;
  if (!key?.startsWith('custom-')) return;
  await deleteLut(key);
  set({ film: null });
  buildFilms(R.setCustomFilms(await loadLuts()));
};

// before / after
const before = $('#before');
const hold = (on) => { neutral = on; before.classList.toggle('on', on); requestRender(); };
before.addEventListener('pointerdown', () => hold(true));
for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) before.addEventListener(ev, () => neutral && hold(false));

document.addEventListener('keydown', (e) => {
  if (e.target.matches('input[type=text], select')) return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); }
  else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); }
  else if (e.key === '\\' && !e.repeat) hold(true);
  else if (e.ctrlKey || e.metaKey || e.altKey || e.target.matches('input')) return;
  else if (e.key === 'j' || e.key === 'J') $('#clipwarn').click();
  else if (e.key === 'z' || e.key === 'Z') zoomAt(shown?.zoomed ? 'fit' : 1);
  else if (e.key === 'c' || e.key === 'C') $('#compare').click();
  else if (e.key === '?') $('#helpdlg').showModal();
  else onKey?.(e);
});
document.addEventListener('keyup', (e) => { if (e.key === '\\') hold(false); });

// help
const openHelp = (e) => { e?.preventDefault(); $('#helpdlg').showModal(); };
$('#help').addEventListener('click', openHelp);
$('#help2').addEventListener('click', openHelp);
$('#helpdlg').addEventListener('click', (e) => { if (e.target === e.currentTarget) e.currentTarget.close(); });

// drag and drop
let dragDepth = 0;
document.addEventListener('dragenter', (e) => { e.preventDefault(); dragDepth++; document.body.classList.add('dragging'); });
document.addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; document.body.classList.remove('dragging'); } });
document.addEventListener('dragover', (e) => e.preventDefault());
document.addEventListener('drop', (e) => { e.preventDefault(); dragDepth = 0; document.body.classList.remove('dragging'); openFiles(e.dataTransfer.files); });

// export
const dlg = $('#exportdlg');
let exportList = [];
$('#exq').oninput = () => ($('#exqout').textContent = $('#exq').value);
// phones and tablets: default to a size that fits in their memory
if (matchMedia('(pointer: coarse)').matches) $('#exsize').value = '4096';
// export settings are remembered
$('#exxmp').checked = !!keep('exxmp', false);
$('#exxmp').onchange = () => store('exxmp', $('#exxmp').checked);
for (const [id, k] of [['#exsize', 'exsize'], ['#excustom', 'excustom'], ['#exformat', 'exformat'], ['#exsharp', 'exsharp'], ['#exname', 'exname'], ['#exq', 'exq']]) {
  const v = keep(k, null);
  if (v != null) $(id).value = v;
  $(id).addEventListener('change', () => { store(k, $(id).value); exportUi(); });
  $(id).addEventListener('input', exportUi);
}
if (!$('#exname').value) $('#exname').value = DEFAULT_PATTERN;
$('#exqout').textContent = $('#exq').value;
function exportUi() {
  $('#excustomrow').hidden = $('#exsize').value !== 'custom';
  $('#exqrow').hidden = $('#exformat').value !== 'jpeg';
  const it = exportList[0];
  if (it) {
    const base = it.file.name.replace(/\.[^.]+$/, ''), film = it.settings.film ? R.filmByKey?.[it.settings.film]?.name || '' : 'no-film';
    const eg = ($('#exname').value || DEFAULT_PATTERN).replace(/\{name\}/g, base).replace(/\{film\}/g, film).replace(/\{date\}/g, new Date().toISOString().slice(0, 10)).replace(/\{n\}/g, '001').replace(/\{copy\}/g, it.copyNo ? `copy${it.copyNo}` : '');
    $('#exnameeg').textContent = `e.g. ${eg}.${$('#exformat').value === 'jpeg' ? 'jpg' : 'tif'}`;
  }
}
// phones: send the photos to the share sheet (Photos, Messages, apps) instead of downloading
const probe = new File([new Uint8Array(1)], 'x.jpg', { type: 'image/jpeg' });
const canShare = !!navigator.canShare?.({ files: [probe] });
if (canShare) {
  $('#exdestrow').hidden = false;
  $('#exdest').value = keep('exdest', matchMedia('(pointer: coarse)').matches ? 'share' : 'download');
  $('#exdest').onchange = () => store('exdest', $('#exdest').value);
}
let shareFiles = null;
async function shareNow() {
  try { await navigator.share({ files: shareFiles }); dlg.close(); }
  catch (err) { if (err.name !== 'AbortError') { $('#exnote').textContent = 'Could not share (' + err.message + '). Downloading instead.'; for (const f of shareFiles) download(f, f.name); } }
}
function openExport(list) {
  exportList = list;
  $('#exportn').textContent = list.length > 1 ? `${list.length} photos` : list[0].file.name;
  $('#exnote').textContent = list.length > 1 ? 'They are saved together in one .zip file.' : '';
  $('#exprog').hidden = true;
  $('#exgo').disabled = false;
  $('#exgo').textContent = 'Export';
  shareFiles = null;
  exportUi();
  dlg.showModal();
}
$('#export').onclick = () => cur && openExport([cur]);
$('#exportsel').onclick = () => openExport(items.filter((i) => i.selected));
$('#exgo').onclick = async (e) => {
  e.preventDefault();
  if (shareFiles) { shareNow(); return; }
  const share = canShare && $('#exdest').value === 'share';
  $('#exgo').disabled = true;
  const prog = $('#exprog'); prog.hidden = false; prog.value = 0;
  try {
    const files = await exportItems(R, exportList, {
      maxLong: ($('#exsize').value === 'custom' ? parseInt($('#excustom').value, 10) : parseInt($('#exsize').value, 10)) || Infinity,
      quality: parseInt($('#exq').value, 10) / 100,
      format: $('#exformat').value,
      sharpen: parseInt($('#exsharp').value, 10) || 0,
      pattern: $('#exname').value.trim() || DEFAULT_PATTERN,
      sidecar: $('#exxmp').checked && !share ? (item) => ({ name: item.copyNo ? xmpName(item.file).replace(/\.xmp$/, `_copy${item.copyNo}.xmp`) : xmpName(item.file), text: toXmp(item.settings) }) : null,
      progress: (f, text) => { prog.value = f; $('#exnote').textContent = text; },
      ensurePreview,
      share,
    });
    if (files) {
      // the browser only opens the share sheet straight after a tap, so ask for one
      shareFiles = files;
      $('#exnote').textContent = files.length > 1 ? `${files.length} photos ready.` : 'Ready.';
      $('#exgo').textContent = files.length > 1 ? `Share ${files.length} photos` : 'Share';
      $('#exgo').disabled = false;
      return;
    }
    dlg.close();
    toast('Exported. Your originals are untouched.');
  } catch (err) {
    $('#exnote').textContent = 'Export failed: ' + err.message;
    $('#exgo').disabled = false;
  } finally {
    if (cur?.img) restoreCur();
  }
};

// ------------------------------------------------------------------ XMP sidecars (Lightroom, darktable, Filmlab)
// IMG_1234.xmp (Lightroom, Filmlab) or IMG_1234.CR2.xmp (darktable), opened with the photo or dropped on it
async function readSidecars(xmps) {
  const said = [];
  for (const x of xmps) {
    const n = x.name.toLowerCase();
    const item = items.find((i) => !i.copyNo && (xmpName(i.file).toLowerCase() === n || (i.file.name + '.xmp').toLowerCase() === n))
      || (xmps.length === 1 && cur ? cur : null);
    if (!item) { said.push(`${x.name}: open its photo too`); continue; }
    try {
      await ensurePreview(item);
      const r = fromXmp(await x.text(), item.img);
      if (!r) { said.push(`${x.name}: not settings Filmlab can read`); continue; }
      item.settings = { ...item.settings, ...r.patch };
      item.history.push({ ...item.settings }); item.future = [];
      persist(item);
      if (item === cur) after();
      said.push(`${item.file.name}: settings from ${r.source}${r.notes?.length ? ' (' + r.notes.join('; ') + ')' : ''}`);
    } catch (e) { said.push(`${x.name}: ${e.message}`); }
  }
  if (said.length) toast(said.join('\n'), 9000);
}

// ------------------------------------------------------------------ virtual copies
// Another library entry for the same file, with its own edits (key: file key + #n).
// Which copies a file has is remembered under 'copies|' + file key.
async function addCopy(base, n) {
  const key = `${base.key}#${n}`;
  const item = { id: nextId++, file: base.file, key, baseKey: base.key, copyNo: n, settings: { ...DEFAULTS }, history: [], future: [], selected: false };
  const saved = await loadEdit(key);
  if (saved) item.settings = { ...DEFAULTS, ...saved };
  item.rate = await loadRating(key);
  item.history.push({ ...item.settings });
  addThumb(item);
  // keep copies next to their original in the strip
  const sibs = items.filter((i) => (i.baseKey || i.key) === base.key);
  const last = sibs[sibs.length - 1];
  last.el.after(item.el);
  items.splice(items.indexOf(last) + 1, 0, item);
  return item;
}
$('#vcopy').onclick = async () => {
  if (!cur) return;
  const base = cur.copyNo ? items.find((i) => i.key === cur.baseKey) || cur : cur;
  const baseKey = cur.baseKey || cur.key;
  const list = (await loadEdit('copies|' + baseKey)) || [];
  const n = Math.max(1, ...list, ...items.filter((i) => i.baseKey === baseKey).map((i) => i.copyNo)) + 1;
  await saveEdit('copies|' + baseKey, [...list, n]);
  await saveEdit(`${baseKey}#${n}`, { ...cur.settings, auto: null });
  const item = await addCopy(base.key === baseKey ? base : { key: baseKey, file: cur.file }, n);
  if (!item.el.isConnected) $('#strip').append(item.el);
  item.img = cur.img; item.lens = cur.lens;
  updateSelection();
  await select(item);
  toast(`Virtual copy ${n}: edit it without changing the original. It is remembered like any photo.`);
};
async function forgetCopy(item) {
  const list = (await loadEdit('copies|' + item.baseKey)) || [];
  await saveEdit('copies|' + item.baseKey, list.filter((n) => n !== item.copyNo));
}

// ------------------------------------------------------------------ viewer: crop without border, compare
// while cropping, the border is left off so the whole picture shows round the frame
const viewSt = () => (cropMode() && st().border ? { ...st(), noBorder: true } : st());

let compare = false, splitAt = 0.5;
const splitEl = $('#splitline');
$('#compare').onclick = () => {
  compare = !compare;
  $('#compare').classList.toggle('on', compare);
  requestRender();
};
function placeSplit() {
  const on = compare && !cropMode() && !!shown;
  splitEl.hidden = !on;
  if (on) splitEl.style.left = `${splitAt * shown.W / shown.dpr}px`;
}
splitEl.addEventListener('pointerdown', (e) => {
  splitEl.setPointerCapture(e.pointerId);
  const move = (ev) => {
    const r = canvas.getBoundingClientRect();
    splitAt = Math.min(0.98, Math.max(0.02, (ev.clientX - r.left) / r.width));
    requestRender();
  };
  const up = () => { splitEl.removeEventListener('pointermove', move); splitEl.removeEventListener('pointerup', up); splitEl.removeEventListener('pointercancel', up); };
  splitEl.addEventListener('pointermove', move);
  splitEl.addEventListener('pointerup', up);
  splitEl.addEventListener('pointercancel', up);
  e.preventDefault();
});

// ------------------------------------------------------------------ spot removal
// Spots live in corrected-image coordinates, like the filters. Each one covers a
// circle (x, y, r) with the same circle moved to (sx, sy), brightness matched.
let spotMode = false, activeSpot = -1, spotDrag = null;
const SPOT_R = 0.02;
$('#spotmode').onclick = () => {
  spotMode = !spotMode;
  $('#spotmode').classList.toggle('on', spotMode);
  $('#spotmode').textContent = spotMode ? 'Done with spots' : 'Remove spots';
  if (spotMode) { activeMask = -1; syncMasks(); toast('Tap each spot to remove it.'); }
  syncSpots(); drawMaskOverlay(); requestRender();
};
const spotEl = (() => {
  const el = document.createElement('div');
  el.className = 'slider';
  el.innerHTML = `<label for="sp-r">Spot size</label><output></output><input type="range" id="sp-r" min="0.004" max="0.12" step="0.001">`;
  const input = el.querySelector('input');
  input.addEventListener('input', () => setSpot({ r: parseFloat(input.value) }, false));
  input.addEventListener('change', () => commit());
  $('#spotSliders').append(el);
  return { el, input, out: el.querySelector('output') };
})();
function setSpot(patch, record = true) {
  const spots = (st().spots || []).map((q, i) => (i === activeSpot ? { ...q, ...patch } : q));
  set({ spots }, record);
}
function syncSpots() {
  const spots = st()?.spots || [];
  if (activeSpot >= spots.length) activeSpot = spots.length - 1;
  $('#spotedit').hidden = !spotMode;
  $('#spotdel').disabled = activeSpot < 0;
  $('#spotclear').disabled = !spots.length;
  spotEl.el.hidden = activeSpot < 0;
  if (activeSpot >= 0) {
    const r = spots[activeSpot].r;
    if (document.activeElement !== spotEl.input) spotEl.input.value = r;
    spotEl.out.textContent = `${Math.round(r * 1000) / 10}%`;
  }
}
$('#spotdel').onclick = () => { if (activeSpot < 0) return; const spots = st().spots.filter((_, i) => i !== activeSpot); activeSpot = spots.length - 1; set({ spots }); };
$('#spotclear').onclick = () => { activeSpot = -1; set({ spots: [] }); };

// a patch to copy from: of 12 places round the spot, the one whose surroundings look most alike
function findSource(x, y, r) {
  const img = cur.img, g = geometry(st(), img.width, img.height), h2f = halfTable();
  const at = (cx, cy) => {
    const u = cx / (2 * g.srcHalf[0]) + 0.5, v = cy / (2 * g.srcHalf[1]) + 0.5;
    if (u < 0 || u > 1 || v < 0 || v > 1) return null;
    const p = (Math.round(v * (img.height - 1)) * img.width + Math.round(u * (img.width - 1))) * 4;
    return [h2f[img.half[p]], h2f[img.half[p + 1]], h2f[img.half[p + 2]]];
  };
  const ringAt = (cx, cy, k) => Array.from({ length: 16 }, (_, i) => at(cx + k * r * Math.cos(i * Math.PI / 8), cy + k * r * Math.sin(i * Math.PI / 8)));
  const ref = ringAt(x, y, 1.3);
  let best = null, bs = Infinity;
  for (let i = 0; i < 12; i++) {
    const a = i * Math.PI / 6, d = 2.4 * r, cx = x + d * Math.cos(a), cy = y + d * Math.sin(a);
    const ringC = [...ringAt(cx, cy, 1.3), ...ringAt(cx, cy, 0.5), at(cx, cy)];
    if (ringC.some((q) => !q) || ref.some((q) => !q)) continue;
    let sc = 0;
    for (let k = 0; k < 16; k++) for (let c = 0; c < 3; c++) sc += Math.abs(Math.log2((ringC[k][c] + 1e-3) / (ref[k][c] + 1e-3)));
    // a flat patch is the safest thing to copy
    const inner = ringC.slice(16);
    const mean = inner.reduce((s2, q) => s2 + q[1], 0) / inner.length;
    sc += 8 * inner.reduce((s2, q) => s2 + Math.abs(Math.log2((q[1] + 1e-3) / (mean + 1e-3))), 0) / inner.length;
    if (sc < bs) { bs = sc; best = [cx, cy]; }
  }
  return best || [x + 2.4 * r, y];
}
function spotHit(x, y) {
  const spots = st().spots || [];
  for (let i = spots.length - 1; i >= 0; i--) {
    const q = spots[i];
    for (const [k, cx, cy] of [['t', q.x, q.y], ['s', q.sx, q.sy]]) {
      const c = cToScreen(cx, cy), e = cToScreen(cx + q.r, cy);
      if (Math.hypot(c[0] - x, c[1] - y) <= Math.max(14, Math.hypot(e[0] - c[0], e[1] - c[1]))) return { i, k };
    }
  }
  return null;
}
function spotPointerDown(x, y) {
  const hit = spotHit(x, y);
  const [cx, cy] = screenToC(x, y);
  if (hit) {
    activeSpot = hit.i;
    spotDrag = { k: hit.k, c0: [cx, cy], q: { ...st().spots[hit.i] } };
    syncSpots(); drawMaskOverlay();
    return true;
  }
  const spots = st().spots || [];
  if (spots.length >= 16) { toast('Up to 16 spots per photo.'); return false; }
  const r = spots[activeSpot]?.r ?? SPOT_R;
  const [sx, sy] = findSource(cx, cy, r);
  activeSpot = spots.length;
  set({ spots: [...spots, { x: cx, y: cy, r, sx, sy }] });
  return false;
}
function spotPointerMove(x, y) {
  if (!spotDrag) return;
  const [cx, cy] = screenToC(x, y), dx = cx - spotDrag.c0[0], dy = cy - spotDrag.c0[1], q = spotDrag.q;
  setSpot(spotDrag.k === 't' ? { x: q.x + dx, y: q.y + dy, sx: q.sx + dx, sy: q.sy + dy } : { sx: q.sx + dx, sy: q.sy + dy }, false);
}
function drawSpotOverlay(svg) {
  const spots = st().spots || [];
  svg.toggleAttribute('hidden', false);
  const r = canvas.getBoundingClientRect();
  svg.setAttribute('viewBox', `0 0 ${r.width} ${r.height}`);
  let out = '';
  spots.forEach((q, i) => {
    const c = cToScreen(q.x, q.y), s2 = cToScreen(q.sx, q.sy), e = cToScreen(q.x + q.r, q.y);
    const rr = Math.max(4, Math.hypot(e[0] - c[0], e[1] - c[1]));
    const on = i === activeSpot ? ' class="on"' : '';
    out += `<line class="axis" x1="${c[0]}" y1="${c[1]}" x2="${s2[0]}" y2="${s2[1]}"/>`;
    out += `<circle class="ring${i === activeSpot ? ' on' : ''}" cx="${c[0]}" cy="${c[1]}" r="${rr}"/>`;
    out += `<circle class="ring src${i === activeSpot ? ' on' : ''}" cx="${s2[0]}" cy="${s2[1]}" r="${rr}"/>`;
  });
  svg.innerHTML = out;
}

// ------------------------------------------------------------------ split toning
const TONE_SLIDERS = [
  { label: 'Shadows hue', min: 0, max: 360, step: 1, fmt: (v) => `${Math.round(v)}°`, hue: true },
  { label: 'Shadows amount', min: 0, max: 1, step: 0.01, fmt: (v) => `${Math.round(v * 100)}` },
  { label: 'Highlights hue', min: 0, max: 360, step: 1, fmt: (v) => `${Math.round(v)}°`, hue: true },
  { label: 'Highlights amount', min: 0, max: 1, step: 0.01, fmt: (v) => `${Math.round(v * 100)}` },
  { label: 'Balance (shadows – highlights)', min: -1, max: 1, step: 0.01, fmt: pct },
];
const TONE0 = [220, 0, 40, 0, 0];
const toneEls = TONE_SLIDERS.map((d, j) => {
  const el = document.createElement('div');
  el.className = 'slider' + (d.hue ? ' hue' : '');
  el.innerHTML = `<label for="t-${j}">${d.label}</label><output></output><input type="range" id="t-${j}" min="${d.min}" max="${d.max}" step="${d.step}">`;
  const input = el.querySelector('input');
  input.addEventListener('input', () => setTone(j, parseFloat(input.value), false));
  input.addEventListener('change', () => commit());
  input.addEventListener('dblclick', () => setTone(j, TONE0[j]));
  $('#toneSliders').append(el);
  return { el, input, out: el.querySelector('output'), d };
});
function setTone(j, v, record = true) {
  const t = [...(st().tone || TONE0)]; t[j] = v;
  set({ tone: t[1] || t[3] || t[4] ? t : (t[0] === TONE0[0] && t[2] === TONE0[2] ? null : t) }, record);
}
function syncTone() {
  const t = st()?.tone || TONE0;
  toneEls.forEach(({ el, input, out, d }, j) => {
    if (document.activeElement !== input || input.value != t[j]) input.value = t[j];
    out.textContent = d.fmt(t[j]);
    el.classList.toggle('changed', t[j] !== TONE0[j]);
  });
}
$('#tonereset').onclick = () => set({ tone: null });

// ------------------------------------------------------------------ white balance picker
let picking = false;
$('#pickwb').onclick = () => {
  if (!cur) return;
  picking = !picking;
  $('#pickwb').classList.toggle('on', picking);
  canvas.style.cursor = picking ? 'crosshair' : '';
  if (picking) toast('Tap something in the photo that should be white or grey.');
};
function pickWhite(x, y) {
  picking = false;
  $('#pickwb').classList.remove('on');
  canvas.style.cursor = '';
  const img = cur.img, g = geometry(st(), img.width, img.height);
  const [cx, cy] = uvToC(...toUv(x, y));
  const u = cx / (2 * g.srcHalf[0]) + 0.5, v = cy / (2 * g.srcHalf[1]) + 0.5;
  if (u < 0 || u > 1 || v < 0 || v > 1) return;
  // average a small patch of the photo as decoded (before white balance)
  const h2f = halfTable(), px = Math.round(u * (img.width - 1)), py = Math.round(v * (img.height - 1));
  const r = Math.max(2, Math.round(Math.min(img.width, img.height) / 300));
  let R0 = 0, G0 = 0, B0 = 0, n = 0, hot = 0;
  for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) {
    const X = Math.min(img.width - 1, Math.max(0, px + i)), Y = Math.min(img.height - 1, Math.max(0, py + j));
    const p = (Y * img.width + X) * 4, a = h2f[img.half[p]], b = h2f[img.half[p + 1]], c = h2f[img.half[p + 2]];
    if (Math.max(a, b, c) >= 0.98) { hot++; continue; }
    R0 += a; G0 += b; B0 += c; n++;
  }
  if (n < 3 || hot > n) { toast('That spot is blown out. Pick something light, but not pure white.'); return; }
  if (Math.min(R0, G0, B0) / n < 1e-4) { toast('That spot is too dark. Pick something light grey or white.'); return; }
  const lr = Math.log2(R0), lg = Math.log2(G0), lb = Math.log2(B0);
  const t = (lb - lr) / 1.2, k = (lg - lr - 0.6 * t) / 0.4;
  const clampR = (q) => Math.round(Math.max(-1, Math.min(1, q)) * 100) / 100;
  if (Math.abs(t) > 1.02 || Math.abs(k) > 1.02) toast('That spot is strongly colored, so the correction is as far as the sliders go.');
  set({ temp: clampR(t), tint: clampR(k) });
}
let h2fTable = null;
function halfTable() {
  if (h2fTable) return h2fTable;
  h2fTable = new Float32Array(65536);
  for (let i = 0; i < 65536; i++) {
    const e = (i >> 10) & 31, m = i & 1023, sg = i >> 15 ? -1 : 1;
    h2fTable[i] = sg * (e === 0 ? m * 2 ** -24 : e === 31 ? (m ? NaN : Infinity) : (1 + m / 1024) * 2 ** (e - 15));
  }
  return h2fTable;
}

// ------------------------------------------------------------------ tone curve
const curveEl = $('#curve');
const CURVE0 = [[0, 0], [1, 1]];
const curvePts = () => (st().curve || CURVE0).map((p) => [...p]);
let curveDrag = null;
const CPAD = 10;
function curveXY(e) {
  const r = curveEl.getBoundingClientRect(), w = r.width - 2 * CPAD, h = r.height - 2 * CPAD;
  return [(e.clientX - r.left - CPAD) / w, 1 - (e.clientY - r.top - CPAD) / h, w, h];
}
function drawCurve() {
  const dpr = devicePixelRatio || 1, W = curveEl.clientWidth, H = curveEl.clientHeight;
  if (!W) return;
  if (curveEl.width !== Math.round(W * dpr)) { curveEl.width = Math.round(W * dpr); curveEl.height = Math.round(H * dpr); }
  const c = curveEl.getContext('2d');
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.clearRect(0, 0, W, H);
  const w = W - 2 * CPAD, h = H - 2 * CPAD, X = (x) => CPAD + x * w, Y = (y) => CPAD + (1 - y) * h;
  c.fillStyle = '#151515'; c.fillRect(CPAD, CPAD, w, h);
  c.strokeStyle = '#2c2c2c'; c.lineWidth = 1;
  for (let i = 1; i < 4; i++) { c.beginPath(); c.moveTo(X(i / 4), Y(0)); c.lineTo(X(i / 4), Y(1)); c.moveTo(X(0), Y(i / 4)); c.lineTo(X(1), Y(i / 4)); c.stroke(); }
  c.strokeStyle = '#3a3a3a'; c.beginPath(); c.moveTo(X(0), Y(0)); c.lineTo(X(1), Y(1)); c.stroke();
  if (!cur) return;
  const pts = curvePts(), ys = curveSamples(pts, 129);
  c.strokeStyle = '#e8e6e3'; c.lineWidth = 2; c.beginPath();
  ys.forEach((y, i) => (i ? c.lineTo : c.moveTo).call(c, X(i / 128), Y(y)));
  c.stroke();
  for (const [i, [x, y]] of pts.entries()) {
    c.beginPath(); c.arc(X(x), Y(y), curveDrag?.i === i ? 7 : 5, 0, Math.PI * 2);
    c.fillStyle = '#e8a33d'; c.fill(); c.strokeStyle = '#000'; c.lineWidth = 1.5; c.stroke();
  }
}
new ResizeObserver(() => drawCurve()).observe(curveEl);
curveEl.addEventListener('pointerdown', (e) => {
  if (!cur) return;
  const [x, y, w, h] = curveXY(e), pts = curvePts();
  let i = pts.findIndex(([px, py]) => Math.hypot((px - x) * w, (py - y) * h) < 14);
  if (i < 0) {
    if (x <= 0.01 || x >= 0.99) return;
    const yy = curveSamples(pts, 257)[Math.round(Math.max(0, Math.min(1, x)) * 256)];
    if (Math.abs(yy - y) * h > 24) return;                          // only on (or near) the line
    pts.push([x, yy]); pts.sort((a, b) => a[0] - b[0]);
    i = pts.findIndex((p) => p[0] === x);
    set({ curve: pts }, false);
  }
  curveDrag = { i };
  curveEl.setPointerCapture(e.pointerId);
  drawCurve();
});
curveEl.addEventListener('pointermove', (e) => {
  if (!curveDrag) return;
  const [x, y, , h] = curveXY(e), pts = curvePts(), i = curveDrag.i, end = i === 0 || i === pts.length - 1;
  const lo = end ? pts[i][0] : pts[i - 1][0] + 0.02, hi = end ? pts[i][0] : pts[i + 1][0] - 0.02;
  curveDrag.out = !end && (y < -30 / h || y > 1 + 30 / h);           // dragged out of the box: remove
  pts[i] = [Math.max(lo, Math.min(hi, x)), Math.max(0, Math.min(1, y))];
  set({ curve: curveDrag.out ? pts.filter((_, k) => k !== i) : pts }, false);
  if (curveDrag.out) set({ curve: pts }, false);                    // keep it until released
  curveEl.style.opacity = curveDrag.out ? 0.6 : '';
});
const curveUp = () => {
  if (!curveDrag) return;
  if (curveDrag.out) set({ curve: curvePts().filter((_, k) => k !== curveDrag.i) }, false);
  curveDrag = null; curveEl.style.opacity = '';
  tidyCurve(); commit();
};
curveEl.addEventListener('pointerup', curveUp);
curveEl.addEventListener('pointercancel', curveUp);
curveEl.addEventListener('dblclick', (e) => {
  const [x, y, w, h] = curveXY(e), pts = curvePts();
  const i = pts.findIndex(([px, py]) => Math.hypot((px - x) * w, (py - y) * h) < 14);
  if (i > 0 && i < pts.length - 1) { set({ curve: pts.filter((_, k) => k !== i) }, false); tidyCurve(); commit(); }
});
// a straight line is stored as "no curve"
function tidyCurve() {
  const p = st().curve;
  if (p && p.length === 2 && p[0][1] === 0 && p[1][1] === 1) set({ curve: null }, false);
}
$('#curvereset').onclick = () => set({ curve: null });

// ------------------------------------------------------------------ colour mixer
const BAND_COLORS = { red: '#e0453a', orange: '#ec8a2f', yellow: '#e6cf3a', green: '#4fb548', aqua: '#3fc4c4', blue: '#3a6fe0', purple: '#8a4fd8', magenta: '#d846b4' };
let mixBand = 'red';
const MIX_SLIDERS = [
  { label: 'Hue', fmt: pct },
  { label: 'Saturation', fmt: pct },
  { label: 'Luminance', fmt: pct },
];
const bandBtns = {};
for (const b of BANDS) {
  const btn = document.createElement('button');
  btn.className = 'band'; btn.type = 'button';
  btn.style.setProperty('--c', BAND_COLORS[b]);
  btn.title = btn.ariaLabel = b[0].toUpperCase() + b.slice(1);
  btn.setAttribute('role', 'radio');
  btn.onclick = () => { mixBand = b; syncMix(); };
  $('#bands').append(btn);
  bandBtns[b] = btn;
}
const mixEls = MIX_SLIDERS.map((d, j) => {
  const el = document.createElement('div');
  el.className = 'slider';
  el.innerHTML = `<label for="x-${j}">${d.label}</label><output></output><input type="range" id="x-${j}" min="-1" max="1" step="0.01">`;
  const input = el.querySelector('input');
  input.addEventListener('input', () => setMix(j, parseFloat(input.value), false));
  input.addEventListener('change', () => commit());
  input.addEventListener('dblclick', () => setMix(j, 0));
  $('#mixSliders').append(el);
  return { el, input, out: el.querySelector('output'), d };
});
function setMix(j, v, record = true) {
  const mix = { ...(st().mix || {}) };
  const a = [...(mix[mixBand] || [0, 0, 0])]; a[j] = v; mix[mixBand] = a;
  for (const b of BANDS) if (mix[b] && mix[b].every((q) => !q)) delete mix[b];
  set({ mix: Object.keys(mix).length ? mix : null }, record);
}
function syncMix() {
  if (!cur) return;
  const mix = st().mix || {};
  for (const b of BANDS) {
    bandBtns[b].classList.toggle('on', b === mixBand);
    bandBtns[b].setAttribute('aria-checked', String(b === mixBand));
    bandBtns[b].classList.toggle('changed', !!mix[b]);
  }
  mixEls.forEach(({ el, input, out, d }, j) => {
    const v = mix[mixBand]?.[j] || 0;
    if (document.activeElement !== input || input.value != v) input.value = v;
    out.textContent = d.fmt(v);
    el.classList.toggle('changed', v !== 0);
  });
}
$('#mixreset').onclick = () => set({ mix: null });

// ------------------------------------------------------------------ back up / restore
const PREFS = ['favs', 'presets', 'exdest'];
$('#backup').onclick = async () => {
  try {
    const data = { app: 'filmlab', version: 1, saved: new Date().toISOString(), ...(await dumpAll()), prefs: Object.fromEntries(PREFS.map((k) => [k, keep(k, null)])) };
    const n = data.edits.filter(([k]) => !/^(rating|copies)\|/.test(k)).length;
    download(new Blob([JSON.stringify(data)], { type: 'application/json' }), `filmlab-backup-${data.saved.slice(0, 10)}.json`);
    toast(`Backed up ${n} edited photo${n === 1 ? '' : 's'}, ${data.luts.length} LUT${data.luts.length === 1 ? '' : 's'}, presets and favorites.`);
  } catch (e) { toast('Backup failed: ' + e.message); }
};
$('#restore').onchange = async (e) => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  try {
    const data = JSON.parse(await f.text());
    if (data.app !== 'filmlab') throw new Error('this is not a Filmlab backup');
    const r = await restoreAll(data);
    const p = data.prefs || {};
    if (Array.isArray(p.favs)) { for (const k of p.favs) favs.add(k); store('favs', [...favs]); }
    if (Array.isArray(p.presets)) {
      const have = new Set(presets.map((q) => q.name));
      presets = presets.concat(p.presets.filter((q) => q && !have.has(q.name)));
      store('presets', presets); buildPresets();
    }
    await filmsReady.then(async () => buildFilms(R.setCustomFilms(await loadLuts()))).catch(() => {});
    // photos open right now pick up their restored edits
    for (const item of items) {
      const s = await loadEdit(item.key);
      if (s) { item.settings = { ...DEFAULTS, ...s }; item.history = [{ ...item.settings }]; item.future = []; refreshStripThumb(item); }
      item.rate = await loadRating(item.key);
    }
    if (cur) after();
    applyFilter?.();
    const n = r.edits - (data.edits || []).filter(([k]) => /^(rating|copies)\|/.test(String(k))).length;
    toast(`Restored ${n} photo edit${n === 1 ? '' : 's'} and ${r.luts} LUT${r.luts === 1 ? '' : 's'}. Open the photos to see them.`, 6000);
  } catch (err) { toast('Could not restore: ' + err.message, 6000); }
};

// ------------------------------------------------------------------ start
const filmsReady = R.loadFilms(new URL('../data/', import.meta.url));
filmsReady
  .then(async () => { buildKinds(); buildFilms(R.setCustomFilms(await loadLuts())); })
  .catch((e) => toast('Could not load the film looks: ' + e.message, 8000));
window.addEventListener('beforeunload', () => { for (const [item, t] of saveTimers) { clearTimeout(t); saveEdit(item.key, item.settings); } });

// ------------------------------------------------------------------ app: offline, install, "open with"
if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});
let installPrompt = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installPrompt = e; $('#install').hidden = false; });
window.addEventListener('appinstalled', () => { $('#install').hidden = true; toast('Installed. Filmlab now opens in its own window and works offline.'); });
$('#install').onclick = async () => { if (!installPrompt) return; installPrompt.prompt(); await installPrompt.userChoice; installPrompt = null; $('#install').hidden = true; };
if ('launchQueue' in window) {
  window.launchQueue.setConsumer(async (params) => {
    if (params.files?.length) openFiles(await Promise.all(params.files.map((h) => h.getFile())));
  });
}
