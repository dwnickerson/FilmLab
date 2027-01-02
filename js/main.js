import { Renderer, DEFAULTS, FORMATS, FORMAT_ORDER, PUSH_STEPS, EXPIRED, castOf, BANDS, curveSamples, estimateNegative, GRADE_ZONES, gradeOf, wbGains, negInv } from './renderer.js';
import { decode, decodeRaw, thumbnail, isRaw, isTiff, ACCEPT } from './decode.js';
import { lensProfile, NO_LENS, cropFactor, lensList, primeFocal } from './lens.js';
import { autoAdjust, autoWhiteBalance, meter, matchTo } from './auto.js';
import { kelvinOf, setKelvin, slidersFor } from './kelvin.js';
import { geometry, ASPECTS, BORDERS, apply, invert } from './geometry.js';
import { loadEdit, saveEdit, forgetPhoto, fileKey, loadLuts, saveLut, deleteLut, loadRating, saveRating, loadTags, saveTags, loadShot, saveShot, dumpAll, restoreAll, loadCached, saveCached, loadExportDir, saveExportDir } from './store.js';
import { readLutFile } from './customlut.js';
import { withShot, focal35Estimate } from './exif.js';
import { exportItems, exportJobs, exportNames, formatFile, previewExport, download, DEFAULT_PATTERN, IG, upscalePlan, halfOf, DIP, mmText, modelName, PAPERS, PAPER_GROUPS, PPI, paperOf, paperPpi, paperPx, printPpi } from './export.js';
import * as session from './session.js';
import * as ai from './ai.js';
import { lensBlurGL, glAvailable, MAX_PX as GL_MAX_PX } from './lensblurgl.js';
import { toHalf, halfToFloat } from './decode.js';

const $ = (s) => document.querySelector(s);
const canvas = $('#canvas');
let R;
try { R = new Renderer(canvas); } catch (e) { alert('Filmlab needs WebGL2, which this browser does not offer.\n' + e.message); throw e; }
R.onNeedsRedraw = () => requestRender();

// ------------------------------------------------------------------ controls
const pct = (v) => `${v > 0 ? '+' : ''}${Math.round(v * 100)}`;
const SLIDERS = {
  film: [
    { key: 'strength', label: 'Film strength', min: 0, max: 1, step: 0.01, fmt: (v) => `${Math.round(v * 100)}%` },
    { key: 'grain', label: 'Grain', min: 0, max: 2, step: 0.01, fmt: (v) => `${Math.round(v * 100)}%` },
    { key: 'halation', label: 'Halation (glow)', min: 0, max: 2, step: 0.01, fmt: (v) => `${Math.round(v * 100)}%` },
    { key: 'leak', label: 'Light leak', min: 0, max: 1, step: 0.01, fmt: (v) => `${Math.round(v * 100)}` },
    { key: 'dust', label: 'Dust and scratches', min: 0, max: 1, step: 0.01, fmt: (v) => `${Math.round(v * 100)}` },
  ],
  light: [
    { key: 'exposure', label: 'Exposure', min: -4, max: 4, step: 0.05, fmt: (v) => `${v > 0 ? '+' : ''}${v.toFixed(2)} EV` },
    { key: 'contrast', label: 'Contrast', min: -1, max: 1, step: 0.01, fmt: pct },
    { key: 'highlights', label: 'Highlights', min: -1, max: 1, step: 0.01, fmt: pct },
    { key: 'shadows', label: 'Shadows', min: -1, max: 1, step: 0.01, fmt: pct },
    { key: 'whites', label: 'Whites', min: -1, max: 1, step: 0.01, fmt: pct },
    { key: 'blacks', label: 'Blacks', min: -1, max: 1, step: 0.01, fmt: pct },
    { key: 'texture', label: 'Texture (fine detail)', min: -1, max: 1, step: 0.01, fmt: pct },
    { key: 'clarity', label: 'Clarity (local contrast)', min: -1, max: 1, step: 0.01, fmt: pct },
    { key: 'dehaze', label: 'Dehaze', min: -1, max: 1, step: 0.01, fmt: pct },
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
    { key: 'aiDenoise', label: 'AI denoise', min: 0, max: 1, step: 0.05, fmt: (v) => (v ? `${Math.round(v * 100)}` : 'off') },
    { key: 'nrLuma', label: 'Noise reduction', min: 0, max: 1, step: 0.01, fmt: (v) => `${Math.round(v * 100)}` },
    { key: 'nrColor', label: 'Color noise reduction', min: 0, max: 1, step: 0.01, fmt: (v) => `${Math.round(v * 100)}` },
    { key: 'sharpen', label: 'Sharpening', min: 0, max: 1, step: 0.01, fmt: (v) => `${Math.round(v * 100)}` },
  ],
  vignette: [
    { key: 'vigAmount', label: 'Vignette (darken – lighten edges)', min: -1, max: 1, step: 0.01, fmt: pct },
    { key: 'vigMid', label: 'Midpoint (how far in)', min: 0, max: 1, step: 0.01, fmt: (v) => `${Math.round(v * 100)}` },
    { key: 'vigRound', label: 'Roundness', min: -1, max: 1, step: 0.01, fmt: pct },
    { key: 'vigFeather', label: 'Feather (soft edge)', min: 0, max: 1, step: 0.01, fmt: (v) => `${Math.round(v * 100)}` },
  ],
  filters: [
    { key: 'mistAmt', label: 'Fine tune', name: 'Diffusion strength', min: 0, max: 2, step: 0.01, fmt: (v) => v.toFixed(2) },
  ],
  crop: [
    { key: 'straighten', label: 'Straighten', min: -45, max: 45, step: 0.1, fmt: (v) => `${v.toFixed(1)}°` },
    { key: 'vertical', label: 'Vertical perspective', min: -1, max: 1, step: 0.01, fmt: pct },
    { key: 'horizontal', label: 'Horizontal perspective', min: -1, max: 1, step: 0.01, fmt: pct },
    { key: 'cropX', label: 'Crop position ← →', min: -1, max: 1, step: 0.01, fmt: pct },
    { key: 'cropY', label: 'Crop position ↑ ↓', min: -1, max: 1, step: 0.01, fmt: pct },
  ],
};
const sliderEls = {};
let shiftDown = false;
for (const t of ['keydown', 'keyup']) window.addEventListener(t, (e) => { shiftDown = e.shiftKey; });
window.addEventListener('pointerdown', (e) => { shiftDown = e.shiftKey; }, true);
window.addEventListener('pointermove', (e) => { shiftDown = e.shiftKey; }, true);

const DIE_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="4" fill="none" stroke="currentColor" stroke-width="1.8"/><g fill="currentColor"><circle cx="8" cy="8" r="1.6"/><circle cx="16" cy="8" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="8" cy="16" r="1.6"/><circle cx="16" cy="16" r="1.6"/></g></svg>';
for (const [group, list] of Object.entries(SLIDERS)) {
  const box = document.querySelector(`.sliders[data-group="${group}"]`);
  for (const d of list) {
    const el = document.createElement('div');
    el.className = 'slider';
    el.innerHTML = `<label for="s-${d.key}">${d.label}</label><output></output>
      <input type="range" id="s-${d.key}" min="${d.min}" max="${d.max}" step="${d.step}">`;
    const input = el.querySelector('input'), out = el.querySelector('output');
    if (d.key === 'temp') {
      // RAWs: the temperature in kelvin, worked out from the camera's colour data (kelvin.js); type one in
      const k = document.createElement('input');
      k.type = 'number'; k.className = 'kelvin'; k.min = 2000; k.max = 25000; k.step = 50; k.hidden = true;
      k.setAttribute('aria-label', 'Temperature in kelvin');
      k.addEventListener('keydown', (e) => e.stopPropagation());
      k.addEventListener('change', () => {
        const wb = cur?.img?.meta?.wb, T = parseFloat(k.value);
        const r = wb && T >= 1000 && setKelvin(wb, Math.min(25000, Math.max(2000, T)), st().temp || 0, st().tint || 0);
        if (r) set(r);
      });
      out.after(k);
    }
    if (d.key === 'leak' || d.key === 'dust') {
      // a die: a new random light leak, or new dust and scratches, each without changing the other (mockup A)
      const dice = document.createElement('button');
      dice.type = 'button'; dice.className = 'dice'; dice.id = `dice-${d.key}`;
      dice.title = d.key === 'leak' ? 'A new random light leak' : 'New random dust and scratches';
      dice.setAttribute('aria-label', dice.title);
      dice.innerHTML = DIE_SVG;
      dice.onclick = () => {
        const s = st();
        set(d.key === 'leak' ? { fxSeed: newSeed(), dustSeed: s.dustSeed ?? s.fxSeed ?? 1 } : { dustSeed: newSeed() });
      };
      el.querySelector('label').after(dice);
    }
    // Shift while dragging: 10× finer, from where the value was when Shift went down
    let fineAt = null;
    input.addEventListener('pointerdown', () => { fineAt = null; });
    input.addEventListener('input', () => {
      let v = parseFloat(input.value);
      if (shiftDown) {
        if (!fineAt) fineAt = { raw: v, v: st()[d.key] ?? DEFAULTS[d.key] };
        v = Math.min(d.max, Math.max(d.min, fineAt.v + (v - fineAt.raw) / 10));
        v = +v.toFixed(4);
      } else fineAt = null;
      set({ [d.key]: v }, false);
    });
    input.addEventListener('change', () => commit());
    const reset = () => { set({ [d.key]: DEFAULTS[d.key] }); };
    input.addEventListener('dblclick', reset);
    el.querySelector('label').addEventListener('dblclick', reset);
    const rb = document.createElement('button');
    rb.type = 'button'; rb.className = 'sreset'; rb.textContent = '↺';
    rb.title = `Reset ${d.label.replace(/ \(.*\)$/, '')}`; rb.setAttribute('aria-label', rb.title);
    rb.onclick = reset;
    out.before(rb);
    typeIn(out, d);
    box.append(el);
    sliderEls[d.key] = { el, input, out, d, group };
  }
}
// Tap a slider's number to type one (mockup 3A): the number becomes a box in place. In the units shown
// (50 for 50%, +0.35 for EV); Enter or tapping away sets it, Esc leaves it as it was.
function typeIn(out, d) {
  const scale = parseFloat(d.fmt(1).replace(/[^\d.-]/g, '')) || 1;     // 100 for a percent, 1 for EV or degrees
  out.tabIndex = 0; out.title = 'Tap to type a value'; out.setAttribute('role', 'button');
  const open = () => {
    if (!cur || sliderEls[d.key].input.disabled) return;
    const box = document.createElement('input');
    const signed = d.min < 0;
    // iPhone: the decimal keypad has no minus sign; a number field's keyboard does
    if (signed) { box.type = 'number'; box.step = 'any'; } else { box.type = 'text'; box.inputMode = 'decimal'; }
    box.className = 'sval'; box.setAttribute('aria-label', d.label.replace(/ \(.*\)$/, ''));
    const v = st()[d.key] ?? DEFAULTS[d.key];
    box.value = String(+(v * scale).toFixed(2));
    out.hidden = true; out.after(box);
    box.focus(); box.select();
    let done = false;
    const close = (keep) => {
      if (done) return; done = true;
      const n = parseFloat(box.value.replace(',', '.').replace(/[^\d.-]/g, ''));
      box.remove(); out.hidden = false;
      if (keep && Number.isFinite(n)) {
        const raw = Math.min(d.max, Math.max(d.min, Math.round(n / scale / d.step) * d.step));
        set({ [d.key]: +raw.toFixed(4) });
      }
    };
    box.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') close(true);
      else if (e.key === 'Escape') close(false);
    });
    box.addEventListener('blur', () => close(true));
  };
  // on a phone, drag sideways on the number: a step every 8 px (mockup 7A); a tap still types a value
  let scrub = null, scrubbed = false;
  out.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'touch' || !cur || sliderEls[d.key].input.disabled) return;
    scrub = { x: e.clientX, v0: st()[d.key] ?? DEFAULTS[d.key], moved: false };
    out.setPointerCapture(e.pointerId);
  });
  out.addEventListener('pointermove', (e) => {
    if (!scrub) return;
    const dx = e.clientX - scrub.x;
    if (!scrub.moved && Math.abs(dx) < 8) return;
    scrub.moved = true; out.classList.add('scrub');
    const v = Math.min(d.max, Math.max(d.min, scrub.v0 + Math.round(dx / 8) * d.step));
    set({ [d.key]: +v.toFixed(4) }, false);
  });
  const endScrub = () => {
    if (!scrub) return;
    if (scrub.moved) { commit(); out.classList.remove('scrub'); scrubbed = true; setTimeout(() => (scrubbed = false), 400); }
    scrub = null;
  };
  out.addEventListener('pointerup', endScrub);
  out.addEventListener('pointercancel', endScrub);
  out.addEventListener('click', () => { if (!scrubbed) open(); });
  out.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } });
}
// a Reset for each group of sliders, shown once one of them is changed
const GROUP_NAMES = { filters: 'filters', film: 'film sliders', light: 'Light', color: 'Color', detail: 'Detail', lens: 'Lens', vignette: 'Vignette', crop: 'perspective' };
const groupResets = {};
for (const group of Object.keys(SLIDERS)) {
  const keys = SLIDERS[group].map((d) => d.key).filter((k) => !['cropX', 'cropY'].includes(k));
  const b = document.createElement('button');
  b.type = 'button'; b.className = 'btn small groupreset'; b.textContent = `Reset ${GROUP_NAMES[group]}`; b.hidden = true;
  b.onclick = () => set(Object.fromEntries(keys.map((k) => [k, DEFAULTS[k]])));
  document.querySelector(`.sliders[data-group="${group}"]`).append(b);
  groupResets[group] = { b, keys };
}
groupResets.filters.keys.push('mist');
groupResets.film.keys.push('format', 'push', 'expired');

// Film format (v1.31.0; the owner picked mockup B, a menu above Grain): grain and glow sized for the negative
{
  const row = document.createElement('div');
  row.className = 'formatrow';
  row.innerHTML = `<label for="s-format">Film format</label><select id="s-format">${FORMAT_ORDER.map((k) => `<option value="${k}">${FORMATS[k].name}</option>`).join('')}</select>`;
  sliderEls.grain.el.before(row);
  row.querySelector('select').onchange = (e) => cur && set({ format: e.target.value });
  // Push / pull (v1.33.0; the owner picked mockup B, buttons under Film format)
  const pr = document.createElement('div');
  pr.className = 'pushrow';
  pr.innerHTML = `<div class="pushlabel" id="pushlabel">Push / pull</div><div class="chips" id="pushsteps" role="group" aria-labelledby="pushlabel">${PUSH_STEPS.map((n) => `<button type="button" data-push="${n}">${pushName(n)}</button>`).join('')}</div><p class="note" id="pushnote"></p>`;
  row.after(pr);
  pr.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => cur && set({ push: +b.dataset.push })));
  // Expired film (v1.34.0; the owner picked buttons by age and a random cast: a die rolls another)
  const er = document.createElement('div');
  er.className = 'pushrow exprow';
  er.innerHTML = `<div class="pushlabel"><span id="explabel">Expired</span> <button type="button" class="dice" id="dice-cast" title="Another random colour cast" aria-label="Another random colour cast">${DIE_SVG}</button></div><div class="chips" id="expsteps" role="group" aria-labelledby="explabel">${EXPIRED.map((y) => `<button type="button" data-exp="${y}">${expName(y)}</button>`).join('')}</div><p class="note" id="expnote"></p>`;
  pr.after(er);
  er.querySelectorAll('#expsteps button').forEach((b) => b.addEventListener('click', () => cur && set({ expired: +b.dataset.exp })));
  er.querySelector('#dice-cast').onclick = () => cur && set({ castSeed: newSeed() });
}
function expName(y) { return y ? `~${y} yrs` : 'Fresh'; }
function expNote(y, film, seed) {
  if (!film) return 'Pick a film look first.';
  if (!y) return 'Fresh film, used before its date.';
  const what = film.mono ? 'fogged blacks, flatter, more grain' : `fogged blacks, flatter and faded, more grain, a ${castOf(seed).name} cast`;
  return `Expired about ${y} years: ${what}.${film.mono ? '' : ' The die rolls another cast.'}`;
}
function pushName(n) { return n ? (n > 0 ? `+${n}` : `−${-n}`) : 'Normal'; }
// what a push or pull means for this film: the speed it was shot at, and what the longer or shorter development does
function pushNote(n, film) {
  if (!film) return 'Pick a film look first.';
  const iso = film.iso, at = iso ? Math.round(iso * 2 ** n) : 0;
  if (!n) return iso ? `Developed as the box says, for ISO ${iso}.` : 'Developed as the box says.';
  const shot = at ? `shot at ${at}` : `shot ${Math.abs(n)} stop${Math.abs(n) > 1 ? 's' : ''} ${n > 0 ? 'under' : 'over'}`;
  if (n < 0) return `Pull ${pushName(n)}: ${shot}, developed shorter. Softer and flatter, finer grain.`;
  return `Push ${pushName(n)}: ${shot}, developed longer. More contrast and grain, ${film.mono ? 'darker shadows' : 'muddy, cool shadows'}.`;
}
$('#tab-filters').append(groupResets.filters.b);   // at the bottom, under both kinds of filter

// Filters tab (v1.23.0): the diffusion filter and its grade, the black-and-white colour filter
document.querySelectorAll('#mistkinds button').forEach((b) => b.addEventListener('click', () => cur && set({ mist: b.dataset.mist || null })));
document.querySelectorAll('#mistgrades button').forEach((b) => b.addEventListener('click', () => cur && set({ mistAmt: +b.dataset.grade, mist: st().mist || 'bpm' })));
function syncFilters(s) {
  for (const b of document.querySelectorAll('#mistkinds button')) b.classList.toggle('on', (s.mist || '') === b.dataset.mist);
  const amt = s.mistAmt ?? DEFAULTS.mistAmt;
  for (const b of document.querySelectorAll('#mistgrades button')) b.classList.toggle('on', !!s.mist && Math.abs(amt - +b.dataset.grade) < 0.004);
  sliderEls.mistAmt.el.classList.toggle('off', !s.mist);
}

const KINDS = [['all', 'All'], ['fav', '★ Favorites'], ['recent', '🕘 Recent'], ['neg', 'Color negative'], ['slide', 'Slide'], ['bw', 'Black & white'], ['instant', 'Instant'], ['xpro', 'Cross-process'], ['cine', 'Cinema'], ['print', 'Darkroom'], ['ir', 'Infrared'], ['fuji', 'Fujifilm camera'], ['mine', 'Mine']];
let filmKind = 'all';
const FUJI_CAM = /^gmic-fujixtransiii-/;
const filmTiles = new Map();     // key (or '' for none) -> { btn, canvas }

// a look the person picked: kept in Recent (the last 9, newest first) and its name shown over the photo
function lookPicked(key) {
  showLookName(key ? lookName(key) : 'No film');
  if (!key) return;
  recent = [key, ...recent.filter((k) => k !== key)].slice(0, 9);
  store('recent', recent);
  if (filmKind === 'recent') showKinds();
}
function showLookName(name) {
  const el = $('#lookname');
  if (!cur?.img || !name) return;
  el.textContent = name; el.hidden = false; el.classList.remove('fade');
  clearTimeout(showLookName.t);
  showLookName.t = setTimeout(() => { el.classList.add('fade'); showLookName.t = setTimeout(() => (el.hidden = true), 400); }, 1500);
}
function buildKinds() {
  const kinds = $('#filmkinds');
  // Random: a look from the ones shown (the group, Favorites or the search's matches), mockup 1A
  const die = document.createElement('button');
  die.id = 'filmrandom'; die.className = 'die'; die.type = 'button'; die.title = 'A random look from the ones shown';
  die.innerHTML = DIE_SVG + ' Random';
  die.onclick = () => {
    if (!cur) return;
    const now = st().film || '';
    const pool = [...filmTiles].filter(([key, t]) => key !== '' && key !== now && !t.btn.hidden);
    if (!pool.length) return;
    const [key, t] = pool[Math.floor(Math.random() * pool.length)];
    set({ film: key });
    lookPicked(key);
    t.btn.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  };
  kinds.append(die);
  for (const [k, label] of KINDS) {
    const b = document.createElement('button');
    b.textContent = label; b.dataset.kind = k; b.className = k === filmKind ? 'on' : '';
    b.onclick = () => { filmKind = k; $('#filmsearch').value = ''; kinds.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b)); showKinds(); queueFilmThumbs(); };
    kinds.append(b);
  }
}
function buildFilms(films) {
  const grid = $('#films');
  grid.textContent = '';
  filmTiles.clear(); camTile = null;
  // A to Z by name, numbers as numbers (Kodachrome 25, 64, 200), whatever order the looks file has them in
  const az = [...films].sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true, sensitivity: 'base' }));
  for (const f of [{ key: '', name: 'No film', kind: 'all' }, ...az]) {
    const btn = document.createElement('button');
    btn.className = 'film'; btn.title = f.name + (f.iso ? ` · ISO ${f.iso}` : ''); btn.dataset.key = f.key;
    const c = document.createElement('canvas'); c.width = 3; c.height = 2;
    btn.append(c);
    const span = document.createElement('span'); span.textContent = f.name; btn.append(span);   // the maker too (the owner, v1.22.3: "who makes APX 25?")
    // one group per look (the owner: "I don't want duplicates in different categories"): Fujifilm cameras' own
    // film simulations under Fujifilm camera (mockup B), infrared films under Infrared, otherwise the film's kind
    btn.dataset.kind = FUJI_CAM.test(f.key) ? 'fuji' : /infrared|aerochrome/i.test(f.name) ? 'ir' : f.kind.split(' ').pop();
    btn.onclick = () => {
      if (held) { held = false; return; }      // a press-and-hold only tried it
      tryLook(null);
      if (sideBySide()) { cmpFilm = f.key; syncCompare(); requestRender(); return; }
      set({ film: f.key || null });
      lookPicked(f.key);
    };
    // try it before picking it (mockup 4A): the mouse resting on it, or a finger held on it
    btn.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') tryLook(f.key, 120); });
    btn.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') tryLook(null); });
    btn.addEventListener('pointerdown', (e) => {
      held = false;
      if (e.pointerType === 'mouse') return;
      const x = e.clientX, y = e.clientY;
      clearTimeout(holdT);
      holdT = setTimeout(() => { held = true; tryLook(f.key); }, 400);
      btn.onpointermove = (m) => { if (Math.hypot(m.clientX - x, m.clientY - y) > 10) clearTimeout(holdT); };
    });
    const letGo = () => { clearTimeout(holdT); btn.onpointermove = null; if (held) tryLook(null); };
    btn.addEventListener('pointerup', letGo);
    btn.addEventListener('pointercancel', () => { letGo(); held = false; });
    btn.addEventListener('contextmenu', (e) => { if (held || holdT) e.preventDefault(); });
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
  showKinds();
  syncUi();
  queueFilmThumbs();
}
// a look being tried (hovered or held): drawn in place of the photo's own, nothing kept; null when none
let trying = null, held = false, holdT = 0;
function tryLook(key, wait = 0) {
  clearTimeout(tryLook.t);
  if (key === null) {
    if (trying === null) return;
    trying = null; $('#trylook').hidden = true; requestRender();
    return;
  }
  tryLook.t = setTimeout(() => {
    if (!cur?.img || (st().film || '') === key) { if (trying !== null) tryLook(null); return; }
    trying = key;
    $('#trylook').textContent = key ? `Trying ${lookName(key)}` : 'Trying no film';
    $('#trylook').hidden = false;
    requestRender();
  }, wait);
}
// The film simulation set in the camera (Fujifilm RAFs: tiff.js fujiSim): its look goes first in the
// grid, marked IN CAMERA (on the edge beside the frame number in the contact theme), for the photo on
// screen; back in its place for another photo. Only marked: nothing is applied (the owner picked this).
let camTile = null;
function markCameraLook() {
  const sim = cur?.img?.meta?.sim, t = (sim && filmTiles.get(sim.film)) || null;
  if (t === camTile) return;
  if (camTile) {
    const { btn } = camTile, keys = [...filmTiles.keys()], next = keys[keys.indexOf(btn.dataset.key) + 1];
    btn.querySelector('.incam')?.remove();
    btn.title = btn.title.replace(/ · set in the camera$/, '');
    $('#films').insertBefore(btn, (next !== undefined && filmTiles.get(next)?.btn) || null);   // back in its place
  }
  camTile = t;
  if (!t) return;
  const mark = document.createElement('i');
  mark.className = 'incam'; mark.textContent = 'IN CAMERA';
  t.btn.append(mark);
  t.btn.title += ' · set in the camera';
  $('#films').prepend(t.btn);
}
// search: every word must appear in the name, ISO or group, ignoring case, accents, spaces and
// dashes, so "trix" finds Tri-X and "tmax 400" finds T-MAX 400. It looks in every group.
const squash = (v) => v.toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '');
const filmQuery = () => $('#filmsearch').value.toLowerCase().normalize('NFD').split(/[\s,]+/).map(squash).filter(Boolean);
function showKinds() {
  const q = filmQuery();
  let n = 0;
  for (const [key, t] of filmTiles) {
    const kinds = t.btn.dataset.kind.split(' ');
    if (q.length) {
      const text = squash(t.btn.title + ' ' + kinds.map((k) => KINDS.find(([id]) => id === k)?.[1] || '').join(' ')
        + (key === '' ? ' none original' : '') + (favs.has(key) ? ' favorite favourite' : ''));
      t.btn.hidden = !q.every((w) => text.includes(w));
    } else t.btn.hidden = !(filmKind === 'all' || key === '' || kinds.includes(filmKind) || (filmKind === 'fav' && favs.has(key)) || (filmKind === 'recent' && recent.includes(key)));
    t.btn.style.order = !q.length && filmKind === 'recent' ? (key === '' ? -1 : recent.indexOf(key)) : '';   // newest first
    if (!t.btn.hidden && key !== '') n++;
  }
  const total = filmTiles.size - 1;
  $('#kindcount').textContent = q.length ? (n ? `${n} of ${total} looks match` : 'No look matches')
    : filmKind === 'recent' ? (n ? `${n} look${n > 1 ? 's' : ''} used last` : 'The looks you use show here') : `${total} looks`;
  $('#filmkinds').classList.toggle('searching', q.length > 0);
  $('#tab-film').classList.toggle('searching', q.length > 0);   // the head stops staying put, so the matches can come up under the box
}
$('#filmsearch').addEventListener('input', () => { showKinds(); queueFilmThumbs(); });
// bring the box to the top of the panel, so the matches show under it
$('#filmsearch').addEventListener('focus', () => setTimeout(() => $('#filmsearch').scrollIntoView({ block: 'start', behavior: 'smooth' }), 50));
$('#filmsearch').addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && e.target.value) { e.target.value = ''; showKinds(); queueFilmThumbs(); e.stopPropagation(); }
  else if (e.key === 'Enter') {   // Enter picks the first match
    const first = [...filmTiles].find(([key, t]) => key !== '' && !t.btn.hidden);
    if (first) first[1].btn.click();
  }
});

// favorite looks and your own presets: small lists kept in this browser (localStorage)
const keep = (name, fallback) => { try { return JSON.parse(localStorage.getItem('filmlab.' + name)) ?? fallback; } catch { return fallback; } };
const store = (name, v) => { try { localStorage.setItem('filmlab.' + name, JSON.stringify(v)); } catch { /* private mode */ } };
const favs = new Set(keep('favs', []));
let recent = keep('recent', []);
function toggleFav(key) {
  favs.has(key) ? favs.delete(key) : favs.add(key);
  store('favs', [...favs]);
  filmTiles.get(key)?.btn.classList.toggle('fav', favs.has(key));
  showKinds();
  syncUi();
  toast(favs.has(key) ? 'Added to ★ Favorites.' : 'Removed from Favorites.', 2000);
}
$('#favbtn').onclick = () => { if (cur?.settings.film) toggleFav(cur.settings.film); };
// sections that fold away: tap the header; remembered in this browser
document.querySelectorAll('[data-fold]').forEach((h) => {
  const targets = h.dataset.targets.split(',').map((s) => $(s));
  const key = 'fold.' + h.dataset.fold;
  const show = (folded) => {
    targets.forEach((t) => t.classList.toggle('folded', folded));
    h.classList.toggle('folded', folded);
    h.setAttribute('aria-expanded', String(!folded));
    if (!folded) requestAnimationFrame(() => { if (typeof drawCurve === 'function') drawCurve(); });
  };
  show(!!keep(key, h.classList.contains('folded')));          // class folded in the page: folded at first
  h.onclick = () => { const f = !h.classList.contains('folded'); store(key, f); show(f); };
});
let presets = keep('presets', []);
const PRESET_SKIP = new Set(['lensPick', 'lensFocal', 'lensAperture', 'removals', 'lensBlur', 'auto', 'masks', 'rotate', 'flip', 'straighten', 'aspect', 'crop', 'cropX', 'cropY', 'half']);
let presetFilter = '';
function buildPresets() {
  const box = $('#presets');
  box.textContent = '';
  // many presets (an imported pack): a box to find them, and the list scrolls
  if (presets.length > 12) {
    const f = document.createElement('input');
    f.type = 'search'; f.className = 'presetfilter'; f.placeholder = `Find a preset (${presets.length})`; f.value = presetFilter;
    f.setAttribute('aria-label', 'Find a preset');
    f.oninput = () => { presetFilter = f.value; showPresets(); };
    box.append(f);
  }
  box.classList.toggle('many', presets.length > 12);
  presets.forEach((p, i) => {
    const b = document.createElement('button');
    b.textContent = p.name; b.title = 'Apply this preset (right-click or long-press to delete)';
    b.className = 'preset';
    b.onclick = () => { const { fxSeed, dustSeed, castSeed, ...ps } = p.settings; set({ ...ps, auto: null }); };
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
    const name = prompt('Name this preset (film look, grain, light, color and detail; not crop or masks):', st().film ? filmTiles.get(st().film)?.btn.title.split(' · ')[0] : 'My look');
    if (!name) return;
    const settings = Object.fromEntries(Object.entries(st()).filter(([k]) => !PRESET_SKIP.has(k)));
    presets = [...presets.filter((p) => p.name !== name), { name, settings }];
    store('presets', presets); buildPresets();
    toast(`Saved "${name}". Click it to apply to any photo.`);
  };
  box.append(add);
  const imp = document.createElement('label');
  imp.className = 'add'; imp.tabIndex = 0; imp.role = 'button';
  imp.title = 'Lightroom or Camera Raw presets: .xmp, .lrtemplate, or a .zip of them';
  imp.innerHTML = '<input type="file" accept=".xmp,.lrtemplate,.zip" multiple hidden>+ Import Lightroom presets';
  imp.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); imp.querySelector('input').click(); } };
  imp.querySelector('input').onchange = (e) => { importPresets([...e.target.files]); e.target.value = ''; };
  box.append(imp);
  if (presetFilter && presets.length > 12) {
    const delShown = document.createElement('button');
    delShown.className = 'add'; delShown.id = 'presetdelshown';
    delShown.onclick = () => {
      const gone = presets.filter((p) => presetMatch(p));
      if (!gone.length || !confirm(`Delete the ${gone.length} preset${gone.length === 1 ? '' : 's'} shown?`)) return;
      presets = presets.filter((p) => !presetMatch(p)); presetFilter = '';
      store('presets', presets); buildPresets();
    };
    box.append(delShown);
  }
  showPresets();
}
const presetMatch = (p) => { const q = presetFilter.trim().toLowerCase(); return !q || q.split(/\s+/).every((w) => p.name.toLowerCase().includes(w)); };
function showPresets() {
  const btns = [...$('#presets').querySelectorAll('button.preset')];
  btns.forEach((b, i) => { b.hidden = !presetMatch(presets[i]); });
  const n = btns.filter((b) => !b.hidden).length;
  const d = $('#presetdelshown');
  if (d) { d.hidden = !presetFilter.trim() || !n; d.textContent = `Delete these ${n}`; }
  else if (presetFilter.trim() && presets.length > 12) { buildPresets(); $('#presets .presetfilter')?.focus(); }
}
async function importPresets(files) {
  try {
    const { readPresets } = await import('./lrpreset.js');
    const { presets: got, skipped, failed } = await readPresets(files);
    if (!got.length) { toast('No Lightroom presets found in that.' + (failed ? ' (Profiles and other files are not presets.)' : ''), 6000); return; }
    const names = new Set(got.map((p) => p.name));
    presets = [...presets.filter((p) => !names.has(p.name)), ...got];
    store('presets', presets); buildPresets();
    toast(`Imported ${got.length} preset${got.length === 1 ? '' : 's'}. Click one to apply it.`
      + (skipped.length ? ` Left out (Filmlab has no match): ${skipped.join(', ')}.` : ''), 9000);
  } catch (e) { toast('Could not import: ' + e.message, 6000); }
}
buildPresets();

for (const [name] of Object.entries(ASPECTS)) {
  const b = document.createElement('button');
  b.textContent = name === 'original' ? 'Free' : name; b.dataset.aspect = name;
  b.title = name === 'original' ? 'Drag the edges and corners to any shape' : `Keeps the crop at ${name}`;
  b.onclick = () => setAspect(name);
  $('#aspects').append(b);
}
for (const [key, label] of [[null, 'None'], ...Object.entries(BORDERS).map(([k, b]) => [k, b.label])]) {
  const b = document.createElement('button');
  b.textContent = label; b.dataset.border = key ?? '';
  b.onclick = () => set({ border: key });
  $('#borders').append(b);
}

