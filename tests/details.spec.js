// v1.18.0: the photo's details under the picture (the owner picked mockup C): one line with the camera and its
// settings, the rest when tapped, the place with a map link. The place is never in an export.
const path = require('path');
const { test, expect } = require('@playwright/test');
const { fresh, openPhoto } = require('./helpers');

test('photo details: one line, the rest when tapped, the place shown here but not exported', async ({ page }) => {
  const errors = await fresh(page);
  await openPhoto(page, 'details.jpg');
  await expect(page.locator('#pinfoline')).toHaveText('iPhone 16 Pro Max · 24 mm · f/1.8 · 1/120 · ISO 100');
  await expect(page.locator('#pinfo')).toBeHidden();
  await page.click('#pinfohead');
  await expect(page.locator('#pinfohead')).toHaveAttribute('aria-expanded', 'true');
  const rows = await page.$$eval('#pinfo > div', (ds) => ds.filter((d) => d.querySelector('dt')).map((d) => { const i = d.querySelector('dd input'); return [d.querySelector('dt').textContent, i ? i.value || i.placeholder : d.querySelector('dd').textContent]; }));
  const get = (k) => rows.find((r) => r[0] === k)?.[1];
  expect(get('File')).toMatch(/^details\.jpg · JPEG · \d+ KB$/);
  expect(get('Size')).toBe('900 × 600 · 0.5 MP');
  expect(get('Lens')).toBe('Back triple camera 6.765mm f/1.78');
  expect(get('Focal length')).toBe('6.8 mm · 24 mm equiv.');          // the lens's own and the 35 mm equivalent
  expect(get('Taken')).toMatch(/2026/);
  expect(get('Flash · WB')).toBe('Off · Auto');
  expect(get('Place')).toBe('34.0521° N, 118.2437° W ↗');
  const href = await page.getAttribute('#pinfo a', 'href');
  expect(href).toContain('34.0521');
  // stays open for the next visit
  await page.reload();
  await openPhoto(page, 'details.jpg');
  await expect(page.locator('#pinfo')).toBeVisible();
  // the export keeps the camera details, never the place
  await page.click('#export');
  await page.selectOption('#exformat', 'jpeg');
  const dl = page.waitForEvent('download');
  await page.click('#exgo');
  const file = await (await dl).path();
  const exifr = (await import(path.resolve(__dirname, '../vendor/exifr/full.esm.mjs'))).default;
  const t = await exifr.parse(file, { tiff: true, exif: true, gps: true });
  expect(t.Model).toBe('iPhone 16 Pro Max');
  expect(t.latitude).toBeUndefined();
  expect(t.GPSLatitude).toBeUndefined();
  expect(errors).toEqual([]);
});

test('a photo without camera details shows its file name', async ({ page }) => {
  const errors = await fresh(page);
  await openPhoto(page);
  await expect(page.locator('#pinfoline')).toHaveText('sample.jpg');
  await page.click('#pinfohead');
  await expect(page.locator('#pinfo > div:has(dt)')).toHaveCount(11);   // File, Size and the nine boxes to type in (Title since v1.25.0)
  await expect(page.locator('#shot-camera')).toHaveAttribute('placeholder', 'not in the file');
  await expect(page.locator('#pinfo a')).toHaveCount(0);
  expect(errors).toEqual([]);
});
