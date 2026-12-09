// v1.4: the library comes back after a reload; AI denoise and Remove objects.
// The AI tests need the models, which are downloaded from Hugging Face and jsDelivr. To run them
// offline, point FILMLAB_AI at a folder holding migan_pipeline_v2.onnx,
// denoise-nafnet-compact.dtmodel and onnxruntime-web's dist/ folder; without it they are skipped.
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const { fixture, fresh, openPhoto } = require('./helpers');

const names = (page) => page.$$eval('#strip .thumb .name', (e) => e.map((x) => x.textContent));
const current = (page) => page.$eval('#strip .thumb.current .name', (e) => e.textContent);

test('photos and the photo you were on come back after a reload', async ({ page }) => {
  const errors = await fresh(page);
  await page.setInputFiles('#open', [fixture('sample.jpg'), fixture('sample.tif')]);
  await page.waitForFunction(() => document.querySelectorAll('#strip .thumb').length === 2);
  await page.locator('#strip .thumb').nth(1).click();
  // the list is saved, then the copies are made (one by one, in the background)
  await expect.poll(() => page.evaluate(async () => {
    const s = await (await import('./js/store.js')).loadSession();
    return s?.entries?.length === 2 && s.entries.every((e) => e.src) && s.cur?.startsWith('sample.tif');
  }), { timeout: 30_000 }).toBe(true);
  await page.reload();
  await page.waitForFunction(() => document.querySelectorAll('#strip .thumb').length === 2, null, { timeout: 30_000 });
  expect(await names(page)).toEqual(['sample.jpg', 'sample.tif']);
  await expect.poll(() => current(page)).toBe('sample.tif');
  // removed ones stay away
  await page.locator('#strip .thumb').nth(0).locator('input').check();
  page.once('dialog', (d) => d.accept());
  await page.click('#removesel');
  await page.waitForTimeout(1200);
  await page.reload();
  await page.waitForFunction(() => document.querySelectorAll('#strip .thumb').length === 1, null, { timeout: 30_000 });
  expect(await names(page)).toEqual(['sample.tif']);
  expect(errors).toEqual([]);
});

test('Settings: with "Keep my photos" off nothing comes back', async ({ page }) => {
  await fresh(page);
  await page.click('#settings');
  await page.uncheck('#keepphotos');
  await page.keyboard.press('Escape');
  await openPhoto(page);
  await page.waitForTimeout(1200);
  await page.reload();
  await page.waitForTimeout(3000);
  expect(await page.locator('#strip .thumb').count()).toBe(0);
  await page.click('#settings');
  await expect(page.locator('#keptsize')).toHaveText('No photos copied.');
});

const AI = process.env.FILMLAB_AI;
async function localModels(page) {
  await page.route('https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/**', (r) => {
    const f = path.join(AI, 'dist', path.basename(new URL(r.request().url()).pathname));
    r.fulfill({ path: f, headers: { 'content-type': f.endsWith('.wasm') ? 'application/wasm' : 'text/javascript', 'access-control-allow-origin': '*' } });
  });
  await page.route('https://huggingface.co/**', (r) => r.fulfill({
    path: path.join(AI, r.request().url().includes('migan') ? 'migan_pipeline_v2.onnx' : 'denoise-nafnet-compact.dtmodel'),
    headers: { 'access-control-allow-origin': '*', 'content-type': 'application/octet-stream' },
  }));
}
const idle = (page, ms = 300_000) => page.waitForFunction(() => document.querySelector('#busy').hidden, null, { timeout: ms });