const tabPlace = {};      // where each tab was scrolled to, so coming back to it lands in the same place
document.querySelectorAll('.tabs button').forEach((b) => b.onclick = () => {
  const panel = $('#panel'), was = activeTab();
  if (was && was !== b.dataset.tab) tabPlace[was] = panel.scrollTop;
  document.querySelectorAll('.tabs button').forEach((x) => x.classList.toggle('on', x === b));
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('on', t.id === 'tab-' + b.dataset.tab));
  if (was !== b.dataset.tab && tabPlace[b.dataset.tab] != null) panel.scrollTop = tabPlace[b.dataset.tab];
  else if (was !== b.dataset.tab && panel.scrollTop > tabsTop()) panel.scrollTop = tabsTop();   // a new tab starts under the tabs
  if (b.dataset.tab === 'film') queueFilmThumbs();
  if (b.parentElement.scrollWidth > b.parentElement.clientWidth) b.scrollIntoView({ inline: 'nearest', block: 'nearest', behavior: 'smooth' });
  requestRender();
});
// phones: the tab row scrolls sideways; fade the side that has more
{
  const tabs = $('#panel > .tabs');
  const edge = () => {
    const over = tabs.scrollWidth - tabs.clientWidth;
    tabs.classList.toggle('more-l', over > 1 && tabs.scrollLeft > 1);
    tabs.classList.toggle('more-r', over > 1 && tabs.scrollLeft < over - 1);
  };
  tabs.addEventListener('scroll', edge, { passive: true });
  new ResizeObserver(edge).observe(tabs);
}

// ------------------------------------------------------------------ state

// a preset's white balance in kelvin (from Lightroom): temp/tint for this RAW, nothing for other photos
function kelvinPatch(patch) {
  const { kelvin, kelvinTint = 0, ...rest } = patch;
  const wb = cur.img?.meta?.wb, r = wb && kelvin && slidersFor(wb, kelvin);
  if (r) { rest.temp = r.temp; rest.tint = r.tint + kelvinTint; }
  return rest;
}

const items = [];          // { id, file, key, settings, img, lens, thumb, el, history, future, selected }
let cur = null;
let clip = null;           // copied edits
let neutral = false;

const st = () => cur.settings;

// Each photo's light leak, dust and scratches are its own: when they are turned on for a photo still on the
// default pattern, it gets a random one, so photos don't all share the same leak (paste and presets keep it).
const newSeed = () => 2 + Math.floor(Math.random() * 996);   // small: the shader multiplies it in 32-bit floats
function ownFx(before, after) {
  if (!(before.leak || before.dust) && (after.leak || after.dust) && (after.fxSeed ?? 1) === 1) after.fxSeed = newSeed();
  if (after.expired && after.castSeed == null) after.castSeed = newSeed();   // expired film: this roll's own random cast
  return after;
}
// how a RAW is decoded depends on two settings: highlight recovery and (a ProRAW with one) Apple's tone map.
// The tone map is only asked for when the file has one (img.meta.toneMap), so a photo without it never decodes again.
const decodeOpts = (s) => ({ recover: !!s.recover, toneMap: !!s.appleTone });
const sameDecode = (img, s) => !!img.recover === !!s.recover && !!img.toneMap === (!!s.appleTone && !!img.meta?.toneMap);
function set(patch, record = true) {
  if (!cur) return;
  if ('kelvin' in patch) patch = kelvinPatch(patch);
  cur.settings = ownFx(cur.settings, { ...cur.settings, ...patch });
  dropStaleJob();
  if (('recover' in patch || 'appleTone' in patch) && cur.img?.raw && !sameDecode(cur.img, cur.settings)) redecode(cur);
  else if (needsFix(cur)) refix(cur);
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

// Ask the browser to keep Filmlab's storage for good, once, at the first edit: without it Safari
// clears a site's data after 7 days without a visit (not for the Home Screen app) and Chrome may
// clear it when the disk is nearly full. Chrome and Safari decide by themselves; Firefox asks.
let keepAsked = false;
function keepStorage() {
  if (keepAsked || !navigator.storage?.persist) return;
  keepAsked = true;
  navigator.storage.persisted().then((yes) => yes || navigator.storage.persist()).catch(() => {});
}
const saveTimers = new Map();
function persist(item) {
  keepStorage();
  clearTimeout(saveTimers.get(item));
  saveTimers.set(item, setTimeout(() => {
    saveEdit(item.key, item.settings);
    saveHistory(item);
    item.el.querySelector('.edited').hidden = !isEdited(item.settings);
    refreshStripThumb(item);
  }, 500));
}
// History is kept too (the last HIST_KEEP steps each way), so Undo and the History list carry
// on after a reload. A very long list (big brush or remove-object strokes) keeps fewer steps.
const HIST_KEEP = 50;
function saveHistory(item) {
  let n = HIST_KEEP, v;
  do {
    v = { history: item.history.slice(-n), future: item.future.slice(-n), earlier: !!item.earlier };
    n = Math.floor(n / 2);
  } while (n >= 2 && JSON.stringify(v).length > 4e6);
  saveCached('hist', item.key, v);
}
async function loadHistory(item) {
  const v = (await loadCached('hist', item.key))?.value;
  const full = (e) => ({ ...DEFAULTS, ...e });
  if (v?.history?.length) {
    item.history = v.history.map(full);
    item.future = (v.future || []).map(full);
    item.earlier = !!v.earlier;
    // the edit was saved after its History (the page closed before History's save): the edit is the last step
    if (JSON.stringify(item.history[item.history.length - 1]) !== JSON.stringify(item.settings)) { item.history.push({ ...item.settings }); item.future = []; }
  }
  // History always starts from the untouched photo: edits kept from before come in as a step of
  // their own ("Earlier edits"), so Undo, or deleting that step, takes them away.
  if (isEdited(item.history[0])) { item.history.unshift({ ...DEFAULTS }); item.earlier = true; }
}
const isEdited = (s) => Object.keys(DEFAULTS).some((k) => k !== 'lensAuto' && k !== 'auto' && JSON.stringify(s[k] ?? DEFAULTS[k]) !== JSON.stringify(DEFAULTS[k]));

function updateUndo() {
  $('#undo').disabled = !cur || cur.history.length < 2;
  $('#redo').disabled = !cur || !cur.future.length;
  syncHistory();
}

// ---- history list: every step of this session's edit, newest at the top; tap one to go back
// (or forward) to it. Steps after it stay below, greyed, until the next change.
const STEP_NAMES = {
  film: 'Film look', auto: 'Auto', curve: 'Tone curve', tone: 'Split toning', grade: 'Color grading', bw: 'Black & white',
  mix: 'Color mixer', masks: 'Masks', spots: 'Spots', removals: 'Remove objects', lensBlur: 'Lens blur', crop: 'Crop',
  aspect: 'Aspect ratio', half: 'Diptych framing', rotate: 'Rotate', flip: 'Flip', border: 'Border', negative: 'Film negative', recover: 'Recover highlights', appleTone: "Apple's tone map",
  mist: 'Diffusion filter', lensAuto: 'Lens profile', lensPick: 'Lens profile', lensFocal: 'Lens focal length', lensAperture: 'Lens aperture', fxSeed: 'Light leak pattern', dustSeed: 'Dust pattern', kelvin: 'White balance',
  format: 'Film format', push: 'Push / pull', expired: 'Expired film', castSeed: 'Expired film cast',
};
// every setting a step changed, "name: before → after", for the History tooltip and Reset's message
const SETTING_NAMES = { format: 'Film format', push: 'Push / pull', expired: 'Expired film', castSeed: 'Expired film cast', lensPick: 'Lens profile', lensFocal: 'Lens focal length', lensAperture: 'Lens aperture', mist: 'Diffusion filter', mistAmt: 'Diffusion strength', lensAuto: 'Automatic lens correction', aspect: 'Aspect ratio', crop: 'Crop', half: 'Diptych framing', straighten: 'Straighten', rotate: 'Rotate', flip: 'Flip', vertical: 'Vertical perspective', horizontal: 'Horizontal perspective', border: 'Border', curve: 'Tone curve', grade: 'Color grading', mix: 'Color mixer', tone: 'Split toning', masks: 'Masks', spots: 'Spots', removals: 'Removed objects', lensBlur: 'Lens blur', negative: 'Film negative', recover: 'Recover highlights', appleTone: "Apple's tone map", film: 'Film look', bw: 'Black & white', fxSeed: 'Light leak pattern', dustSeed: 'Dust pattern' };
function changeList(a, b) {
  const show = (k, v) => {
    if (v == null || (Array.isArray(v) && !v.length)) return 'none';
    if (typeof v === 'boolean') return v ? 'on' : 'off';
    if (k === 'film') return R.filmByKey?.[v]?.name || v;
    if (k === 'lensPick') return String(v).split('|')[1] || v;
    if (k === 'lensFocal') return v ? `${v} mm` : 'from the file';
    if (k === 'lensAperture') return v ? `f/${v}` : 'from the file';
    if (k === 'rotate') return `${v * 90}°`;
    if (k === 'format') return FORMATS[v]?.name.replace(/ \(.*\)$/, '') || v;
    if (k === 'push') return pushName(v || 0);
    if (k === 'expired') return expName(v || 0);
    if (k === 'castSeed') return v == null ? 'none' : castOf(v).name;
    if (k === 'crop') return 'cropped';
    const d = Object.values(SLIDERS).flat().find((x) => x.key === k);
    if (d && typeof v === 'number') return d.fmt(v);
    if (typeof v === 'number' || typeof v === 'string') return String(v);
    return Array.isArray(v) ? `${v.length}` : 'set';
  };
  const label = (k) => SETTING_NAMES[k] || Object.values(SLIDERS).flat().find((x) => x.key === k)?.label.replace(/ \(.*\)$/, '') || k;
  return Object.keys({ ...DEFAULTS, ...a, ...b }).filter((k) => k !== 'auto' && JSON.stringify(a[k] ?? DEFAULTS[k]) !== JSON.stringify(b[k] ?? DEFAULTS[k]))
    .map((k) => `${label(k)}: ${show(k, a[k] ?? DEFAULTS[k])} → ${show(k, b[k] ?? DEFAULTS[k])}`);
}
function stepName(a, b) {
  if (!a) return 'Opened';
  const keys = Object.keys({ ...a, ...b }).filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]));
  if (!keys.length) return 'No change';
  if (Object.keys(DEFAULTS).every((k) => JSON.stringify(b[k] ?? DEFAULTS[k]) === JSON.stringify(DEFAULTS[k]))) return 'Reset all edits';
  if (keys.includes('auto')) return b.auto ? 'Auto' : 'Auto off';
  const more = keys.length > 1 ? ` and ${keys.length - 1} more` : '';
  if (keys.includes('film')) return (b.film ? `Film: ${R.filmByKey?.[b.film]?.name || b.film}` : 'No film') + more;
  if (keys.length === 1 && keys[0] === 'masks') return maskStep(a.masks || [], b.masks || []);
  const named = (k) => {
    for (const list of Object.values(SLIDERS)) {
      const d = list.find((x) => x.key === k);
      if (d) return `${d.name || d.label.replace(/ \(.*\)$/, '')} ${typeof b[k] === 'number' ? d.fmt(b[k]) : ''}`.trim();
    }
    return STEP_NAMES[k] || k;
  };
  return keys.length > 2 ? `${named(keys[0])} and ${keys.length - 1} more` : keys.map(named).join(', ');
}
function maskStep(a, b) {
  if (b.length > a.length) return `Add ${maskTitle(b[b.length - 1], b.length - 1)}`;
  if (b.length < a.length) { const i = a.findIndex((m, j) => JSON.stringify(m) !== JSON.stringify(b[j])); return `Delete ${maskTitle(a[i], i)}`; }
  const i = b.findIndex((m, j) => JSON.stringify(m) !== JSON.stringify(a[j]));
  if (i < 0) return 'Masks';
  const m0 = a[i], m1 = b[i];
  const ch = Object.keys({ ...m0, ...m1 }).filter((k) => JSON.stringify(m0[k]) !== JSON.stringify(m1[k]));
  const what = ch.map((k) => {
    const d = MASK_SLIDERS.find((x) => x.key === k);
    if (d) return `${d.label.replace(/ \(.*\)$/, '')} ${typeof m1[k] === 'number' ? d.fmt(m1[k]) : ''}`.trim();
    return { invert: m1.invert ? 'inverted' : 'not inverted', strokes: 'painted', a: 'moved', hue: m1.hue >= 0 ? 'color picked' : 'any color' }[k] || k;
  });
  const uniq = [...new Set(what)];
  return `${maskTitle(m1, i)}: ${uniq.length > 2 ? `${uniq[0]} and ${uniq.length - 1} more` : uniq.join(', ')}`;
}
function syncHistory() {
  const box = $('#histlist');
  if (!cur || box.hidden) return;
  const all = [...cur.history, ...[...cur.future].reverse()], at = cur.history.length - 1;
  const sig = cur.id + '|' + all.length + '|' + at;
  if (box.dataset.sig === sig) return;
  box.dataset.sig = sig;
  box.textContent = '';
  for (let n = all.length - 1; n >= 0; n--) {
    const li = document.createElement('li'), b = document.createElement('button');
    b.type = 'button';
    b.textContent = n === 0 && cur.earlier ? 'Original' : n === 1 && cur.earlier && !isEdited(all[0]) ? 'Earlier edits' : stepName(all[n - 1], all[n]);
    if (n > 0) b.title = changeList(all[n - 1], all[n]).join('\n');
    li.className = n === at ? 'on' : n > at ? 'undone' : '';
    if (n === at) b.setAttribute('aria-current', 'step');
    b.onclick = () => jumpTo(n);
    li.append(b);
    if (n > 0) {
      const x = document.createElement('button');
      x.type = 'button'; x.className = 'histdel'; x.textContent = '×';
      x.title = `Delete this step (${b.textContent}); later changes stay`; x.setAttribute('aria-label', x.title);
      x.onclick = () => deleteStep(n);
      li.append(x);
    }
    box.append(li);
  }
}
// Delete one step: take out just that change, and replay the steps after it on top, so
// what you did later stays (a later step that set the same slider still wins).
function deleteStep(n) {
  if (!cur || n < 1) return;
  const all = [...cur.history, ...[...cur.future].reverse()], at = cur.history.length - 1;
  if (n >= all.length) return;
  const out = all.slice(0, n);
  for (let k = n + 1; k < all.length; k++) {
    const next = { ...out[out.length - 1] }, a = all[k - 1], b = all[k];
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
      if (JSON.stringify(a[key]) === JSON.stringify(b[key])) continue;
      if (key in b) next[key] = b[key]; else delete next[key];
    }
    out.push(next);
  }
  const at2 = n <= at ? at - 1 : at;
  cur.history = out.slice(0, at2 + 1);
  cur.future = out.slice(at2 + 1).reverse();
  cur.settings = { ...cur.history[cur.history.length - 1] };
  after();
}
function jumpTo(n) {
  if (!cur) return;
  while (cur.history.length - 1 > n) cur.future.push(cur.history.pop());
  while (cur.history.length - 1 < n && cur.future.length) cur.history.push(cur.future.pop());
  cur.settings = { ...cur.history[cur.history.length - 1] };
  after();
}
// Snapshots, History, Keywords: three small buttons under Auto, each opening its box (one at a
// time), so they take one line above the tabs; all closed at first
function openDrawer(id, on) {
  document.querySelectorAll('.drawerbtn').forEach((b) => {
    const open = b.dataset.drawer === id ? on : false;
    b.classList.toggle('on', open);
    b.setAttribute('aria-expanded', String(open));
    $('#' + b.dataset.drawer).hidden = !open;
  });
  if (id === 'histlist' && on) { $('#histlist').dataset.sig = ''; syncHistory(); }
}
document.querySelectorAll('.drawerbtn').forEach((b) => { b.onclick = () => openDrawer(b.dataset.drawer, b.getAttribute('aria-expanded') !== 'true'); });
function undo() {
  if (!cur || cur.history.length < 2) return;
  const gone = cur.history.pop();
  cur.future.push(gone);
  cur.settings = { ...cur.history[cur.history.length - 1] };
  after();
  toast(`Undone: ${stepName(cur.settings, gone)}`, 1800);
}
function redo() {
  if (!cur || !cur.future.length) return;
  const back = cur.future.pop();
  toast(`Redone: ${stepName(cur.history[cur.history.length - 1], back)}`, 1800);
  cur.history.push(back);
  cur.settings = { ...back };
  after();
}
function after() {
  dropStaleJob();
  if (cur.img?.raw && !sameDecode(cur.img, cur.settings)) redecode(cur);
  else if (needsFix(cur)) refix(cur);
  syncUi(); requestRender(); persist(cur); queueFilmThumbs(); updateUndo();
}

// a dot on each tab that holds an edit, so a crop or straighten made earlier is not a surprise
const TAB_KEYS = {
  film: ['film', 'strength', 'format', 'push', 'expired', 'castSeed', 'grain', 'halation', 'leak', 'dust', 'border', 'vigAmount', 'vigMid', 'vigRound', 'vigFeather'],
  light: ['exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks', 'texture', 'clarity', 'dehaze', 'curve', 'recover', 'appleTone'],
  color: ['temp', 'tint', 'vibrance', 'saturation', 'bw', 'mix', 'tone', 'grade', 'negative'],
  detail: ['aiDenoise', 'nrLuma', 'nrColor', 'sharpen', 'lensBlur'],
  local: ['masks', 'spots', 'removals'],
  lens: ['lensAuto', 'lensPick', 'lensFocal', 'lensAperture', 'distortion', 'vignette', 'fringe'],
  filters: ['mist', 'mistAmt'],
  crop: ['rotate', 'flip', 'straighten', 'aspect', 'crop', 'cropX', 'cropY', 'half', 'vertical', 'horizontal'],
};
function syncTabDots(s) {
  for (const [tab, keys] of Object.entries(TAB_KEYS)) {
    const b = $(`.tabs button[data-tab=${tab}]`), ch = changeList(Object.fromEntries(keys.map((k) => [k, DEFAULTS[k]])), Object.fromEntries(keys.map((k) => [k, s[k]])));
    b.classList.toggle('edited', ch.length > 0);
    b.dataset.changes = ch.join('\n');
    b.title = (b.dataset.tip ??= b.title || '') + (ch.length ? `${b.dataset.tip ? '\n\n' : ''}Changed here:\n${ch.join('\n')}` : '');
  }
}
function syncKelvin(s) {
  const { el, out } = sliderEls.temp, k = el.querySelector('.kelvin'), wb = cur.img?.meta?.wb;
  const on = !!wb && !s.negative;
  k.hidden = !on; out.hidden = on;
  if (!on) return;
  const T = Math.round(kelvinOf(wb, s.temp || 0) / 50) * 50;
  if (document.activeElement !== k) k.value = T;
  k.title = `${T} K. As shot: ${Math.round(kelvinOf(wb, 0) / 50) * 50} K. Type a temperature (e.g. 3200 for tungsten light, 5500 daylight, 6500 shade), or drag the slider.`;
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
  for (const { b, keys } of Object.values(groupResets)) b.hidden = !keys.some((k) => (s[k] ?? DEFAULTS[k]) !== DEFAULTS[k]);
  syncKelvin(s);
  syncTabDots(s);
  $('#fullpic').hidden = !s.crop && !(s.aspect && s.aspect !== 'original');
  sliderEls.cropX.el.hidden = sliderEls.cropY.el.hidden = true;   // older edits only: the frame is dragged now
  const on = R.same?.[s.film] || s.film || '';     // an edit made with a look since dropped as a copy
  for (const [key, t] of filmTiles) t.btn.classList.toggle('on', on === key);
  markCameraLook();
  // the film's own sliders: always shown, usable once a look is picked
  for (const k of ['strength', 'grain', 'halation']) { sliderEls[k].input.disabled = !s.film; sliderEls[k].el.classList.toggle('off', !s.film); }
  $('#s-format').value = FORMATS[s.format] ? s.format : '35';
  $('#s-format').disabled = !s.film; $('.formatrow').classList.toggle('off', !s.film);
  for (const b of document.querySelectorAll('#pushsteps button')) { b.classList.toggle('on', +b.dataset.push === (s.push || 0)); b.disabled = !s.film; }
  $('.pushrow').classList.toggle('off', !s.film);
  const lookNow = s.film ? R.filmByKey?.[R.same?.[s.film] || s.film] : null;
  $('#pushnote').textContent = pushNote(s.push || 0, lookNow);
  for (const b of document.querySelectorAll('#expsteps button')) { b.classList.toggle('on', +b.dataset.exp === (s.expired || 0)); b.disabled = !s.film; }
  $('.exprow').classList.toggle('off', !s.film);
  $('#dice-cast').disabled = !s.film || !s.expired || !!lookNow?.mono;
  $('#expnote').textContent = expNote(s.expired || 0, lookNow, s.castSeed);
  for (const k of ['vigMid', 'vigRound', 'vigFeather']) sliderEls[k].el.classList.toggle('off', !s.vigAmount);
  syncFilters(s);
  $('#bw').checked = !!s.bw;
  $('#mixhead').textContent = s.bw ? 'Black & white mix' : 'Color mixer';
  $('#filmhint').hidden = !!s.film;
  for (const k of ['leak', 'dust']) $(`#dice-${k}`).disabled = !s[k];
  $('#negon').checked = !!s.negative;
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
  $('#appletone').checked = !!s.appleTone;
  $('#appletonerow').hidden = !cur.img?.meta?.toneMap;
  syncMasks();
  drawCurve();
  syncMix();
  syncGrade();
  syncSpots(); syncRemove(); syncLens(); syncLensPick();
  $('#auto').classList.toggle('on', !!s.auto);
  $('#auto').setAttribute('aria-pressed', String(!!s.auto));
  $('#auto').textContent = s.auto ? 'Auto ✓' : 'Auto';
  syncAutoNote(s);
  $('#paste').disabled = !clip;
  $('#pastesel').disabled = !clip;
  syncSnaps();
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
const cropMode = () => !!cur && activeTab() === 'crop';

function layout() {
  const box = $('#viewer').getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const W = Math.max(1, Math.round(box.width * dpr)), H = Math.max(1, Math.round(box.height * dpr));
  if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
  const s = viewSt(), img = cur.img;
  const g = geometry(s, img.width, img.height);
  const fs = (img.fullW || img.width) / img.width;
  const FW = g.outW * fs, FH = g.outH * fs;              // the whole output at full resolution
  // crop view (the owner picked mockup A): the frame fills the view, in the middle, and the photo slides
  // under it, dimmed outside. While an edge or corner is dragged the photo holds still (cropHold: the view's
  // middle in oriented picture px and its device px per oriented px), then it eases back to fill (cropEase).
  const ux = [0, 1], vy = [0, 1];
  const pad = (cropMode() ? 56 : 16) * dpr;
  const fit = Math.min((W - pad) / FW, (H - pad) / FH);
  const zoomed = view.zoom !== 'fit' && !cropMode();
  let scale = zoomed ? view.zoom : fit;
  let cx = (ux[0] + ux[1]) / 2, cy = (vy[0] + vy[1]) / 2;
  if (cropMode() && cropHold) {
    scale = cropHold.k * g.cw / (FW * g.z);
    cx = 0.5 + (cropHold.X - g.Wo / 2 - g.cx) * g.z / g.cw;
    cy = 0.5 + (cropHold.Y - g.Ho / 2 - g.cy) * g.z / g.ch;
  } else if (cropMode() && cropEase) {
    const t = Math.min(1, (performance.now() - cropEase.t0) / 220), e = 1 - (1 - t) ** 3;
    const s0 = cropEase.scale, c0 = cropEase.c;
    scale = s0 * (scale / s0) ** e; cx = c0[0] + (cx - c0[0]) * e; cy = c0[1] + (cy - c0[1]) * e;
    if (t < 1) requestRender(); else cropEase = null;
  }
  const uw = W / (FW * scale), uh = H / (FH * scale);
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
  if (sideBySide()) { R.clear(viewBg()); drawSideBySide(); } else R.render(viewSt(), cur.lens, {
    w: shown.W, h: shown.H, view: shown.rect, virt: [shown.FW * shown.scale, shown.FH * shown.scale],
    outside: cropMode() ? 2 : 1, neutral, clipWarn, hires: hires && cur.full === R.fullOf,
    splitX: compare && !cropMode() && !sideBySide() ? Math.round(splitAt * shown.W) : -1,
    maskShow: activeTab() === 'local' && !spotMode && activeMask >= 0 && (showMask || drag?.mask || drag?.brush) ? activeMask : -1,
    bg: viewBg(),
  });
  placeSplit();
  drawLoupe();
  drawOverlays();
  updateZoomUi();
  queueHistogram();
  if (thumbJobs.length) requestRender();
}
window.addEventListener('resize', requestRender);

// The 100% loupe (mockup 4C): while Grain, Sharpening, Noise reduction or Texture is being dragged, a round
// window over the photo shows it at full size, at the spot last tapped on the photo (the middle until then).
const LOUPE_KEYS = ['grain', 'sharpen', 'nrLuma', 'nrColor', 'texture'];
let loupeOn = false, loupeAt = null;
function drawLoupe() {
  const el = $('#loupe');
  if (!loupeOn || !cur?.img || cropMode() || shown.scale >= 0.95) { el.hidden = true; return; }
  ensureFull(cur);
  const L = Math.round(130 * shown.dpr), [u, v] = loupeAt || [0.5, 0.5];
  const uw = L / shown.FW, uh = L / shown.FH;
  const px = R.render(viewSt(), cur.lens, { w: L, h: L, view: [u - uw / 2, v - uh / 2, uw, uh], virt: [shown.FW, shown.FH], read: true, hires: cur.full === R.fullOf, outside: 1, bg: viewBg() });
  if (el.width !== L) { el.width = L; el.height = L; }
  el.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(px.buffer), L, L), 0, 0);
  // over the spot, kept inside the photo's area
  const box = $('#viewer').getBoundingClientRect(), r = 65;
  const [x, y] = fromUv(u, v);
  el.style.left = `${Math.min(box.width - r - 6, Math.max(r + 6, x)) - r}px`;
  el.style.top = `${Math.min(box.height - r - 6, Math.max(r + 6, y)) - r}px`;
  el.hidden = false;
}
for (const k of LOUPE_KEYS) {
  sliderEls[k].input.addEventListener('pointerdown', () => { loupeOn = true; requestRender(); });
}
window.addEventListener('pointerup', () => { if (loupeOn) { loupeOn = false; requestRender(); } });
window.addEventListener('pointercancel', () => { if (loupeOn) { loupeOn = false; requestRender(); } });

