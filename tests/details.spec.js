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
  const rows = await page.$$eval('#pinfo > div', (ds) => ds.map((d) => [d.querySelector('dt').textContent, d.querySelector('dd').textContent]));
  const get = (k) => rows.find((r) => r[0] === k)?.[1];
  expect(get('File')).toMatch(/^details\.jpg · JPEG · \d+ KB$/);
  expect(get('Size')).toBe('900 × 600 · 0.5 MP');
  expect(get('Lens')).toBe('Back triple camera 6.765mm f/1.78');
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
  await expect(page.locator('#pinfo > div')).toHaveCount(2);         // File and Size only
  await expect(page.locator('#pinfo a')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('an iPhone photo-picker copy (IMG_….jpeg) says so, once, with how to open the original', async ({ page }) => {
  const errors = await fresh(page);
  const buffer = require('fs').readFileSync(path.join(__dirname, 'fixtures', 'details.jpg'));
  await page.setInputFiles('#open', { name: 'IMG_2138.jpeg', mimeType: 'image/jpeg', buffer });
  await page.waitForFunction(() => !document.querySelector('#panel').classList.contains('disabled'), null, { timeout: 60_000 });
  await expect(page.locator('#toast')).toContainText('The iPhone sent a converted copy (JPEG, 0.5 MP). For the original: Open ▸ Choose File.');
  // over the picture, not in the toast's usual place
  const [t, v] = await Promise.all([page.locator('#toast').boundingBox(), page.locator('#viewer').boundingBox()]);
  expect(t.y).toBeGreaterThan(v.y);
  expect(t.y + t.height).toBeLessThan(v.y + v.height + 1);
  await page.click('#pinfohead');
  await expect(page.locator('#pinfo .pnote')).toHaveText(/photo picker made.*Open ▸ Choose File/);
  expect(errors).toEqual([]);
});

test('a camera file (details.jpg, not a picker copy) gets no such note', async ({ page }) => {
  await fresh(page);
  await openPhoto(page, 'details.jpg');
  await page.click('#pinfohead');
  await expect(page.locator('#pinfo > div')).not.toHaveCount(0);
  await expect(page.locator('#pinfo .pnote')).toHaveCount(0);
});
