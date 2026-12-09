import { Renderer, DEFAULTS } from './renderer.js';
import { decode, thumbnail, isRaw, ACCEPT } from './decode.js';
import { lensProfile, NO_LENS } from './lens.js';
import { autoAdjust, autoWhiteBalance } from './auto.js';
import { geometry, outputSize, ASPECTS } from './geometry.js';
import { loadEdit, saveEdit, fileKey, loadLuts, saveLut, deleteLut } from './store.js';
import { readLutFile } from './customlut.js';
import { exportItems } from './export.js';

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
  crop: [
    { key: 'straighten', label: 'Straighten', min: -45, max: 45, step: 0.1, fmt: (v) => `${v.toFixed(1)}°` },
    { key: 'cropX', label: 'Crop position ← →', min: -1, max: 1, step: 0.01, fmt: pct },
    { key: 'cropY', label: 'Crop position ↑ ↓', min: -1, max: 1, step: 0.01, fmt: pct },
  ],
};
const GEOMETRY_KEYS = ['rotate', 'flip', 'straighten', 'aspect', 'cropX', 'cropY'];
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

const KINDS = [['all', 'All'], ['fuji', 'Fujifilm camera'], ['neg', 'Color negative'], ['slide', 'Slide'], ['bw', 'Black & white'], ['instant', 'Instant'], ['xpro', 'Cross-process'], ['cine', 'Cinema'], ['mine', 'Mine']];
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
    grid.append(btn);
    filmTiles.set(f.key, { btn, canvas: c });
  }
  $('#kindcount').textContent = `${films.length} looks`;
  showKinds();
  syncUi();
  queueFilmThumbs();
}
function showKinds() {
  for (const [key, t] of filmTiles) t.btn.hidden = !(filmKind === 'all' || key === '' || t.btn.dataset.kind === filmKind);
}

for (const [name] of Object.entries(ASPECTS)) {
  const b = document.createElement('button');
  b.textContent = name === 'original' ? 'Original' : name; b.dataset.aspect = name;
  b.onclick = () => set({ aspect: name, cropX: 0, cropY: 0 });
  $('#aspects').append(b);
}

document.querySelectorAll('.tabs button').forEach((b) => b.onclick = () => {
  document.querySelectorAll('.tabs button').forEach((x) => x.classList.toggle('on', x === b));
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('on', t.id === 'tab-' + b.dataset.tab));
  if (b.dataset.tab === 'film') queueFilmThumbs();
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
const isEdited = (s) => Object.keys(DEFAULTS).some((k) => k !== 'lensAuto' && s[k] !== DEFAULTS[k]);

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
function after() { syncUi(); requestRender(); persist(cur); queueFilmThumbs(); updateUndo(); }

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
  $('#aspects').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.aspect === s.aspect));
  $('#flip').classList.toggle('on', !!s.flip);
  $('#lensAuto').checked = s.lensAuto;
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

function sizeCanvas() {
  const box = $('#viewer').getBoundingClientRect();
  const g = geometry(st(), cur.img.width, cur.img.height);
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  let w = box.width - 16, h = box.height - 16;
  if (w / h > g.aspect) w = h * g.aspect; else h = w / g.aspect;
  const pw = Math.max(1, Math.round(w * dpr)), ph = Math.max(1, Math.round(h * dpr));
  if (canvas.width !== pw || canvas.height !== ph) { canvas.width = pw; canvas.height = ph; }
  canvas.style.width = `${Math.round(w)}px`; canvas.style.height = `${Math.round(h)}px`;
}