// full resolution for zooming in: decoded once per photo, dropped when you move on
async function ensureFull(item) {
  if (item.full || item.fullLoading) return;
  item.fullLoading = true;
  updateZoomUi();
  try {
    const img = await decode(item.file, { full: true, maxLong: R.maxTex, ...decodeOpts(item.settings) });
    if (item !== cur) return;
    img.baseEV = item.img.baseEV;
    await withFixes(item, img, (done, total, text) => {
      item.fullMsg = text || `AI denoise, full size: ${done} of ${total}…`;
      updateZoomUi();
    });
    item.fullMsg = null;
    if (item !== cur) return;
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
  $('#zoomlevel').textContent = cur?.fullLoading ? cur.fullMsg || 'Loading full size…' : shown.zoomed ? `${pctNow}%` : '';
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
// the colour round the photo: the theme's --view, read once per theme
let viewBgKey = null, viewBgRgb = [0.08, 0.08, 0.08];
function viewBg() {
  const v = getComputedStyle(document.documentElement).getPropertyValue('--view').trim();
  if (v && v !== viewBgKey) {
    viewBgKey = v;
    const m = v.match(/^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i);
    if (m) viewBgRgb = m.slice(1).map((h) => parseInt(h, 16) / 255);
  }
  return viewBgRgb;
}
function drawOverlays() {
  const f = $('#cropframe');
  f.hidden = !cropMode();
  if (cropMode()) {
    const [x0, y0] = fromUv(0, 0), [x1, y1] = fromUv(1, 1);
    Object.assign(f.style, { left: `${x0}px`, top: `${y0}px`, width: `${x1 - x0}px`, height: `${y1 - y0}px` });
  }
  drawMaskOverlay();
}

let cropHold = null, cropEase = null;
// Crop: st.crop is the kept part of the (oriented) picture, [x0, y0, x1, y1] in 0..1. The frame's
// edges and corners resize it, inside moves it; a ratio (st.aspect) keeps its shape.
const ratioOf = (name, w, h) => {      // a preset follows the crop's orientation
  const r = ASPECTS[name] ?? null;
  return r === null ? null : (w < h && r > 1 ? 1 / r : r);
};
function cropRect(s = st()) {          // the crop as it is now, in oriented preview px (older edits used cropX/Y)
  const g = geometry({ ...s, straighten: 0, vertical: 0, horizontal: 0 }, cur.img.width, cur.img.height);
  const x0 = g.cx - g.cw / 2 + g.Wo / 2, y0 = g.cy - g.ch / 2 + g.Ho / 2;
  return { x0, y0, x1: x0 + g.cw, y1: y0 + g.ch, Wo: g.Wo, Ho: g.Ho };
}
const toCrop = (r) => {
  const c = [r.x0 / r.Wo, r.y0 / r.Ho, r.x1 / r.Wo, r.y1 / r.Ho].map((v) => Math.round(Math.min(1, Math.max(0, v)) * 1e5) / 1e5);
  return c[0] <= 0 && c[1] <= 0 && c[2] >= 1 && c[3] >= 1 ? null : c;
};
function setAspect(name) {
  if (!cur?.img) return;
  const r = cropRect(), { Wo, Ho } = r;
  let ratio = ratioOf(name, r.x1 - r.x0, r.y1 - r.y0);
  if (ratio !== null && name === st().aspect) ratio = 1 / ratio;     // the same ratio again: turn the frame
  if (ratio === null) { set({ aspect: name, crop: toCrop(r), cropX: 0, cropY: 0 }); return; }
  // the biggest crop of that shape round the present crop's centre
  const mx = (r.x0 + r.x1) / 2, my = (r.y0 + r.y1) / 2;
  let w = Wo, h = Wo / ratio;
  if (h > Ho) { h = Ho; w = Ho * ratio; }
  const x0 = Math.min(Wo - w, Math.max(0, mx - w / 2)), y0 = Math.min(Ho - h, Math.max(0, my - h / 2));
  set({ aspect: name, crop: toCrop({ x0, y0, x1: x0 + w, y1: y0 + h, Wo, Ho }), cropX: 0, cropY: 0 });
}
function cropHandle(x, y, tol) {       // [hx, hy]: -1/1 for the left/right (top/bottom) edge, 0 for none; null outside
  const [x0, y0] = fromUv(0, 0), [x1, y1] = fromUv(1, 1);
  const t = Math.min(tol, (x1 - x0) / 3, (y1 - y0) / 3);
  if (x < x0 - tol || x > x1 + tol || y < y0 - tol || y > y1 + tol) return null;
  const hx = Math.abs(x - x0) <= t ? -1 : Math.abs(x - x1) <= t ? 1 : 0;
  const hy = Math.abs(y - y0) <= t ? -1 : Math.abs(y - y1) <= t ? 1 : 0;
  if (!hx && !hy && (x < x0 || x > x1 || y < y0 || y > y1)) return null;
  return [hx, hy];
}
function cropCursor(x, y) {
  const [hx, hy] = cropHandle(x, y, 12) || [0, 0];
  return hx && hy ? (hx === hy ? 'nwse-resize' : 'nesw-resize') : hx ? 'ew-resize' : hy ? 'ns-resize' : drag?.crop ? 'grabbing' : 'grab';
}
function cropDown(x, y, tol) {
  const h = cropHandle(x, y, tol) || [0, 0];      // anywhere but an edge or corner: slide the photo
  const r = cropRect();
  if (h[0] || h[1]) {                              // resizing: the photo holds still on screen
    const g = shown.g;
    cropHold = { X: g.Wo / 2 + g.cx + (shown.rect[0] + shown.rect[2] / 2 - 0.5) * g.cw / g.z,
      Y: g.Ho / 2 + g.cy + (shown.rect[1] + shown.rect[3] / 2 - 0.5) * g.ch / g.z, k: shown.FW * shown.scale * g.z / g.cw };
  }
  return { crop: true, x, y, h, r, ratio: ratioOf(st().aspect, r.x1 - r.x0, r.y1 - r.y0) ? (r.x1 - r.x0) / (r.y1 - r.y0) : null };
}
function cropMove(x, y) {
  const { r, h: [hx, hy], ratio } = drag, { Wo, Ho } = r;
  const k = shown.dpr / shown.scale / shown.fs * shown.g.z;      // CSS px -> oriented preview px
  const dx = (x - drag.x) * k, dy = (y - drag.y) * k;
  let { x0, y0, x1, y1 } = r;
  if (!hx && !hy) {                    // slide the photo under the frame: the crop goes the other way
    const w = x1 - x0, hgt = y1 - y0;
    x0 = Math.min(Wo - w, Math.max(0, x0 - dx)); y0 = Math.min(Ho - hgt, Math.max(0, y0 - dy));
    x1 = x0 + w; y1 = y0 + hgt;
  } else {
    const m = Math.max(16, 0.04 * Math.min(Wo, Ho));
    if (hx < 0) x0 = Math.min(x1 - m, Math.max(0, x0 + dx));
    if (hx > 0) x1 = Math.max(x0 + m, Math.min(Wo, x1 + dx));
    if (hy < 0) y0 = Math.min(y1 - m, Math.max(0, y0 + dy));
    if (hy > 0) y1 = Math.max(y0 + m, Math.min(Ho, y1 + dy));
    if (ratio) {                       // keep the shape: grow from the opposite edge, or the middle
      let w = x1 - x0, hh = y1 - y0;
      if (hx && hy) { if (w / ratio > hh) hh = w / ratio; else w = hh * ratio; }
      else if (hx) hh = w / ratio; else w = hh * ratio;
      const mx = (r.x0 + r.x1) / 2, my = (r.y0 + r.y1) / 2;
      const aw = hx < 0 ? r.x1 : hx > 0 ? Wo - r.x0 : 2 * Math.min(mx, Wo - mx);
      const ah = hy < 0 ? r.y1 : hy > 0 ? Ho - r.y0 : 2 * Math.min(my, Ho - my);
      const f = Math.min(1, aw / w, ah / hh); w *= f; hh *= f;
      x0 = hx < 0 ? r.x1 - w : hx > 0 ? r.x0 : mx - w / 2; y0 = hy < 0 ? r.y1 - hh : hy > 0 ? r.y0 : my - hh / 2;
      x1 = x0 + w; y1 = y0 + hh;
    }
  }
  set({ crop: toCrop({ x0, y0, x1, y1, Wo, Ho }), cropX: 0, cropY: 0 }, false);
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
  if (pointers.size === 2) {               // pinch, or a two-finger tap (undo)
    if (drag?.brush) setMask({ strokes: drag.before }, false);
    if (drag?.holdT) clearTimeout(drag.holdT);
    if (drag?.held) hold(false);
    const [a, b] = [...pointers.values()];
    drag = { pinch: true, d0: Math.hypot(a[0] - b[0], a[1] - b[1]), z0: shown.zoomed ? shown.scale : shown.fit, t: performance.now(), tap: e.pointerType === 'touch' };
    // in Crop, twisting two fingers straightens (as in Photos on the iPhone)
    if (cropMode()) Object.assign(drag, { twist: true, a0: Math.atan2(b[1] - a[1], b[0] - a[0]), s0: st().straighten || 0 });
    return;
  }
  const [x, y] = pos(e);
  if (e.pointerType === 'touch') tapStart = { x, y, t: e.timeStamp };
  if (!cropMode()) { const [u, v] = toUv(x, y); if (u >= 0 && u <= 1 && v >= 0 && v <= 1) loupeAt = [u, v]; }
  if (picking) {
    ({ neg: pickBase, range: pickRange, focus: pickFocus, object: pickObject, objadd: pickObject, objsub: pickObject, removeobj: removeObject }[picking] || pickWhite)(x, y, picking);
    pointers.delete(e.pointerId); return;
  }
  if (activeTab() === 'local' && brushMode && st().masks?.[activeMask]) { drag = brushDown(x, y); return; }
  if (spotMode && activeTab() === 'local') { drag = spotPointerDown(x, y) ? { spot: true } : null; canvas.classList.toggle('grabbing', !!drag); return; }
  if (removeMode && activeTab() === 'local') { removePointerDown(x, y); drag = { remove: true }; return; }
  if (cropMode() && levelMode) { drag = { level: true, x0: x, y0: y, x, y }; drawLevel(); return; }
  if (cropMode()) drag = cropDown(x, y, e.pointerType === 'touch' ? 24 : 12);
  else if (activeTab() === 'local' && maskPointerDown(x, y)) drag = { mask: true };
  else if (shown.zoomed) drag = { pan: true, x, y, cx: view.cx, cy: view.cy };
  // a finger on the photo with nothing else to do: swipe to the next or previous photo, as in Photos
  // held still for a moment instead: the original, until the finger lifts (as the Before button)
  else if (e.pointerType === 'touch') {
    drag = { swipe: true, x, y };
    const d = drag;
    d.holdT = setTimeout(() => { if (drag === d && pointers.size === 1) { d.held = true; hold(true); } }, 350);
    return;
  }
  canvas.classList.toggle('grabbing', !!drag);
});
canvas.addEventListener('pointermove', (e) => {
  if (!pointers.has(e.pointerId)) { hoverCursor(e); return; }
  pointers.set(e.pointerId, pos(e));
  if (!drag) return;
  const [x, y] = pos(e);
  if (drag.swipe && !drag.held && Math.hypot(x - drag.x, y - drag.y) > 10) clearTimeout(drag.holdT);
  if (drag.pinch && pointers.size === 2) {
    const [a, b] = [...pointers.values()];
    if (drag.twist) {
      let d = (Math.atan2(b[1] - a[1], b[0] - a[0]) - drag.a0) * 180 / Math.PI;
      d = ((d + 540) % 360) - 180;
      if (!drag.turning && Math.abs(d) < 2) return;
      drag.turning = true; drag.tap = false;
      // a positive Straighten turns the picture anticlockwise; fingers turning clockwise turn it clockwise
      set({ straighten: Math.max(-45, Math.min(45, Math.round((drag.s0 - d) * 10) / 10)) }, false);
      return;
    }
    // fingers that barely move are a tap, not a zoom
    if (!drag.going && Math.abs(Math.hypot(a[0] - b[0], a[1] - b[1]) - drag.d0) < 10) return;
    drag.going = true; drag.tap = false;
    zoomAt(drag.z0 * Math.hypot(a[0] - b[0], a[1] - b[1]) / drag.d0, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
  } else if (drag.level) { drag.x = x; drag.y = y; drawLevel(); }
  else if (drag.crop) cropMove(x, y); else if (drag.mask) maskPointerMove(x, y);
  else if (drag.brush) { hoverAt = [x, y]; brushMove(x, y); }
  else if (drag.spot) spotPointerMove(x, y);
  else if (drag.remove) removePointerMove(x, y);
  else if (drag.pan) {
    view.cx = drag.cx - (x - drag.x) * shown.dpr / (shown.FW * shown.scale);
    view.cy = drag.cy - (y - drag.y) * shown.dpr / (shown.FH * shown.scale);
    requestRender();
  }
});
// a double tap with a finger zooms to 100% there, or back to the whole photo (iPhone Safari doesn't
// send dblclick for a canvas that handles its own touches)
let tapStart = null, lastTap = null, lastTouchEnd = 0;
function doubleTap(e) {
  if (e.pointerType !== 'touch' || e.type !== 'pointerup' || !tapStart || pointers.size !== 1 || cropMode()) { lastTap = null; return false; }
  const [x, y] = pos(e), now = e.timeStamp;      // when the finger lifted, not when this ran
  lastTouchEnd = performance.now();
  const still = Math.hypot(x - tapStart.x, y - tapStart.y) < 10 && now - tapStart.t < 500;
  tapStart = null;
  if (!still) { lastTap = null; return false; }
  if (lastTap && now - lastTap.t < 450 && Math.hypot(x - lastTap.x, y - lastTap.y) < 30) {
    lastTap = null;
    zoomAt(shown?.zoomed ? 'fit' : 1, x, y);
    return true;
  }
  lastTap = { x, y, t: now };
  return false;
}
const endPointer = (e) => {
  doubleTap(e);
  if (drag?.swipe) { clearTimeout(drag.holdT); if (drag.held) { hold(false); drag.held = false; drag.swipe = false; } }
  if (drag?.pinch && drag.tap && pointers.size === 1 && e.type === 'pointerup' && performance.now() - drag.t < 400) { drag.tap = false; undo(); }
  if (drag?.swipe && e.type === 'pointerup' && pointers.size === 1) {
    const [x, y] = pos(e), dx = x - drag.x, dy = y - drag.y;
    if (Math.abs(dx) > 50 && Math.abs(dx) > 1.6 * Math.abs(dy)) {
      const vis = items.filter((i) => !i.el.hidden), next = vis[vis.indexOf(cur) + (dx < 0 ? 1 : -1)];
      if (next) select(next);
    }
  }
  pointers.delete(e.pointerId);
  if (drag?.level && pointers.size === 0) levelDone();
  if (drag && pointers.size === 0) {
    if (drag.crop || drag.mask || drag.spot || drag.brush || drag.turning) commit();
    if (cropHold) { cropHold = null; cropEase = { t0: performance.now(), scale: shown.scale, c: [shown.rect[0] + shown.rect[2] / 2, shown.rect[1] + shown.rect[3] / 2] }; requestRender(); }
    if (drag.remove) removePointerUp();
    const wasMask = drag.mask || drag.brush;
    drag = null;
    if (wasMask) requestRender();
    canvas.classList.remove('grabbing');
  }
};
canvas.addEventListener('pointerup', endPointer);
canvas.addEventListener('pointerleave', () => { if (hoverAt && !drag) { hoverAt = null; drawMaskOverlay(); } });
canvas.addEventListener('pointercancel', endPointer);
canvas.addEventListener('dblclick', (e) => { if (performance.now() - lastTouchEnd < 1000) return; const [x, y] = pos(e); zoomAt(shown?.zoomed ? 'fit' : 1, x, y); });
canvas.addEventListener('wheel', (e) => {
  if (!shown || cropMode()) return;
  e.preventDefault();
  const [x, y] = pos(e);
  zoomAt((shown.zoomed ? shown.scale : shown.fit) * Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.0015)), x, y);
}, { passive: false });
function hoverCursor(e) {
  if (!shown) return;
  const [x, y] = pos(e);
  if (brushMode && activeTab() === 'local') { hoverAt = [x, y]; canvas.style.cursor = 'none'; drawMaskOverlay(); return; }
  canvas.style.cursor = picking || ((spotMode || removeMode) && activeTab() === 'local') ? 'crosshair' : cropMode() ? cropCursor(x, y) : activeTab() === 'local' && maskHit(x, y) ? 'move' : shown.zoomed ? 'grab' : 'zoom-in';
}

// highlight recovery and Apple's tone map change how the RAW is decoded: decode the preview again
// Only the latest request counts (Auto, undo or the box clicked quickly in a row), and the other
// decode is kept, so turning it back off (or on again) is instant.
async function redecode(item) {
  const s = item.settings, want = !!s.recover, tok = item.decodeTok = (item.decodeTok || 0) + 1;
  const old = item.img;
  if (sameDecode(old, s)) { busy(null); return; }     // a click undone before the decode came back
  if (item.alt && sameDecode(item.alt, s)) {
    const img = item.alt;
    item.alt = old; item.img = img; item.full = null;
    if (needsFix(item)) refix(item);
    if (item === cur) { restoreCur(); queueFilmThumbs(); refreshStripThumb(item); syncAutoNote(item.settings); }
    return;
  }
  busy(want && !old.recover ? 'Rebuilding blown highlights…' : s.appleTone && !old.toneMap ? "Applying Apple's tone map…" : 'Decoding…');
  try {
    const img = await decode(item.file, { maxLong: Math.min(2048, R.maxTex), ...decodeOpts(s) });
    if (item.decodeTok !== tok) return;
    if (!!img.toneMap === !!old.toneMap) img.baseEV = old.baseEV;   // Apple's look has its own exposure
    const fixed = await withFixes(item, img, previewProgress(item));
    if (item.decodeTok !== tok) return;
    if (!sameDecode(old, item.settings)) item.alt = old;
    item.img = fixed; item.full = null;
    if (item === cur) { restoreCur(); queueFilmThumbs(); refreshStripThumb(item); syncAutoNote(item.settings); }
  } catch (e) { toast(e.message); } finally { if (item.decodeTok === tok) busy(null); }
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
const maskTitle = (m, i) => `${m.label || { grad: 'Linear gradient', radial: 'Radial gradient', brush: 'Brush' }[m.type] || 'Mask'} ${i + 1}`;
const MASK_SLIDERS = [
  { key: 'exposure', label: 'Exposure', min: -3, max: 3, step: 0.05, fmt: (v) => `${v > 0 ? '+' : ''}${v.toFixed(2)} EV` },
  { key: 'contrast', label: 'Contrast', min: -1, max: 1, step: 0.01, fmt: pct },
  { key: 'highlights', label: 'Highlights', min: -1, max: 1, step: 0.01, fmt: pct },
  { key: 'shadows', label: 'Shadows', min: -1, max: 1, step: 0.01, fmt: pct },
  { key: 'clarity', label: 'Clarity', min: -1, max: 1, step: 0.01, fmt: pct },
  { key: 'temp', label: 'Temperature', min: -1, max: 1, step: 0.01, fmt: pct },
  { key: 'saturation', label: 'Saturation', min: -1, max: 1, step: 0.01, fmt: pct },
  { key: 'feather', label: 'Feather (soft edge)', min: 0.05, max: 1, step: 0.01, fmt: (v) => `${Math.round(v * 100)}%`, radial: true, def: 0.5 },
  // range: the filter acts only on some brightness, or on one colour (picked from the photo)
  { key: 'lo', label: 'Only brighter than', min: 0, max: 1, step: 0.01, fmt: (v) => `${Math.round(v * 100)}`, range: true, def: 0 },
  { key: 'hi', label: 'Only darker than', min: 0, max: 1, step: 0.01, fmt: (v) => `${Math.round(v * 100)}`, range: true, def: 1 },
  { key: 'hueW', label: 'Color range (narrow – wide)', min: 10, max: 180, step: 1, fmt: (v) => `${Math.round(v)}°`, range: true, def: 60, hue: true },
];
const maskEls = {};
for (const d of MASK_SLIDERS) {
  const el = document.createElement('div');
  el.className = 'slider';
  el.innerHTML = `<label for="m-${d.key}">${d.label}</label><output></output><input type="range" id="m-${d.key}" min="${d.min}" max="${d.max}" step="${d.step}">`;
  const input = el.querySelector('input');
  input.addEventListener('input', () => setMask({ [d.key]: parseFloat(input.value) }, false));
  input.addEventListener('change', () => commit());
  input.addEventListener('dblclick', () => setMask({ [d.key]: d.def ?? 0 }));
  (d.range ? $('#rangeSliders') : $('#maskSliders')).append(el);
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
function addMask(type, extra = {}) {
  if ((st().masks || []).length >= 6) { toast('Up to 6 masks per photo.'); return; }
  const m = type === 'brush'
    ? { type, a: [0, 0, 0, 0], strokes: [], exposure: 0.5, contrast: 0, temp: 0, saturation: 0, invert: false, ...extra }
    : type === 'grad'
    ? { type, a: [...uvToC(0.5, 0.05), ...uvToC(0.5, 0.5)], exposure: -0.7, contrast: 0, temp: 0, saturation: 0, invert: false }
    : (() => { const c = uvToC(0.5, 0.5), e = uvToC(0.75, 0.5); const r = Math.hypot(e[0] - c[0], e[1] - c[1]);
      return { type, a: [...c, r, r], feather: 0.5, exposure: 0.5, contrast: 0, temp: 0, saturation: 0, invert: false }; })();
  activeMask = (st().masks || []).length;
  brushMode = type === 'brush' && !extra.base ? 'paint' : null;
  set({ masks: [...(st().masks || []), m] });
}
$('#addbrush').onclick = () => addMask('brush');
// Sky / Subject: a filter whose area an AI model finds (js/segment.js), then Paint / Erase to fix it
async function addFound(kind) {
  if (!cur?.img) return;
  if ((st().masks || []).length >= 6) { toast('Up to 6 masks per photo.'); return; }
  const item = cur;
  const finding = kind === 'sky' ? 'Finding the sky…' : 'Finding people and animals…';
  busy(finding);
  try {
    const { findMask } = await import('./segment.js');
    const base = await findMask(item.img, kind, item.settings.negative,
      (f) => busy(f < 1 ? `Loading the AI model (it downloads the first time only)… ${Math.round(f * 100)}%` : finding));
    if (item !== cur) return;
    if (!base) { toast(kind === 'sky' ? 'No sky found in this photo.' : 'No person or animal found in this photo.'); return; }
    addMask('brush', kind === 'sky'
      ? { base, label: 'Sky', exposure: -0.4, saturation: 0.15 }
      : { base, label: 'Subject', exposure: 0.3 });
    toast(`${kind === 'sky' ? 'Sky' : 'Subject'} found. Use the sliders; Paint or Erase fixes the edges.`);
  } catch (e) {
    toast('The AI model could not run: ' + (e?.message || e) + (navigator.onLine ? '' : '\nIt needs the internet the first time.'), 6000);
  } finally { busy(''); }
}
$('#addsky').onclick = () => addFound('sky');
$('#addsubject').onclick = () => addFound('subject');

// ---- brush: paint onto (or erase from) the active filter
let brushMode = null;                // null, 'paint' or 'erase'
let hoverAt = null;                  // last pointer position over the picture (CSS px)
const brushPrefs = { size: 0.05, soft: 0.6, flow: 0.8, ...keep('brush', {}) };
const BRUSH_SLIDERS = [
  { key: 'size', label: 'Brush size', min: 0.005, max: 0.3, step: 0.005, fmt: (v) => `${Math.round(v * 200)}` },
  { key: 'soft', label: 'Brush softness', min: 0, max: 1, step: 0.01, fmt: (v) => `${Math.round(v * 100)}%` },
  { key: 'flow', label: 'Brush strength', min: 0.05, max: 1, step: 0.01, fmt: (v) => `${Math.round(v * 100)}%` },
];
BRUSH_SLIDERS.forEach((d) => {
  const el = document.createElement('div');
  el.className = 'slider';
  el.innerHTML = `<label for="b-${d.key}">${d.label}</label><output>${d.fmt(brushPrefs[d.key])}</output><input type="range" id="b-${d.key}" min="${d.min}" max="${d.max}" step="${d.step}" value="${brushPrefs[d.key]}">`;
  const input = el.querySelector('input');
  input.addEventListener('input', () => {
    brushPrefs[d.key] = parseFloat(input.value); store('brush', brushPrefs);
    el.querySelector('output').textContent = d.fmt(brushPrefs[d.key]);
    drawMaskOverlay();
  });
  $('#brushSliders').append(el);
  return el;
});
const setBrush = (mode) => { brushMode = brushMode === mode ? null : mode; syncUi(); requestRender(); };
$('#brushpaint').onclick = () => setBrush('paint');
$('#brusherase').onclick = () => setBrush('erase');
$('#brushclear').onclick = () => setMask({ strokes: [] });
const r4 = (v) => Math.round(v * 1e4) / 1e4;
function brushDown(x, y) {
  const [cx, cy] = screenToC(x, y), m = st().masks[activeMask];
  const stroke = { r: brushPrefs.size, soft: brushPrefs.soft, flow: brushPrefs.flow, erase: brushMode === 'erase', pts: [r4(cx), r4(cy)] };
  setMask({ strokes: [...(m.strokes || []), stroke] }, false);
  return { brush: true, before: m.strokes || [], last: [x, y] };
}
function brushMove(x, y) {
  if (Math.hypot(x - drag.last[0], y - drag.last[1]) < 3) return;
  drag.last = [x, y];
  const [cx, cy] = screenToC(x, y), strokes = [...st().masks[activeMask].strokes];
  const last = strokes[strokes.length - 1];
  strokes[strokes.length - 1] = { ...last, pts: [...last.pts, r4(cx), r4(cy)] };
  setMask({ strokes }, false);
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
    b.textContent = maskTitle(m, i);
    b.className = i === activeMask ? 'on' : '';
    b.onclick = () => { activeMask = i; syncUi(); requestRender(); };
    list.append(b);
  });
  const m = masks[activeMask];
  $('#maskedit').hidden = !m;
  $('#masksnone').hidden = masks.length > 0;
  if (!m) { brushMode = null; return; }
  $('#brushpaint').classList.toggle('on', brushMode === 'paint');
  $('#brusherase').classList.toggle('on', brushMode === 'erase');
  $('#brushclear').disabled = !m.strokes?.length;
  $('#objtools').hidden = !m.pts;
  $('#brushSliders').hidden = !brushMode;
  $('#masknote').textContent = brushMode ? 'Drag on the picture to ' + (brushMode === 'paint' ? 'paint the area in.' : 'take it away.') + ' Two fingers still zoom.'
    : m.pts ? 'Found by itself. Add to it or Leave out, then tap the photo; Paint or Erase fixes the edges.'
    : m.type === 'brush' ? (m.base ? 'Found by itself. Paint or Erase to fix the edges.' : 'Choose Paint, then drag on the picture.')
    : 'Drag the dots on the picture to place it. Paint or Erase adds to it or takes away.';
  for (const { el, input, out, d } of Object.values(maskEls)) {
    el.hidden = (d.radial && m.type !== 'radial') || (d.hue && !(m.hue >= 0));
    const v = m[d.key] ?? d.def ?? 0;
    if (document.activeElement !== input) input.value = v;
    out.textContent = d.fmt(v);
  }
  $('#maskinv').checked = !!m.invert;
  const hasHue = m.hue >= 0;
  $('#rangeany').hidden = !hasHue;
  $('#rangeswatch').hidden = !hasHue;
  if (hasHue) $('#rangeswatch').style.background = `oklch(0.7 0.15 ${m.hue})`;
  $('#rangepick').textContent = hasHue ? 'Pick another color' : 'Pick a color';
}
$('#rangepick').onclick = () => startPick('range', '#rangepick', 'Tap the color this mask should change (e.g. the blue of the sky).');
$('#rangeany').onclick = () => setMask({ hue: -1 });
// OKLab hue (degrees) of a linear RGB colour, as the shader's rangeW sees it
function oklabHue(r, g, b) {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const a = 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s, bb = 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s;
  const L = 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s;
  return { hue: (Math.atan2(bb, a) * 180 / Math.PI + 360) % 360, chroma: Math.hypot(a, bb) / Math.max(L, 0.05) };
}
function pickRange(x, y) {
  endPick();
  const p = patchAt(x, y);
  if (!p || p.n < 3) { toast('That spot is blown out. Pick a part with some color.'); return; }
  let c = [p.R0 / p.n, p.G0 / p.n, p.B0 / p.n];
  if (st().negative) c = c.map((v, i) => negInv(st().negative, v, i));
  const wb = wbGains(st().temp || 0, st().tint || 0);
  const { hue, chroma } = oklabHue(c[0] * wb[0], c[1] * wb[1], c[2] * wb[2]);
  if (chroma < 0.05) { toast('That spot is almost grey. Pick something with a clear color.'); return; }
  setMask({ hue: Math.round(hue) });
}
// on-picture handles for the active filter
function maskHandles() {
  const m = st().masks?.[activeMask];
  if (!m || !shown || m.type === 'brush') return null;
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
let maskDrag = null, showMask = false;
$('#maskshow').onchange = () => { showMask = $('#maskshow').checked; requestRender(); };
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
  if (removeMode && activeTab() === 'local') { drawRemoveOverlay(svg); return; }
  const h = activeTab() === 'local' ? maskHandles() : null;
  const cursor = activeTab() === 'local' && brushMode && hoverAt && st().masks?.[activeMask];
  svg.toggleAttribute('hidden', !h && !cursor);
  if (!h && !cursor) return;
  const r = canvas.getBoundingClientRect();
  svg.setAttribute('viewBox', `0 0 ${r.width} ${r.height}`);
  const dot = ([x, y], big) => `<circle cx="${x}" cy="${y}" r="${big ? 7 : 5}"/>`;
  // lines and outlines stop at the photo's edges; the dots don't, so they can always be grabbed
  const [x0, y0] = fromUv(0, 0), [x1, y1] = fromUv(1, 1);
  let out = `<defs><clipPath id="photoclip"><rect x="${Math.min(x0, x1)}" y="${Math.min(y0, y1)}" width="${Math.abs(x1 - x0)}" height="${Math.abs(y1 - y0)}"/></clipPath></defs>`;
  if (cursor) {
    const c = screenToC(...hoverAt), e = cToScreen(c[0] + brushPrefs.size, c[1]);
    const r = Math.hypot(e[0] - hoverAt[0], e[1] - hoverAt[1]);
    out += `<circle class="brushcur${brushMode === 'erase' ? ' erase' : ''}" cx="${hoverAt[0]}" cy="${hoverAt[1]}" r="${r}"/><circle class="brushcur inner" cx="${hoverAt[0]}" cy="${hoverAt[1]}" r="${r * (1 - brushPrefs.soft)}"/>`;
  }
  if (!h) { /* brush only */ } else if (h.m.type === 'grad') {
    const { p0, p1 } = h.pts;
    const dx = p1[0] - p0[0], dy = p1[1] - p0[1], L = Math.hypot(dx, dy) || 1;
    const nx = -dy / L * 3000, ny = dx / L * 3000;
    out += '<g clip-path="url(#photoclip)">';
    for (const p of [p0, p1]) out += `<line x1="${p[0] - nx}" y1="${p[1] - ny}" x2="${p[0] + nx}" y2="${p[1] + ny}"/>`;
    out += `<line class="axis" x1="${p0[0]}" y1="${p0[1]}" x2="${p1[0]}" y2="${p1[1]}"/></g>` + dot(p0) + dot(p1) + dot(h.pts.mid, true);
  } else {
    const [a0, a1, a2, a3] = h.m.a;
    const ring = (k) => Array.from({ length: 64 }, (_, i) => { const t = i / 64 * 2 * Math.PI; return cToScreen(a0 + a2 * k * Math.cos(t), a1 + a3 * k * Math.sin(t)).join(','); }).join(' ');
    out += `<g clip-path="url(#photoclip)"><polygon points="${ring(1)}"/><polygon class="axis" points="${ring(1 - (h.m.feather ?? 0.5))}"/></g>` + dot(h.pts.c, true) + dot(h.pts.rx) + dot(h.pts.ry);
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
  $('#films').style.setProperty('--tile-ar', String(Math.min(1.5, Math.max(0.8, g.aspect))));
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
  const th = 220, tw = Math.max(1, Math.round(th * g.aspect));      // sharp in the grid too
  const px = R.render(item.settings, item.lens, { w: tw, h: th, read: true });
  const c = item.el.querySelector('canvas');
  item.thumbDone = true;
  c.width = tw; c.height = th;
  c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(px.buffer), tw, th), 0, 0);
  requestRender();
}

// ------------------------------------------------------------------ library
// On a computer, after a one-file export: the message shows the file and opens it in a tab (mockup 8B).
// Not on phones (the Share sheet does that) nor for TIFF (browsers can't show one).
function openToast(blob, name, said, after = '') {
  if (!matchMedia('(hover: hover) and (pointer: fine)').matches || !/^image\/(jpeg|png|webp|avif)$/.test(blob.type)) return false;
  if (openToast.url) URL.revokeObjectURL(openToast.url);
  const url = openToast.url = URL.createObjectURL(blob);
  const t = $('#toast');
  t.textContent = '';
  t.classList.add('rich');
  const img = new Image(); img.src = url; img.alt = '';
  const words = document.createElement('span');
  const b = document.createElement('b'); b.textContent = name;
  const sm = document.createElement('small'); sm.textContent = 'Your original is untouched.';
  words.append(`${said} `, b, after, sm);
  const open = document.createElement('button');
  open.type = 'button'; open.className = 'open'; open.textContent = 'Open'; open.id = 'toastopen';
  open.onclick = () => { window.open(url, '_blank'); t.hidden = true; };
  t.append(img, words, open);
  t.hidden = false;
  clearTimeout(toast.t); toast.t = setTimeout(() => (t.hidden = true), 8000);
  return true;
}
let nextId = 1;
const busy = (text) => { $('#busy').hidden = !text; $('#busytext').textContent = text || ''; if (!text) $('#busycancel').hidden = true; };
const toast = (text, ms = 3500) => { const t = $('#toast'); t.classList.remove('rich'); t.textContent = text; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => (t.hidden = true), ms); };

// files from a folder: in folder order (IMG_2 before IMG_10), hidden files such as macOS's ._ copies left out
const byPath = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const relPath = (f) => f.filmlabPath || f.webkitRelativePath || f.name;

// every file in a folder handle (Chrome, Edge), remembering the folder so it can come back
async function readDirHandle(dir) {
  const files = [];
  const walk = async (d, rel) => {
    for await (const [name, h] of d.entries()) {
      if (name.startsWith('.')) continue;
      if (h.kind === 'directory') await walk(h, rel + name + '/');
      else {
        const f = await h.getFile().catch(() => null);
        if (f) { f.filmlabPath = dir.name + '/' + rel + name; f.filmlabRoot = dir; f.filmlabRel = rel + name; files.push(f); }
      }
    }
  };
  await walk(dir, '').catch(() => {});
  return files;
}

async function openFiles(list, { folder = false, restore = null } = {}) {
  // Lightroom presets dropped or opened on their own: import them
  if (!folder && list.length && [...list].every((f) => /\.(xmp|lrtemplate|zip)$/i.test(f.name))) { importPresets([...list]); return; }
  // by name too: Firefox gives files picked from a folder no type
  const isImage = (f) => f.type.startsWith('image/') || /\.(jpe?g|png|webp|avif|heic|heif|hif|gif|bmp)$/i.test(f.name);
  let files = [...list].filter((f) => !f.name.startsWith('.') && (isRaw(f) || isTiff(f) || isImage(f)));
  if (folder) files.sort((a, b) => byPath.compare(relPath(a), relPath(b)));
  if (!files.length) { if (!restore) toast(folder ? 'No photos Filmlab can open in that folder.' : 'Those files are not photos Filmlab can open.'); return; }
  if (folder) toast(`${files.length} photo${files.length === 1 ? '' : 's'} from ${relPath(files[0]).split('/')[0] || 'the folder'}`);
  const fresh = [];
  for (const file of files) {
    const key = fileKey(file);
    if (items.some((i) => i.key === key)) continue;
    const item = { id: nextId++, file, key, settings: { ...DEFAULTS }, history: [], future: [], selected: false };
    session.track(key, file);
    const saved = await loadEdit(key);
    if (saved) item.settings = { ...DEFAULTS, ...saved };
    item.rate = await loadRating(key);
    item.shot = await loadShot(key);
    item.history.push({ ...item.settings });
    await loadHistory(item);
    addThumb(item);
    items.push(item);
    fresh.push(item);
    for (const n of (await loadEdit('copies|' + key)) || []) fresh.push(await addCopy(item, n));
  }
  $('#library').hidden = false;
  $('#empty').hidden = true;
  applyFilter();                     // (hides JPEG twins of RAWs straight away)
  if (fresh.length) await select((restore && fresh.find((i) => i.key === restore)) || fresh.find((i) => !i.el.hidden) || fresh[0]);
  rememberLibrary();
  loadLibInfo(fresh);
  // strip thumbnails, one at a time so phones are not swamped
  for (const item of fresh) {
    if (item.thumbDone) continue;
    const c = await thumbnail(item.file, 360).catch(() => null);
    if (c && !item.thumbDone) { const t = item.el.querySelector('canvas'); t.width = c.width; t.height = c.height; t.getContext('2d').drawImage(c, 0, 0); }
    if (isRaw(item.file) && (!c || greyPicture(c))) rawThumbs.push(item);
  }
  developRawThumbs();
}

// A RAW's grid picture is the preview its camera stored in it, developed in the camera: black and white when
// a B&W film simulation was set, though the RAW opens in colour. Those (and RAWs with no preview) get a grid
// picture developed here instead, as the photo would open, one at a time after the quick ones (v1.20.2).
const rawThumbs = [];
let rawThumbsBusy = false;
function greyPicture(c) {
  const g = c.getContext('2d', { willReadFrequently: true }), d = g.getImageData(0, 0, c.width, c.height).data;
  let tinted = 0, n = 0;
  for (let i = 0; i < d.length; i += 4 * 7, n++) if (Math.max(Math.abs(d[i] - d[i + 1]), Math.abs(d[i + 1] - d[i + 2]), Math.abs(d[i] - d[i + 2])) > 12) tinted++;
  return tinted < n * 0.005;
}
async function developRawThumbs() {
  if (rawThumbsBusy) return;
  rawThumbsBusy = true;
  try {
    while (rawThumbs.length) {
      const item = rawThumbs.shift();
      if (item.thumbDone || !items.includes(item) || !cur) continue;
      let img;
      try { img = await decodeRaw(item.file, { maxLong: 640 }); } catch { continue; }
      if (item.thumbDone || !items.includes(item) || img.fallback) continue;
      // on the renderer between frames, then the photo on screen put back (as the contact sheet does)
      const g = geometry(item.settings, img.width, img.height), th = 220, tw = Math.max(1, Math.round(th * g.aspect));
      let px;
      try { R.setImage(img); px = R.render(item.settings, NO_LENS, { w: tw, h: th, read: true }); } catch { px = null; }
      finally { if (cur?.img) restoreCur(); }
      if (!px) continue;
      const t = item.el.querySelector('canvas');
      t.width = tw; t.height = th;
      t.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(px.buffer), tw, th), 0, 0);
      item.thumbDone = true;
      await new Promise((ok) => setTimeout(ok, 30));      // let the page breathe between photos
    }
  } finally { rawThumbsBusy = false; }
}

