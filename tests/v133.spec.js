// v1.33: Push / pull. Pushed: more contrast, deeper shadows, heavier grain; colour film gentler, with muddy cool
// shadows. Pulled: flatter, finer grain.
const { test, expect } = require('@playwright/test');
const { fresh, openPhoto, pickFilm } = require('./helpers');

test('push and pull change contrast, grain and, on colour film, the shadows', async ({ page }) => {
  await fresh(page);
  const r = await page.evaluate(async () => {
    const { Renderer, DEFAULTS, devOf } = await import('./js/renderer.js');
    const { toHalf } = await import('./js/half.js');
    const R = new Renderer(document.createElement('canvas'));
    await R.loadFilms(new URL('data/', location.href));
    // a ramp from deep shadow to bright across, flat down
    const W = 600, H = 300, half = new Uint16Array(W * H * 4), one = toHalf(1);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const p = (y * W + x) * 4, v = toHalf(0.18 * 2 ** (-5 + 8 * x / (W - 1)));
      half[p] = half[p + 1] = half[p + 2] = v; half[p + 3] = one;
    }
    R.setImage({ width: W, height: H, half, raw: false, baseEV: 0 });
    const out = {};
    for (const film of ['spl-tri-x-400', 'portra400']) for (const push of [-1, 0, 2]) {
      const st = { ...DEFAULTS, film, push };
      const clean = R.render({ ...st, grain: 0 }, null, { w: W, h: H, read: true });
      const at = (x) => { const a = [0, 0, 0]; for (let y = 100; y < 200; y++) for (let c = 0; c < 3; c++) a[c] += clean[(y * W + x) * 4 + c] / 100; return a; };
      const lum = (a) => (a[0] + a[1] + a[2]) / 3;
      const px = R.render(st, null, { w: W, h: H, read: true });
      const g = []; for (let y = 50; y < 250; y++) for (let x = 370; x < 380; x++) g.push(px[(y * W + x) * 4 + 1] - clean[(y * W + x) * 4 + 1]);
      const sd = Math.sqrt(g.reduce((a, b) => a + b * b, 0) / g.length);
      const sh = at(110);
      out[`${film}|${push}`] = { span: lum(at(520)) - lum(at(110)), shadow: lum(sh), cool: sh[2] - sh[0], grain: sd };
    }
    out.none = devOf({ push: 2 }, null).contrast;
    return out;
  });
  console.log(JSON.stringify(r));
  const T = (p) => r[`spl-tri-x-400|${p}`], P = (p) => r[`portra400|${p}`];
  expect(T(2).span).toBeGreaterThan(T(0).span + 10);          // more contrast when pushed
  expect(T(-1).span).toBeLessThan(T(0).span - 5);             // flatter when pulled
  expect(T(2).shadow).toBeLessThan(T(0).shadow);              // shadows sink
  expect(T(2).grain).toBeGreaterThan(T(0).grain * 2);         // clearly heavier grain at +2
  expect(T(-1).grain).toBeLessThan(T(0).grain);
  expect(P(2).span - P(0).span).toBeLessThan(T(2).span - T(0).span);   // colour gains less contrast
  expect(P(2).cool).toBeGreaterThan(P(0).cool + 2);           // and its shadows go cool
  expect(Math.abs(T(2).cool - T(0).cool)).toBeLessThan(1);    // black and white stays neutral
  expect(r.none).toBe(0);                                     // nothing without a look
});

test('the Push / pull buttons: under Film format, need a look, say what they mean, one History step', async ({ page }) => {
  const errors = await fresh(page);
  await openPhoto(page);
  const btns = page.locator('#pushsteps button');
  expect(await btns.allTextContents()).toEqual(['−2', '−1', 'Normal', '+1', '+2', '+3']);
  await expect(btns.nth(4)).toBeDisabled();
  await expect(page.locator('#pushnote')).toHaveText('Pick a film look first.');
  const after = await page.evaluate(() => document.querySelector('.formatrow').nextElementSibling.className);
  expect(after).toBe('pushrow off');
  await pickFilm(page, 'Kodak Tri-X 400');
  await expect(btns.nth(2)).toHaveClass(/on/);
  await expect(page.locator('#pushnote')).toHaveText('Developed as the box says, for ISO 400.');
  await btns.nth(4).click();
  await expect(btns.nth(4)).toHaveClass(/on/);
  await expect(page.locator('#pushnote')).toHaveText('Push +2: shot at 1600, developed longer. More contrast and grain, darker shadows.');
  await page.waitForTimeout(700);
  await expect(page.locator('.tabs button[data-tab=film]')).toHaveAttribute('data-changes', /Push \/ pull: Normal → \+2/);
  await btns.nth(1).click();
  await expect(page.locator('#pushnote')).toHaveText('Pull −1: shot at 200, developed shorter. Softer and flatter, finer grain.');
  await page.click('#undo');
  await expect(btns.nth(4)).toHaveClass(/on/);
  expect(errors).toEqual([]);
});
