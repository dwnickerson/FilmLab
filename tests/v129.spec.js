// v1.29: Highlights, Shadows and Clarity on each mask (packed into uMaskB.w, no new uniform).
const { test, expect } = require('@playwright/test');
const { fresh, openPhoto, diff } = require('./helpers');

async function photoAt(page, pts) {
  const png = await page.locator('#canvas').screenshot();
  return page.evaluate(async ({ b64, pts }) => {
    const load = async (u) => createImageBitmap(await (await fetch(u)).blob());
    const shot = await load('data:image/png;base64,' + b64), orig = await load('tests/fixtures/sample.jpg');
    const c = new OffscreenCanvas(shot.width, shot.height), g = c.getContext('2d');
    g.drawImage(shot, 0, 0);
    const ar = orig.width / orig.height, W = shot.width, H = shot.height, pad = 8;
    let w = W - 2 * pad, h = w / ar;
    if (h > H - 2 * pad) { h = H - 2 * pad; w = h * ar; }
    const x0 = (W - w) / 2, y0 = (H - h) / 2;
    return pts.map(([u, v]) => [...g.getImageData(Math.round(x0 + u * w), Math.round(y0 + v * h), 1, 1).data.slice(0, 3)]);
  }, { b64: png.toString('base64'), pts });
}
const slide = async (page, id, v) => {
  await page.locator(id).scrollIntoViewIfNeeded();
  await page.fill(id, String(v));
  await page.dispatchEvent(id, 'input'); await page.dispatchEvent(id, 'change');
  await page.waitForTimeout(400);
};
const SUN = [0.78, 0.2], SKY = [0.3, 0.12], WHITE = [0.71, 0.78], BLACK = [0.84, 0.78];
const sum = (c) => c[0] + c[1] + c[2];

test('mask sliders: Highlights, Shadows and Clarity in the Local tab, in that order', async ({ page }) => {
  const errors = await fresh(page);
  await openPhoto(page);
  await page.click('.tabs button[data-tab=local]');
  await page.click('#addgrad');
  const ids = await page.locator('#maskSliders input[type=range]').evaluateAll((els) => els.map((e) => e.id));
  expect(ids.slice(0, 7)).toEqual(['m-exposure', 'm-contrast', 'm-highlights', 'm-shadows', 'm-clarity', 'm-temp', 'm-saturation']);
  expect(errors).toEqual([]);
});

test('mask Highlights darkens bright parts inside the mask only; Shadows lifts dark parts', async ({ page }) => {
  const errors = await fresh(page);
  await openPhoto(page);
  const [sun0, sky0, black0] = await photoAt(page, [SUN, SKY, BLACK]);
  await page.click('.tabs button[data-tab=local]');
  await page.click('#addgrad');           // covers the top of the photo
  await slide(page, '#m-exposure', 0);
  const [sun1, , white1] = await photoAt(page, [SUN, SKY, WHITE]);
  expect(diff(sun0, sun1)).toBeLessThan(4);
  await slide(page, '#m-highlights', -1);
  const [sun2, , white2, black2] = await photoAt(page, [SUN, SKY, WHITE, BLACK]);
  expect(sum(sun1) - sum(sun2)).toBeGreaterThan(30);   // the bright sun in the mask comes down
  expect(diff(white1, white2)).toBeLessThan(4);        // the white patch below the mask stays
  expect(diff(black0, black2)).toBeLessThan(4);
  // the same mask turned round: Shadows lifts the black patch, the sky stays
  await slide(page, '#m-highlights', 0);
  await page.check('#maskinv');
  await slide(page, '#m-shadows', 1);
  const [sky3, black3] = await photoAt(page, [SKY, BLACK]);
  expect(sum(black3) - sum(black0)).toBeGreaterThan(15);
  expect(diff(sky0, sky3)).toBeLessThan(4);
  expect(errors).toEqual([]);
});

test('mask Clarity changes only inside the mask, with the main Clarity at 0', async ({ page }) => {
  const errors = await fresh(page);
  await openPhoto(page);
  const pts = [[0.78, 0.115], [0.78, 0.285], [0.2, 0.75], [0.35, 0.76]];
  const [a0, b0, c0, d0] = await photoAt(page, pts);
  await page.click('.tabs button[data-tab=local]');
  await page.click('#addgrad');
  await page.check('#maskinv');           // the bottom, with the patches' edges
  await slide(page, '#m-exposure', 0);
  await slide(page, '#m-clarity', 1);
  const [a1, b1, c1, d1] = await photoAt(page, pts);
  expect(diff(a0, a1)).toBeLessThan(4);
  expect(diff(b0, b1)).toBeLessThan(4);
  expect(diff(c0, c1) + diff(d0, d1)).toBeGreaterThan(6);
  expect(errors).toEqual([]);
});