function addThumb(item) {
  const el = document.createElement('div');
  el.className = 'thumb';
  el.innerHTML = `<canvas width="114" height="76"></canvas><input type="checkbox" title="Select"><span class="edited" hidden></span><span class="done" hidden title="Exported">✓</span><span class="stars"></span><span class="name"></span>`;
  el.querySelector('.name').textContent = item.copyNo ? `${item.file.name} (${item.copyNo})` : item.file.name;
  el.querySelector('.edited').hidden = !isEdited(item.settings);
  const box = el.querySelector('input');
  box.onclick = (e) => { e.stopPropagation(); if (box.checked && !item.selected) item.tickedAt = ++tickN; item.selected = box.checked; updateSelection(); };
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
  item.el.querySelector('.done').hidden = !r.exported;
  if (item === cur) {
    $('#rating').querySelectorAll('button[data-r]').forEach((b) => b.classList.toggle('on', +b.dataset.r <= r.rating && !r.rejected));
    $('#reject').classList.toggle('on', r.rejected);
  }
  applyFilter();
}
// photos exported at least once get a tick (mockup 5A); kept with the rating
function markExported(list) {
  for (const i of new Set(list)) if (!i.rate?.exported) rate(i, { exported: true });
}
// a rating given by hand; with "Rate and move on" (Settings) the next photo comes up
let rateNext = keep('ratenext', false);
function rateByHand(patch) {
  if (!cur) return;
  const was = cur;
  rate(was, patch);
  if (!rateNext) return;
  const vis = items.filter((i) => !i.el.hidden), at = vis.indexOf(was);
  const next = at >= 0 ? vis[at + 1] : vis.find((i) => items.indexOf(i) > items.indexOf(was));   // a filter may have hidden it
  if (next) { select(next); next.el.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }
}
function rate(item, patch) {
  if (!item) return;
  item.rate = { ...(item.rate || { rating: 0, rejected: false }), ...patch };
  saveRating(item.key, item.rate);
  showRating(item);
  if ($('#libsort').value === 'rating') sortLibrary();
}
for (let r = 1; r <= 5; r++) {
  const b = document.createElement('button');
  b.dataset.r = r; b.textContent = '★'; b.title = `${r} star${r > 1 ? 's' : ''} (${r})`;
  b.onclick = () => rateByHand({ rating: cur?.rate?.rating === r ? 0 : r, rejected: false });
  $('#rating').insertBefore(b, $('#reject'));
}
$('#reject').onclick = () => rateByHand({ rejected: !cur?.rate?.rejected });
// RAW + JPEG pairs (v1.20.2, the owner picked mockup A): when a shot is in the same folder as a RAW and a JPEG
// (or HEIF) of the same name, the JPEG twin is hidden; the amber button in the library bar says so and shows them again.
const TWIN_EXT = /\.(jpe?g|hif|heic|heif)$/i;
let twins = new Set();
function findTwins() {
  const stem = (f) => relPath(f).replace(/\.[^./]+$/, '').toLowerCase();
  const raws = new Set(items.filter((i) => isRaw(i.file)).map((i) => stem(i.file)));
  twins = new Set(raws.size ? items.filter((i) => TWIN_EXT.test(i.file.name) && raws.has(stem(i.file))) : []);
  const n = new Set([...twins].map((i) => i.file)).size, on = keep('rawonly', true);
  const b = $('#rawonly');
  b.hidden = !n;
  b.classList.toggle('on', on);
  b.setAttribute('aria-pressed', String(on));
  b.textContent = on ? `RAW only · ${n} JPEG${n === 1 ? '' : 's'} hidden` : `RAW + JPEG · hide ${n} JPEG${n === 1 ? '' : 's'}`;
}
$('#rawonly').onclick = () => { store('rawonly', !keep('rawonly', true)); applyFilter(); };
const passes = (i) => {
  const f = $('#libfilter').value, r = i.rate || { rating: 0, rejected: false };
  if (twins.has(i) && keep('rawonly', true)) return false;
  if (!matches(i)) return false;
  if (f === 'all') return true;
  if (f === 'rejected') return r.rejected;
  if (f === 'unrejected') return !r.rejected;
  if (f === 'exported') return !!r.exported;
  if (f === 'notexported') return !r.exported;
  return !r.rejected && r.rating >= +f;
};
function applyFilter() {
  findTwins();
  for (const i of items) {
    const ok = passes(i);
    i.el.hidden = !ok;
    if (!ok && i.selected) { i.selected = false; i.el.querySelector('input').checked = false; }
  }
  updateSelection();
}
$('#libfilter').onchange = applyFilter;

// ------------------------------------------------------------------ library: camera details, order, search, keywords
// Camera, lens, ISO and capture time are read from each file by exifr (MIT, vendor/exifr):
// only the header, so it is quick even for RAWs. Keywords and caption are kept in this
// browser next to the edits; keywords already in a file (XMP, IPTC) are shown until you change them.
let exifr = null;
async function readInfo(item) {
  if (item.info) return item.info;
  const twin = items.find((i) => i !== item && i.file === item.file && i.info);
  if (twin) return (item.info = twin.info);
  try {
    exifr ??= (await import('../vendor/exifr/full.esm.mjs')).default;
    // bigger chunks than exifr's default: Canon CR2s need them (it gives up with { errors } otherwise)
    const opts = { tiff: true, exif: true, xmp: true, iptc: true, icc: false, mergeOutput: true, translateValues: false, firstChunkSize: 262144, chunkSize: 262144 };
    let t = await exifr.parse(item.file, opts).catch(() => null);
    if (!t || t.errors) t = await exifr.parse(item.file, { ...opts, xmp: false, iptc: false }).catch(() => null);
    t ||= {};
    const time = t.DateTimeOriginal || t.CreateDate || t.ModifyDate;
    const make = String(t.Make || '').trim(), model = String(t.Model || '').trim();
    const kws = [t.subject, t.Keywords].flat().filter((k) => typeof k === 'string' && k.trim());
    item.info = {
      time: time instanceof Date && !isNaN(time) ? time.getTime() : 0,
      camera: model.toLowerCase().startsWith(make.split(' ')[0].toLowerCase()) ? model : `${make} ${model}`.trim(), make, model,
      lens: String(t.LensModel || t.Lens || '').trim(), iso: +(Array.isArray(t.ISO) ? t.ISO[0] : t.ISO) || 0,
      f: +t.FNumber || 0, mm: +t.FocalLength || 0,
      fileKeywords: [...new Set(kws.map((k) => k.trim()))],
      fileCaption: typeof t.description === 'string' ? t.description : typeof t.ImageDescription === 'string' ? t.ImageDescription.trim() : '',
    };
  } catch { item.info = { time: 0, camera: '', lens: '', iso: 0, f: 0, mm: 0, fileKeywords: [], fileCaption: '' }; }
  if (!item.info.time) item.info.time = item.file.lastModified || 0;
  return item.info;
}
const tagsOf = (i) => i.tags || { keywords: i.info?.fileKeywords || [], caption: i.info?.fileCaption || '' };
// what goes into an exported photo: keywords and caption, plus the film look and the edit
// (EXIF User Comment and XMP), so a viewer shows which film it was
function exportTags(i) {
  const film = i.settings.film ? R.filmByKey?.[i.settings.film]?.name || i.settings.film : '';
  const edits = changeList(DEFAULTS, i.settings).filter((c) => !c.startsWith(SETTING_NAMES.film + ':') && !c.startsWith(SETTING_NAMES.fxSeed) && !c.startsWith(SETTING_NAMES.dustSeed) && !c.startsWith(SETTING_NAMES.castSeed)).map((c) => c.replace(/^(.*?): .* → (.*)$/, '$1 $2'));
  const comment = [`Filmlab${film ? ': ' + film : ''}`, ...edits].join('; ');
  const t = tagsOf(i), stock = String(i.shot?.film || '').trim();
  return { ...t, caption: t.caption || stock, film, stock, edits, comment: comment.length > 2000 ? comment.slice(0, 1997) + '...' : comment };
}
async function loadLibInfo(list) {
  for (const i of list) { i.tags = (await loadTags(i.key)) || null; await readInfo(i); }
  libWords();
  sortLibrary();
  applyFilter();
  syncTags();
}

// order: folder order is the order the photos were opened in; copies stay with their original
const ORDER = {
  time: (a, b) => (a.info?.time || 0) - (b.info?.time || 0),
  'time-': (a, b) => (b.info?.time || 0) - (a.info?.time || 0),
  name: (a, b) => byPath.compare(a.file.name, b.file.name),
  rating: (a, b) => (b.rate?.rejected ? -1 : b.rate?.rating || 0) - (a.rate?.rejected ? -1 : a.rate?.rating || 0),
  camera: (a, b) => byPath.compare(a.info?.camera || '', b.info?.camera || '') || (a.info?.time || 0) - (b.info?.time || 0),
};
const baseOf = (i) => (i.copyNo ? items.find((b) => b.key === i.baseKey) || i : i);
function sortLibrary() {
  const how = $('#libsort').value, cmp = ORDER[how];
  const ord = (i) => baseOf(i).id;
  const sorted = [...items].sort((a, b) => {
    if (cmp) {
      const d = cmp(baseOf(a), baseOf(b));         // a copy sorts with its original
      if (d) return d;
    }
    return ord(a) - ord(b) || (a.copyNo || 0) - (b.copyNo || 0);
  });
  items.splice(0, items.length, ...sorted);
  $('#strip').append(...items.map((i) => i.el));
  cur?.el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}
$('#libsort').onchange = () => { store('libsort', $('#libsort').value); sortLibrary(); };
$('#libsort').value = keep('libsort', 'folder');

// search: every word must match; iso>1600, iso<400, iso:200-800, mm>50, f<2.8 and a year are ranges
const filmName = (i) => (i.settings.film ? R.filmByKey?.[i.settings.film]?.name || '' : '');
function matches(i) {
  const q = $('#libsearch').value.trim().toLowerCase();
  if (!q) return true;
  const info = i.info || {}, t = tagsOf(i);
  const hay = [i.file.name, info.camera, info.lens, filmName(i), i.shot?.camera, i.shot?.lens, i.shot?.film, ...t.keywords, t.caption, info.iso ? `iso${info.iso}` : ''].join(' \u0001 ').toLowerCase();
  return q.split(/\s+/).every((w) => {
    const m = w.match(/^(iso|mm|f)\s*(>=?|<=?|:)\s*([\d.]+)(?:-([\d.]+))?$/);
    if (m) {
      const v = { iso: info.iso, mm: info.mm, f: info.f }[m[1]], a = +m[3], b = m[4] ? +m[4] : a;
      if (!v) return false;
      return m[2][0] === '>' ? v >= a : m[2][0] === '<' ? v <= a : v >= a && v <= b;
    }
    if (/^(19|20)\d\d$/.test(w) && info.time) return new Date(info.time).getFullYear() === +w;
    return hay.includes(w);
  });
}
$('#libsearch').oninput = () => { clearTimeout(matches.t); matches.t = setTimeout(applyFilter, 150); };
$('#libsearch').addEventListener('keydown', (e) => e.stopPropagation());     // typing is not a shortcut
// suggestions: cameras, lenses, films, keywords in the library
function libWords() {
  const w = new Set();
  for (const i of items) {
    if (i.info?.camera) w.add(i.info.camera);
    if (i.info?.lens) w.add(i.info.lens);
    if (filmName(i)) w.add(filmName(i));
    tagsOf(i).keywords.forEach((k) => w.add(k));
  }
  const dl = $('#libwords');
  dl.textContent = '';
  for (const v of [...w].sort(byPath.compare)) { const o = document.createElement('option'); o.value = v; dl.append(o); }
}

// keywords and caption of the photo being edited
const splitKw = (s) => [...new Set(s.split(/[,;]/).map((k) => k.trim()).filter(Boolean))];
function syncTags() {
  if (!cur) return;
  const t = tagsOf(cur);
  if (document.activeElement !== $('#kw')) $('#kw').value = t.keywords.join(', ');
  if (document.activeElement !== $('#caption')) $('#caption').value = t.caption;
  $('#kwfile').textContent = !cur.tags && (t.keywords.length || t.caption) ? 'From the file' : '';
  $('#kwsel').disabled = !items.some((i) => i.selected && i !== cur);
}
function saveCurTags() {
  if (!cur) return;
  cur.tags = { keywords: splitKw($('#kw').value), caption: $('#caption').value.trim() };
  saveTags(cur.key, cur.tags);
  $('#kwfile').textContent = '';
  libWords();
}
for (const el of ['#kw', '#caption']) {
  $(el).addEventListener('change', saveCurTags);
  $(el).addEventListener('keydown', (e) => e.stopPropagation());
}
$('#kwsel').onclick = () => {
  const add = splitKw($('#kw').value);
  if (!add.length) return;
  saveCurTags();
  const list = items.filter((i) => i.selected && i !== cur);
  for (const i of list) {
    const t = tagsOf(i);
    i.tags = { keywords: [...new Set([...t.keywords, ...add])], caption: t.caption };
    saveTags(i.key, i.tags);
  }
  applyFilter();
  toast(`Keywords added to ${list.length} photo${list.length === 1 ? '' : 's'}.`);
};
onKey = (e) => {
  if (!cur) return;
  if (/^[0-5]$/.test(e.key)) rateByHand({ rating: +e.key, rejected: false });
  else if (e.key === 'x' || e.key === 'X') rateByHand({ rejected: !cur.rate?.rejected });
  else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
    const vis = items.filter((i) => !i.el.hidden), k = vis.indexOf(cur) + (e.key === 'ArrowRight' ? 1 : -1);
    if (vis[k]) { e.preventDefault(); select(vis[k]); }
  }
};

function updateSelection() {
  const n = items.filter((i) => i.selected).length, shownN = items.filter((i) => !i.el.hidden).length;
  $('#selcount').textContent = `${shownN < items.length ? `${shownN} of ` : ''}${items.length} photo${items.length === 1 ? '' : 's'}${n ? `, ${n} selected` : ''}`;
  $('#selall').checked = n > 0 && n === shownN;
  for (const b of ['#matchsel', '#autosel', '#pastesel', '#exportsel', '#removesel', '#forgetsel', '#rollsel']) $(b).hidden = !n;
  if (n !== updateSelection.n) { updateSelection.n = n; if (cur && !$('#pinfo').hidden && !$('#pinfo').contains(document.activeElement)) showDetails(cur); }
  $('#pastesel').disabled = !clip;
  $('#selhint').hidden = n > 0 || items.length < 2;
  $('#kwsel').disabled = !items.some((i) => i.selected && i !== cur);
}

const cache = [];          // previews kept in memory (most recent last)
// The lens profile for a photo (v1.27.0): the one picked by hand on the Lens tab, else Lensfun's guess from a RAW's
// details (JPEGs come corrected by the camera). Worked out again only when the pick, focal length or aperture changed.
const lensKeyOf = (s) => JSON.stringify([s.lensPick || null, s.lensFocal || 0, s.lensAperture || 0]);
async function lensFor(item, img = item.img) {
  const s = item.settings, key = lensKeyOf(s);
  if (!img || (item.lensKey === key && item.lens)) return false;
  const pick = s.lensPick ? { lens: s.lensPick, focal: +s.lensFocal || 0, aperture: +s.lensAperture || 0 } : null;
  const i = item.info || {}, meta = { make: i.make, model: i.model, focal: i.mm, aperture: i.f, ...(img.meta || {}) };
  const lens = img.raw || pick ? await lensProfile(meta, pick).catch(() => NO_LENS) : NO_LENS;
  if (lensKeyOf(item.settings) !== key || (item.img && item.img !== img)) return false;   // changed again meanwhile: that call wins
  item.lens = lens; item.lensKey = key;
  return true;
}

async function ensurePreview(item) {
  if (item.img) { await lensFor(item); return item.img; }
  const twin = items.find((i) => i !== item && i.file === item.file && i.img && sameDecode(i.img, item.settings));
  if (twin) {
    // a virtual copy: the same decode, its own AI fixes
    const t = twin.img;
    item.img = t.fixSig === fixSig(item.settings) ? t : { ...t, half: t.base || t.half, base: null, fixSig: '' };
    item.lens = twin.lens; item.lensKey = twin.lensKey;
    await lensFor(item);
    return slowFixes(item.settings) ? item.img : withFixes(item, item.img, previewProgress(item));
  }
  const img = await decode(item.file, { maxLong: Math.min(2048, R.maxTex), ...decodeOpts(item.settings) });
  item.lens = null; item.lensKey = null;
  await lensFor(item, img);
  // Lens blur and AI denoise can take a while (and download a model): the photo shows first,
  // select() then runs them (refix) with their progress over the photo
  item.img = slowFixes(item.settings) ? img : await withFixes(item, img, previewProgress(item));
  cache.push(item);
  while (cache.length > 4) { const old = cache.shift(); if (old !== cur) old.img = old.alt = null; }
  return item.img;
}

let selecting = 0;
async function select(item) {
  tryLook(null);
  loupeAt = null;
  const token = ++selecting;
  rememberLibrary();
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
  if (cur !== item && focusOn) { focusOn = false; $('#showfocus').classList.remove('on'); $('#showfocus').setAttribute('aria-pressed', 'false'); }
  cur = item;
  rememberLibrary();          // again, now that this is the photo to come back to
  R.setImage(item.img);
  R.fullOf = null;
  view.zoom = 'fit';
  items.forEach((i) => i.el.classList.toggle('current', i === item));
  item.el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  $('#panel').classList.remove('disabled'); $('#panel').inert = false;
  for (const b of ['#before', '#export', '#copypic']) $(b).disabled = false;
  showInfo();
  showRating(item);
  syncTags();
  if (item.img.fallback && !item.warned) { item.warned = true; toast(item.img.fallback, 9000); }
  if (needsFix(item)) refix(item);
  syncUi();
  updateUndo();
  requestRender();
  queueFilmThumbs();
  refreshStripThumb(item);
}

// ------------------------------------------------------------------ AI fixes (ai.js): denoise and removed objects
// They change the decoded picture itself (img.half; the decode stays in img.base), for the
// preview, the full size and the export alike.
const fixSig = (s) => `${s.aiDenoise || 0}|${!!s.recover}${s.appleTone ? '|apple' : ''}|${(s.removals || []).map((q) => q.r.join(',') + q.png.length).join(';')}|${s.lensBlur?.amount ? JSON.stringify(s.lensBlur) : ''}`;
const slowFixes = (s) => s.lensBlur?.amount > 0 || s.aiDenoise > 0;
const needsFix = (item) => item?.img && item.img.fixSig !== fixSig(item.settings);
let fixTok = 0;
async function withFixes(item, img, progress, { blur = true } = {}) {
  if (!img) return img;
  const s = item.settings, sig = fixSig(s) + (blur ? '' : '|no blur');
  if (img.fixSig === sig) return img;
  const tok = img.fixTok = ++fixTok;
  img.base ??= img.half;
  let half = img.base;
  const amt = s.aiDenoise || 0;
  if (amt > 0) {
    if (!img.den) {
      img.denP ??= ai.denoised(`${item.key}|${!!s.recover}${s.appleTone ? '|apple' : ''}`, { ...img, half: img.base }, progress).finally(() => { img.denP = null; });
      img.den = await img.denP;
    }
    if (amt >= 1) half = img.den;
    else {
      const b = img.base, d = img.den, h2f = halfToFloat();
      half = new Uint16Array(b.length);
      for (let i = 0; i < b.length; i++) half[i] = (i & 3) === 3 ? b[i] : toHalf(h2f[b[i]] + (h2f[d[i]] - h2f[b[i]]) * amt);
    }
  }
  if (s.removals?.length) {
    if (half === img.base || half === img.den) half = half.slice();
    await ai.applyRemovals(half, img.width, img.height, s.removals);
  }
  if (blur && s.lensBlur?.amount > 0) {
    const depth = await depthFor(item, img, progress);
    if (img.fixTok !== tok) return img;
    img.preBlur = half; item.depth = depth;       // for the sliders' live preview
    progress?.(0, 0, 'Lens blur…');
    await new Promise((r) => setTimeout(r, 0));       // let the message show
    half = lensBlurGL(half, img.width, img.height, depth, s.lensBlur) || await blurOffThread(half, img.width, img.height, depth, s.lensBlur);
  }
  if (img.fixTok !== tok) return img;        // a newer change took over
  img.half = half; img.fixSig = sig;
  return img;
}
// Lens blur runs in a worker (blurworker.js); where module workers are missing, here
let blurW = null, blurN = 0;
const blurJobs = new Map();
// transfer: hand the pixels to the worker instead of copying them (export: saves a whole picture's memory)
function blurOffThread(half, W, H, depth, lb, transfer = false) {
  try {
    if (!blurW) {
      blurW = new Worker(new URL('./blurworker.js', import.meta.url), { type: 'module' });
      blurW.onmessage = ({ data }) => { blurJobs.get(data.id)?.ok(data.out); blurJobs.delete(data.id); };
      blurW.onerror = (e) => { e.preventDefault?.(); for (const j of blurJobs.values()) j.fail(); blurJobs.clear(); blurW = false; };
    }
    if (blurW === false) return ai.lensBlur(half, W, H, depth, lb);
  } catch { blurW = false; return ai.lensBlur(half, W, H, depth, lb); }
  return new Promise((ok, fail) => {
    const id = ++blurN;
    blurJobs.set(id, { ok, fail: () => transfer ? fail(new Error('lens blur failed')) : ok(ai.lensBlur(half, W, H, depth, lb)) });
    blurW.postMessage({ id, half, W, H, depth, lb }, transfer ? [half.buffer] : []);
  });
}

// depth maps for Lens blur, one per photo (and highlight recovery), from whichever picture comes first
const depths = new Map();
function depthFor(item, img, progress) {
  const k = `${item.key}|${!!item.settings.recover}${item.settings.appleTone ? '|apple' : ''}`;
  if (!depths.has(k)) {
    // kept in the browser too, so a photo opened again next time skips the model
    const p = loadCached('depth', k).then((c) => {
      const v = c?.value;
      if (v?.q && v.q.length === v.w * v.h) return { w: v.w, h: v.h, data: Float32Array.from(v.q, (x) => x / 65535) };
      return computeDepth(item, img, progress).then((d) => {
        saveCached('depth', k, { w: d.w, h: d.h, q: Uint16Array.from(d.data, (x) => Math.round(Math.min(1, Math.max(0, x)) * 65535)) });
        return d;
      });
    });
    p.catch(() => depths.delete(k));
    depths.set(k, p);
    while (depths.size > 8) depths.delete(depths.keys().next().value);
  }
  progress?.(0, 0, 'Finding what is near and far…');
  return depths.get(k);
}
function computeDepth(item, img, progress) {
  return import('./segment.js').then(({ depthOf }) => depthOf({ ...img, half: img.base || img.half }, item.settings.negative,
    (f) => progress?.(0, 0, f < 1 ? `Loading the depth model (it downloads the first time only)… ${Math.round(f * 100)}%` : 'Finding what is near and far…')));
}

// ---- Lens blur (Detail tab)
const LENS_SLIDERS = [
  { key: 'amount', label: 'Blur amount', min: 0.05, max: 1, step: 0.01, fmt: (v) => `${Math.round(v * 100)}` },
  { key: 'focus', label: 'Focus distance (far – near)', min: 0, max: 1, step: 0.01, fmt: (v) => `${Math.round(v * 100)}` },
  { key: 'range', label: 'Sharp zone depth (how much stays sharp)', min: 0, max: 0.6, step: 0.01, fmt: (v) => `${Math.round(v * 100)}` },
];
const lensEls = LENS_SLIDERS.map((d) => {
  const el = document.createElement('div');
  el.className = 'slider';
  el.innerHTML = `<label for="lb-${d.key}">${d.label}</label><output></output><input type="range" id="lb-${d.key}" min="${d.min}" max="${d.max}" step="${d.step}">`;
  const input = el.querySelector('input');
  // the blur runs on the processor: only when the slider is let go
  input.addEventListener('input', () => {
    el.querySelector('output').textContent = d.fmt(parseFloat(input.value));
    const lb = { ...st().lensBlur, [d.key]: parseFloat(input.value) };
    if (focusOn) showFocus(lb);    // the sharp zone follows the slider live
    else liveBlur(lb);             // with a graphics card, the blur too
  });
  input.addEventListener('change', () => set({ lensBlur: { ...st().lensBlur, [d.key]: parseFloat(input.value) } }));
  $('#lensSliders').append(el);
  return { d, el, input, out: el.querySelector('output') };
});
// the blur while a slider moves (graphics card only; on the processor it waits for the slider to be let go)
let liveLb = null;
function liveBlur(lb) {
  const item = cur, img = item?.img;
  if (!img?.preBlur || item.depth == null || !glAvailable() || img.width * img.height > GL_MAX_PX) return;
  const first = !liveLb;
  liveLb = lb;
  if (!first) return;
  requestAnimationFrame(() => {
    const l = liveLb; liveLb = null;
    if (item !== cur || item.img !== img || !img.preBlur) return;
    const half = lensBlurGL(img.preBlur, img.width, img.height, item.depth, l);
    if (!half) return;
    R.setImage({ ...img, half }); R.fullOf = null;
    requestRender();
  });
}
function syncLens() {
  const lb = st()?.lensBlur;
  $('#lensblur').checked = !!lb?.amount;
  $('#lensedit').hidden = !lb?.amount;
  $('#lensintro').hidden = !!lb?.amount;
  if (!lb?.amount && focusOn) setFocusView(false);
  else if (focusOn) showFocus(lb);
  for (const { d, input, out } of lensEls) {
    const v = lb?.[d.key] ?? (d.key === 'range' ? 0.15 : 0.5);
    if (document.activeElement !== input) input.value = v;
    out.textContent = d.fmt(v);
  }
}
$('#lensblur').onchange = async (e) => {
  if (!cur?.img) return;
  if (!e.target.checked) { set({ lensBlur: null }); return; }
  const item = cur;
  busy('Finding what is near and far…');
  try {
    const depth = await depthFor(item, item.img, previewProgress(item));
    if (item === cur) set({ lensBlur: { amount: 0.5, range: 0.15, focus: ai.autoFocus(depth) } });
  } catch (err) { toast('The depth model could not run: ' + (err?.message || err), 8000); e.target.checked = false; busy(null); }
};
$('#pickfocus').onclick = () => startPick('focus', '#pickfocus', 'Tap what should be sharp.');
async function pickFocus(x, y) {
  endPick();
  const item = cur, [px, py] = screenToPic(x, y);
  const depth = await depthFor(item, item.img);
  if (item === cur) set({ lensBlur: { ...st().lensBlur, focus: ai.depthAt(depth, px / item.img.width, py / item.img.height) } });
}
// Show focus: in place of the photo, what stays sharp (focusView in lensblur.js). Stays on until
// tapped again, another photo is picked or lens blur is turned off; follows the sliders live.
let focusOn = false, focusJob = 0;
async function showFocus(lb) {
  const item = cur, job = ++focusJob;
  if (!item?.img || !lb?.amount) return;
  const d = await depthFor(item, item.img);
  if (job !== focusJob || !focusOn || item !== cur) return;
  const img = item.img, src = img.base || img.half;
  R.setImage({ ...img, half: ai.focusView(src, img.width, img.height, d, lb), baseEV: 0, raw: false }); R.fullOf = null;
  requestRender();
}
function setFocusView(on) {
  focusOn = on;
  $('#showfocus').classList.toggle('on', on);
  $('#showfocus').setAttribute('aria-pressed', String(on));
  if (on) showFocus(st().lensBlur);
  else { focusJob++; if (cur?.img) restoreCur(); }
}
$('#showfocus').onclick = () => setFocusView(!focusOn);

// ---- + Object: tap a thing, SAM finds it (segment.js)
$('#addobject').onclick = () => startPick('object', '#addobject', 'Tap the thing to select.');
$('#objadd').onclick = () => startPick('objadd', '#objadd', 'Tap a part of it that was missed.');
$('#objsub').onclick = () => startPick('objsub', '#objsub', 'Tap a part that should not be in it.');
const samProgress = (f) => busy(f < 1 ? `Loading the AI model (it downloads the first time only)… ${Math.round(f * 100)}%` : 'Finding it…');
async function pickObject(x, y, kind) {
  endPick();
  if (!cur?.img) return;
  const item = cur, [px, py] = screenToPic(x, y), u = px / item.img.width, v = py / item.img.height;
  if (u < 0 || u > 1 || v < 0 || v > 1) return;
  const m = st().masks?.[activeMask];
  if (kind === 'object' && (st().masks || []).length >= 6) { toast('Up to 6 masks per photo.'); return; }
  const pts = kind === 'object' || !m?.pts ? [[u, v, 1]] : [...m.pts, [u, v, kind === 'objsub' ? 0 : 1]];
  busy('Finding it…');
  try {
    const { objectAt } = await import('./segment.js');
    const found = await objectAt(item.img, item.settings.negative, pts, samProgress);
    if (item !== cur) return;
    if (!found) { toast('Nothing found there. Try tapping the middle of it.'); return; }
    if (kind === 'object' || !m?.pts) addMask('brush', { base: found.png, label: 'Object', exposure: 0.3, pts });
    else setMask({ base: found.png, pts });
  } catch (e) {
    toast('The AI model could not run: ' + (e?.message || e), 8000);
  } finally { busy(null); }
}
$('#removeobj').onclick = () => startPick('removeobj', '#removeobj', 'Tap the thing to remove.');
async function removeObject(x, y) {
  endPick();
  if (!cur?.img) return;
  const item = cur, img = item.img, [px, py] = screenToPic(x, y);
  busy('Finding it…');
  try {
    const { objectAt } = await import('./segment.js');
    const found = await objectAt(img, item.settings.negative, [[px / img.width, py / img.height, 1]], samProgress);
    if (!found) { toast('Nothing found there. Try tapping the middle of it, or paint over it.'); return; }
    // a little wider than the thing, so its edge and soft shadow go too
    const grow = 3 + 0.006 * Math.max(img.width, img.height);
    const patch = await ai.inpaint(img, ai.maskHole(found, img.width, img.height, grow), (t) => busy(t));
    if (item === cur) set({ removals: [...(st().removals || []), patch] });
  } catch (e) {
    toast('Could not remove it: ' + (e?.message || e), 8000);
  } finally { busy(null); }
}

// the preview's progress: in the busy box, with a guess at the time on the processor
// A run checks the photo's settings as it goes: once AI denoise is no longer wanted (turned off,
// Reset, Cancel) it stops between two tiles; a Lens blur no longer wanted just stays quiet (its
// result is dropped). Cancel (in the busy box) turns the step off.
let fixJob = null;
// the slow step showing progress is no longer wanted (turned off, Reset, Undo): its message goes now
function dropStaleJob() {
  if (fixJob && fixJob.item === cur && !slowFixes(cur.settings)) { fixJob = null; busy(null); }
}          // { item, t0, what }: the run whose progress shows
const stopped = () => Object.assign(new Error('Stopped'), { cancelled: true });
function previewProgress(item) {
  return (done, total, text) => {
    if (!text && !(item.settings.aiDenoise > 0)) throw stopped();
    if (text && !slowFixes(item.settings)) return;
    if (item !== cur || (fixJob && fixJob.item !== item)) return;
    if (fixJob) $('#busycancel').hidden = false;
    if (text) { busy(text); return; }
    const left = total - done, slow = !ai.onGpu();
    if (slow && !previewProgress.told && ai.gpuWhy()) { previewProgress.told = true; toast(`AI runs on the processor here, which is slow. ${ai.gpuWhy()[0].toUpperCase() + ai.gpuWhy().slice(1)}.`, 15000); }
    busy(`AI denoise, ${item.file.name}: ${done} of ${total}${slow && left ? ` (on the processor: about ${Math.ceil(left * 20 / 60)} min left)` : ''}…`);
  };
}
$('#busycancel').onclick = () => {
  const job = fixJob;
  busy(null);
  if (!job) return;
  fixJob = null;
  const item = job.item, s = item.settings;
  const what = s.aiDenoise > 0 && !item.img?.den ? 'aiDenoise' : s.lensBlur?.amount > 0 ? 'lensBlur' : null;
  if (what && item === cur) {
    set(what === 'aiDenoise' ? { aiDenoise: 0 } : { lensBlur: null });
    toast(`Stopped. ${what === 'aiDenoise' ? 'AI denoise' : 'Lens blur'} is off for this photo (Undo turns it back on).`, 6000);
  }
};
// a long job finished: say so, and if this tab is in the background, mark its title
// (and show a system notification, if the browser already allows them; we never ask)
function doneNotice(text) {
  toast(text, 6000);
  if (!document.hidden) return;
  const title = document.title;
  document.title = '✓ ' + title;
  document.addEventListener('visibilitychange', () => { document.title = title; }, { once: true });
  try { if (window.Notification?.permission === 'granted') new Notification('Filmlab', { body: text, icon: 'icons/icon-192.png' }); } catch { /* not here */ }
}
let refixT = 0;
function refix(item) {
  clearTimeout(refixT);
  if (item.settings.aiDenoise > 0 && !item.img?.den) busy('Starting AI denoise…');
  refixT = setTimeout(async () => {
    const img = item.img;
    if (!img) return;
    const slow = item.settings.aiDenoise > 0 && !img.den;
    if (slow) busy('Starting AI denoise…');
    const job = fixJob = { item, t0: Date.now(), what: slow ? 'AI denoise' : item.settings.lensBlur?.amount > 0 ? 'Lens blur' : '' };
    try {
      await withFixes(item, img, previewProgress(item));
      // the full size: fixed again when it is needed (zooming in), as a denoise there can be slow
      if (item.full && item.full.fixSig !== fixSig(item.settings)) item.full = null;
      if (item === cur && item.img === img) { restoreCur(); queueFilmThumbs(); refreshStripThumb(item); }
      if (fixJob === job && job.what && Date.now() - job.t0 > 15000) doneNotice(`${job.what} done: ${item.file.name}`);
    } catch (e) {
      if (!e.cancelled) toast('AI: ' + e.message, 8000);
    } finally { if (fixJob === job) { fixJob = null; busy(null); } }
  }, 120);
}

