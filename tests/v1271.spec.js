// v1.27.1: a DNG's own lens correction (iPhone ProRAW and other phones): OpcodeList3's WarpRectilinear and FixVignetteRadial,
// read and turned into the shader's lens profile. Fixture opcodes.dng: linear.dng with an OpcodeList3 (made with tifffile):
// FixVignetteRadial k 0.5, 0.1 and a three-plane WarpRectilinear (barrel k1 −0.06 / −0.05 / −0.04, k2 0.01), centre 0.5, 0.5.
const { test, expect } = require('@playwright/test');
const { fresh, openPhoto, canvasFingerprint, diff } = require('./helpers');

test('the lens correction saved in a DNG is read and matches the DNG SDK formulas', async ({ page }) => {
  const errors = await fresh(page);
  const r = await page.evaluate(async () => {
    const d = await import('./js/decode.js');
    const L = await import('./js/lens.js');
    const get = async (n) => new File([await (await fetch('tests/fixtures/' + n)).blob()], n);
    const img = await d.decodeRaw(await get('opcodes.dng'), { maxLong: 640 });
    const plain = await d.decodeRaw(await get('linear.dng'), { maxLong: 640 });
    const p = await L.lensProfile(img.meta);
    // the shader's model against the DNG SDK's, over the picture (r = 1 at the corner)
    let distErr = 0, vigErr = 0, caErr = 0;
    const ratio = (K, r) => K[0] + r * r * (K[1] + r * r * (K[2] + r * r * K[3]));
    const G = [1, -0.05, 0.01, 0], R = [1, -0.06, 0.01, 0];
    for (let i = 0; i <= 50; i++) {
      const x = i / 50;
      const f = 1 + p.distK[0] * x * x + p.distK[1] * x ** 4;
      distErr = Math.max(distErr, Math.abs(x * f - x * ratio(G, x)));
      const rd = x * f, t = p.tcaR[0] + p.tcaR[1] * rd + p.tcaR[2] * rd * rd;
      caErr = Math.max(caErr, Math.abs(rd * t - x * ratio(R, x)));
      const v = 1 + p.vigK[0] * x * x + p.vigK[1] * x ** 4 + p.vigK[2] * x ** 6;
      vigErr = Math.max(vigErr, Math.abs(1 / v - (1 + 0.5 * x * x + 0.1 * x ** 4)));
    }
    return { op: img.meta.dngLens, plainOp: plain.meta.dngLens ?? null, p: { fromFile: p.fromFile, has: p.has, distModel: p.distModel, tcaModel: p.tcaModel, camera: p.camera }, distErr, caErr, vigErr };
  });
  expect(r.op.warp.planes.length).toBe(3);
  expect(r.op.warp.planes[1].slice(0, 3)).toEqual([1, -0.05, 0.01]);
  expect(r.op.vig.k.slice(0, 2)).toEqual([0.5, 0.1]);
  expect(r.plainOp).toBeNull();
  expect(r.p).toEqual({ fromFile: true, has: { distortion: true, ca: true, vignetting: true }, distModel: 2, tcaModel: 2, camera: 'Filmlab Test Phone' });
  // in pixels of a 4032 × 3024 ProRAW (half-diagonal 2520 px): well under a pixel, and under 1% brightness
  expect(r.distErr * 2520).toBeLessThan(0.5);
  expect(r.caErr * 2520).toBeLessThan(0.5);
  expect(r.vigErr).toBeLessThan(0.01);
  expect(errors).toEqual([]);
});

test('a DNG with its own correction: the Lens tab says so and it changes the photo', async ({ page }) => {
  const errors = await fresh(page);
  await openPhoto(page, 'opcodes.dng');
  await page.click('[data-tab="lens"]');
  await expect(page.locator('#lensinfo')).toContainText("the camera's own correction, saved in the file");
  await expect(page.locator('#lensinfo')).toContainText('distortion, color fringing, vignetting');
  const on = await canvasFingerprint(page);
  await page.uncheck('#lensAuto');
  await page.waitForTimeout(800);
  expect(diff(on, await canvasFingerprint(page))).toBeGreaterThan(0.3);
  expect(errors).toEqual([]);
});

test('a linear DNG without its own correction says it has none (as the owner\'s iPhone ProRAW)', async ({ page }) => {
  const errors = await fresh(page);
  await openPhoto(page, 'linear.dng');
  await page.click('[data-tab="lens"]');
  await expect(page.locator('#lensinfo')).toContainText('carries no lens correction of its own');
  await expect(page.locator('#lensinfo')).not.toContainText('No Lensfun profile');
  expect(errors).toEqual([]);
});
