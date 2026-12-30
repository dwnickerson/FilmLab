// v1.26.0: Kodachrome 64 printed by dye transfer (tools/dye_transfer.py; the owner picked mockup B: colour pushed)
const { test, expect } = require('@playwright/test');
const { fresh, openPhoto, canvasFingerprint, diff, pickFilm } = require('./helpers');

test('Kodachrome 64 as a dye transfer print: under Darkroom, greys stay grey, reds richer than the slide', async ({ page }) => {
  const errors = await fresh(page);
  const tile = page.locator('#films .film[title^="Kodak Kodachrome 64 · dye transfer print"]');
  await expect(tile).toHaveCount(1);
  expect(await tile.getAttribute('data-kind')).toBe('print');
  const got = await page.evaluate(async () => {
    const meta = await (await fetch('data/films.json')).json();
    const img = await createImageBitmap(await (await fetch('data/films.png')).blob());
    const c = new OffscreenCanvas(img.width, img.height), g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(img, 0, 0);
    const G = meta.grid;
    const at = (key, r, gg, b) => {
      const f = meta.films.find((q) => q.key === key);
      return [...g.getImageData((f.index % meta.cols) * G * G + b * G + r, Math.floor(f.index / meta.cols) * G + gg, 1, 1).data.slice(0, 3)];
    };
    const k = 'sfl-kodachrome-64-dye-transfer';
    return { f: meta.films.find((q) => q.key === k), greys: [4, 8, 12, 15, 18, 22, 26].map((i) => at(k, i, i, i)),
      red: at(k, 22, 12, 12), slideRed: at('kodachrome64', 22, 12, 12) };
  });
  expect([got.f.name, got.f.kind, got.f.iso, got.f.mono]).toEqual(['Kodak Kodachrome 64 · dye transfer print', 'print', 64, false]);
  // grey balance: every grey of the scene prints grey, from the shadows to paper white
  for (const [r, g, b] of got.greys) expect(Math.max(r, g, b) - Math.min(r, g, b)).toBeLessThanOrEqual(6);   // unbalanced: 18
  expect(got.greys[4][1]).toBeGreaterThan(got.greys[3][1]);   // and lighter greys print lighter
  // the push: a red comes out more saturated than on the slide look
  const sat = ([r, g, b]) => Math.max(r, g, b) - Math.min(r, g, b);
  expect(sat(got.red)).toBeGreaterThan(sat(got.slideRed) + 15);
  // and it renders a photo
  await openPhoto(page, 'sample.jpg');
  const plain = await canvasFingerprint(page);
  await pickFilm(page, 'Kodak Kodachrome 64 · dye transfer print');
  expect(diff(plain, await canvasFingerprint(page))).toBeGreaterThan(2);
  expect(errors).toEqual([]);
});