// Remove objects: paint over a thing, let go, and it is filled in
let removeMode = false, removeStroke = null;
const REMOVE_R = 0.03;          // brush radius, a share of the picture's long side
let removeR = REMOVE_R;
$('#removemode').onclick = () => {
  removeMode = !removeMode;
  if (removeMode && spotMode) $('#spotmode').click();
  syncRetouch();
  if (removeMode) { activeMask = -1; syncMasks(); }
  syncRemove(); drawMaskOverlay(); requestRender();
};
{
  const el = document.createElement('div');
  el.className = 'slider';
  el.innerHTML = `<label for="rm-r">Brush size</label><output></output><input type="range" id="rm-r" min="0.005" max="0.15" step="0.001">`;
  const input = el.querySelector('input'), out = el.querySelector('output');
  input.value = removeR; out.textContent = `${Math.round(removeR * 1000) / 10}%`;
  input.addEventListener('input', () => { removeR = parseFloat(input.value); out.textContent = `${Math.round(removeR * 1000) / 10}%`; });
  $('#removeSliders').append(el);
}
function syncRemove() {
  const n = st()?.removals?.length || 0;
  $('#removeedit').hidden = !removeMode;
  $('#removeundo').disabled = $('#removeclear').disabled = !n;
}
$('#removeundo').onclick = () => set({ removals: st().removals.slice(0, -1) });
$('#removeclear').onclick = () => set({ removals: [] });
// picture px <-> screen: through corrected coords, as spots do
function screenToPic(x, y) {
  const img = cur.img, g = geometry(st(), img.width, img.height), [cx, cy] = screenToC(x, y);
  return [(cx / (2 * g.srcHalf[0]) + 0.5) * img.width, (cy / (2 * g.srcHalf[1]) + 0.5) * img.height];
}
function removePointerDown(x, y) {
  removeStroke = { pts: [screenToPic(x, y)], screen: [[x, y]] };
  drawMaskOverlay();
}
function removePointerMove(x, y) {
  if (!removeStroke) return;
  const p = screenToPic(x, y), q = removeStroke.pts.at(-1), rPx = removeR * Math.max(cur.img.width, cur.img.height);
  // fill the gaps of a fast stroke
  const n = Math.ceil(Math.hypot(p[0] - q[0], p[1] - q[1]) / (rPx * 0.4));
  for (let i = 1; i <= n; i++) removeStroke.pts.push([q[0] + (p[0] - q[0]) * i / n, q[1] + (p[1] - q[1]) * i / n]);
  removeStroke.screen.push([x, y]);
  drawMaskOverlay();
}
async function removePointerUp() {
  const stroke = removeStroke;
  removeStroke = null;
  if (!stroke || !cur?.img) return;
  const item = cur, rPx = removeR * Math.max(item.img.width, item.img.height);
  busy('Removing…');
  try {
    const patch = await ai.inpaint(item.img, ai.strokeHole(stroke.pts, rPx), (t) => busy(t));
    if (item === cur) set({ removals: [...(st().removals || []), patch] });
  } catch (e) {
    toast('Could not remove it: ' + e.message, 8000);
  } finally { busy(null); drawMaskOverlay(); }
}
function drawRemoveOverlay(svg) {
  svg.toggleAttribute('hidden', false);
  const r = canvas.getBoundingClientRect();
  svg.setAttribute('viewBox', `0 0 ${r.width} ${r.height}`);
  if (!removeStroke) { svg.innerHTML = ''; return; }
  // the brush width on screen, from two picture points
  const img = cur.img, g = geometry(st(), img.width, img.height), rPx = removeR * Math.max(img.width, img.height);
  const [x0, y0] = removeStroke.pts[0];
  const toS = (px, py) => cToScreen((px / img.width - 0.5) * 2 * g.srcHalf[0], (py / img.height - 0.5) * 2 * g.srcHalf[1]);
  const a = toS(x0, y0), b = toS(x0 + rPx, y0), w = 2 * Math.hypot(b[0] - a[0], b[1] - a[1]);
  const d = removeStroke.screen.map(([x, y], i) => `${i ? 'L' : 'M'}${x},${y}`).join('');
  svg.innerHTML = `<path class="removepaint" d="${d}${removeStroke.screen.length === 1 ? 'l0.1,0' : ''}" stroke-width="${w}"/>`;
}

// ------------------------------------------------------------------ the library comes back (session.js)
let rememberT = 0;
function rememberLibrary() {
  clearTimeout(rememberT);
  rememberT = setTimeout(() => session.remember(items, cur).catch(() => {}), 400);
}
let fullWarned = false;
session.whenStorageFull(() => {
  if (fullWarned) return;
  fullWarned = true;
  toast('The browser has no room left to keep more photos for next time. Those that fit will come back; the rest you open again.', 8000);
});
async function bringBack(ask = false) {
  const got = await session.recall({ ask }).catch(() => null);
  if (!got) return;
  if (got.files.length) await openFiles(got.files, { restore: got.cur || true });
  const bar = $('#reopenbar');
  if (got.waiting.length) {
    const missing = got.missing;
    $('#reopentext').textContent = `${missing} photo${missing === 1 ? '' : 's'} from ${got.waiting.map((n) => `“${n}”`).join(', ')} can come back: the browser asks to let Filmlab read the folder again.`;
    bar.hidden = false;
  } else bar.hidden = true;
  if (got.files.length && !ask) toast(`Your ${got.files.length} photo${got.files.length === 1 ? ' is' : 's are'} back, with their edits.`, 4000);
}
$('#reopengo').onclick = () => bringBack(true);
$('#reopenno').onclick = () => { $('#reopenbar').hidden = true; };

// The photo's details under the picture (v1.18.0, the owner picked mockup C): the camera and its settings in one
// line, the rest when tapped. Read from the file by exifr, like the library's details. The place is only shown
// here, on this device: exports never carry it (exif.js writes no GPS).
async function readDetails(item) {
  if (item.details) return item.details;
  let t = {};
  try {
    exifr ??= (await import('../vendor/exifr/full.esm.mjs')).default;
    const opts = { tiff: true, exif: true, gps: true, xmp: false, iptc: false, icc: false, mergeOutput: true, translateValues: false, firstChunkSize: 262144, chunkSize: 262144 };
    t = (await exifr.parse(item.file, opts).catch(() => null)) || {};
    if (t.errors) t = {};
  } catch { t = {}; }
  return (item.details = t);
}
const num = (v) => +(Array.isArray(v) ? v[0] : v) || 0;
function tidyMake(make) {
  make = String(make || '').replace(/\b(corporation|corp\.?|co\.,? ?ltd\.?|company|imaging|optical|electronics)\b/gi, '').replace(/[\s,]+$/, '').trim();
  return make === make.toUpperCase() && make.length > 3 ? make[0] + make.slice(1).toLowerCase() : make;   // SONY → Sony
}
function bodyName(make, model) {
  model = modelName(model, make); make = tidyMake(make);
  if (!model) return make;
  if (!make || /^apple$/i.test(make) || model.toLowerCase().startsWith(make.split(/\s/)[0].toLowerCase())) return model;
  return `${make} ${model}`;
}
function fileKind(item, t) {
  const ext = (item.file.name.split('.').pop() || '').toLowerCase();
  const names = { jpg: 'JPEG', jpeg: 'JPEG', heic: 'HEIC', heif: 'HEIF', hif: 'HEIF', tif: 'TIFF', tiff: 'TIFF', png: 'PNG', webp: 'WebP', avif: 'AVIF' };
  if (names[ext]) return names[ext];
  if (ext === 'dng') return /^apple/i.test(String(t.Make || '')) ? 'ProRAW' : 'DNG';
  return item.img?.raw ? `${tidyMake(t.Make || item.img.meta?.make) || ext.toUpperCase()} RAW`.trim() : ext.toUpperCase();
}
const mb = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);
function placeOf(t) {
  const lat = +t.latitude, lon = +t.longitude;
  if (!isFinite(lat) || !isFinite(lon) || (lat === 0 && lon === 0) || t.latitude == null) return null;
  const text = `${Math.abs(lat).toFixed(4)}° ${lat >= 0 ? 'N' : 'S'}, ${Math.abs(lon).toFixed(4)}° ${lon >= 0 ? 'E' : 'W'}`;
  const apple = /iPhone|iPad|Macintosh/.test(navigator.userAgent);
  const url = apple ? `https://maps.apple.com/?ll=${lat},${lon}&q=${lat},${lon}` : `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=16/${lat}/${lon}`;
  return { text, url };
}
function setPinfoOpen() {
  const open = !!keep('pinfo', false);
  $('#pinfohead').setAttribute('aria-expanded', String(open));
  $('#pinfo').hidden = !open;
}
$('#pinfohead').onclick = () => { store('pinfo', !keep('pinfo', false)); setPinfoOpen(); requestRender(); };
// Camera details typed in by hand (v1.20.0, the owner picked mockup P + R): every camera row of the
// details is a box; grey is what the file says, amber what was typed, which is used instead (border,
// exported file, this line). Kept per file (a virtual copy shares its original's), not in History.
const shotKey = (i) => i.baseKey || i.key;
const SHOT_ROWS = [
  ['title', 'Title'], ['camera', 'Camera'], ['lens', 'Lens'], ['focal', 'Focal length', 'decimal'], ['aperture', 'Aperture', 'decimal'],
  ['shutter', 'Shutter'], ['iso', 'ISO / film speed', 'numeric'], ['film', 'Film'], ['time', 'Taken'],
];
const SUGGEST = { camera: 'Your cameras', lens: 'Your lenses', film: 'Your films' };
// as typed, tidied: "8" → "f/8", "50" → "50 mm"
function tidyShot(k, v) {
  v = String(v ?? '').trim().replace(/\s+/g, ' ');
  if (!v) return '';
  if (k === 'aperture') { const n = parseFloat(v.replace(',', '.').replace(/^f\s*\/?\s*/i, '')); return n > 0 ? `f/${+n.toFixed(1)}` : v; }
  if (k === 'focal') { const n = parseFloat(v.replace(',', '.')); return n > 0 ? `${+n.toFixed(1)} mm` : v; }
  if (k === 'iso') { const n = parseFloat(v.replace(/^iso\s*/i, '')); return n > 0 ? String(Math.round(n)) : v; }
  return v;
}
// set fields on photos (null/'' clears one); remembers cameras, lenses and films for next time
async function setShot(list, fields) {
  const done = new Set();
  for (const i of list) {
    const key = shotKey(i);
    if (done.has(key)) continue;
    done.add(key);
    const shot = { ...(i.shot || {}) };
    for (const [k, v] of Object.entries(fields)) { const t = tidyShot(k, v); if (t) shot[k] = t; else delete shot[k]; }
    const v = Object.keys(shot).length ? shot : null;
    for (const j of items) if (shotKey(j) === key) j.shot = v;
    await saveShot(key, v);
  }
  const known = keep('shotlists', {});
  for (const k of Object.keys(SUGGEST)) {
    const t = tidyShot(k, fields[k]);
    if (t) known[k] = [t, ...(known[k] || []).filter((x) => x.toLowerCase() !== t.toLowerCase())].slice(0, 20);
  }
  store('shotlists', known);
  if (cur && list.some((i) => shotKey(i) === shotKey(cur))) showDetails(cur);
}
// the list of earlier cameras / lenses / films under a box, as you type (mockup P2)
function suggestFor(input, k, pick) {
  if (!SUGGEST[k]) return;
  let list = null;
  const hide = () => { list?.remove(); list = null; };
  const show = () => {
    const q = input.value.trim().toLowerCase();
    const all = keep('shotlists', {})[k] || [];
    const hits = all.filter((x) => x.toLowerCase() !== q && (!q || x.toLowerCase().includes(q))).slice(0, 6);
    hide();
    if (!hits.length) return;
    list = document.createElement('div');
    list.className = 'sug'; list.setAttribute('role', 'listbox');
    list.append(Object.assign(document.createElement('small'), { textContent: SUGGEST[k] }));
    for (const h of hits) {
      const b = Object.assign(document.createElement('div'), { textContent: h, role: 'option' });
      b.addEventListener('pointerdown', (e) => { e.preventDefault(); input.value = h; hide(); pick(h); });
      list.append(b);
    }
    input.closest('div, label')?.append(list);
  };
  input.addEventListener('focus', show);
  input.addEventListener('input', show);
  input.addEventListener('blur', () => setTimeout(hide, 150));
  input.addEventListener('keydown', (e) => { if (e.key === 'Escape' && list) { e.stopPropagation(); e.preventDefault(); hide(); } });
}
function tickedOthers(item) { return items.filter((i) => i.selected && shotKey(i) !== shotKey(item)); }
async function showDetails(item) {
  const box = $('#photoinfo'), wasHidden = box.hidden;
  box.hidden = false; setPinfoOpen();
  if (wasHidden) requestRender();
  const t = await readDetails(item);
  if (item !== cur) return;
  const m = item.img?.meta || {};
  const focal = num(t.FocalLength) || m.focal;
  // no 35 mm equivalent in the file: Lensfun's crop factor for the camera, else the sensor size (v1.24.1); Lensfun only
  // loaded when there is a focal length to convert
  const f35 = num(t.FocalLengthIn35mmFormat) || m.focal35 || (focal > 0 && Math.round(focal * await cropFactor(t.Make || m.make, t.Model || m.model)))
    || Math.round(focal35Estimate({ focal, xres: num(t.FocalPlaneXResolution), yres: num(t.FocalPlaneYResolution), unit: t.FocalPlaneResolutionUnit, width: num(t.ExifImageWidth), height: num(t.ExifImageHeight) }));
  const ap = num(t.FNumber) || m.aperture, sh = num(t.ExposureTime) || m.shutter, iso = num(t.ISO) || m.iso;
  const body = bodyName(t.Make || m.make, t.Model || m.model);
  const shut = (v) => (v ? (v >= 0.3 ? `${+v.toFixed(1)} s` : `1/${Math.round(1 / v)}`) : '');
  let lens = String(t.LensModel || m.lens || '').trim();
  const model = String(t.Model || m.model || '').trim();
  if (lens && model && lens.toLowerCase().startsWith(model.toLowerCase() + ' ')) lens = lens.slice(model.length + 1);
  if (lens) lens = lens[0].toUpperCase() + lens.slice(1);
  const when = t.DateTimeOriginal || t.CreateDate;
  const whenText = when instanceof Date && !isNaN(when) ? when.toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
  // what the file says, shown in grey in each box
  const file = {
    title: 'Untitled', camera: body || 'not in the file', lens: lens || 'not in the file', focal: focal ? `${+focal.toFixed(1)} mm${f35 && Math.abs(f35 - focal) > 0.5 ? ` · ${Math.round(f35)} mm equiv.` : ''}` : '—',
    aperture: ap ? `f/${+ap.toFixed(1)}` : '—', shutter: shut(sh) || '—', iso: iso ? String(Math.round(iso)) : '—', film: '—', time: whenText || '—',
  };
  // the line: the typed details over the file's
  const s = item.shot || {}, f = withShot({ make: '', model: body, focal: f35 || focal, aperture: ap, shutter: sh, iso }, s);
  const line = [f.model, f.focal ? mmText(f.focal).replace('mm', ' mm') : '', f.aperture ? `f/${+f.aperture.toFixed(1)}` : '', shut(f.shutter), f.iso ? `ISO ${Math.round(f.iso)}` : ''].filter(Boolean);
  $('#pinfoline').textContent = line.join(' · ') || item.file.name;
  const row = (k, v) => { const d = document.createElement('div'); d.append(Object.assign(document.createElement('dt'), { textContent: k }), Object.assign(document.createElement('dd'), { textContent: v })); return d; };
  const dl = $('#pinfo');
  dl.classList.add('ed');
  const rows = [row('File', [item.file.name, fileKind(item, t), item.file.size ? mb(item.file.size) : ''].filter(Boolean).join(' · '))];
  const W = item.img?.fullW || item.img?.width, H = item.img?.fullH || item.img?.height;
  if (W && H) rows.push(row('Size', `${W} × ${H} · ${(W * H / 1e6).toFixed(1)} MP`));
  for (const [k, label, mode] of SHOT_ROWS) {
    const d = document.createElement('div'), dd = document.createElement('dd'), id = 'shot-' + k;
    const input = Object.assign(document.createElement('input'), { id, value: s[k] || '', placeholder: file[k], autocomplete: 'off', spellcheck: false });
    if (mode) input.inputMode = mode;
    input.setAttribute('autocapitalize', k === 'camera' || k === 'lens' || k === 'film' || k === 'title' ? 'words' : 'off');
    input.classList.toggle('typed', !!s[k]);
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); input.blur(); } });
    input.addEventListener('change', () => setShot([item], { [k]: input.value }));
    if (k !== 'title') suggestFor(input, k, (v) => setShot([item], { [k]: v }));   // each photo's own title
    dd.append(input);
    const dt = document.createElement('dt');
    dt.append(Object.assign(document.createElement('label'), { htmlFor: id, textContent: label }));
    d.append(dt, dd);
    rows.push(d);
  }
  const flash = t.Flash == null ? '' : (+t.Flash & 0x20) ? 'None' : (+t.Flash & 1) ? 'On' : 'Off';
  const wb = t.WhiteBalance == null ? '' : +t.WhiteBalance === 0 ? 'Auto' : 'Manual';
  if (flash || wb) rows.push(row([flash && 'Flash', wb && 'WB'].filter(Boolean).join(' · '), [flash, wb].filter(Boolean).join(' · ')));
  const place = placeOf(t);
  dl.replaceChildren(...rows);
  if (place) {
    const d = document.createElement('div'), dd = document.createElement('dd');
    dd.append(Object.assign(document.createElement('a'), { href: place.url, target: '_blank', rel: 'noopener', textContent: `${place.text} ↗`, title: 'Open in a map' }));
    d.append(Object.assign(document.createElement('dt'), { textContent: 'Place' }), dd);
    dl.append(d);
  }
  // Apply to the ticked photos, and back to the file's own
  const acts = document.createElement('div');
  acts.className = 'acts';
  const others = tickedOthers(item);
  // everything a roll shares; aperture, shutter and date differ from frame to frame (v1.20.3: focal length and ISO too)
  const SHARED = ['camera', 'lens', 'focal', 'iso', 'film'];
  if (others.length && SHARED.some((k) => s[k])) {
    const b = Object.assign(document.createElement('button'), { type: 'button', className: 'btn small', id: 'shotapply', textContent: `Apply camera, lens, focal length, ISO and film to ${others.length} ticked` });
    b.onclick = async () => {
      const f2 = Object.fromEntries(SHARED.filter((k) => s[k]).map((k) => [k, s[k]]));
      await setShot(others, f2);
      toast(`Camera, lens, focal length, ISO and film set on ${others.length} photo${others.length === 1 ? '' : 's'}.`);
    };
    acts.append(b);
  }
  if (Object.keys(s).length) {
    const b = Object.assign(document.createElement('button'), { type: 'button', className: 'btn small', id: 'shotclear', textContent: 'Use the file\'s' });
    b.onclick = () => setShot([item], Object.fromEntries(SHOT_ROWS.map(([k]) => [k, ''])));
    acts.append(b);
  }
  if (acts.childElementCount) dl.append(acts);
  dl.append(Object.assign(document.createElement('p'), { className: 'note shotnote', textContent: 'Amber = typed by you. Saved with the photo\'s edits; the original file isn\'t changed.' }));
}

// Roll details (mockup R): camera, lens, film, speed and date for every ticked photo at once. A box
// shows the value the photos share (empty and "mixed" when they differ); only boxes changed are saved.
const ROLL = ['camera', 'lens', 'film', 'iso', 'time'];
let rollList = [], rollWas = {};
$('#rollsel').onclick = () => {
  rollList = ticked();
  if (!rollList.length) return;
  const n = rollList.length;
  $('#rolltitle').textContent = `Roll details · ${n} photo${n === 1 ? '' : 's'}`;
  $('#rollnote').textContent = `For each of the ${n === 1 ? '' : n + ' '}ticked photo${n === 1 ? '' : 's'}. Aperture and shutter differ frame to frame: type those in each photo's details under the photo. Cameras, lenses and films are offered next time you type.`;
  rollWas = {};
  for (const k of ROLL) {
    const vals = new Set(rollList.map((i) => i.shot?.[k] || ''));
    const input = $('#roll-' + k);
    rollWas[k] = vals.size === 1 ? [...vals][0] : null;
    input.value = rollWas[k] ?? '';
    input.placeholder = rollWas[k] === null ? 'mixed' : k === 'time' ? 'month or date' : '';
    input.classList.toggle('typed', !!input.value);
  }
  $('#rolldlg').showModal();
  $('#rolltitle').focus();
};
for (const k of ROLL) {
  const input = $('#roll-' + k);
  input.addEventListener('input', () => input.classList.toggle('typed', !!input.value.trim()));
  suggestFor(input, k, () => input.classList.add('typed'));
}
$('#rollcancel').onclick = () => $('#rolldlg').close();
$('#rolldlg').addEventListener('close', async () => {
  if ($('#rolldlg').returnValue !== 'save') return;
  $('#rolldlg').returnValue = '';
  const fields = {};
  for (const k of ROLL) {
    const v = $('#roll-' + k).value.trim();
    if (v !== (rollWas[k] ?? '') && !(rollWas[k] === null && !v)) fields[k] = v;
  }
  if (!Object.keys(fields).length) return;
  await setShot(rollList, fields);
  toast(`Roll details saved for ${rollList.length} photo${rollList.length === 1 ? '' : 's'}.`);
});

function showInfo() {
  const m = cur.img.meta || {};
  showDetails(cur);
  const L = cur.lens;
  const picked = cur.settings.lensPick;
  $('#lensinfo').textContent = picked && !L?.name
    ? 'This lens is a zoom: type the focal length you shot at, below.'
    : picked ? `Profile: ${L.name}${L.camera ? ` on ${L.camera}` : ''} — corrects ${Object.entries(L.has || {}).filter(([, v]) => v).map(([k]) => k === 'ca' ? 'color fringing' : k).join(', ') || 'nothing (Lensfun has no measurements for it)'}.`
    : !cur.img.raw
    ? 'JPEGs carry the camera\'s own corrections already. Use the sliders below if needed.'
    : L?.fromFile ? `Profile: the camera's own correction, saved in the file${L.camera ? ` by the ${L.camera}` : ''} — corrects ${Object.entries(L.has).filter(([, v]) => v).map(([k]) => k === 'ca' ? 'color fringing' : k).join(', ')}.`
    : L?.name ? `Profile: ${L.name}${L.camera ? ` on ${L.camera}` : ''} — corrects ${Object.entries(L.has).filter(([, v]) => v).map(([k]) => k === 'ca' ? 'color fringing' : k).join(', ')}.`
    // v1.27.2: a linear DNG with no correction of its own (the owner's iPhone 16 Pro Max ProRAW has no OpcodeList at all):
    // the phone corrected the lens before saving it
    : m.linearDng ? (/^apple/i.test(m.make || '')
      ? 'This ProRAW carries no lens correction of its own. The iPhone setting Camera ▸ Lens Correction straightens Ultra Wide and front camera photos before they are saved; the main camera\'s lens has little distortion. Use the sliders below if needed.'
      : 'This RAW was developed in the camera (a linear DNG) and carries no lens correction of its own. Use the sliders below if needed, or pick a lens under Lens profile.')
    : m.lens ? `No Lensfun profile found for "${m.lens}". Pick it under Lens profile, or use the sliders below.` : 'This file does not name its lens (an adapted lens?). Pick it under Lens profile, or use the sliders below.';
}

// ---- the lens picker (v1.27.0, mockup C): Setup Auto / Custom, Make, Model, focal length, aperture
let lenses = null, lensCustom = false, lensFor_ = null;
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
async function lensMenus() {
  lenses ??= await lensList();
  const makes = [...new Set(lenses.map((l) => l.maker))];
  $('#lensmake').innerHTML = '<option value="">Choose…</option>' + makes.map((m) => `<option>${esc(m)}</option>`).join('');
}
function lensModels(maker, id) {
  const list = (lenses || []).filter((l) => l.maker === maker);
  $('#lensmodel').innerHTML = '<option value="">Choose a lens…</option>' + list.map((l) => `<option value="${esc(l.id)}">${esc(l.name.startsWith(maker + ' ') ? l.name.slice(maker.length + 1) : l.name)}</option>`).join('');
  $('#lensmodel').value = id && list.some((l) => l.id === id) ? id : '';
}
async function syncLensPick() {
  if (!cur) return;
  const s = cur.settings, item = cur;
  if (lensFor_ !== item) { lensFor_ = item; lensCustom = !!s.lensPick; }
  if (s.lensPick) lensCustom = true;
  $('#lenssetup').value = lensCustom ? 'custom' : 'auto';
  $('#lensprof').classList.toggle('custom', lensCustom);
  if (lensCustom) {
    await lensMenus();
    if (item !== cur) return;
    const l = s.lensPick && lenses.find((x) => x.id === s.lensPick);
    const maker = l?.maker || $('#lensmake').value || '';
    $('#lensmake').value = maker;
    lensModels(maker, s.lensPick);
  }
  const f = $('#lensfocal'), a = $('#lensap');
  if (document.activeElement !== f) f.value = s.lensFocal ? `${s.lensFocal} mm` : '';
  if (document.activeElement !== a) a.value = s.lensAperture ? `f/${s.lensAperture}` : '';
  const prime = s.lensPick ? primeFocal(String(s.lensPick).split('|')[1]) : 0;
  f.placeholder = prime ? `${prime} mm` : cur.info?.mm ? `${+cur.info.mm.toFixed(1)} mm` : 'mm';
  a.placeholder = cur.info?.f ? `f/${+cur.info.f.toFixed(1)}` : 'f/';
  if (await lensFor(item) && item === cur) { requestRender(); showInfo(); }
}
$('#lenssetup').onchange = async (e) => {
  lensCustom = e.target.value === 'custom';
  if (!lensCustom && cur?.settings.lensPick) set({ lensPick: null, lensFocal: 0, lensAperture: 0 });
  else syncLensPick();
};
$('#lensmake').onchange = (e) => lensModels(e.target.value, null);
$('#lensmodel').onchange = (e) => { if (e.target.value) set({ lensPick: e.target.value }); };
const lensNum = (v) => { const n = parseFloat(String(v).replace(',', '.').replace(/^f\s*\/?\s*/i, '')); return n > 0 && n < 5000 ? +n.toFixed(2) : 0; };
$('#lensfocal').onchange = (e) => { const v = lensNum(e.target.value); e.target.value = v ? `${v} mm` : ''; set({ lensFocal: v }); };
$('#lensap').onchange = (e) => { const v = lensNum(e.target.value); e.target.value = v ? `f/${v}` : ''; set({ lensAperture: v }); };

// ------------------------------------------------------------------ actions
$('#open').addEventListener('change', (e) => { openFiles(e.target.files); e.target.value = ''; });
$('#open2').addEventListener('change', (e) => { openFiles(e.target.files); e.target.value = ''; });
for (const id of ['#openfolder', '#openfolder2']) {
  $(id).addEventListener('change', (e) => { openFiles(e.target.files, { folder: true }); e.target.value = ''; });
  // Chrome and Edge: their folder picker for <input webkitdirectory> asks "Upload N files to this site?",
  // though nothing leaves the device. showDirectoryPicker only asks to let the site view the files.
  $(id).closest('label').addEventListener('click', async (e) => {
    if (!window.showDirectoryPicker) {            // Firefox, Safari: the input as before, and its own question
      toast('Your browser will ask to “upload” the folder. That only lets Filmlab read it here: nothing leaves this device. Dragging the folder onto this window skips the question.', 9000);
      return;
    }
    e.preventDefault();
    let dir;
    try { dir = await window.showDirectoryPicker({ id: 'filmlab-open', mode: 'read' }); } catch { return; }   // cancelled
    busy('Reading folder…');
    const files = await readDirHandle(dir);
    busy(null);
    openFiles(files, { folder: true });
  });
}
// iPhone and iPad can't pick a folder: there, Open photos lets you choose many from Files
if (/iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
    || !('webkitdirectory' in document.createElement('input'))) document.querySelectorAll('.folderbtn').forEach((b) => (b.hidden = true));
$('#open').accept = $('#open2').accept = ACCEPT;

// Auto is a switch. On: remember what it replaces. Off: put that back, except
// where you have moved a slider since (your change stays).
function autoOn(s, img) {
  const applied = autoAdjust(img, s.negative);
  const before = Object.fromEntries(Object.keys(applied).map((k) => [k, s[k] ?? DEFAULTS[k]]));
  return { ...applied, auto: { before, applied } };
}
function autoOff(s) {
  const patch = { auto: null };
  if (!s.auto) return patch;
  for (const [k, v] of Object.entries(s.auto.before)) if (s[k] === s.auto.applied[k]) patch[k] = v;
  return patch;
}
// what Auto set, under the button, so a slow step (highlight recovery on a RAW) is expected
function syncAutoNote(s) {
  const note = $('#autonote'), a = s.auto?.applied;
  note.hidden = !a;
  if (!a) return;
  const parts = [];
  for (const [k, v] of Object.entries(a)) {
    if (k === 'recover' || k === 'lensAuto' || v === DEFAULTS[k]) continue;
    const d = Object.values(SLIDERS).flat().find((x) => x.key === k);
    if (d) parts.push(`${d.label.replace(/ \(.*\)$/, '')} ${d.fmt(v)}`);
  }
  if (a.recover) parts.push('highlight recovery on' + (cur?.img && !cur.img.recover ? ' (rebuilding, a few seconds…)' : ''));
  note.textContent = 'Auto set: ' + (parts.join(', ') || 'nothing needed changing') + '.';
}
$('#auto').onclick = () => {
  if (!cur?.img) return;
  const s = st();
  set(s.auto ? autoOff(s) : autoOn(s, cur.img));
  toast(s.auto ? 'Auto off.' : 'Auto on: exposure, highlights, shadows, contrast, whites, blacks and lens. Click again to undo.');
};
$('#autowb').onclick = () => { if (cur) set(autoWhiteBalance(cur.img, st().negative)); };
$('#lensAuto').onchange = (e) => set({ lensAuto: e.target.checked });
$('#recover').onchange = (e) => set({ recover: e.target.checked });
$('#appletone').onchange = (e) => set({ appleTone: e.target.checked });
// a found crop (st.crop, oriented 0..1) follows the picture when it is turned or flipped
const turnCrop = (c, right) => (c ? (right ? [1 - c[3], c[0], 1 - c[1], c[2]] : [c[1], 1 - c[2], c[3], 1 - c[0]]) : null);
$('#rotl').onclick = () => set({ rotate: ((st().rotate || 0) + 3) % 4, cropX: 0, cropY: 0, crop: turnCrop(st().crop, false) });
$('#rotr').onclick = () => set({ rotate: ((st().rotate || 0) + 1) % 4, cropX: 0, cropY: 0, crop: turnCrop(st().crop, true) });
$('#flip').onclick = () => {
  const c = st().crop, odd = (st().rotate || 0) % 2;
  set({ flip: !st().flip, crop: c ? (odd ? [c[0], 1 - c[3], c[2], 1 - c[1]] : [1 - c[2], c[1], 1 - c[0], c[3]]) : null });
};

