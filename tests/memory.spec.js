// v1.12.2: export uses less memory. The picture is let go once it is on the graphics card, sharpening
// keeps three rows instead of a copy, and zoomed in the full-size picture already open is used again.
// None of it may change the file.
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const { fresh } = require('./helpers');

test('a zoomed-in export (full size used again) is the same file as one decoded afresh', async ({ page }) => {
  const errors = await fresh(page);
  // a 6 MP photo: bigger than the 2048 px preview, so 100% loads the full size; detail for sharpening
  const b64 = await page.evaluate(async () => {
    const c = new OffscreenCanvas(3000, 2000), g = c.getContext('2d');
    const grad = g.createLinearGradient(0, 0, 3000, 2000);
    grad.addColorStop(0, '#d8c9b0'); grad.addColorStop(1, '#2a3f5c');
    g.fillStyle = grad; g.fillRect(0, 0, 3000, 2000);
    for (let i = 0; i < 4000; i++) { g.fillStyle = `hsl(${(i * 37) % 360} 60% ${30 + (i % 50)}%)`; g.fillRect((i * 997) % 3000, (i * 613) % 2000, 3 + (i % 9), 3 + (i % 7)); }
    const bytes = new Uint8Array(await (await c.convertToBlob({ type: 'image/jpeg', quality: 0.95 })).arrayBuffer());
    let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(s);
  });
  await page.setInputFiles('#open', { name: 'big.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(b64, 'base64') });
  await page.waitForFunction(() => !document.querySelector('#panel').classList.contains('disabled'), null, { timeout: 60_000 });
  await page.waitForTimeout(800);
  // dehaze: its haze colour comes from the picture, which export now lets go of once it is on the card
  await page.evaluate(() => {
    const s = document.querySelector('#s-dehaze');
    s.value = '0.4'; s.dispatchEvent(new Event('input')); s.dispatchEvent(new Event('change'));
  });

  const exportFile = async () => {
    await page.click('#export');
    await page.selectOption('#exformat', 'jpeg');
    await page.selectOption('#exsize', '0');
    await page.selectOption('#exsharp', '1');
    await page.selectOption('#excap', 'off');
    await page.selectOption('#excam', 'off');
    await expect(page.locator('#expvsize')).toContainText(' px', { timeout: 30_000 });
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 120_000 }), page.click('#exgo')]);
    return fs.readFileSync(await dl.path());
  };
  const fresh1 = await exportFile();
  await page.click('#zoom100');
  await expect(page.locator('#zoomlevel')).toHaveText('100%', { timeout: 60_000 });
  const zoomed = await exportFile();
  expect(zoomed.length).toBeGreaterThan(100_000);
  expect(zoomed.equals(fresh1)).toBe(true);
  const dims = await page.evaluate(async (b) => { const i = await createImageBitmap(await (await fetch('data:image/jpeg;base64,' + b)).blob()); return [i.width, i.height]; }, zoomed.toString('base64'));
  expect(dims).toEqual([3000, 2000]);
  expect(errors).toEqual([]);
});