test('Remove objects fills in a painted area; Undo brings it back', async ({ page }) => {
  test.skip(!AI || !fs.existsSync(AI), 'set FILMLAB_AI to run the AI tests');
  test.setTimeout(300_000);
  const errors = await fresh(page);
  await localModels(page);
  await openPhoto(page);
  await page.click('.tabs button[data-tab=local]');
  await page.click('#removemode');
  await page.fill('#rm-r', '0.08'); await page.dispatchEvent('#rm-r', 'input');
  // paint down the green patch (sample.jpg: x 0.42, y 0.65..0.9 of the photo)
  const box = await page.locator('#canvas').boundingBox();
  const at = (u, v) => [box.x + 8 + u * (box.width - 16), box.y + (box.height - (box.width - 16) / 1.5) / 2 + v * (box.width - 16) / 1.5];
  await page.mouse.move(...at(0.42, 0.66)); await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(...at(0.42, 0.66 + i * 0.024));
  await page.mouse.up();
  await page.waitForTimeout(300);
  await idle(page);
  await expect(page.locator('#removeundo')).toBeEnabled();
  // the green patch is gone: its middle is no longer much greener than red and blue
  const shot = await page.locator('#canvas').screenshot();
  const [r, g, b] = await page.evaluate(async ({ b64, x, y }) => {
    const bmp = await createImageBitmap(await (await fetch('data:image/png;base64,' + b64)).blob());
    const c = new OffscreenCanvas(bmp.width, bmp.height), ctx = c.getContext('2d'); ctx.drawImage(bmp, 0, 0);
    return [...ctx.getImageData(x, y, 1, 1).data.slice(0, 3)];
  }, { b64: shot.toString('base64'), x: Math.round(at(0.42, 0.75)[0] - box.x), y: Math.round(at(0.42, 0.75)[1] - box.y) });
  expect(g - Math.max(r, b)).toBeLessThan(80);      // was ~120 on the green patch
  // Undo brings it back
  await page.click('#removeundo');
  await expect(page.locator('#removeundo')).toBeDisabled();
  expect(errors).toEqual([]);
});

test('AI denoise smooths a noisy picture and is kept for next time', async ({ page }) => {
  test.skip(!AI || !fs.existsSync(AI), 'set FILMLAB_AI to run the AI tests');
  test.setTimeout(600_000);
  const errors = await fresh(page);
  await localModels(page);
  // noise on a flat grey: 768 x 512, one tile
  const noisy = await page.evaluate(async () => {
    const c = new OffscreenCanvas(768, 512), g = c.getContext('2d'), d = g.createImageData(768, 512);
    let s = 7;
    const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < d.data.length; i += 4) { const n = (rnd() + rnd() + rnd() - 1.5) * 50; d.data[i] = d.data[i + 1] = d.data[i + 2] = 128 + n; d.data[i + 3] = 255; }
    g.putImageData(d, 0, 0);
    const b = await c.convertToBlob({ type: 'image/png' });
    return [...new Uint8Array(await b.arrayBuffer())];
  });
  await page.setInputFiles('#open', { name: 'noisy.png', mimeType: 'image/png', buffer: Buffer.from(noisy) });
  await page.waitForFunction(() => !document.querySelector('#panel').classList.contains('disabled'));
  const spread = async () => {
    const shot = await page.locator('#canvas').screenshot();
    return page.evaluate(async (b64) => {
      const bmp = await createImageBitmap(await (await fetch('data:image/png;base64,' + b64)).blob());
      const c = new OffscreenCanvas(bmp.width, bmp.height), ctx = c.getContext('2d'); ctx.drawImage(bmp, 0, 0);
      const d = ctx.getImageData(bmp.width / 2 - 50, bmp.height / 2 - 50, 100, 100).data;
      let s = 0, s2 = 0;
      for (let i = 0; i < d.length; i += 4) { s += d[i + 1]; s2 += d[i + 1] ** 2; }
      const n = d.length / 4;
      return Math.sqrt(s2 / n - (s / n) ** 2);
    }, shot.toString('base64'));
  };
  const before = await spread();
  await page.click('.tabs button[data-tab=detail]');
  await page.fill('#s-aiDenoise', '1'); await page.dispatchEvent('#s-aiDenoise', 'input'); await page.dispatchEvent('#s-aiDenoise', 'change');
  await page.waitForTimeout(500);
  await idle(page, 600_000);
  await page.waitForTimeout(800);
  const after = await spread();
  expect(after).toBeLessThan(before / 2);
  // kept: after a reload it is back at once, without running again
  await page.reload();
  await page.waitForFunction(() => document.querySelectorAll('#strip .thumb').length === 1, null, { timeout: 30_000 });
  await idle(page, 20_000);
  await page.waitForTimeout(800);
  expect(await spread()).toBeLessThan(before / 2);
  expect(errors).toEqual([]);
});