// Find picture: the photo inside a film border (rebate, holder, light table). The border is
// an even band round the edge; the frame's edges are the strongest steps in brightness
// across the rows and columns, looked for in the outer third on each side.
function findPicture() {
  const s0 = { ...st(), negative: null, crop: null, straighten: 0, vertical: 0, horizontal: 0, aspect: 'original', cropX: 0, cropY: 0, border: null,
    film: null, masks: [], spots: [], leak: 0, dust: 0, curve: null, mix: null, tone: null, clarity: 0, dehaze: 0 };
  const g = geometry(s0, cur.img.width, cur.img.height);
  const w = g.aspect >= 1 ? 800 : Math.round(800 * g.aspect), h = g.aspect >= 1 ? Math.round(800 / g.aspect) : 800;
  const px = R.render(s0, cur.lens, { w, h, read: true });
  const L = (i) => 0.3 * px[i * 4] + 0.59 * px[i * 4 + 1] + 0.11 * px[i * 4 + 2];
  // each line across the middle half: its median colour and how even it is (median deviation of
  // brightness). Medians see past sprocket holes and lettering, which fill less than half a line.
  const lines = (n, m, at) => {
    const P = [0, 1, 2].map(() => new Float32Array(n)), sp = new Float32Array(n);
    const a0 = Math.floor(m * 0.25), a1 = Math.ceil(m * 0.75), ch = [[], [], []], lum = [];
    const med = (v) => { v.sort((x, y) => x - y); return v[v.length >> 1]; };
    for (let a = 0; a < n; a++) {
      for (const c of ch) c.length = 0; lum.length = 0;
      for (let b = a0; b < a1; b++) { const i = at(a, b); for (let c = 0; c < 3; c++) ch[c].push(px[i * 4 + c]); lum.push(L(i)); }
      for (let c = 0; c < 3; c++) P[c][a] = med(ch[c]);
      const ml = med(lum.slice());
      sp[a] = med(lum.map((v) => Math.abs(v - ml)));
    }
    return [P, sp];
  };
  // as seen, not inverted: on a negative the film base is the clear, even part
  const [cols, colS] = lines(w, h, (x, y) => y * w + x), [rows, rowS] = lines(h, w, (y, x) => y * w + x);
  // the film base (or holder): an even colour found on at least three sides, near the edges
  const sides = [[cols, colS, true], [cols, colS, false], [rows, rowS, true], [rows, rowS, false]];
  const evenOf = ([P, sp, fromStart]) => {
    const n = sp.length, out = [];
    for (let i = 0; i < n * 0.3; i++) { const a = fromStart ? i : n - 1 - i; if (sp[a] < 2) out.push(P.map((p) => p[a])); }
    return out;
  };
  const near = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < 30;
  const evens = sides.map(evenOf);
  const bases = [];
  for (const list of evens) for (const c of list) {
    if (bases.some((b) => near(b, c))) continue;
    if (evens.filter((l) => l.some((d) => near(c, d))).length >= 3) bases.push(c);
  }
  if (!bases.length) return null;
  // each side: the innermost step with film base just outside it (past sprocket holes and lettering)
  const edge = (P, sp, fromStart) => {
    const n = sp.length, k = Math.max(2, Math.round(n * 0.006));
    const mean = (a, b, q) => { let t = 0; for (let i = a; i < b; i++) t += q[i]; return t / (b - a); };
    const step = (j) => Math.hypot(...P.map((p) => mean(j, Math.min(n, j + k), p) - mean(Math.max(0, j - k), j, p)));
    const outside = (j) => (fromStart ? [Math.max(0, j - 3 * k), Math.max(1, j - k)] : [Math.min(n - 1, j + k), Math.min(n, j + 3 * k)]);
    const ok = (j) => {
      const [a, b] = outside(j);
      if (mean(a, b, sp) >= 4 || step(j) < 10) return false;
      const col = P.map((p) => mean(a, b, p));
      return bases.some((c) => near(c, col));
    };
    let j0 = null;
    for (let i = k; i < n * 0.4; i++) { const j = fromStart ? i : n - i; if (ok(j)) j0 = j; }
    if (j0 === null) return null;
    let best = j0, bd = step(j0);             // the sharpest point of that step
    for (let t = 1; t <= 2 * k; t++) { const j = fromStart ? j0 - t : j0 + t; if (j > 0 && j < n && step(j) > bd) { bd = step(j); best = j; } }
    return best / n;
  };
  const r = [edge(cols, colS, true), edge(rows, rowS, true), edge(cols, colS, false), edge(rows, rowS, false)];
  if (r.every((v) => v === null)) return null;
  const inset = 0.006;
  return [r[0] === null ? 0 : r[0] + inset, r[1] === null ? 0 : r[1] + inset, r[2] === null ? 1 : r[2] - inset, r[3] === null ? 1 : r[3] - inset]
    .map((v) => Math.round(v * 1e4) / 1e4);
}
$('#findpic').onclick = () => {
  if (!cur?.img) return;
  const c = findPicture();
  if (!bigEnough(c)) { toast('No border found around the picture.'); return; }
  const neg = st().negative;
  set({ crop: c, aspect: 'original', cropX: 0, cropY: 0, ...(neg ? { negative: estimateNegative(cur.img, neg.base, srcRegion(c)) } : {}) });
  toast('Cropped to the picture inside the border. Reset crop undoes it.');
};
$('#fullpic').onclick = () => set({ crop: null, aspect: 'original', cropX: 0, cropY: 0 });
// Auto straighten: a small Hough transform over the strong edges, for angles within 12°
// of level and of upright; long straight lines (horizon, poles, walls) win.
function levelAngle(px, w, h) {
  const L = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) L[i] = px[i * 4] * 0.3 + px[i * 4 + 1] * 0.59 + px[i * 4 + 2] * 0.11;
  const m = Math.max(2, Math.round(Math.min(w, h) * 0.04));     // skip the frame's edges
  const pts = [], mags = [];
  for (let y = m; y < h - m; y++) for (let x = m; x < w - m; x++) {
    const i = y * w + x;
    const gx = L[i - w + 1] + 2 * L[i + 1] + L[i + w + 1] - L[i - w - 1] - 2 * L[i - 1] - L[i + w - 1];
    const gy = L[i + w - 1] + 2 * L[i + w] + L[i + w + 1] - L[i - w - 1] - 2 * L[i - w] - L[i - w + 1];
    const g2 = gx * gx + gy * gy;
    if (g2 < 400) continue;
    pts.push(x, y, Math.atan2(gy, gx)); mags.push(g2);
  }
  if (pts.length < 300) return null;
  const thr = Float32Array.from(mags).sort()[Math.floor(mags.length * 0.8)];
  const RANGE = 12, STEP = 0.1, NA = Math.round(2 * RANGE / STEP) + 1, D = Math.ceil(Math.hypot(w, h)) + 2;
  const acc = new Uint16Array(NA * D * 2);
  const cs = [], sn = [];
  for (let a = 0; a < NA; a++) { const t = ((a * STEP - RANGE) * Math.PI) / 180; cs.push(Math.cos(t)); sn.push(Math.sin(t)); }
  for (let k = 0; k < mags.length; k++) {
    if (mags[k] < thr) continue;
    const x = pts[k * 3], y = pts[k * 3 + 1], g = pts[k * 3 + 2];
    // gradient across a near-level line points up/down; across an upright one, left/right
    const level = Math.abs(Math.sin(g)) > 0.95, upright = Math.abs(Math.cos(g)) > 0.95;
    if (!level && !upright) continue;
    for (let a = 0; a < NA; a++) {
      // a picture tilted by +t: level lines run along (cos t, sin t), uprights along (-sin t, cos t)
      const r = level ? y * cs[a] - x * sn[a] : x * cs[a] + y * sn[a];
      acc[(a * 2 + (level ? 0 : 1)) * D + Math.round(r + D / 2) % D]++;
    }
  }
  // level lines and upright lines each give an angle; when they disagree (sloping wires,
  // converging verticals), trust the one with the clearer peak
  const est = [0, 1].map((t) => {
    const sc = new Float64Array(NA);
    for (let a = 0; a < NA; a++) {
      const row = acc.subarray((a * 2 + t) * D, (a * 2 + t + 1) * D);
      let sq = 0; for (let r = 0; r < D; r++) { const v = row[r] + (row[r + 1] || 0); if (v > 25) sq += v * v; }
      sc[a] = sq;
    }
    let best = 0; sc.forEach((v, i) => { if (v > sc[best]) best = i; });
    const mean = sc.reduce((p, v) => p + v, 0) / NA;
    const y0 = sc[best - 1] ?? sc[best], y2 = sc[best + 1] ?? sc[best];
    const den = y0 - 2 * sc[best] + y2, off = den ? (0.5 * (y0 - y2)) / den : 0;
    return { angle: (best + Math.max(-0.5, Math.min(0.5, off))) * STEP - RANGE, peak: mean ? sc[best] / mean : 0 };
  }).filter((e) => e.peak > 1.15);
  if (!est.length) return null;
  if (est.length === 2 && Math.abs(est[0].angle - est[1].angle) < 1.5) return (est[0].angle * est[0].peak + est[1].angle * est[1].peak) / (est[0].peak + est[1].peak);
  return est.sort((p, q) => q.peak - p.peak)[0].angle;
}
// Draw a level line (mockup 3A): in Crop, drag along something that should be level or upright; the photo
// turns to match. The crop view shows the picture as straightened, so the line's tilt is what is left to turn.
let levelMode = false;
function setLevelMode(on) {
  levelMode = on;
  $('#levelline').classList.toggle('on', on);
  $('#levelline').setAttribute('aria-pressed', String(on));
  if (!on) { $('#levelov').toggleAttribute('hidden', true); $('#levelang').hidden = true; }
}
$('#levelline').onclick = () => setLevelMode(!levelMode);
const lineTilt = (dx, dy) => {          // degrees to turn the picture by so the line is level or upright
  const a = Math.atan2(dy, dx) * 180 / Math.PI;               // -180..180, clockwise on screen
  const h = ((a + 90) % 180 + 180) % 180 - 90;                 // as a level line, -90..90
  return Math.abs(h) <= 45 ? h : h - Math.sign(h) * 90;        // nearer upright: from the vertical
};
function drawLevel() {
  const d = drag, ov = $('#levelov'), lab = $('#levelang');
  const [l, c1, c2] = ov.children;
  for (const [k, v] of Object.entries({ x1: d.x0, y1: d.y0, x2: d.x, y2: d.y })) l.setAttribute(k, v);
  c1.setAttribute('cx', d.x0); c1.setAttribute('cy', d.y0); c2.setAttribute('cx', d.x); c2.setAttribute('cy', d.y);
  ov.removeAttribute('hidden');
  const long = Math.hypot(d.x - d.x0, d.y - d.y0) > 20;
  lab.hidden = !long;
  if (long) {
    lab.textContent = `${Math.abs(lineTilt(d.x - d.x0, d.y - d.y0)).toFixed(1)}°`;
    lab.style.left = `${(d.x + d.x0) / 2}px`; lab.style.top = `${(d.y + d.y0) / 2 - 34}px`;
  }
}
function levelDone() {
  const d = drag;
  drag = null;
  setLevelMode(false);
  if (Math.hypot(d.x - d.x0, d.y - d.y0) < 20) return;
  const t = lineTilt(d.x - d.x0, d.y - d.y0);
  // a positive Straighten turns the picture anticlockwise, which levels a line sloping down to the right
  set({ straighten: Math.max(-45, Math.min(45, Math.round(((st().straighten || 0) + t) * 10) / 10)) });
}
$('#autostraight').onclick = () => {
  if (!cur?.img) return;
  const s0 = { ...st(), straighten: 0, aspect: 'original', cropX: 0, cropY: 0, border: null, film: null, masks: [], spots: [], leak: 0, dust: 0, curve: null };
  const g = geometry(s0, cur.img.width, cur.img.height);
  const w = g.aspect >= 1 ? 900 : Math.round(900 * g.aspect), h = g.aspect >= 1 ? Math.round(900 / g.aspect) : 900;
  const a = levelAngle(R.render(s0, cur.lens, { w, h, read: true }), w, h);
  if (a === null || Math.abs(a) < 0.05) { toast(a === null ? 'No clear horizon or upright lines found.' : 'It is already level.'); return; }
  set({ straighten: Math.max(-45, Math.min(45, Math.round(a * 10) / 10)) });
  toast(`Straightened by ${a.toFixed(1)}°. Fine-tune with the Straighten slider.`);
};
// Auto perspective (like Lightroom's Upright, Vertical): make lines that are nearly upright truly
// upright. Edges come from the structure tensor of the uncorrected picture (strong, one clear
// direction, within 25° of vertical). In the oriented picture, centred, a point (x, y) is drawn at
// (x, y) / (1 - kv y); an edge running (dx, dy) comes out upright, after Straighten th, when
//   dx = kv (y dx - x dy) - th dy
// which is linear in kv and th: fitted by least squares, reweighted so stray edges count less.
function perspectiveFit(px, w, h, Wo, Ho) {
  const n = w * h, L = new Float32Array(n);
  for (let i = 0; i < n; i++) L[i] = 0.3 * px[i * 4] + 0.59 * px[i * 4 + 1] + 0.11 * px[i * 4 + 2];
  const xx = new Float32Array(n), xy = new Float32Array(n), yy = new Float32Array(n);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x;
    // Scharr, not Sobel: Sobel reads a line a few degrees off upright as nearer upright than it is
    // (that alone made the fit 6-7% short); Scharr keeps the angle true
    const gx = 3 * L[i - w + 1] + 10 * L[i + 1] + 3 * L[i + w + 1] - 3 * L[i - w - 1] - 10 * L[i - 1] - 3 * L[i + w - 1];
    const gy = 3 * L[i + w - 1] + 10 * L[i + w] + 3 * L[i + w + 1] - 3 * L[i - w - 1] - 10 * L[i - w] - 3 * L[i - w + 1];
    xx[i] = gx * gx; xy[i] = gx * gy; yy[i] = gy * gy;
  }
  const box = (a) => {                // 5x5 mean, twice: about a 2 px Gaussian
    const t = new Float32Array(n), o = new Float32Array(n);
    for (let pass = 0; pass < 2; pass++) {
      const src = pass ? o.slice() : a;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let s = 0; for (let d = -2; d <= 2; d++) s += src[y * w + Math.min(w - 1, Math.max(0, x + d))]; t[y * w + x] = s / 5; }
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let s = 0; for (let d = -2; d <= 2; d++) s += t[Math.min(h - 1, Math.max(0, y + d)) * w + x]; o[y * w + x] = s / 5; }
    }
    return o;
  };
  const Jxx = box(xx), Jxy = box(xy), Jyy = box(yy);
  const pts = [], energy = [];
  for (let y = 4; y < h - 4; y += 2) for (let x = 4; x < w - 4; x += 2) {
    const i = y * w + x, a = Jxx[i], b = Jxy[i], c = Jyy[i], tr = a + c;
    if (tr <= 0) continue;
    const dl = Math.sqrt((a - c) * (a - c) + 4 * b * b), coh = dl / tr;
    if (coh < 0.75) continue;
    // the edge runs across the main gradient direction
    const ga = 0.5 * Math.atan2(2 * b, a - c);     // gradient angle
    let dx = -Math.sin(ga), dy = Math.cos(ga);
    if (dy < 0) { dx = -dx; dy = -dy; }
    if (Math.abs(dx) > Math.tan(25 * Math.PI / 180) * dy) continue;
    pts.push([(x + 0.5 - w / 2) * Wo / w, (y + 0.5 - h / 2) * Ho / h, dx, dy, tr * coh]);
    energy.push(tr * coh);
  }
  if (pts.length < 200) return null;
  const cut = energy.sort((p, q) => p - q)[Math.floor(energy.length * 0.7)];
  const use = pts.filter((p) => p[4] >= cut);
  let kv = 0, th = 0, scale = 0.05;
  for (let it = 0; it < 6; it++) {
    let a11 = 0, a12 = 0, a22 = 0, b1 = 0, b2 = 0;
    for (const [x, y, dx, dy, e] of use) {
      const u = y * dx - x * dy, v = -dy, r = dx - kv * u - th * v;
      const t = r / (3 * scale), wt = Math.sqrt(e) * (it && Math.abs(t) < 1 ? (1 - t * t) ** 2 : it ? 0 : 1);
      a11 += wt * u * u; a12 += wt * u * v; a22 += wt * v * v; b1 += wt * u * dx; b2 += wt * v * dx;
    }
    const det = a11 * a22 - a12 * a12;
    if (!det) return null;
    kv = (b1 * a22 - b2 * a12) / det; th = (a11 * b2 - a12 * b1) / det;
    const res = use.map(([x, y, dx, dy]) => Math.abs(dx - kv * (y * dx - x * dy) + th * dy)).sort((p, q) => p - q);
    scale = Math.max(0.01, res[Math.floor(res.length / 2)] * 1.48);
  }
  th = Math.atan(th);
  return { vertical: kv * (Ho / 2) / 0.45, straighten: th * 180 / Math.PI, n: use.length };
}
$('#autoperspective').onclick = () => {
  if (!cur?.img) return;
  const s0 = { ...st(), straighten: 0, vertical: 0, horizontal: 0, crop: null, aspect: 'original', cropX: 0, cropY: 0, border: null, film: null, masks: [], spots: [], leak: 0, dust: 0, curve: null };
  const g = geometry(s0, cur.img.width, cur.img.height);
  const w = g.aspect >= 1 ? 900 : Math.round(900 * g.aspect), h = g.aspect >= 1 ? Math.round(900 / g.aspect) : 900;
  const f = perspectiveFit(R.render(s0, cur.lens, { w, h, read: true }), w, h, g.Wo, g.Ho);
  if (!f) { toast('No clear upright lines (walls, poles, door frames) found.'); return; }
  const vertical = Math.round(Math.max(-1, Math.min(1, f.vertical)) * 100) / 100;
  const straighten = Math.round(Math.max(-45, Math.min(45, f.straighten)) * 10) / 10;
  if (Math.abs(vertical) < 0.01 && Math.abs(straighten) < 0.1) { toast('The upright lines are already upright.'); return; }
  set({ vertical, horizontal: 0, straighten });
  toast(`Vertical perspective ${Math.round(vertical * 100)}%, straightened ${straighten.toFixed(1)}°${Math.abs(f.vertical) > 1 ? ' (as far as the slider goes)' : ''}. Fine-tune with the sliders.`);
};
$('#reset').onclick = () => {
  if (!cur) return;
  set({ ...DEFAULTS });
};
$('#undo').onclick = undo;
$('#redo').onclick = redo;

// Copy takes everything; Paste asks which parts (remembered)
const PASTE_GROUPS = [
  ['film', 'Film look, format, push / pull, expired, leak and dust', ['film', 'strength', 'format', 'push', 'expired', 'castSeed', 'grain', 'halation', 'leak', 'dust']],
  ['light', 'Light (incl. texture, clarity, dehaze, tone curve)', ['exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks', 'texture', 'clarity', 'dehaze', 'curve', 'recover', 'appleTone']],
  ['color', 'Color (white balance, black & white, mixer, grading)', ['temp', 'tint', 'vibrance', 'saturation', 'bw', 'mix', 'tone', 'grade']],
  ['negative', 'Film negative', ['negative']],
  ['detail', 'Detail (AI denoise, noise reduction, sharpening)', ['aiDenoise', 'nrLuma', 'nrColor', 'sharpen']],
  ['lens', 'Lens corrections (and a lens picked by hand)', ['lensAuto', 'lensPick', 'lensFocal', 'lensAperture', 'distortion', 'vignette', 'fringe']],
  ['filters', 'Diffusion filter', ['mist', 'mistAmt']],
  ['areas', 'Masks (Local tab)', ['masks']],
  ['spots', 'Removed spots', ['spots']],
  ['removals', 'Removed objects', ['removals']],
  ['lensblur', 'Lens blur', ['lensBlur']],
  ['crop', 'Crop, rotation, perspective', ['rotate', 'flip', 'straighten', 'aspect', 'crop', 'cropX', 'cropY', 'half', 'vertical', 'horizontal']],
  ['border', 'Border', ['border']],
  ['vignette', 'Vignette', ['vigAmount', 'vigMid', 'vigRound', 'vigFeather']],
];
const pasteOn = new Set(keep('pastegroups', ['film', 'light', 'color', 'negative', 'detail', 'lens', 'filters', 'border', 'vignette']));
const pasteBoxes = PASTE_GROUPS.map(([id, label]) => {
  const l = document.createElement('label');
  l.className = 'toggle';
  l.innerHTML = `<input type="checkbox" value="${id}"> ${label}`;
  $('#pastegroups').append(l);
  return l.querySelector('input');
});
$('#pasteall').onclick = () => pasteBoxes.forEach((b) => (b.checked = true));
$('#pastenone').onclick = () => pasteBoxes.forEach((b) => (b.checked = false));
function askPaste(onGo) {
  pasteBoxes.forEach((b) => (b.checked = pasteOn.has(b.value)));
  const dlgP = $('#pastedlg');
  dlgP.onclose = () => {
    if (dlgP.returnValue !== 'go') return;
    pasteOn.clear();
    pasteBoxes.forEach((b) => b.checked && pasteOn.add(b.value));
    store('pastegroups', [...pasteOn]);
    const patch = {};
    for (const [id, , keys] of PASTE_GROUPS) if (pasteOn.has(id)) for (const k of keys) patch[k] = structuredClone(clip[k] ?? DEFAULTS[k]);
    if (Object.keys(patch).length) onGo(patch);
  };
  dlgP.returnValue = '';
  dlgP.showModal();
}
$('#copy').onclick = () => { if (!cur) return; clip = structuredClone(st()); delete clip.auto; syncUi(); updateSelection(); toast('Edits copied. Paste asks which ones to use.'); };
$('#paste').onclick = () => { if (clip) askPaste((patch) => set(patch)); };
$('#pastesel').onclick = () => {
  if (!clip) return;
  askPaste((patch) => {
    for (const i of items.filter((x) => x.selected)) {
      i.settings = ownFx(i.settings, { ...i.settings, ...structuredClone(patch) });
      i.history.push({ ...i.settings }); i.future = [];
      if (i === cur) { syncUi(); requestRender(); queueFilmThumbs(); }
      persist(i);
      i.el.querySelector('.edited').hidden = !isEdited(i.settings);
    }
    toast('Pasted onto the selected photos.');
  });
};

// ---- snapshots: named versions of one photo's edit, kept under 'snaps|' + key
async function snapsOf(item) { item.snaps ??= (await loadEdit('snaps|' + item.key)) || []; return item.snaps; }
let snapSig = '';
function syncSnaps(force = false) {
  const box = $('#snaps');
  if (!cur) { box.textContent = ''; snapSig = ''; return; }
  if (!cur.snaps) { snapsOf(cur).then(() => syncSnaps(true)); return; }
  const sig = cur.key + '|' + cur.snaps.map((x) => x.name).join('|');
  if (sig === snapSig && !force) return;
  snapSig = sig;
  box.textContent = '';
  $('#snapn').textContent = cur.snaps.length ? ` ${cur.snaps.length}` : '';
  if (!cur.snaps.length) { box.innerHTML = '<span class="note">None yet. + Snapshot keeps this version to come back to.</span>'; return; }
  cur.snaps.forEach((sn, i) => {
    const b = document.createElement('button');
    b.className = 'chip';
    b.textContent = sn.name;
    b.title = 'Go back to this version (double-click to rename). Undo still works.';
    b.onclick = () => set({ ...DEFAULTS, ...structuredClone(sn.settings), auto: null });
    b.ondblclick = () => {
      const name = prompt('Name for this snapshot', sn.name);
      if (name) { sn.name = name.slice(0, 40); saveEdit('snaps|' + cur.key, cur.snaps); syncSnaps(true); }
    };
    const x = document.createElement('button');
    x.className = 'chip x'; x.textContent = '×'; x.title = 'Delete this snapshot';
    x.onclick = () => { cur.snaps.splice(i, 1); saveEdit('snaps|' + cur.key, cur.snaps); syncSnaps(true); };
    const w = document.createElement('span'); w.className = 'snap'; w.append(b, x);
    box.append(w);
  });
}
$('#snapadd').onclick = async () => {
  if (!cur) return;
  const list = await snapsOf(cur);
  const t = new Date();
  list.push({ name: `${list.length + 1} · ${t.getHours()}:${String(t.getMinutes()).padStart(2, '0')}`, settings: structuredClone(st()) });
  await saveEdit('snaps|' + cur.key, list);
  openDrawer('snapbox', true);
  syncSnaps(true);
  toast('Snapshot kept. Tap it to come back to this version.');
};
$('#selall').onchange = (e) => { items.filter((i) => !i.el.hidden).forEach((i) => { if (e.target.checked && !i.selected) i.tickedAt = ++tickN; i.selected = e.target.checked; i.el.querySelector('input').checked = i.selected; }); updateSelection(); };
// Even out a roll (v1.30.0, the owner picked mockup B): the ticked photos get the Exposure,
// Temperature and Tint that make them meter as the photo on screen does with its own edit.
const matchWhat = () => { try { return { exposure: true, wb: true, ...JSON.parse(localStorage.matchwhat || '{}') }; } catch { return { exposure: true, wb: true }; } };
const matchList = () => ticked().filter((i) => i !== cur);
$('#matchsel').onclick = () => {
  if (!cur?.img) return;
  const n = matchList().length;
  if (!n) { toast('Tick the photos to match, then open the one they should look like and tap Match again.'); return; }
  $('#matchtitle').textContent = `Match ${n} ticked photo${n === 1 ? '' : 's'} to this one`;
  const w = matchWhat();
  $('#matchexp').checked = w.exposure; $('#matchwb').checked = w.wb;
  $('#matchgo').disabled = !(w.exposure || w.wb);
  $('#matchdlg').showModal();
  $('#matchtitle').focus();
};
for (const id of ['#matchexp', '#matchwb']) $(id).onchange = () => { $('#matchgo').disabled = !($('#matchexp').checked || $('#matchwb').checked); };
$('#matchcancel').onclick = () => $('#matchdlg').close();
$('#matchdlg').addEventListener('close', async () => {
  if ($('#matchdlg').returnValue !== 'match') return;
  $('#matchdlg').returnValue = '';
  const what = { exposure: $('#matchexp').checked, wb: $('#matchwb').checked };
  localStorage.matchwhat = JSON.stringify(what);
  if (!cur?.img || !(what.exposure || what.wb)) return;
  const ref = cur, rm = meter(ref.img, ref.settings.negative), rs = { ...ref.settings }, list = matchList();
  let done = 0;
  for (const [n, i] of list.entries()) {
    busy(`Matching ${n + 1} of ${list.length}…`);
    try {
      await ensurePreview(i);
      i.settings = { ...i.settings, ...matchTo(meter(i.img, i.settings.negative), rm, rs, what) };
      i.history.push({ ...i.settings }); i.future = [];
      persist(i);
      i.el.querySelector('.edited').hidden = !isEdited(i.settings);
      done++;
    } catch (e) { toast(`${i.file.name}: ${e.message}`); }
  }
  busy(null);
  if (cur) { restoreCur(); syncUi(); queueFilmThumbs(); }
  if (done) toast(`Matched ${done} photo${done === 1 ? '' : 's'} to ${ref.file.name}. Each can still be changed, or undone.`);
});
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
// Remove: out of the library only (the edits stay in this browser and come back with the file).
// Remove and forget edits: wipes them too, so the photo opens fresh next time.
$('#removesel').onclick = () => removeSelected(false);
$('#forgetsel').onclick = () => {
  const n = items.filter((x) => x.selected).length;
  if (n && confirm(`Remove ${n === 1 ? 'this photo' : `these ${n} photos`} and forget ${n === 1 ? 'its' : 'their'} edits, rating, keywords and snapshots? Next time ${n === 1 ? 'it opens' : 'they open'} as shot. This can't be undone.`)) removeSelected(true);
};
function removeSelected(forget) {
  for (const i of items.filter((x) => x.selected)) {
    if (i.copyNo) forgetCopy(i);
    if (forget) { clearTimeout(saveTimers.get(i)); saveTimers.delete(i); forgetPhoto(i.key); }
    i.el.remove(); items.splice(items.indexOf(i), 1);
    if (i === cur) cur = null;
  }
  applyFilter();
  rememberLibrary();
  if (!cur && items.length) select(items.find((i) => !i.el.hidden) || items[0]);
  if (!items.length) { $('#library').hidden = true; $('#empty').hidden = false; $('#panel').classList.add('disabled'); $('#panel').inert = true; canvas.width = canvas.height = 1; $('#photoinfo').hidden = true; drawOverlays(); }
}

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

// Copy the finished picture (mockup 1B): the photo as Export would make it with the last export options, at
// screen size (2048 px long side), as a PNG (the one picture type every clipboard takes)
async function copyPicture() {
  if (!cur?.img) return;
  if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') { toast('This browser can’t copy pictures.'); return; }
  const item = cur;
  const png = (async () => {
    const was = exportList; exportList = [item];
    const o = { ...exOpts(), format: 'jpeg', up: 1 };
    exportList = was;
    try {
      const pic = await previewExport(R, [[item]], 0, o, 2048);
      const c = document.createElement('canvas'); c.width = pic.w; c.height = pic.h;
      c.getContext('2d').putImageData(new ImageData(pic.px instanceof Uint8ClampedArray ? pic.px : new Uint8ClampedArray(pic.px.buffer, pic.px.byteOffset, pic.px.length), pic.w, pic.h), 0, 0);
      return await new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('no picture'))), 'image/png'));
    } finally { if (cur?.img) restoreCur(); }
  })();
  try {
    // the picture is handed over as a promise so the copy still counts as part of the tap (Safari)
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
    toast('Copied. Paste it anywhere.', 2500);
  } catch (err) { toast('Could not copy the picture: ' + err.message); }
}
$('#copypic').onclick = copyPicture;

document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c' && !e.shiftKey && cur?.img && !String(getSelection())
    && !e.target.matches('input, textarea, select')) { e.preventDefault(); copyPicture(); return; }
  if (e.target.matches('input[type=text], input[type=search], select')) return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); }
  else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); }
  else if (e.key === '\\' && !e.repeat) hold(true);
  else if (e.ctrlKey || e.metaKey || e.altKey || e.target.matches('input')) return;
  else if (e.key === 'j' || e.key === 'J') $('#clipwarn').click();
  else if (e.key === 'z' || e.key === 'Z') zoomAt(shown?.zoomed ? 'fit' : 1);
  else if (e.key === 'c' || e.key === 'C') $('#compare').click();
  else if ((e.key === 'm' || e.key === 'M') && activeTab() === 'local' && activeMask >= 0) $('#maskshow').click();
  else if (e.key === '?') $('#helpdlg').showModal();
  else if ((e.key === 'g' || e.key === 'G') && items.length) setGrid(!gridOn);
  else if (e.key === 'Enter' && gridOn && !e.target.matches('button, input')) setGrid(false);
  else if (gridOn && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) gridRow(e);
  else if (e.key === '/' && cur) { e.preventDefault(); $('.tabs button[data-tab=film]').click(); $('#filmsearch').focus(); }
  else onKey?.(e);
});
document.addEventListener('keyup', (e) => { if (e.key === '\\') hold(false); });
// Ctrl+V / ⌘V with a picture on the clipboard (a screenshot, an image copied from a page) opens it
document.addEventListener('paste', (e) => {
  const files = [...(e.clipboardData?.files || [])].filter((f) => f.type.startsWith('image/'));
  if (!files.length) return;
  if (e.target.matches?.('input[type=text], input[type=search], textarea') && e.clipboardData.getData('text')) return;
  e.preventDefault();
  const stamp = new Date().toISOString().slice(0, 19).replace('T', ' ').replace(/:/g, '.');
  openFiles(files.map((f, i) => new File([f], `Pasted ${stamp}${files.length > 1 ? ` (${i + 1})` : ''}.${(f.type.split('/')[1] || 'png').replace('jpeg', 'jpg')}`, { type: f.type, lastModified: Date.now() })));
});

// help
// Settings: the theme (applied by window.filmlabTheme in index.html)
$('#settings').onclick = () => {
  const pick = keep('theme', 'auto');
  for (const r of document.querySelectorAll('#themes input')) r.checked = r.value === pick;
  $('#keepphotos').checked = session.sessionOn();
  showKept();
  $('#setdlg').showModal();
};
async function showKept() {
  const { n, bytes } = await session.keptSize();
  $('#keptsize').textContent = n ? `${n} photo${n === 1 ? '' : 's'} copied, ${(bytes / 1048576).toFixed(bytes < 1e8 ? 1 : 0)} MB` : 'No photos copied.';
}
$('#ratenext').checked = rateNext;
$('#ratenext').onchange = (e) => { rateNext = e.target.checked; store('ratenext', rateNext); };
$('#keepphotos').onchange = async (e) => {
  session.setSessionOn(e.target.checked);
  if (e.target.checked) { await session.remember(items, cur); toast('Your photos will be here next time.'); }
  else { await session.forgetAll(); toast('Filmlab no longer keeps your photos. Your edits are still saved.'); }
  showKept();
};
$('#forgetkept').onclick = async () => {
  await session.forgetAll();
  $('#reopenbar').hidden = true;
  toast('Kept photos forgotten (your edits are still saved). Photos still open are kept again when you change them; untick “Keep my photos” to stop that.', 8000);
  showKept();
};
$('#themes').onchange = (e) => { store('theme', e.target.value); window.filmlabTheme(e.target.value); };
$('#setdlg').addEventListener('click', (e) => { if (e.target === e.currentTarget) e.currentTarget.close(); });
window.addEventListener('filmlabtheme', () => { drawCurve?.(); if (cur) requestRender(); });
const openHelp = (e) => { e?.preventDefault(); $('#helpdlg').showModal(); };
$('#help').addEventListener('click', openHelp);
$('#help2').addEventListener('click', openHelp);
$('#helpdlg').addEventListener('click', (e) => { if (e.target === e.currentTarget) e.currentTarget.close(); });
// no long-press menu over the photo: holding a finger there shows the original
$('#viewer').addEventListener('contextmenu', (e) => { if (e.target === canvas || e.target === $('#viewer')) e.preventDefault(); });

// Search in the help (mockup A): every match lit in amber where it is; ‹ › (or Enter / Shift+Enter) go from one to the next
const helpMarks = [];
let helpAt = 0, helpTimer = 0;
function helpClear() {
  for (const m of helpMarks.splice(0)) { const p = m.parentNode; m.replaceWith(m.textContent); p.normalize(); }
}
function helpShow(k) {
  if (!helpMarks.length) return;
  helpMarks[helpAt]?.classList.remove('cur');
  helpAt = (k + helpMarks.length) % helpMarks.length;
  const m = helpMarks[helpAt];
  m.classList.add('cur');
  const body = $('.helpbody'), r = m.getBoundingClientRect(), b = body.getBoundingClientRect();
  body.scrollTop += r.top - b.top - b.height / 3;
  $('#helpn').textContent = `${helpAt + 1} of ${helpMarks.length}`;
}
function helpFind() {
  helpClear();
  const q = $('#helpq').value.trim().toLowerCase();
  const some = q.length >= 2;
  if (some) {
    const walk = document.createTreeWalker($('.helpbody'), NodeFilter.SHOW_TEXT);
    const nodes = [];
    while (walk.nextNode()) nodes.push(walk.currentNode);
    for (const n of nodes) {
      const t = n.textContent, low = t.toLowerCase();
      let i = low.indexOf(q);
      if (i < 0) continue;
      const frag = document.createDocumentFragment();
      let last = 0;
      for (; i >= 0; i = low.indexOf(q, last)) {
        frag.append(t.slice(last, i));
        const m = document.createElement('mark');
        m.textContent = t.slice(i, i + q.length);
        frag.append(m); helpMarks.push(m);
        last = i + q.length;
      }
      frag.append(t.slice(last));
      n.replaceWith(frag);
    }
  }
  $('#helpprev').hidden = $('#helpnext').hidden = helpMarks.length < 2;
  $('#helpn').textContent = !some ? '' : helpMarks.length ? '' : 'Not found';
  helpAt = 0;
  if (helpMarks.length) helpShow(0);
}
$('#helpq').addEventListener('input', () => { clearTimeout(helpTimer); helpTimer = setTimeout(helpFind, 150); });
$('#helpq').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {          // not the form's Enter, which would close the help
    e.preventDefault();
    clearTimeout(helpTimer);
    if (!helpMarks.length || helpMarks[0].textContent.toLowerCase() !== $('#helpq').value.trim().toLowerCase()) helpFind();
    else helpShow(helpAt + (e.shiftKey ? -1 : 1));
  } else if (e.key === 'Escape' && $('#helpq').value) {   // Esc clears the search first, then closes the help
    e.preventDefault(); e.stopPropagation();
    $('#helpq').value = ''; helpFind();
  }
});
$('#helpprev').onclick = () => helpShow(helpAt - 1);
$('#helpnext').onclick = () => helpShow(helpAt + 1);
$('#helpdlg').addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') { e.preventDefault(); $('#helpq').focus(); $('#helpq').select(); }
});
$('#helpdlg').addEventListener('close', () => { clearTimeout(helpTimer); $('#helpq').value = ''; helpFind(); });

