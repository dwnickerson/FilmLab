// Contact sheet: the photos as frames on strips of film laid on white paper, numbered along the
// edge with the film's name printed between the sprocket holes, as a proof sheet from the darkroom.
// 36 small frames (6 strips of 6) or 12 large ones (3 strips of 4) to a sheet. One JPEG per page
// (several pages: a .zip). The same code makes the film test: one photo in many looks.
import { geometry } from './geometry.js';

const PAGE_W = 3508, PAGE_H = 2480;          // A4 landscape at 300 dpi
export const LAYOUTS = { 36: [6, 6], 12: [4, 3] };   // frames a sheet -> [frames a strip, strips]
const MARGIN = 110, HEAD = 120, GAP = 26;
const EDGE = 58;                              // film edge above and below the frames
const FILM = '#141210', HOLE = '#f3f1ea', PRINT = '#e3a04a', PAPER = '#fbfaf6';
const MAKERS = /^(Kodak|Eastman|Fujifilm|Fujichrome|Fujicolor|Ilford|Agfa|Lomography|Rollei|Polaroid) /;

// The film's name as edge print, shortened only when it doesn't fit: first without the maker
// ("VISION3 250D · 2383 PRINT"), then without a note in brackets, then a print's "print" word.
export function edgeName(g, name, maxW) {
  const tries = [name];
  let n = name.replace(MAKERS, ''); tries.push(n);
  n = n.replace(/ \([^)]*\)$/, ''); tries.push(n);
  if (/ · .* print$/i.test(n)) tries.push(n.replace(/ print$/i, ''));
  const up = tries.map((t) => t.toUpperCase());
  return up.find((t) => g.measureText(t).width <= maxW) || up[up.length - 1];
}

// list: library items; prepare(item) decodes it (false if it can't be opened);
// render(item, w, h) -> ImageData of the developed photo at that size; label(item) -> the text
// after the frame number (default: file name and rating); perSheet: 36 or 12
// let the page draw (the progress message) now and then: without it a film test, whose frames need no
// waiting, runs start to end in one go and the screen shows nothing until it is done
let shownAt = 0;
const letDraw = () => {
  if (performance.now() - shownAt < 100) return null;
  return new Promise((ok) => {
    const done = () => { shownAt = performance.now(); ok(); };
    const t = setTimeout(done, 50);                       // a tab in the background gets no frames
    requestAnimationFrame(() => setTimeout(() => { clearTimeout(t); done(); }, 0));
  });
};

export async function contactSheets(list, { prepare, render, filmName, title, progress, label, perSheet = 36 }) {
  const [PER_STRIP, STRIPS] = LAYOUTS[perSheet] || LAYOUTS[36], PER_PAGE = PER_STRIP * STRIPS;
  const pages = [];
  const nPages = Math.ceil(list.length / PER_PAGE);
  const stripW = PAGE_W - 2 * MARGIN;
  const stripH = (PAGE_H - MARGIN - HEAD - (STRIPS - 1) * GAP - MARGIN * 0.6) / STRIPS;
  const cellW = stripW / PER_STRIP, frameH = stripH - 2 * EDGE, frameW = cellW - 18;
  const date = new Date().toISOString().slice(0, 10);
  progress?.(0, `Contact sheet: 1 of ${list.length}`);
  shownAt = 0; await letDraw();
  for (let pg = 0; pg < nPages; pg++) {
    const c = new OffscreenCanvas(PAGE_W, PAGE_H), g = c.getContext('2d');
    g.fillStyle = PAPER; g.fillRect(0, 0, PAGE_W, PAGE_H);
    g.fillStyle = '#3b3a36'; g.font = '600 40px ui-monospace, Menlo, Consolas, monospace'; g.textBaseline = 'alphabetic';
    g.fillText(title, MARGIN, MARGIN + 30);
    const right = `${date}${nPages > 1 ? `   ·   sheet ${pg + 1} of ${nPages}` : ''}`;
    g.fillText(right, PAGE_W - MARGIN - g.measureText(right).width, MARGIN + 30);
    const page = list.slice(pg * PER_PAGE, (pg + 1) * PER_PAGE);
    for (let s = 0; s * PER_STRIP < page.length; s++) {
      const frames = page.slice(s * PER_STRIP, (s + 1) * PER_STRIP);
      const y = MARGIN + HEAD + s * (stripH + GAP), x = MARGIN;
      const w = frames.length === PER_STRIP ? stripW : frames.length * cellW + 40;   // a short last strip is cut short
      g.fillStyle = FILM; g.fillRect(x, y, w, stripH);
      // sprocket holes along both edges
      g.fillStyle = HOLE;
      for (let hx = x + 14; hx + 26 < x + w; hx += 47) for (const hy of [y + 8, y + stripH - 8 - 19]) {
        g.beginPath(); g.roundRect(hx, hy, 26, 19, 4); g.fill();
      }
      for (const [k, item] of frames.entries()) {
        const n = pg * PER_PAGE + s * PER_STRIP + k + 1;
        progress?.((n - 1) / list.length, `Contact sheet: ${n} of ${list.length}`);
        await letDraw();
        const cx = x + k * cellW + (cellW - frameW) / 2, cy = y + EDGE;
        g.fillStyle = '#000'; g.fillRect(cx, cy, frameW, frameH);
        // the photo, as big as fits in the frame
        if (!(await prepare(item))) continue;
        const gm = geometry(item.settings, item.img.width, item.img.height);
        let pw = frameW, ph = frameW / gm.aspect;
        if (ph > frameH) { ph = frameH; pw = frameH * gm.aspect; }
        pw = Math.max(1, Math.round(pw)); ph = Math.max(1, Math.round(ph));
        const img = await render(item, pw, ph);
        if (img) {
          const t = new OffscreenCanvas(pw, ph); t.getContext('2d').putImageData(img, 0, 0);
          g.drawImage(t, Math.round(cx + (frameW - pw) / 2), Math.round(cy + (frameH - ph) / 2));
        }
        // edge print: the film above, the frame number and file below
        g.fillStyle = PRINT; g.font = '600 24px ui-monospace, Menlo, Consolas, monospace';
        const film = edgeName(g, filmName(item) || 'FILMLAB', frameW * 0.62);
        g.fillText(film, cx + 4, y + 8 + 19 + 25, frameW * 0.62);
        g.fillText(`${n}`, cx + 4, y + stripH - 8 - 19 - 10);
        g.fillText(`▸${n}A`, cx + frameW * 0.72, y + 8 + 19 + 25);
        const r = item.rate || {};
        const mark = r.rejected ? ' ✕' : r.rating ? ' ' + '★'.repeat(r.rating) : '';
        const name = label ? label(item) : (item.copyNo ? `${item.file.name} (${item.copyNo})` : item.file.name) + mark;
        if (name) {
          g.fillStyle = '#b9b4a8'; g.font = '22px ui-monospace, Menlo, Consolas, monospace';
          g.fillText(name, cx + 4 + g.measureText(`${n}  `).width * 1.1, y + stripH - 8 - 19 - 10, frameW - 60);
        }
      }
    }
    progress?.(Math.min(1, (pg + 1) * PER_PAGE / list.length), nPages > 1 ? `Contact sheet: saving sheet ${pg + 1} of ${nPages}…` : 'Contact sheet: saving…');
    shownAt = 0; await letDraw();
    pages.push(await c.convertToBlob({ type: 'image/jpeg', quality: 0.9 }));
  }
  progress?.(1, 'Contact sheet ready.');
  return pages;
}
