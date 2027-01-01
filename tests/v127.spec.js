// v1.27.0: a lens picked by hand on the Lens tab (the owner picked mockup C: Setup / Make / Model, like Lightroom), for
// adapted lenses ("a Sony mirrorless with an old lens from Nikon or Pentax"): set per photo, copied by Paste, all Lensfun
// lenses listed, and written into the exported file's EXIF
const { test, expect } = require('@playwright/test');
const path = require('path');
const { fresh, openPhoto, canvasFingerprint, diff } = require('./helpers');

const NIKKOR = 'Nikon AI-S Nikkor 50mm f/1.4';

test('pick a lens by hand: it corrects the photo, and goes into the exported EXIF', async ({ page }) => {
  const errors = await fresh(page);
  await openPhoto(page, 'sample.jpg');
  await page.click('[data-tab="lens"]');
  await expect(page.locator('#lensmake')).toBeHidden();
  const before = await canvasFingerprint(page);
  await page.selectOption('#lenssetup', 'custom');
  await expect(page.locator('#lensmake')).toBeVisible();
  // every Lensfun lens, by maker: old manual Nikon and Pentax lenses are there
  await expect(page.locator('#lensmake option')).not.toHaveCount(0);
  const makes = await page.locator('#lensmake option').allTextContents();
  expect(makes).toEqual(expect.arrayContaining(['Nikon', 'Pentax', 'Pentacon', 'Canon', 'Zeiss']));
  await page.selectOption('#lensmake', 'Nikon');
  const models = await page.locator('#lensmodel option').allTextContents();
  expect(models.length).toBeGreaterThan(150);
  // Lensfun has this lens twice (measured on full frame and on APS-C): the menu says which
  const ff = await page.locator('#lensmodel option', { hasText: 'AI-S Nikkor 50mm f/1.4 (full frame)' }).getAttribute('value');
  await page.selectOption('#lensmodel', ff);
  await expect(page.locator('#lensinfo')).toContainText(`Profile: ${NIKKOR}`);
  await expect(page.locator('#lensinfo')).toContainText('vignetting');
  await expect(page.locator('#lensfocal')).toHaveAttribute('placeholder', '50 mm');
  await page.fill('#lensap', '2');
  await page.locator('#lensap').press('Enter');
  await expect(page.locator('#lensap')).toHaveValue('f/2');
  await page.waitForTimeout(800);
  expect(diff(before, await canvasFingerprint(page))).toBeGreaterThan(0.3);     // the corners lightened

  // into the exported file's details: the lens, its focal length (from the name) and the f-number typed
  await page.click('#export');
  await page.selectOption('#exformat', 'jpeg');
  await page.selectOption('#exsize', '2048');
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 120_000 }), page.click('#exgo')]);
  const exifr = (await import(path.resolve(__dirname, '../vendor/exifr/full.esm.mjs'))).default;
  const t = await exifr.parse(await dl.path(), { tiff: true, exif: true, translateValues: false, reviveValues: false });
  expect([t.LensModel, t.FocalLength, t.FNumber]).toEqual([NIKKOR, 50, 2]);
  await page.keyboard.press('Escape');

  // Auto again: the pick is gone
  await page.selectOption('#lenssetup', 'auto');
  await expect(page.locator('#lensmake')).toBeHidden();
  await expect(page.locator('#lensinfo')).not.toContainText('Profile:');
  expect(errors).toEqual([]);
});

test('a lens pick copies to other photos with Paste (the lens group)', async ({ page }) => {
  const errors = await fresh(page);
  await openPhoto(page, 'sample.jpg');
  await openPhoto(page, 'details.jpg');
  await page.click('[data-tab="lens"]');
  await page.selectOption('#lenssetup', 'custom');
  await page.selectOption('#lensmake', 'Pentax');
  const id = await page.locator('#lensmodel option', { hasText: 'Pentax K 30mm f/2.8' }).getAttribute('value');
  await page.selectOption('#lensmodel', id);
  await expect(page.locator('#lensinfo')).toContainText('Profile: Pentax smc Pentax K 30mm f/2.8');
  await page.click('#copy');
  // the other photo: open it, paste the lens group, and it has the lens
  await page.locator('#strip .thumb').first().click();
  await page.waitForTimeout(800);
  await expect(page.locator('#lenssetup')).toHaveValue('auto');
  await page.click('#paste');
  await page.click('#pastenone');
  await page.check('#pastegroups input[value="lens"]');
  await page.click('#pastego');
  await expect(page.locator('#lenssetup')).toHaveValue('custom');
  await expect(page.locator('#lensmodel')).toHaveValue(id);
  await expect(page.locator('#lensinfo')).toContainText('Pentax K 30mm');
  expect(errors).toEqual([]);
});
