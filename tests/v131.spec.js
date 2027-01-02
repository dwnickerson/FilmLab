// v1.31: Film format. The same look's grain comes out finer and its halation tighter on a bigger negative.
const { test, expect } = require('@playwright/test');
const { fresh, openPhoto, pickFilm } = require('./helpers');

test('a bigger film format: finer grain and a tighter glow', async ({ page }) => {
  await fresh(page);
  const r = await page.evaluate(async () => {
    const { Renderer, DEFAULTS } = await import('./js/renderer.js');
    const { toHalf } = await import('./js/half.js');
    const R = new Renderer(document.createElement('canvas'));
    await R.loadFilms(new URL('data/', location.href));
    // mid grey with one bright square in the middle
    const W = 1200, H = 800, half = new Uint16Array(W * H * 4), one = toHalf(1);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const p = (y * W + x) * 4, v = toHalf(Math.abs(x - 600) < 8 && Math.abs(y - 400) < 8 ? 12 : 0.12);
      half[p] = half[p + 1] = half[p + 2] = v; half[p + 3] = one;
    }
    R.setImage({ width: W, height: H, half, raw: false, baseEV: 0 });
    const out = {};
    for (const format of ['half', '35', '67', '810']) {
      const st = { ...DEFAULTS, film: 'pfx-cinestill800t-v2', grain: 2, halation: 2, format };
      const px = R.render(st, null, { w: W, h: H, read: true });
      const g = []; for (let y = 100; y < 160; y++) for (let x = 100; x < 160; x++) g.push(px[(y * W + x) * 4 + 1]);
      const m = g.reduce((a, b) => a + b) / g.length, sd = Math.sqrt(g.reduce((a, b) => a + (b - m) ** 2, 0) / g.length);
      // red a little way out from the light, against red far away (halation is reddish)
      const red = (d) => { let s = 0; for (let y = 390; y < 410; y++) s += px[(y * W + 600 + d) * 4]; return s / 20; };
      // the glow without grain, so noise doesn't count
      const px0 = R.render({ ...st, grain: 0 }, null, { w: W, h: H, read: true });
      const red0 = (d) => { let s = 0; for (let y = 390; y < 410; y++) s += px0[(y * W + 600 + d) * 4]; return s / 20; };
      out[format] = { grain: sd, glow: red0(14) - red0(300), far: red0(24) - red0(300) };
    }
    return out;
  });
  console.log(JSON.stringify(r));
  expect(r.half.grain).toBeGreaterThan(r['35'].grain);
  expect(r['35'].grain).toBeGreaterThan(r['67'].grain * 1.3);
  expect(r['67'].grain).toBeGreaterThan(r['810'].grain);
  expect(r.half.far).toBeGreaterThan(r['35'].far + 2);            // half frame: the glow reaches further
  expect(r['35'].glow).toBeGreaterThan(r['67'].glow * 1.5);
  expect(r['67'].glow).toBeGreaterThanOrEqual(r['810'].glow);
});

test('the Film format menu: above Grain, needs a look, one History step', async ({ page }) => {
  const errors = await fresh(page);
  await openPhoto(page);
  const sel = page.locator('#s-format');
  await expect(sel).toBeDisabled();
  await expect(sel).toHaveValue('35');
  const order = await page.evaluate(() => [...document.querySelectorAll('#filmsliders .formatrow, #filmsliders .slider')].map((e) => e.querySelector('select, input')?.id));
  expect(order.indexOf('s-format')).toBe(order.indexOf('s-grain') - 1);
  expect(await page.locator('#s-format option').allTextContents()).toEqual(['Half frame (18 × 24)', '35 mm (24 × 36)', '645', '6×6', '6×7', '6×9', '4×5 sheet', '8×10 sheet']);
  await pickFilm(page, 'Kodak Portra 400');
  await expect(sel).toBeEnabled();
  await sel.selectOption('67');
  await page.waitForTimeout(700);
  await expect(page.locator('.tabs button[data-tab=film]')).toHaveAttribute('data-changes', /Film format: 35 mm → 6×7/);
  await page.click('#undo');
  await expect(sel).toHaveValue('35');
  await page.click('#redo');
  await expect(sel).toHaveValue('67');
  expect(errors).toEqual([]);
});