function frame() {
  renderQueued = false;
  if (!cur?.img) return;
  sizeCanvas();
  if (thumbJobs.length) runThumbJobs();
  R.render(st(), cur.lens, { neutral });
  if (thumbJobs.length) requestRender();
}
window.addEventListener('resize', requestRender);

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
  const files = [...list].filter((f) => isRaw(f) || f.type.startsWith('image/'));
  if (!files.length) { toast('Those files are not photos Filmlab can open.'); return; }
  const fresh = [];
  for (const file of files) {
    const key = fileKey(file);
    if (items.some((i) => i.key === key)) continue;
    const item = { id: nextId++, file, key, settings: { ...DEFAULTS }, history: [], future: [], selected: false };
    const saved = await loadEdit(key);
    if (saved) item.settings = { ...DEFAULTS, ...saved };
    item.history.push({ ...item.settings });
    addThumb(item);
    items.push(item);
    fresh.push(item);
  }
  $('#library').hidden = false;
  $('#empty').hidden = true;
  updateSelection();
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
  el.innerHTML = `<canvas width="114" height="76"></canvas><input type="checkbox" title="Select"><span class="edited" hidden></span><span class="name"></span>`;
  el.querySelector('.name').textContent = item.file.name;
  el.querySelector('.edited').hidden = !isEdited(item.settings);
  const box = el.querySelector('input');
  box.onclick = (e) => { e.stopPropagation(); item.selected = box.checked; updateSelection(); };
  el.onclick = () => select(item);
  item.el = el;
  $('#strip').append(el);
}

function updateSelection() {
  const n = items.filter((i) => i.selected).length;
  $('#selcount').textContent = `${items.length} photo${items.length === 1 ? '' : 's'}${n ? `, ${n} selected` : ''}`;
  $('#selall').checked = n > 0 && n === items.length;
  for (const b of ['#autosel', '#pastesel', '#exportsel', '#removesel']) $(b).disabled = !n || (b === '#pastesel' && !clip);
}

const cache = [];          // previews kept in memory (most recent last)
async function ensurePreview(item) {
  if (item.img) return item.img;
  item.img = await decode(item.file, { maxLong: Math.min(2048, R.maxTex) });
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
  cur = item;
  R.setImage(item.img);
  items.forEach((i) => i.el.classList.toggle('current', i === item));
  item.el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  $('#panel').classList.remove('disabled');
  for (const b of ['#before', '#export']) $(b).disabled = false;
  showInfo();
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
$('#selall').onchange = (e) => { items.forEach((i) => { i.selected = e.target.checked; i.el.querySelector('input').checked = i.selected; }); updateSelection(); };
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
  if (cur) { R.setImage(cur.img); syncUi(); requestRender(); queueFilmThumbs(); }
};
$('#removesel').onclick = () => {
  for (const i of items.filter((x) => x.selected)) {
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
canvas.addEventListener('pointerdown', (e) => { if (e.pointerType !== 'mouse') hold(true); });
canvas.addEventListener('pointerup', () => neutral && hold(false));

document.addEventListener('keydown', (e) => {
  if (e.target.matches('input[type=text], select')) return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); }
  else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); }
  else if (e.key === '\\' && !e.repeat) hold(true);
});
document.addEventListener('keyup', (e) => { if (e.key === '\\') hold(false); });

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
function openExport(list) {
  exportList = list;
  $('#exportn').textContent = list.length > 1 ? `${list.length} photos` : list[0].file.name;
  $('#exnote').textContent = list.length > 1 ? 'They are saved together in one .zip file.' : '';
  $('#exprog').hidden = true;
  $('#exgo').disabled = false;
  dlg.showModal();
}
$('#export').onclick = () => cur && openExport([cur]);
$('#exportsel').onclick = () => openExport(items.filter((i) => i.selected));
$('#exgo').onclick = async (e) => {
  e.preventDefault();
  $('#exgo').disabled = true;
  const prog = $('#exprog'); prog.hidden = false; prog.value = 0;
  try {
    await exportItems(R, exportList, {
      maxLong: parseInt($('#exsize').value, 10) || Infinity,
      quality: parseInt($('#exq').value, 10) / 100,
      progress: (f, text) => { prog.value = f; $('#exnote').textContent = text; },
      ensurePreview,
    });
    dlg.close();
    toast('Exported. Your originals are untouched.');
  } catch (err) {
    $('#exnote').textContent = 'Export failed: ' + err.message;
    $('#exgo').disabled = false;
  } finally {
    if (cur?.img) { R.setImage(cur.img); requestRender(); }
  }
};

// ------------------------------------------------------------------ start
R.loadFilms(new URL('../data/', import.meta.url))
  .then(async () => { buildKinds(); buildFilms(R.setCustomFilms(await loadLuts())); })
  .catch((e) => toast('Could not load the film looks: ' + e.message, 8000));
window.addEventListener('beforeunload', () => { for (const [item, t] of saveTimers) { clearTimeout(t); saveEdit(item.key, item.settings); } });
