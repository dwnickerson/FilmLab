// v1.20.7: AI upscale says when it won't run for the photo being exported, and why (it used to skip silently:
// the owner's 17.7 MP Fujifilm X half photos are over its 36 MP limit at 2×). No model needed.
const { test, expect } = require('@playwright/test');
const { fresh, openPhoto } = require('./helpers');

test('AI upscale note: too big for the limit, or the export not bigger than the photo', async ({ page }) => {
  const errors = await fresh(page);
  // a 12 MP picture: 2× would be 48 MP, over the 36 MP limit
  const png = await page.evaluate(async () => {
    const c = new OffscreenCanvas(4000, 3000), g = c.getContext('2d');
    g.fillStyle = '#6a8a3a'; g.fillRect(0, 0, 4000, 3000); g.fillStyle = '#2255cc'; g.fillRect(800, 600, 1200, 900);
    return [...new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer())];
  });
  await page.setInputFiles('#open', { name: 'big.png', mimeType: 'image/png', buffer: Buffer.from(png) });
  await page.waitForFunction(() => !document.querySelector('#panel').classList.contains('disabled'), null, { timeout: 60_000 });
  await page.click('#export');
  await page.selectOption('#exsize', '0');
  await page.selectOption('#exup', '1');
  await expect(page.locator('#exupwhy')).toBeHidden();
  await page.selectOption('#exup', '2');
  await expect(page.locator('#exupwhy')).toHaveText('This photo is 12 MP: 2× would make 48 MP, over the 36 MP limit, so it won’t be upscaled. AI upscale 2× is for photos up to 9 MP.');
  await page.selectOption('#exup', '4');
  await expect(page.locator('#exupwhy')).toHaveText('This photo is 12 MP: 4× would make 192 MP, over the 36 MP limit, so it won’t be upscaled. AI upscale 4× is for photos up to 2.3 MP.');
  await page.click('#excancel');

  // a 900 × 600 photo: 2× at full size runs (no line); at a Custom 800 px the export isn't bigger than the photo
  await openPhoto(page);
  await page.locator('#strip .thumb').nth(1).click();   // (opening puts the first photo on screen)
  await page.waitForTimeout(800);
  await page.click('#export');
  await page.selectOption('#exsize', '0');
  await page.selectOption('#exup', '2');
  await expect(page.locator('#exupwhy')).toBeHidden();
  await page.selectOption('#exsize', 'custom');
  await page.fill('#excustom', '800');
  await page.locator('#excustom').dispatchEvent('change');
  await expect(page.locator('#exupwhy')).toHaveText('The export isn’t bigger than the photo (900 px long side), so it won’t be upscaled. Pick Full size, or a Custom size over 900 px.');
  // 4× of 900 × 600 is 8.6 MP: runs at 4×; nothing to say
  await page.selectOption('#exsize', '0');
  await page.selectOption('#exup', '4');
  await expect(page.locator('#exupwhy')).toBeHidden();
  await page.selectOption('#exup', '1');
  expect(errors).toEqual([]);
});
