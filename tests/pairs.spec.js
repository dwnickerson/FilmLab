// v1.20.2: RAW + JPEG pairs (the owner picked mockup A) and RAW grid pictures developed here when the camera's
// preview is black and white or missing.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { fresh } = require('./helpers');

const fx = (n) => path.join(__dirname, 'fixtures', n);
function pairs() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'filmlab-pairs-'));
  fs.copyFileSync(fx('linear.dng'), path.join(dir, 'DSCF0001.DNG'));
  fs.copyFileSync(fx('sample.jpg'), path.join(dir, 'DSCF0001.JPG'));     // the camera's JPEG of the same shot
  fs.copyFileSync(fx('keystone.jpg'), path.join(dir, 'DSCF0002.JPG'));   // a JPEG on its own
  return ['DSCF0001.JPG', 'DSCF0001.DNG', 'DSCF0002.JPG'].map((n) => path.join(dir, n));
}

test('a shot that is here as RAW and JPEG shows once, the RAW; the amber button shows both again', async ({ page }) => {
  const errors = await fresh(page);
  const files = pairs();
  await page.setInputFiles('#open', files);
  await expect(page.locator('#strip .thumb')).toHaveCount(3, { timeout: 60_000 });
  await expect(page.locator('#rawonly')).toBeVisible();
  await expect(page.locator('#rawonly')).toHaveText('RAW only · 1 JPEG hidden');
  await expect(page.locator('#rawonly')).toHaveClass(/on/);
  const shown = () => page.$$eval('#strip .thumb', (ts) => ts.filter((t) => !t.hidden).map((t) => t.querySelector('.name').textContent).sort());
  await expect.poll(shown).toEqual(['DSCF0001.DNG', 'DSCF0002.JPG']);
  await expect(page.locator('#selcount')).toHaveText('2 of 3 photos');
  // the photo opened first is not the hidden JPEG
  expect(await page.evaluate(() => document.querySelector('#pinfoline')?.textContent || '')).not.toBe('DSCF0001.JPG');
  // the DNG has no preview of its own: its grid picture is developed here (220 px high, as the photos' own)
  await expect.poll(() => page.$eval('#strip .thumb:has(.name:text-is("DSCF0001.DNG")) canvas', (c) => c.height), { timeout: 60_000 }).toBe(220);
  // show both, remembered
  await page.click('#rawonly');
  await expect(page.locator('#rawonly')).toHaveText('RAW + JPEG · hide 1 JPEG');
  await expect.poll(shown).toEqual(['DSCF0001.DNG', 'DSCF0001.JPG', 'DSCF0002.JPG']);
  await page.reload();
  await page.setInputFiles('#open', files);
  await expect(page.locator('#strip .thumb')).toHaveCount(3, { timeout: 60_000 });
  await expect.poll(shown).toEqual(['DSCF0001.DNG', 'DSCF0001.JPG', 'DSCF0002.JPG']);
  await page.click('#rawonly');
  await expect.poll(shown).toEqual(['DSCF0001.DNG', 'DSCF0002.JPG']);
  expect(errors).toEqual([]);
});

test('no RAW + JPEG pairs: no button', async ({ page }) => {
  const errors = await fresh(page);
  await page.setInputFiles('#open', [fx('sample.jpg'), fx('keystone.jpg')]);
  await expect(page.locator('#strip .thumb')).toHaveCount(2, { timeout: 60_000 });
  await page.waitForTimeout(500);
  await expect(page.locator('#rawonly')).toBeHidden();
  expect(errors).toEqual([]);
});
