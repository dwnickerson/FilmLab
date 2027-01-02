// v1.32: print sizes. Export ▸ Size ▸ For print… makes the paper at 300 ppi, the photo filling it or whole in a white
// margin, says how sharp it will print, and puts a fine-art print on the chosen paper.
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const { fresh, openPhoto } = require('./helpers');

const grab = async (page) => {
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 120_000 }), page.click('#exgo')]);
  const buf = fs.readFileSync(await dl.path());
  const exifr = (await import(path.resolve(__dirname, '../vendor/exifr/full.esm.mjs'))).default;
  const t = await exifr.parse(buf, { tiff: true, ifd0: true });
  const px = await page.evaluate(async (b64) => {
    const b = await createImageBitmap(await (await fetch('data:image/jpeg;base64,' + b64)).blob());
    const c = new OffscreenCanvas(b.width, b.height), g = c.getContext('2d'); g.drawImage(b, 0, 0);
    // share of near-white pixels in a column / row a little in from each edge, and in the middle
    const white = (x, y, w, h) => { const d = g.getImageData(x, y, w, h).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] > 245 && d[i + 1] > 245 && d[i + 2] > 245) n++; return n / (d.length / 4); };
    const W = b.width, H = b.height, e = Math.round(Math.min(W, H) * 0.02);
    return { w: W, h: H, left: white(e, 0, 1, H), top: white(0, e, W, 1), mid: white(W / 2 - 50, H / 2 - 50, 100, 100) };
  }, buf.toString('base64'));
  return { buf, t, ...px };
};

test('For print: a filled paper at 300 ppi, marked as printed size, with a warning for a small photo', async ({ page }) => {
  const errors = await fresh(page);
  await openPhoto(page);                       // sample.jpg, 900 × 600
  await page.click('#export');
  await page.selectOption('#exformat', 'jpeg');
  await expect(page.locator('#expaperrow')).toBeHidden();
  await page.selectOption('#exsize', 'print');
  await expect(page.locator('#expaperrow')).toBeVisible();
  // every size CVS, Walgreens and Walmart print (v1.34.1), in the shops' groups
  expect(await page.locator('#expaper optgroup').evaluateAll((g) => g.map((x) => x.label))).toEqual(['Wallets and small', 'Standard and digital ratios', 'Squares', 'Posters and panoramic', 'Office paper']);
  expect(await page.locator('#expaper option').allTextContents()).toEqual(['2 × 3 in (wallet)', '2.5 × 3.5 in (wallet)', '4 × 5.3 in (true digital, 3:4)', '4 × 6 in', '5 × 7 in', '6 × 8 in', '8 × 10 in', '8 × 12 in', '4 × 4 in', '5 × 5 in', '6 × 6 in', '8 × 8 in', '12 × 12 in', '11 × 14 in', '12 × 16 in', '12 × 18 in', '16 × 20 in', '20 × 24 in', '20 × 30 in', '24 × 36 in', '8 × 20 in (panoramic)', '8.5 × 11 in (Letter)', 'A4 (21 × 29.7 cm)', 'A3 (29.7 × 42 cm)']);
  await expect(page.locator('#expaper')).toHaveValue('8x10');
  await expect(page.locator('#exfit')).toHaveValue('fill');
  // filled, the photo is 12 in wide on the 10 × 8 (its sides cut off): 900 px / 12 in = 75 ppi; no paper gets it to 200
  await expect(page.locator('#exprintnote')).toHaveClass(/warn/);
  await expect(page.locator('#exprintnote')).toContainText('only 75 ppi at 8 × 10 in');
  await expect(page.locator('#exprintnote')).toContainText('AI upscale 2×');
  await expect(page.locator('#expvsize')).toHaveText('3000 × 2400 px · 10 × 8 in', { timeout: 20_000 });
  const r = await grab(page);
  expect([r.w, r.h]).toEqual([3000, 2400]);               // a wide photo: the paper on its side
  expect(r.left).toBeLessThan(0.05);                      // filled to the edge (the photo's sides cut off)
  expect(r.top).toBeLessThan(0.05);
  expect(r.t.XResolution).toBe(300);
  expect([r.buf[13], (r.buf[14] << 8) | r.buf[15]]).toEqual([1, 300]);      // JFIF: 300 dots per inch
  expect(errors).toEqual([]);
});

test('For print: the whole photo in a white margin; a fine-art print on the chosen paper; the choices kept', async ({ page }) => {
  const errors = await fresh(page);
  await openPhoto(page);
  await page.click('#export');
  await page.selectOption('#exformat', 'jpeg');
  await page.selectOption('#exsize', 'print');
  await page.selectOption('#expaper', '4x6');
  await page.selectOption('#exfit', 'whole');
  await expect(page.locator('#exprintnote')).toContainText('only 167 ppi at 4 × 6 in');
  let r = await grab(page);
  expect([r.w, r.h]).toEqual([1800, 1200]);
  expect(r.left).toBeGreaterThan(0.98);                   // white margin all round
  expect(r.top).toBeGreaterThan(0.98);
  expect(r.mid).toBeLessThan(0.5);                        // the photo in the middle
  // a fine-art print: its white paper is the 4 × 6, the fit menu off (the whole picture goes on)
  await page.click('#export');
  await expect(page.locator('#expaper')).toHaveValue('4x6');
  await expect(page.locator('#exfit')).toHaveValue('whole');
  await page.selectOption('#excap', 'art');
  await page.fill('#exartist', 'Test Person');
  await expect(page.locator('#exfit')).toBeDisabled();
  r = await grab(page);
  expect([r.w, r.h]).toEqual([1800, 1200]);
  expect(r.left).toBeGreaterThan(0.98);
  expect(r.t.Artist).toBe('Test Person');
  expect(errors).toEqual([]);
});

test('posters from 20 × 24 up are made at 200 ppi; wallets, 8 × 12 and the true digital 4 × 5.3 at 300', async ({ page }) => {
  const errors = await fresh(page);
  await openPhoto(page);                       // sample.jpg, 900 × 600 (wide, so the paper lies on its side)
  await page.click('#export');
  await page.selectOption('#exformat', 'jpeg');
  await page.selectOption('#exsize', 'print');
  for (const [paper, size, note] of [['24x36', '7200 × 4800 px · 36 × 24 in', 'only 25 ppi at 24 × 36 in'], ['8x12', '3600 × 2400 px · 12 × 8 in', 'only 75 ppi at 8 × 12 in'],
    ['2x3', '900 × 600 px · 3 × 2 in', '2 × 3 in at 300 ppi'], ['4x5.3', '1600 × 1200 px · 5.33 × 4 in', 'only 150 ppi at 4 × 5.3 in']]) {
    await page.selectOption('#expaper', paper);
    await expect(page.locator('#expvsize')).toHaveText(size, { timeout: 20_000 });
    await expect(page.locator('#exprintnote')).toContainText(note);
  }
  // a wallet from a 900 px photo: 300 ppi, sharp
  await page.selectOption('#expaper', '2x3');
  await expect(page.locator('#exprintnote')).toHaveClass(/ok/);
  const r = await page.evaluate(async () => {
    const { paperPx, paperPpi } = await import('./js/export.js');
    return { p: paperPx('24x36', 3, 2), q: paperPpi('24x36'), d: paperPpi('16x20') };
  });
  expect(r).toEqual({ p: [7200, 4800], q: 200, d: 300 });
  expect(errors).toEqual([]);
});