// drag and drop
let dragDepth = 0;
document.addEventListener('dragenter', (e) => { e.preventDefault(); dragDepth++; document.body.classList.add('dragging'); });
document.addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; document.body.classList.remove('dragging'); } });
document.addEventListener('dragover', (e) => e.preventDefault());
document.addEventListener('drop', async (e) => {
  e.preventDefault(); dragDepth = 0; document.body.classList.remove('dragging');
  // Chrome, Edge: a dropped folder as a handle, so it can come back after a reload (asked for
  // before anything else: the items are gone after the first await)
  const handles = [...e.dataTransfer.items].filter((i) => i.kind === 'file').map((i) => i.getAsFileSystemHandle?.()).filter(Boolean);
  // a dropped folder arrives as an entry to walk (File and Directory Entries API, in every browser)
  const entries = [...e.dataTransfer.items].map((i) => i.webkitGetAsEntry?.()).filter(Boolean);
  if (handles.length && entries.some((x) => x.isDirectory)) {
    const hs = (await Promise.all(handles).catch(() => [])).filter(Boolean);
    if (hs.length && hs.some((h) => h.kind === 'directory')) {
      busy('Reading folder…');
      const files = [];
      for (const h of hs) {
        if (h.kind === 'directory') files.push(...await readDirHandle(h));
        else { const f = await h.getFile().catch(() => null); if (f) files.push(f); }
      }
      busy(null);
      openFiles(files, { folder: true });
      return;
    }
  }
  if (!entries.some((x) => x.isDirectory)) { openFiles(e.dataTransfer.files); return; }
  busy('Reading folder…');
  const files = [];
  const walk = async (entry) => {
    if (entry.isFile) {
      const f = await new Promise((ok, no) => entry.file(ok, no)).catch(() => null);
      if (f) { f.filmlabPath = entry.fullPath.replace(/^\//, ''); files.push(f); }
      return;
    }
    if (entry.name.startsWith('.')) return;
    const reader = entry.createReader();
    for (;;) {   // readEntries hands them over in batches
      const batch = await new Promise((ok, no) => reader.readEntries(ok, no)).catch(() => []);
      if (!batch.length) break;
      for (const x of batch) await walk(x);
    }
  };
  for (const x of entries) await walk(x);
  busy(null);
  openFiles(files, { folder: true });
});

// export
const dlg = $('#exportdlg');
let exportList = [];
$('#exq').oninput = () => ($('#exqout').textContent = $('#exq').value);
// phones and tablets: default to a size that fits in their memory
if (matchMedia('(pointer: coarse)').matches) $('#exsize').value = '4096';
// export settings are remembered
const EXT = { jpeg: 'jpg', hdr: 'jpg', avif: 'avif', webp: 'webp', tiff16: 'tif' };
const EXFMT_NOTE = {
  hdr: 'An ordinary JPEG that every app shows as usual; on an HDR screen (recent phones, Macs, HDR monitors) in Chrome, Edge, Safari 18+, Android and iOS Photos, its highlights shine up to 4× brighter, as the camera saw them. Best from RAWs. (Ultra HDR / ISO 21496-1 gain map.)',
  avif: 'About half the size of a JPEG of the same quality. Opens in current browsers, Windows 11, macOS, iOS and Android; not in some older programs. Slower to save: about a second per megapixel.',
  webp: 'About a third smaller than a JPEG of the same quality. Opens in browsers and most current programs.',
};
for (const [id, k] of [['#exup', 'exup'], ['#exsize', 'exsize'], ['#exig', 'exig'], ['#exigbg', 'exigbg'], ['#excap', 'excap'], ['#excam', 'excam'], ['#excustom', 'excustom'], ['#exformat', 'exformat'], ['#exsharp', 'exsharp'], ['#exname', 'exname'], ['#exq', 'exq'], ['#exwm', 'exwm'], ['#exwmpos', 'exwmpos'], ['#exwmsize', 'exwmsize'], ['#exwmop', 'exwmop'], ['#exlayout', 'exlayout'], ['#exartist', 'exartist'], ['#expaper', 'expaper'], ['#exfit', 'exfit']]) {
  const v = keep(k, null);
  if (v != null) $(id).value = v;
  $(id).addEventListener('change', () => { store(k, $(id).value); exportUi(); });
  $(id).addEventListener('input', exportUi);
}
if (!$('#exname').value) $('#exname').value = DEFAULT_PATTERN;
// Instagram re-encodes every photo it gets, and shrinks a bigger one with its own sharpening. A file made
// for it is sharpened for screens and saved at quality 100: the browser's JPEG then keeps colour at full
// resolution (below 100 Chrome halves it, 4:2:0), and Instagram's own compression is the only one.
// Set when Instagram is picked (and once for those who had it picked); either can be changed after.
function igTune() {
  if ($('#exsharp').value === '0') { $('#exsharp').value = '1'; store('exsharp', '1'); }
  $('#exq').value = '100'; store('exq', '100'); $('#exqout').textContent = '100';
  store('igtuned', 1);
}
$('#exsize').addEventListener('change', () => { if ($('#exsize').value === 'ig') { igTune(); exportUi(); } });
if ($('#exsize').value === 'ig' && !keep('igtuned', 0)) igTune();
$('#exqout').textContent = $('#exq').value;
// Prints (v1.32.0, mockup A): the paper and the fit under Size, and a line saying how sharp the print will be
$('#expaper').innerHTML = PAPER_GROUPS.map((g) => `<optgroup label="${g}">${PAPERS.filter((p) => p.group === g).map((p) => `<option value="${p.key}">${p.name}</option>`).join('')}</optgroup>`).join('');
$('#expaper').value = keep('expaper', '8x10');
function printNote(dip, fmt) {
  const on = $('#exsize').value === 'print', out = $('#exprintnote');
  $('#expaperrow').hidden = $('#exfitrow').hidden = !on;
  out.hidden = true; out.className = 'note';
  if (!on) return;
  if (dip || fmt === 'hdr') { out.hidden = false; out.textContent = dip ? 'A diptych isn’t made for print sizes: it is saved at the photos’ own size.' : 'An HDR JPEG isn’t made for print sizes: pick JPEG, AVIF, WebP or TIFF.'; return; }
  const o = exOpts(), paper = paperOf(o.print.paper), framed = o.frame?.mode === 'art' || o.frame?.mode === 'caption';
  $('#exfit').disabled = framed;
  const list = exportList.filter((i) => i.img);
  if (!list.length) return;
  const ppis = list.map((i) => ({ i, ppi: printPpi(R, i, o) })), low = ppis.reduce((a, b) => (b.ppi < a.ppi ? b : a));
  const [W, H] = paperPx(paper.key, 2, 1).map((v) => Math.round(v * 1));       // (landscape: long × short)
  const size = `${paper.name.replace(/ \(.*\)$/, '')} at ${paper.ppi} ppi: ${H} × ${W} px`;
  const who = list.length === 1 ? 'This photo' : `${low.i.file.name}`;
  const fit = framed ? ' With a caption the whole picture goes on the paper.' : '';
  out.hidden = false;
  if (low.ppi >= 285) { out.classList.add('ok'); out.textContent = `${size}. ${who === 'This photo' ? 'This photo gives' : 'The photos give at least'} ${low.ppi} ppi, so it will print sharp.${fit}`; return; }
  if (low.ppi >= 200) { out.classList.add('ok'); out.textContent = `${size}. ${who} gives ${low.ppi} ppi: sharp at arm’s length.${fit}`; return; }
  // too small: the biggest paper it prints at 200 ppi or more, and AI upscale when the photo is small enough for it
  const area = (p) => p.in[0] * p.in[1];
  const best = [...PAPERS].sort((a, b) => area(b) - area(a)).find((p) => printPpi(R, low.i, { ...o, print: { ...o.print, paper: p.key } }) >= 200);
  const up = $('#exup').value === '1' && (low.i.img.fullW || low.i.img.width) * (low.i.img.fullH || low.i.img.height) <= 9e6 ? ', or AI upscale 2×' : '';
  out.classList.add('warn');
  out.textContent = `${who} gives only ${low.ppi} ppi at ${paper.name.replace(/ \(.*\)$/, '')}: fine from a step back, soft up close. For a sharp print: ${best ? best.name.replace(/ \(.*\)$/, '') : 'a smaller paper'}${up}.${fit}`;
}

// AI upscale: a line saying when it won't run (or runs at less) for the photos being exported, and why
// (upscalePlan in export.js decides for the export itself). Diptychs are not upscaled.
function upscaleNote() {
  const up = parseInt($('#exup').value, 10) || 1, o = exOpts(), out = $('#exupwhy');
  const dip = exportList.length > 1 && o.layout === 'halfframe' && o.format !== 'tiff16' && o.format !== 'hdr';
  const plans = up > 1 && !dip ? exportList.filter((i) => i.img).map((i) => {
    let sw = i.img.fullW || i.img.width, sh = i.img.fullH || i.img.height;
    const c = Math.min(1, R.maxTex / Math.max(sw, sh));
    sw = Math.round(sw * c); sh = Math.round(sh * c);
    return { i, ...upscalePlan(sw, sh, up, o.maxLong, R.maxTex) };
  }) : [];
  const off = plans.filter((p) => p.why), p = off[0];
  out.hidden = !p;
  if (!p) return;
  const mp = (n) => (n < 10 ? +n.toFixed(1) : Math.round(n));
  const one = plans.length === 1, who = one ? 'This photo' : p.i.file.name;
  const why = p.why === 'size' ? `${one ? 'The export isn’t' : `${who}: the export isn’t`} bigger than the photo (${p.long} px long side), so it won’t be upscaled. Pick Full size, or a Custom size over ${p.long} px.`
    : p.why === 'mp' ? `${who} is ${mp(p.mp)} MP: ${up}× would make ${mp(p.out)} MP, over the ${p.max} MP limit, so it won’t be upscaled. AI upscale ${up}× is for photos up to ${mp(p.max / up / up)} MP.`
    : `${who}: ${up}× would be over the ${p.max} MP limit, so it will be upscaled ${p.f}×.`;
  const skipped = off.filter((q) => q.why !== 'less').length;
  out.textContent = one ? why : `${skipped ? `${skipped} of ${plans.length} photos won’t be upscaled. ` : ''}${why}`;
}
function exportUi() {
  $('#exupnote').hidden = $('#exup').value === '1';
  upscaleNote();
  $('#excustomrow').hidden = $('#exsize').value !== 'custom';
  const fmt = $('#exformat').value, ig = $('#exsize').value === 'ig';
  const flat = fmt === 'tiff16' || fmt === 'hdr';
  // half-frame diptych: two photos or more, in a format it can be drawn in (not 16-bit TIFF or HDR)
  const many = exportList.length > 1, dip = many && !flat && $('#exlayout').value === 'halfframe';
  printNote(dip, fmt);
  $('#exlayoutrow').hidden = !many;
  $('#exlayout').disabled = flat;
  $('#exlayoutnote').hidden = !many || !(dip || flat);
  if (many) {
    const n = exportList.length, k = Math.ceil(n / 2);
    if (!$('#exprog').hidden) { /* exporting: the note shows the progress */ } else $('#exnote').textContent = dip && k === 1 ? '' : 'They are saved together in one .zip file.';
    $('#exlayoutnote').textContent = flat ? 'A half-frame diptych can be saved as JPEG, AVIF or WebP.'
      : `The ${n} photos in pairs, in the order you ticked them: ${k} diptych${k === 1 ? '' : 's'}${n % 2 ? ', the last photo on its own' : ''}. Each is cut to an upright 3:4 from its crop: drag a photo on the preview to choose which part. With FILMLAB, the frame numbers and the film under them (and each photo’s camera info along the top, with Camera info on). ⇄ on the preview swaps the two photos. The size is the width of the pair.`;
  }
  $('#exigrow').hidden = !ig || dip;
  $('#excaprow').hidden = flat || dip;
  $('#excamrow').hidden = flat;          // on a diptych: each photo's along the top edge
  $('#excamlabel').textContent = dip ? 'Camera info above each photo' : 'Camera info under the photo';
  // a fine-art print (v1.25.0): white paper, title and name under the photo; not on an Instagram frame
  const art = !flat && !dip && !ig && $('#excap').value === 'art';
  $('#exartistrow').hidden = $('#exartnote').hidden = !art;
  $('#excamrow').hidden = flat || art;
  $('#exigbgrow').hidden = flat || art || !(dip || ig || $('#excap').value === 'on' || $('#excam').value === 'on');
  $('#exqrow').hidden = fmt === 'tiff16';
  if ($('#exprog').hidden) previewSoon();
  $('#exfmtnote').hidden = !EXFMT_NOTE[fmt];
  $('#exfmtnote').textContent = EXFMT_NOTE[fmt] || '';
  const it = exportList[0];
  if (it) {
    const base = it.file.name.replace(/\.[^.]+$/, ''), film = it.settings.film ? R.filmByKey?.[it.settings.film]?.name || '' : 'no-film';
    const eg = ($('#exname').value || DEFAULT_PATTERN).replace(/\{name\}/g, base).replace(/\{film\}/g, film).replace(/\{date\}/g, new Date().toISOString().slice(0, 10)).replace(/\{n\}/g, '001').replace(/\{copy\}/g, it.copyNo ? `copy${it.copyNo}` : '');
    $('#exnameeg').textContent = `e.g. ${eg}.${EXT[$('#exformat').value] || 'jpg'}`;
  }
}
// phones: send the photos to the share sheet (Photos, Messages, apps) instead of downloading
const probe = new File([new Uint8Array(1)], 'x.jpg', { type: 'image/jpeg' });
const canShare = !!navigator.canShare?.({ files: [probe] });
// Where the files go. Chrome/Edge on a computer (File System Access): the Downloads folder, a folder
// picked once and remembered, or the Save dialog each time (the owner picked both, mockups A and B).
// iPhone: Share, whose Save to Files asks for the folder, or Download (Files ▸ Downloads): mockup C.
const canPickDir = !!(window.showDirectoryPicker && window.showSaveFilePicker);
const onIos = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
let exportDir = null;              // the remembered folder (FileSystemDirectoryHandle)
function destOptions() {
  const o = [];
  if (canShare) o.push(['share', onIos ? 'Share… (Save to Files, Photos, Messages)' : 'Share… (Photos, Messages, apps)']);
  o.push(['download', canPickDir ? 'Downloads folder' : onIos ? 'Download (Files ▸ Downloads)' : 'Download']);
  if (canPickDir) {
    if (exportDir) o.push(['folder', `Folder: ${exportDir.name}`]);
    o.push(['choose', exportDir ? 'Choose another folder…' : 'Choose a folder…'], ['ask', 'Ask where, each time']);
  }
  const sel = $('#exdest'), keepV = keep('exdest', matchMedia('(pointer: coarse)').matches && canShare ? 'share' : 'download');
  sel.textContent = '';
  for (const [v, t] of o) sel.append(new Option(t, v));
  sel.value = o.some(([v]) => v === keepV) && keepV !== 'choose' ? keepV : 'download';
  destNote();
}
function destNote() {
  const v = $('#exdest').value, n = $('#exdestnote');
  n.textContent = '';
  if (v === 'folder') {
    const b = document.createElement('b'); b.textContent = exportDir.name;
    n.append('Into ', b, ', as separate files (no zip). Filmlab remembers the folder; the browser may ask once a visit to allow it.');
  } else if (v === 'ask') n.textContent = 'Your computer’s Save dialog opens when you export: a file name and folder for one photo, a folder for several (separate files, no zip).';
  else if (onIos && canShare) {
    const b = document.createElement('b'); b.textContent = 'Save to Files';
    n.append('To choose the folder: ', b, ' in the Share sheet. Download always goes to Files ▸ Downloads.');
  }
  n.hidden = !n.textContent;
}
async function chooseExportDir() {
  try { exportDir = await window.showDirectoryPicker({ id: 'filmlab-export', mode: 'readwrite', startIn: 'pictures' }); }
  catch { return false; }            // cancelled
  await saveExportDir(exportDir).catch(() => {});
  return true;
}
if (canShare || canPickDir) {
  $('#exdestrow').hidden = false;
  $('#exdestlabel').textContent = canPickDir ? 'Save to' : 'Send to';
  destOptions();
  let was = $('#exdest').value;
  $('#exdest').onchange = async () => {
    if ($('#exdest').value === 'choose') {
      const ok = await chooseExportDir();
      if (ok) store('exdest', 'folder');
      destOptions();
      $('#exdest').value = ok ? 'folder' : was;
    }
    was = $('#exdest').value;
    store('exdest', was);
    destNote();
  };
  if (canPickDir) loadExportDir().then((h) => { if (h?.kind === 'directory') { exportDir = h; destOptions(); was = $('#exdest').value; } }).catch(() => {});
}
// Before anything slow, while the click still counts as one (browsers only show pickers and
// permission questions straight after a tap): the folder or file to save into. null: cancelled.
async function exportTarget() {
  const v = $('#exdestrow').hidden ? 'download' : $('#exdest').value;
  if (v === 'folder' && exportDir) {
    const mode = { mode: 'readwrite' };
    const ok = (v) => v === undefined || v === 'granted';       // no permission API (OPFS): allowed
    if (!ok(await exportDir.queryPermission?.(mode)) && !ok(await exportDir.requestPermission?.(mode))) {
      $('#exnote').textContent = `Filmlab may not save into ${exportDir.name}. Allow it, or choose another folder.`;
      return null;
    }
    return { dir: exportDir };
  }
  if (v === 'ask') {
    const o = exOpts(), names = exportNames(R, exportList, { layout: o.layout, format: o.format, pattern: $('#exname').value.trim() || DEFAULT_PATTERN });
    try {
      if (names.length > 1) return { dir: await window.showDirectoryPicker({ id: 'filmlab-export', mode: 'readwrite', startIn: 'pictures' }) };
      const { ext, type } = formatFile(o.format);
      return { file: await window.showSaveFilePicker({ id: 'filmlab-export', startIn: 'pictures', suggestedName: names[0], types: [{ description: ext.toUpperCase() + ' picture', accept: { [type]: ['.' + ext] } }] }) };
    } catch { return null; }       // cancelled
  }
  return {};
}
let shareFiles = null;
async function shareNow() {
  try { await navigator.share({ files: shareFiles }); dlg.close(); markExported(exportList); }
  catch (err) { if (err.name !== 'AbortError') { $('#exnote').textContent = 'Could not share (' + err.message + '). Downloading instead.'; for (const f of shareFiles) download(f, f.name); } }
}
function openExport(list) {
  exportList = list;
  $('#exportn').textContent = list.length > 1 ? `${list.length} photos` : list[0].file.name;
  $('#exnote').textContent = list.length > 1 ? 'They are saved together in one .zip file.' : '';
  $('#excuberow').hidden = !(list.length === 1 && list[0] === cur);
  $('#exprog').hidden = true;
  $('#exgo').disabled = false;
  $('#exgo').textContent = 'Export';
  shareFiles = null;
  expv.k = 0;
  $('#expvc').width = 0; $('#expvsize').textContent = '';
  dlg.showModal();
  exportUi();
}
// two or more photos ticked: Export takes them all (as Export selected does), so a diptych can be made from here
// the ticked photos in the order they were ticked (All: library order, after any ticked before): an export,
// and so a diptych's pairs, follows it. Ticks from before a reload have no time and go in library order.
let tickN = 0;
const ticked = () => items.filter((i) => i.selected).map((i, k) => [i, k]).sort(([a, j], [b, k]) => (a.tickedAt ?? 1e9 + j) - (b.tickedAt ?? 1e9 + k)).map(([i]) => i);
$('#export').onclick = () => { const sel = ticked(); if (sel.length > 1) openExport(sel); else if (cur) openExport([cur]); };
// the edit's colour as a .cube LUT (video editors), sRGB / Rec.709 in and out
function cubeText(table, title, N = 33) {
  const lines = [`TITLE "${title.replace(/"/g, "'")}"`, '# Made with Filmlab: the colour of one edit (no crop, masks, grain, glow or vignettes).',
    '# Input and output: sRGB / Rec.709 coded values.', `LUT_3D_SIZE ${N}`, 'DOMAIN_MIN 0 0 0', 'DOMAIN_MAX 1 1 1'];
  for (let i = 0; i < N * N * N; i++) lines.push(`${table[i * 3].toFixed(6)} ${table[i * 3 + 1].toFixed(6)} ${table[i * 3 + 2].toFixed(6)}`);
  return lines.join('\n') + '\n';
}
$('#excube').onclick = () => {
  const it = exportList[0];
  if (!it || it !== cur) return;
  try {
    const film = it.settings.film ? R.filmByKey?.[it.settings.film]?.name : '';
    const base = it.file.name.replace(/\.[^.]+$/, '');
    const title = film ? `${film} (${base})` : `Filmlab look (${base})`;
    const text = cubeText(R.bakeTable(it.settings), title);
    download(new Blob([text], { type: 'text/plain' }), `${base}${film ? '-' + film.replace(/[^\w.-]+/g, '-') : ''}.cube`);
    toast('Saved the look as a .cube LUT.');
  } catch (e) { toast('Could not make the LUT: ' + e.message); }
  finally { restoreCur(); }
};
$('#exportsel').onclick = () => openExport(ticked());
// the options that change what the pictures look like (shared by the export and its preview)
function exOpts() {
  const ig = $('#exsize').value === 'ig', dip = exportList.length > 1 && $('#exlayout').value === 'halfframe';
  const cap = $('#excap').value === 'on', cam = $('#excam').value === 'on', art = !ig && $('#excap').value === 'art';
  const print = $('#exsize').value === 'print' ? { paper: $('#expaper').value, fit: $('#exfit').value } : null;
  return {
    print,
    maxLong: ig ? (dip ? IG.max : Infinity) : print ? Infinity : ($('#exsize').value === 'custom' ? parseInt($('#excustom').value, 10) : parseInt($('#exsize').value, 10)) || Infinity,
    layout: exportList.length > 1 ? $('#exlayout').value : 'single',
    bg: $('#exigbg').value,
    frame: ig ? { width: 'own', mode: $('#exig').value, bg: $('#exigbg').value, caption: cap, camera: cam }
      : art ? { mode: 'art', bg: 'white', name: $('#exartist').value.trim() }
      : cap || cam ? { mode: 'caption', bg: $('#exigbg').value, caption: cap, camera: cam } : null,
    format: $('#exformat').value,
    sharpen: parseInt($('#exsharp').value, 10) || 0,
    up: parseInt($('#exup').value, 10) || 1,
    watermark: !art && $('#exwm').value.trim() ? { text: $('#exwm').value.trim(), pos: $('#exwmpos').value, size: parseFloat($('#exwmsize').value), opacity: parseFloat($('#exwmop').value) } : null,
  };
}

// Preview at the top of the dialog: the file as it will come out (from the picture on screen, so
// quick), its size in pixels, and ‹ 1 of N › through the files an export makes
const expv = { k: 0, token: 0, timer: 0 };
function exJobs() { const o = exOpts(); return exportJobs(exportList, { layout: o.layout, format: o.format }); }
function previewSoon() { clearTimeout(expv.timer); expv.timer = setTimeout(drawPreview, 120); }
function drawPreview() { expv.busy = (expv.busy || Promise.resolve()).then(previewNow); return expv.busy; }
async function previewNow() {
  if (!dlg.open || !exportList.length || !$('#exprog').hidden) return;
  const token = ++expv.token, jobs = exJobs();
  expv.k = Math.min(expv.k, jobs.length - 1);
  $('#expvnav').hidden = jobs.length < 2;
  $('#expvn').textContent = `${expv.k + 1} of ${jobs.length}`;
  $('#expvprev').disabled = expv.k === 0;
  $('#expvnext').disabled = expv.k === jobs.length - 1;
  try {
    for (const i of jobs[expv.k]) if (i) await ensurePreview(i);
    if (token !== expv.token) return;
    const pic = await previewExport(R, jobs, expv.k, exOpts(), Math.round(Math.min(1200, 600 * devicePixelRatio)));
    if (token !== expv.token) return;
    const c = $('#expvc');
    c.width = pic.w; c.height = pic.h;
    c.getContext('2d').putImageData(new ImageData(pic.px instanceof Uint8ClampedArray ? pic.px : new Uint8ClampedArray(pic.px.buffer, pic.px.byteOffset, pic.px.length), pic.w, pic.h), 0, 0);
    const pr = exOpts().print, inch = (v) => +(v / (pr ? paperPpi(pr.paper) : PPI)).toFixed(2);
    $('#expvsize').textContent = `${pic.size[0]} × ${pic.size[1]} px` + (pr && !jobs[expv.k]?.[1] && exOpts().format !== 'hdr' ? ` · ${inch(pic.size[0])} × ${inch(pic.size[1])} in` : '');
    placeSwap(jobs[expv.k]);
    c.classList.toggle('dip', !!jobs[expv.k]?.[1] || (exOpts().layout === 'halfframe' && jobs.length > 1));
  } catch (err) {
    if (token === expv.token) $('#expvsize').textContent = 'No preview: ' + err.message;
  } finally {
    if (token === expv.token && cur?.img) restoreCur();
  }
}
// ⇄ on a diptych's preview (mockup X): the two photos of the pair shown change places (in this export only)
function placeSwap(job) {
  const b = $('#expvswap'), c = $('#expvc');
  b.hidden = !job?.[1];
  if (b.hidden) return;
  // centred on the gap between the photos: halfway across, halfway down the photos (DIP sizes in export.js)
  const U = c.width, hh = U * (1 - 2 * 0.045 - 0.012) / 2 * 4 / 3;
  b.style.left = `${c.offsetLeft + c.offsetWidth / 2}px`;
  b.style.top = `${c.offsetTop + c.offsetHeight * (0.045 * U + hh / 2) / c.height}px`;
}
$('#expvswap').onclick = () => {
  const i = 2 * expv.k;
  if (!exportList[i + 1]) return;
  exportList = exportList.slice();
  [exportList[i], exportList[i + 1]] = [exportList[i + 1], exportList[i]];
  drawPreview();
};
// Diptych framing (the owner picked mockup X): drag a photo inside its half on the preview to choose which
// upright 3:4 part of it shows; kept with the photo (settings.half), for later exports too.
function dipHalfAt(x, y) {           // the half under a point of the preview (CSS px in #expvc), with its place
  const job = exJobs()[expv.k], c = $('#expvc');
  if (!job || !(job[1] || (exOpts().layout === 'halfframe' && exJobs().length > 1)) || !c.width) return null;
  const s = c.offsetWidth / c.width, U = c.height / (DIP.m + DIP.band + DIP.half * 4 / 3);
  const hw = U * DIP.half * s, hh = hw * 4 / 3, m = U * DIP.m * s, gap = U * DIP.gap * s;
  for (const [k, item] of job.entries()) {
    if (!item) continue;
    const x0 = m + k * (hw + gap);
    if (x >= x0 && x <= x0 + hw && y >= m && y <= m + hh) return { item, x0, y0: m, w: hw, h: hh };
  }
  return null;
}
function showDipHalf(at, dragging) {
  const o = $('#expvhalf'), c = $('#expvc');
  o.hidden = !at;
  if (!at) return;
  Object.assign(o.style, { left: `${c.offsetLeft + at.x0}px`, top: `${c.offsetTop + at.y0}px`, width: `${at.w}px`, height: `${at.h}px` });
  o.classList.toggle('on', !!dragging);
}
let dipDrag = null;
$('#expvc').addEventListener('pointerdown', (e) => {
  const at = dipHalfAt(e.offsetX, e.offsetY);
  if (!at?.item.img) return;
  e.preventDefault();
  $('#expvc').setPointerCapture(e.pointerId);
  const it = at.item, g = geometry(halfOf(it).settings, it.img.width, it.img.height);
  dipDrag = { at, it, x: e.clientX, y: e.clientY, h0: it.settings.half || [0, 0], g, busy: false, again: false };
  showDipHalf(at, true);
});
$('#expvc').addEventListener('pointermove', (e) => {
  if (!dipDrag) { const at = matchMedia('(hover: hover)').matches ? dipHalfAt(e.offsetX, e.offsetY) : null; showDipHalf(at, false); $('#expvc').style.cursor = at ? 'grab' : ''; return; }
  const { at, it, g, h0 } = dipDrag;
  // the photo follows the finger: its piece moves the other way, in oriented picture px, over the room on each side
  const k = g.cw / at.w, room = [(g.Rw - g.cw) / 2, (g.Rh - g.ch) / 2];
  const v = [0, 1].map((i) => room[i] > 0.5 ? Math.max(-1, Math.min(1, h0[i] - ([e.clientX - dipDrag.x, e.clientY - dipDrag.y][i] * k) / room[i])) : 0);
  it.settings = { ...it.settings, half: v[0] || v[1] ? v.map((n) => Math.round(n * 1000) / 1000) : null };
  const redraw = () => { dipDrag.busy = true; drawPreview().then(() => { if (!dipDrag) return; dipDrag.busy = false; if (dipDrag.again) { dipDrag.again = false; redraw(); } }); };
  if (dipDrag.busy) dipDrag.again = true; else redraw();
});
const dipEnd = () => {
  if (!dipDrag) return;
  const it = dipDrag.it, changed = JSON.stringify(it.settings.half || null) !== JSON.stringify(dipDrag.h0[0] || dipDrag.h0[1] ? dipDrag.h0 : null);
  dipDrag = null;
  showDipHalf(null);
  if (!changed) return;
  if (it === cur) commit();
  else { it.history.push({ ...it.settings }); it.future = []; persist(it); }
  drawPreview();
};
$('#expvc').addEventListener('pointerup', dipEnd);
$('#expvc').addEventListener('pointercancel', dipEnd);
$('#expvc').addEventListener('pointerleave', () => { if (!dipDrag) showDipHalf(null); });
$('#expvprev').onclick = () => { expv.k = Math.max(0, expv.k - 1); drawPreview(); };
$('#expvnext').onclick = () => { expv.k++; drawPreview(); };
dlg.addEventListener('close', () => { expv.token++; clearTimeout(expv.timer); });

$('#exgo').onclick = async (e) => {
  e.preventDefault();
  if (shareFiles) { shareNow(); return; }
  const share = canShare && !$('#exdestrow').hidden && $('#exdest').value === 'share';
  const target = await exportTarget();
  if (!target) return;               // the picker was cancelled, or no permission for the folder
  $('#exgo').disabled = true;
  const prog = $('#exprog'); prog.hidden = false; prog.value = 0;
  expv.token++;               // no preview while exporting: the graphics card is busy with the real thing
  clearTimeout(expv.timer);
  // keep the screen on while exporting: a locked iPhone stops the page, and a long batch with it
  let awake = null;
  try { awake = await navigator.wakeLock?.request('screen'); } catch { /* not allowed (low battery, or not offered) */ }
  try {
    await expv.busy;
    let one = null;
    const files = await exportItems(R, exportList, {
      ...exOpts(),
      quality: parseInt($('#exq').value, 10) / 100,
      pattern: $('#exname').value.trim() || DEFAULT_PATTERN,
      progress: (f, text) => { prog.value = f; $('#exnote').textContent = text; },
      ensurePreview,
      tags: exportTags,
      fix: (item, img) => withFixes(item, img, (done, total, text) => { $('#exnote').textContent = text || `${item.file.name}: AI denoise ${done} of ${total}…`; }, { blur: false }),
      blur: async (item, img) => {
        const lb = item.settings.lensBlur;
        if (!(lb?.amount > 0)) return img;
        const depth = await depthFor(item, img, (done, total, text) => { $('#exnote').textContent = text || ''; });
        $('#exnote').textContent = `${item.file.name}: lens blur…`;
        await new Promise((r) => setTimeout(r, 0));
        // only the blurred picture goes on: the unblurred copies (and the graphics card's) are let go
        const half = lensBlurGL(img.half, img.width, img.height, depth, lb, true) || await blurOffThread(img.half, img.width, img.height, depth, lb, true);
        return { ...img, half, base: undefined, den: undefined, denP: undefined, preBlur: undefined };
      },
      share, ...target,
      last: (blob, name) => { one = { blob, name }; },
    });
    if (files?.saved) {
      dlg.close();
      markExported(exportList);
      const where = target.dir?.name ? ` to ${target.dir.name}` : '';
      if (one && files.saved.length === 1 && openToast(one.blob, files.saved[0], 'Saved', where)) return;
      toast(files.saved.length > 1 ? `Saved ${files.saved.length} photos${where}. Your originals are untouched.` : `Saved ${files.saved[0]}${where}. Your originals are untouched.`);
      return;
    }
    if (files) {
      // the browser only opens the share sheet straight after a tap, so ask for one
      shareFiles = files;
      $('#exnote').textContent = files.length > 1 ? `${files.length} photos ready.` : 'Ready.';
      $('#exgo').textContent = files.length > 1 ? `Share ${files.length} photos` : 'Share';
      $('#exgo').disabled = false;
      return;
    }
    dlg.close();
    markExported(exportList);
    if (one && openToast(one.blob, one.name, 'Exported')) return;
    toast('Exported. Your originals are untouched.');
  } catch (err) {
    $('#exnote').textContent = 'Export failed: ' + err.message;
    $('#exgo').disabled = false;
  } finally {
    awake?.release().catch(() => {});
    if (cur?.img) restoreCur();
  }
};

// ------------------------------------------------------------------ grid view
// The library as a grid of large pictures in place of the photo and the panel: for sorting,
// rating and selecting a folder. Click picks a photo, double-click (or Enter, G) edits it.
let gridOn = false;
function setGrid(on) {
  gridOn = on;
  document.body.classList.toggle('grid', on);
  $('#gridbtn').classList.toggle('on', on);
  $('#gridbtn').setAttribute('aria-pressed', String(on));
  $('#gridbtn').textContent = on ? 'Edit' : 'Grid';
  $('#gridbtn').title = on ? 'Back to editing the picked photo (G, Enter)' : 'Show the photos as a grid of large pictures, to sort and rate them (G). Double-click one, or press Enter, to edit it.';
  cur?.el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  requestRender();
}
$('#gridbtn').onclick = () => setGrid(!gridOn);
// picture size in the grid (and in the strip on a phone): pinch, Ctrl + scroll (a trackpad pinch), or the slider
// in the library bar on a computer (mockup 6B); remembered
{
  const lim = { gridh: [90, 400], striph: [50, 120] };
  const which = () => (gridOn ? 'gridh' : 'striph');
  const sizeNow = (k) => keep(k, null) ?? $('#strip .thumb')?.getBoundingClientRect().height ?? (k === 'gridh' ? 180 : 60);
  const setSize = (k, px) => {
    const [lo, hi] = lim[k], v = Math.round(Math.min(hi, Math.max(lo, px)));
    document.documentElement.style.setProperty('--' + k, v + 'px');
    store(k, v);
    if (k === 'gridh') $('#gridsize').value = v;
  };
  for (const k of Object.keys(lim)) if (keep(k, null)) setSize(k, keep(k, null));
  $('#gridsize').value = keep('gridh', 180);
  $('#gridsize').oninput = (e) => setSize('gridh', +e.target.value);
  const strip = $('#strip');
  let pinch = null;
  const dist = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  strip.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 2 || (!gridOn && !matchMedia('(max-width: 820px)').matches)) return;
    pinch = { d0: dist(e.touches), s0: sizeNow(which()), k: which() };
  }, { passive: true });
  strip.addEventListener('touchmove', (e) => {
    if (!pinch || e.touches.length !== 2) return;
    e.preventDefault();
    setSize(pinch.k, pinch.s0 * dist(e.touches) / pinch.d0);
  }, { passive: false });
  strip.addEventListener('touchend', (e) => { if (e.touches.length < 2) pinch = null; });
  strip.addEventListener('wheel', (e) => {
    if (!gridOn || !e.ctrlKey) return;
    e.preventDefault();
    setSize('gridh', sizeNow('gridh') * Math.exp(-e.deltaY / 200));
  }, { passive: false });
}
$('#strip').addEventListener('dblclick', (e) => { if (gridOn && e.target.closest('.thumb') && !e.target.matches('input')) setGrid(false); });
// ↑ ↓: the photo above or below, by where the pictures sit
function gridRow(e) {
  const vis = items.filter((i) => !i.el.hidden);
  if (!cur || !vis.length) return;
  e.preventDefault();
  const r0 = cur.el.getBoundingClientRect(), down = e.key === 'ArrowDown';
  const rows = vis.map((i) => [i, i.el.getBoundingClientRect()]).filter(([, r]) => (down ? r.top > r0.top + 4 : r.top < r0.top - 4));
  if (!rows.length) return;
  const rowTop = down ? Math.min(...rows.map(([, r]) => r.top)) : Math.max(...rows.map(([, r]) => r.top));
  const cx = r0.left + r0.width / 2;
  const best = rows.filter(([, r]) => Math.abs(r.top - rowTop) < 4).sort((a, b) => Math.abs(a[1].left + a[1].width / 2 - cx) - Math.abs(b[1].left + b[1].width / 2 - cx))[0];
  select(best[0]);
}

// ------------------------------------------------------------------ contact sheet
// The photos, each with its own edit, or a film test: the photo you are on in many looks
// (favorites, one group, looks ticked in a list, or all), everything else in the edit unchanged.
const ctPrefs = { what: 'photos', looks: 'fav', group: 'neg', per: 36, ...keep('contact', {}) };
const ctPicked = new Set(keep('contactpick', []));
const lookKeys = () => [...filmTiles.keys()].filter((k) => k !== '');
const kindsOf = (k) => filmTiles.get(k)?.btn.dataset.kind.split(' ') || [];
const lookName = (k) => R.filmByKey?.[k]?.name || k;
function ctLooks() {
  const all = lookKeys();
  switch ($('#ctlooks').value) {
    case 'fav': return all.filter((k) => favs.has(k));
    case 'group': return all.filter((k) => kindsOf(k).includes($('#ctgroup').value));
    case 'pick': return all.filter((k) => ctPicked.has(k));
    default: return all;
  }
}
const ctPhotos = () => { const sel = items.filter((i) => i.selected); return sel.length ? sel : items.filter((i) => !i.el.hidden); };
function ctBuildList() {
  // each look once, under its first group, in the order of the film panel
  const list = $('#ctlist'); list.textContent = '';
  for (const [kind, title] of KINDS) {
    const keys = lookKeys().filter((k) => kindsOf(k)[0] === kind);
    if (!keys.length) continue;
    const grp = document.createElement('div'); grp.className = 'ctgrp';
    const h = document.createElement('b'); h.textContent = title; grp.append(h);
    for (const k of keys) {
      const l = document.createElement('label'); l.className = 'toggle';
      const box = document.createElement('input'); box.type = 'checkbox'; box.value = k; box.checked = ctPicked.has(k);
      box.onchange = () => { box.checked ? ctPicked.add(k) : ctPicked.delete(k); ctSync(); };
      l.append(box, ' ' + lookName(k)); l.dataset.find = squash(lookName(k) + ' ' + (R.filmByKey?.[k]?.iso || '') + ' ' + title);
      grp.append(l);
    }
    list.append(grp);
  }
}
function ctFilter() {
  const q = $('#ctsearch').value.toLowerCase().normalize('NFD').split(/[\s,]+/).map(squash).filter(Boolean);
  for (const grp of $('#ctlist').children) {
    let any = false;
    for (const l of grp.querySelectorAll('label')) { l.hidden = !q.every((w) => l.dataset.find.includes(w)); any ||= !l.hidden; }
    grp.hidden = !any;
  }
}
function ctSync() {
  const looks = $('#ctwhat').value === 'looks', per = +$('#ctper').value;
  $('#ctlooksrow').hidden = !looks;
  $('#ctgrouprow').hidden = !looks || $('#ctlooks').value !== 'group';
  $('#ctpick').hidden = !looks || $('#ctlooks').value !== 'pick';
  $('#ctcount').textContent = `${ctPicked.size} ticked`;
  const n = looks ? ctLooks().length : ctPhotos().length, sheets = Math.ceil(n / per);
  const what = looks ? `${n} look${n === 1 ? '' : 's'}` : `${n} photo${n === 1 ? '' : 's'}`;
  const none = !looks ? 'No photos to put on the sheet.'
    : $('#ctlooks').value === 'fav' ? 'No favorites yet: star a look (☆) in the Film tab, or pick looks here.' : 'No looks chosen yet.';
  $('#ctnote').textContent = !n ? none
    : `${what} on ${sheets} sheet${sheets === 1 ? '' : 's'}${sheets > 1 ? ' (in one .zip)' : ''}.`
      + (looks ? ' Your other edits (exposure, crop, colour…) stay the same on every frame; only the film changes.' : '');
  $('#ctgo').disabled = !n;
}
for (const id of ['#ctwhat', '#ctlooks', '#ctgroup', '#ctper']) $(id).onchange = ctSync;
$('#ctsearch').oninput = ctFilter;
$('#ctall').onclick = () => { for (const b of $('#ctlist').querySelectorAll('input')) if (!b.closest('[hidden]')) { b.checked = true; ctPicked.add(b.value); } ctSync(); };
$('#ctnone').onclick = () => { ctPicked.clear(); for (const b of $('#ctlist').querySelectorAll('input')) b.checked = false; ctSync(); };

$('#contactsel').onclick = () => {
  if (!items.length) return;
  for (const k of [...ctPicked]) if (!filmTiles.has(k)) ctPicked.delete(k);   // a LUT of yours deleted since
  const photos = ctPhotos(), all = lookKeys();
  const [optPhotos, optLooks] = $('#ctwhat').options;
  optPhotos.textContent = `${items.some((i) => i.selected) ? 'The selected photos' : 'The photos shown'}, each with its own edit (${photos.length})`;
  optLooks.textContent = cur ? `This photo in different film looks (${cur.file.name})` : 'This photo in different film looks (open one first)';
  optLooks.disabled = !cur;
  const [oFav, , , oAll] = $('#ctlooks').options;
  oFav.textContent = `★ Favorites (${all.filter((k) => favs.has(k)).length} looks)`;
  oAll.textContent = `All ${all.length} looks`;
  $('#ctgroup').textContent = '';
  for (const [kind, title] of KINDS) {
    const n = all.filter((k) => kindsOf(k).includes(kind)).length;
    if (kind !== 'all' && kind !== 'fav' && n) $('#ctgroup').append(new Option(`${title} (${n})`, kind));
  }
  $('#ctwhat').value = cur ? ctPrefs.what : 'photos';
  $('#ctlooks').value = ctPrefs.looks;
  $('#ctgroup').value = ctPrefs.group;
  if (!$('#ctgroup').value) $('#ctgroup').selectedIndex = 0;
  $('#ctper').value = String(ctPrefs.per);
  $('#ctsearch').value = '';
  ctBuildList(); ctSync();
  const dlg = $('#contactdlg');
  dlg.returnValue = '';
  dlg.onclose = () => {
    if (dlg.returnValue !== 'go') return;
    Object.assign(ctPrefs, { what: $('#ctwhat').value, looks: $('#ctlooks').value, group: $('#ctgroup').value, per: +$('#ctper').value });
    store('contact', ctPrefs); store('contactpick', [...ctPicked]);
    makeContactSheet(ctPrefs.what === 'looks' && cur ? ctLooks() : null, ctPrefs.per);
  };
  dlg.showModal();
};

// looks: film keys for a film test of the photo you are on, or null for the photos themselves
async function makeContactSheet(looks, perSheet) {
  const base = cur;
  const list = looks
    ? looks.map((film) => Object.assign(Object.create(base), { settings: { ...base.settings, film } }))   // the same photo and decode, another film
    : ctPhotos();
  if (!list.length) return;
  busy(looks ? 'Film test…' : 'Contact sheet…');
  const { contactSheets } = await import('./contact.js');
  const folder = relPath(list[0].file).includes('/') ? relPath(list[0].file).split('/')[0] : '';
  const stem = looks ? `film-test-${base.file.name.replace(/\.[^.]+$/, '')}` : 'contact-sheet';
  $('#contactsel').disabled = true;
  const said = (text) => busy(looks ? text.replace('Contact sheet', 'Film test') : text);
  try {
    const pages = await contactSheets(list, {
      title: looks ? `FILMLAB FILM TEST   ·   ${base.file.name.toUpperCase()}` : `FILMLAB CONTACT SHEET${folder ? '   ·   ' + folder.toUpperCase() : ''}`,
      perSheet,
      filmName: (item) => (item.settings.film ? R.filmByKey?.[item.settings.film]?.name : ''),
      label: looks ? () => '' : undefined,
      prepare: (item) => ensurePreview(looks ? base : item).then(() => true, () => false),
      render: async (item, w, h) => {
        R.setImage(item.img);
        const px = R.render(item.settings, item.lens, { w, h, read: true });
        return new ImageData(new Uint8ClampedArray(px.buffer), w, h);
      },
      progress: (f, text) => said(text),
    });
    const day = new Date().toISOString().slice(0, 10);
    if (pages.length === 1) download(pages[0], `${stem}-${day}.jpg`);
    else {
      said('Contact sheet: putting the sheets in a .zip…');
      await new Promise((ok) => setTimeout(ok, 30));
      const { zipSync } = await import('../vendor/fflate/fflate.js');
      const files = {};
      for (const [k, b] of pages.entries()) files[`${stem}-${day}-${k + 1}.jpg`] = [new Uint8Array(await b.arrayBuffer()), { level: 0 }];
      download(new Blob([zipSync(files)], { type: 'application/zip' }), `${stem.replace('contact-sheet', 'contact-sheets')}-${day}.zip`);
    }
    const what = looks ? `Film test of ${list.length} look${list.length === 1 ? '' : 's'}` : `Contact sheet of ${list.length} photo${list.length === 1 ? '' : 's'}`;
    toast(`${what}${pages.length > 1 ? ` on ${pages.length} sheets (${perSheet} a sheet), in one .zip` : ''}.`);
  } catch (e) { toast('Could not make the contact sheet: ' + e.message); }
  finally { busy(null); $('#contactsel').disabled = false; if (cur?.img) restoreCur(); }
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
  item.shot = await loadShot(base.key);
  item.history.push({ ...item.settings });
  await loadHistory(item);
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
  await saveEdit(`${baseKey}#${n}`, { ...cur.settings, auto: null, ...(cur.settings.leak || cur.settings.dust ? { fxSeed: newSeed(), dustSeed: null } : {}) });   // its own leak and dust
  const item = await addCopy(base.key === baseKey ? base : { key: baseKey, file: cur.file }, n);
  if (!item.el.isConnected) $('#strip').append(item.el);
  item.img = cur.img; item.lens = cur.lens; item.info = cur.info;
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
const viewSt = () => (focusOn ? FOCUS_ST() : cropMode() ? { ...st(), noBorder: true } : trying !== null ? { ...st(), film: trying || null } : st());
// Show focus is drawn without the edit's colour and light, only its geometry (crop, turn)
const FOCUS_ST = () => { const s = st(); return { ...DEFAULTS, rotate: s.rotate, flip: s.flip, straighten: s.straighten, aspect: s.aspect, crop: s.crop, cropX: s.cropX, cropY: s.cropY, vertical: s.vertical, horizontal: s.horizontal, lensAuto: s.lensAuto, distortion: s.distortion }; };   // borders hide while cropping

let compare = false, splitAt = 0.5;
const splitEl = $('#splitline');
// Compare: Original (split, as before) or Another look (mockup 6B): the edit and the same edit with another
// look, both whole, side by side; the next look tapped goes on the right, Use it swaps it in
let cmpMode = 'original', cmpFilm = undefined;
const sideBySide = () => compare && cmpMode === 'look' && !cropMode() && !!cur?.img;
$('#compare').onclick = () => {
  compare = !compare;
  $('#compare').classList.toggle('on', compare);
  if (!compare) cmpFilm = undefined;
  syncCompare();
  requestRender();
};
for (const b of $('#cmpbar').querySelectorAll('button')) b.onclick = () => { cmpMode = b.dataset.cmp; if (cmpMode === 'original') cmpFilm = undefined; syncCompare(); requestRender(); };
function syncCompare() {
  $('#cmpbar').hidden = !compare || cropMode();
  for (const b of $('#cmpbar').querySelectorAll('button')) b.classList.toggle('on', b.dataset.cmp === cmpMode);
  const sbs = sideBySide();
  $('#cmplabels').hidden = !sbs;
  if (!sbs) return;
  const name = (k) => (k ? lookName(k) : 'No film');
  $('#cmpl').textContent = name(st().film);
  const r = $('#cmpr');
  r.textContent = '';
  if (cmpFilm === undefined) r.textContent = 'Tap a look to compare';
  else {
    const use = document.createElement('button');
    use.type = 'button'; use.id = 'cmpuse'; use.textContent = 'Use it';
    use.onclick = () => { const k = cmpFilm; set({ film: k }); lookPicked(k); cmpFilm = undefined; syncCompare(); };
    r.append(name(cmpFilm) + ' · ', use);
  }
}
// both halves: each the whole picture fitted into half the viewer, side by side
function drawSideBySide() {
  const W = shown.W, H = shown.H, half = Math.floor(W / 2), gap = Math.round(8 * shown.dpr), lab = Math.round(72 * shown.dpr);   // room for the names and the zoom bar
  const s = viewSt(), right = cmpFilm === undefined ? s : { ...s, film: cmpFilm || null };
  const bw = half - gap, bh = H - lab;
  const fit = Math.min(bw / shown.FW, bh / shown.FH);
  const uw = bw / (shown.FW * fit), uh = bh / (shown.FH * fit);
  const rect = [0.5 - uw / 2, 0.5 - uh / 2, uw, uh];
  for (const [i, set1] of [[0, s], [1, right]]) {
    const x0 = i * half + gap / 2;
    R.render(set1, cur.lens, { w: bw, h: bh, box: [x0, lab], view: rect, virt: [shown.FW * fit, shown.FH * fit], outside: 1, neutral, bg: viewBg() });
    // the name under its photo, at the photo's left edge (mockup 6B)
    const el = $(i ? '#cmpr' : '#cmpl'), d = shown.dpr;
    el.style.left = `${(x0 + (bw - shown.FW * fit) / 2) / d}px`;
    el.style.top = `${(bh + shown.FH * fit) / 2 / d + 6}px`;
  }
}
function placeSplit() {
  const on = compare && !cropMode() && !!shown && !sideBySide();
  syncCompare();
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
// Retouch is one choice: Off, Spots or Objects
function syncRetouch() {
  for (const [id, on] of [['#retouchoff', !spotMode && !removeMode], ['#spotmode', spotMode], ['#removemode', removeMode]]) {
    $(id).classList.toggle('on', on); $(id).setAttribute('aria-checked', String(on));
  }
}
$('#retouchoff').onclick = () => { if (spotMode) $('#spotmode').click(); if (removeMode) $('#removemode').click(); };
const SPOT_R = 0.02;
$('#spotmode').onclick = () => {
  spotMode = !spotMode;
  if (spotMode && removeMode) $('#removemode').click();
  syncRetouch();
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
    out += `<line class="axis" x1="${c[0]}" y1="${c[1]}" x2="${s2[0]}" y2="${s2[1]}"/>`;
    out += `<circle class="ring${i === activeSpot ? ' on' : ''}" cx="${c[0]}" cy="${c[1]}" r="${rr}"/>`;
    out += `<circle class="ring src${i === activeSpot ? ' on' : ''}" cx="${s2[0]}" cy="${s2[1]}" r="${rr}"/>`;
  });
  svg.innerHTML = out;
}

// ------------------------------------------------------------------ colour grading
// A wheel each for shadows, midtones, highlights and the whole picture: the direction is the hue,
// the distance from the middle how strong; the slider under it lightens or darkens that part.
// Older edits' split toning shows (and renders) as the shadows and highlights wheels.
const GRADE0 = { shadows: [0, 0, 0], mids: [0, 0, 0], highs: [0, 0, 0], global: [0, 0, 0], blend: 0.5, balance: 0 };
const ZONE_NAMES = { shadows: 'Shadows', mids: 'Midtones', highs: 'Highlights', global: 'Global' };
const gradeNow = () => ({ ...GRADE0, ...(gradeOf(st()) || {}) });
function setGrade(patch, record = true) {
  const g = { ...gradeNow(), ...patch };
  const off = GRADE_ZONES.every((z) => !g[z][1] && !g[z][2]) && g.blend === 0.5 && !g.balance;
  set({ grade: off ? null : g, tone: null }, record);
}
const wheelEls = {};
for (const z of GRADE_ZONES) {
  const box = document.createElement('div');
  box.className = 'wheelbox';
  box.innerHTML = `<div class="wheel" tabindex="0" role="slider" aria-valuemin="0" aria-valuemax="100"><i class="dot"></i></div>
    <div class="slider"><label for="g-${z}">${ZONE_NAMES[z]}</label><output></output>
    <input type="range" id="g-${z}" min="-1" max="1" step="0.01" aria-label="${ZONE_NAMES[z]} luminance"></div>`;
  const wheel = box.querySelector('.wheel'), input = box.querySelector('input');
  const fromPointer = (e, record) => {
    const r = wheel.getBoundingClientRect();
    const dx = e.clientX - r.left - r.width / 2, dy = e.clientY - r.top - r.height / 2;
    const amt = Math.min(1, Math.hypot(dx, dy) / (r.width / 2));
    const hue = (Math.atan2(dy, dx) * 180 / Math.PI + 360) % 360;
    setGrade({ [z]: [Math.round(hue), Math.round(amt * 100) / 100, gradeNow()[z][2]] }, record);
  };
  wheel.addEventListener('pointerdown', (e) => { wheel.setPointerCapture(e.pointerId); fromPointer(e, false); });
  wheel.addEventListener('pointermove', (e) => { if (wheel.hasPointerCapture(e.pointerId)) fromPointer(e, false); });
  wheel.addEventListener('pointerup', () => commit());
  wheel.addEventListener('dblclick', () => setGrade({ [z]: [0, 0, gradeNow()[z][2]] }));
  wheel.addEventListener('keydown', (e) => {      // ← → turn the hue, ↑ ↓ the amount
    const [h, a, l] = gradeNow()[z], k = e.shiftKey ? 10 : 2;
    const next = { ArrowLeft: [(h + 360 - k) % 360, a], ArrowRight: [(h + k) % 360, a], ArrowUp: [h, Math.min(1, a + k / 100)], ArrowDown: [h, Math.max(0, a - k / 100)] }[e.key];
    if (!next) return;
    e.preventDefault(); e.stopPropagation();
    setGrade({ [z]: [...next, l] });
  });
  input.addEventListener('input', () => { const v = gradeNow()[z]; setGrade({ [z]: [v[0], v[1], parseFloat(input.value)] }, false); });
  input.addEventListener('change', () => commit());
  input.addEventListener('dblclick', () => { const v = gradeNow()[z]; setGrade({ [z]: [v[0], v[1], 0] }); });
  $('#wheels').append(box);
  wheelEls[z] = { wheel, dot: box.querySelector('.dot'), input, out: box.querySelector('output') };
}
const GRADE_SLIDERS = [
  { key: 'blend', label: 'Blending (how much the parts overlap)', min: 0, max: 1, fmt: (v) => `${Math.round(v * 100)}` },
  { key: 'balance', label: 'Balance (shadows – highlights)', min: -1, max: 1, fmt: pct },
];
const gradeSl = GRADE_SLIDERS.map((d) => {
  const el = document.createElement('div');
  el.className = 'slider';
  el.innerHTML = `<label for="gb-${d.key}">${d.label}</label><output></output><input type="range" id="gb-${d.key}" min="${d.min}" max="${d.max}" step="0.01">`;
  const input = el.querySelector('input');
  input.addEventListener('input', () => setGrade({ [d.key]: parseFloat(input.value) }, false));
  input.addEventListener('change', () => commit());
  input.addEventListener('dblclick', () => setGrade({ [d.key]: GRADE0[d.key] }));
  $('#gradeSliders').append(el);
  return { el, input, out: el.querySelector('output'), d };
});
function syncGrade() {
  const g = gradeNow();
  for (const z of GRADE_ZONES) {
    const [h, a, l] = g[z], { wheel, dot, input, out } = wheelEls[z];
    const rad = h * Math.PI / 180;
    dot.style.left = `${50 + 50 * a * Math.cos(rad)}%`; dot.style.top = `${50 + 50 * a * Math.sin(rad)}%`;
    wheel.setAttribute('aria-label', `${ZONE_NAMES[z]} color: drag, or arrow keys`);
    wheel.setAttribute('aria-valuenow', String(Math.round(a * 100)));
    wheel.setAttribute('aria-valuetext', a ? `hue ${h}°, amount ${Math.round(a * 100)}` : 'none');
    wheel.classList.toggle('changed', a > 0);
    if (document.activeElement !== input || input.value != l) input.value = l;
    out.textContent = pct(l);
    input.closest('.slider').classList.toggle('changed', l !== 0);
  }
  for (const { el, input, out, d } of gradeSl) {
    const v = g[d.key];
    if (document.activeElement !== input || input.value != v) input.value = v;
    out.textContent = d.fmt(v);
    el.classList.toggle('changed', v !== GRADE0[d.key]);
  }
}
$('#gradereset').onclick = () => set({ grade: null, tone: null });

// ------------------------------------------------------------------ white balance picker
let picking = false;          // false, 'wb' (white balance) or 'neg' (film base)
function startPick(kind, btn, text) {
  if (!cur) return;
  picking = picking === kind ? false : kind;
  $('#pickwb').classList.toggle('on', picking === 'wb');
  $('#negpick').classList.toggle('on', picking === 'neg');
  $('#rangepick').classList.toggle('on', picking === 'range');
  document.querySelectorAll('[data-pick]').forEach((b) => b.classList.toggle('on', b.dataset.pick === picking));
  canvas.style.cursor = picking ? 'crosshair' : '';
  if (picking) toast(text);
}
function endPick() {
  picking = false;
  $('#pickwb').classList.remove('on'); $('#negpick').classList.remove('on'); $('#rangepick').classList.remove('on');
  document.querySelectorAll('[data-pick]').forEach((b) => b.classList.remove('on'));
  canvas.style.cursor = '';
}
$('#pickwb').onclick = () => startPick('wb', '#pickwb', 'Tap something in the photo that should be white or grey.');
$('#negpick').onclick = () => startPick('neg', '#negpick', 'Tap the clear film between or beside the frames (the film base).');
// a crop (oriented 0..1) as a region of the source image: undo the turns, then the flip
function srcRegion(c, s = st()) {
  if (!c) return null;
  for (let i = 0; i < (s.rotate || 0) % 4; i++) c = turnCrop(c, false);
  return s.flip ? [1 - c[2], c[1], 1 - c[0], c[3]] : c;
}
const bigEnough = (c) => c && c[2] - c[0] >= 0.3 && c[3] - c[1] >= 0.3;
// turning Film negative on: the colour levels come from the picture inside the film's edge (found,
// not cropped: Find picture in the Crop tab crops it)
$('#negon').onchange = (e) => {
  if (!cur) return;
  if (!e.target.checked) { set({ negative: null }); return; }
  let region = st().crop;
  if (!region) { const c = findPicture(); if (bigEnough(c)) region = c; }
  set({ negative: estimateNegative(cur.img, null, srcRegion(region)) });
};
// average of a small patch of the photo as decoded (before white balance), at a point on screen
function patchAt(x, y) {
  const img = cur.img, g = geometry(st(), img.width, img.height);
  const [cx, cy] = uvToC(...toUv(x, y));
  const u = cx / (2 * g.srcHalf[0]) + 0.5, v = cy / (2 * g.srcHalf[1]) + 0.5;
  if (u < 0 || u > 1 || v < 0 || v > 1) return null;
  const h2f = halfTable(), px = Math.round(u * (img.width - 1)), py = Math.round(v * (img.height - 1));
  const r = Math.max(2, Math.round(Math.min(img.width, img.height) / 300));
  let R0 = 0, G0 = 0, B0 = 0, n = 0, hot = 0;
  for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) {
    const X = Math.min(img.width - 1, Math.max(0, px + i)), Y = Math.min(img.height - 1, Math.max(0, py + j));
    const p = (Y * img.width + X) * 4, a = h2f[img.half[p]], b = h2f[img.half[p + 1]], c = h2f[img.half[p + 2]];
    if (Math.max(a, b, c) >= 0.98) { hot++; continue; }
    R0 += a; G0 += b; B0 += c; n++;
  }
  return { R0, G0, B0, n, hot };
}
function pickBase(x, y) {
  endPick();
  const p = patchAt(x, y);
  if (!p || p.n < 3) { toast('That spot is blown out. Lower the scan exposure, or pick a part of the film base that is not pure white.'); return; }
  set({ negative: estimateNegative(cur.img, [p.R0 / p.n, p.G0 / p.n, p.B0 / p.n], srcRegion(st().crop)) });
  toast('Film base set. Fine-tune with white balance and Exposure.');
}
function pickWhite(x, y) {
  endPick();
  const p = patchAt(x, y);
  if (!p) return;
  if (st().negative) { toast('On a negative, use Auto white balance or the sliders.'); return; }
  const { R0, G0, B0, n, hot } = p;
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
  const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#e8a33d';
  c.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--scope').trim() || '#151515'; c.fillRect(CPAD, CPAD, w, h);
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
    c.fillStyle = accent; c.fill(); c.strokeStyle = '#000'; c.lineWidth = 1.5; c.stroke();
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
    el.hidden = !!st().bw && j < 2;              // black and white: only how light each colour turns out
    const v = mix[mixBand]?.[j] || 0;
    if (document.activeElement !== input || input.value != v) input.value = v;
    out.textContent = d.fmt(v);
    el.classList.toggle('changed', v !== 0);
  });
}
$('#mixreset').onclick = () => set({ mix: null });
$('#bw').onchange = (e) => set({ bw: e.target.checked });

// ------------------------------------------------------------------ back up / restore
const PREFS = ['favs', 'presets', 'exdest'];
$('#backup').onclick = async () => {
  try {
    const data = { app: 'filmlab', version: 1, saved: new Date().toISOString(), ...(await dumpAll()), prefs: Object.fromEntries(PREFS.map((k) => [k, keep(k, null)])) };
    const n = data.edits.filter(([k]) => !/^(rating|copies|snaps)\|/.test(k)).length;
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
    const n = r.edits - (data.edits || []).filter(([k]) => /^(rating|copies|snaps)\|/.test(String(k))).length;
    toast(`Restored ${n} photo edit${n === 1 ? '' : 's'} and ${r.luts} LUT${r.luts === 1 ? '' : 's'}. Open the photos to see them.`, 6000);
  } catch (err) { toast('Could not restore: ' + err.message, 6000); }
};

// ------------------------------------------------------------------ start
const filmsReady = R.loadFilms(new URL('../data/', import.meta.url));
filmsReady
  .then(async () => {
    // favorites and recent looks that were dropped as copies of another look: that look instead
    const live = (k) => R.same[k] || k;
    if ([...favs].some((k) => R.same[k])) { const f = [...favs].map(live); favs.clear(); f.forEach((k) => favs.add(k)); store('favs', [...favs]); }
    if (recent.some((k) => R.same[k])) { recent = [...new Set(recent.map(live))]; store('recent', recent); }
    buildKinds(); buildFilms(R.setCustomFilms(await loadLuts()));
    if (R.missingFilms) toast(`${R.missingFilms} newer looks will show the next time you are online.`, 6000);
    if (!items.length) await bringBack();
  })
  .catch((e) => toast('Could not load the film looks: ' + e.message, 8000));
// leaving (or reloading) before a save's half second is up: the edit and its History both go now (v1.20.4: History too)
const saveNow = () => { for (const [item, t] of saveTimers) { clearTimeout(t); saveEdit(item.key, item.settings); saveHistory(item); } saveTimers.clear(); };
window.addEventListener('beforeunload', saveNow);
window.addEventListener('pagehide', saveNow);

// ------------------------------------------------------------------ app: offline, install, "open with"
let installPrompt = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installPrompt = e; $('#install').hidden = false; });
window.addEventListener('appinstalled', () => { $('#install').hidden = true; toast('Installed. Filmlab now opens in its own window and works offline.'); });
$('#install').onclick = async () => { if (!installPrompt) return; installPrompt.prompt(); await installPrompt.userChoice; installPrompt = null; $('#install').hidden = true; };
if ('launchQueue' in window) {
  window.launchQueue.setConsumer(async (params) => {
    if (params.files?.length) openFiles(await Promise.all(params.files.map((h) => h.getFile())));
  });
}

// phones: the groups row sticks just under the tabs, so it needs their height
const tabsEl = document.querySelector('#panel > .tabs');
new ResizeObserver(() => document.documentElement.style.setProperty('--tabs-h', `${tabsEl.offsetHeight}px`)).observe(tabsEl);
// the tabs stay at the top of the panel (CSS sticky); .stuck once they are there, and where that starts
let tabsAt = 0;
function tabsTop() { tabsStuck(); return tabsAt; }
function tabsStuck() {
  const panel = $('#panel'), top = panel.getBoundingClientRect().top + panel.clientTop, y = tabsEl.getBoundingClientRect().top - top;
  const stuck = panel.scrollTop > 0 && y <= 1;
  if (!stuck) tabsAt = Math.max(0, y + panel.scrollTop);
  tabsEl.classList.toggle('stuck', stuck);
}
$('#panel').addEventListener('scroll', tabsStuck, { passive: true });

// the version, also shown in Help (the one next to the name is hidden on phones)
$('#helpver').textContent = $('.ver').textContent;
