// v1.30: even out a roll. Match to this photo gives the ticked photos the exposure and white
// balance of the one on screen. sample-under.jpg is sample.jpg a stop darker with a cool cast.
const { test, expect } = require('@playwright/test');
const path = require('path');
const { fresh, canvasFingerprint, diff } = require('./helpers');

const open2 = async (page) => {
  await page.setInputFiles('#open', ['sample.jpg', 'sample-under.jpg'].map((f) => path.join(__dirname, 'fixtures', f)));
  await page.waitForFunction(() => !document.querySelector('#panel').classList.contains('disabled'), null, { timeout: 60_000 });
  await page.waitForFunction(() => document.querySelectorAll('#strip .thumb').length === 2);
  await page.waitForTimeout(800);
};
const show = async (page, n) => { await page.locator('#strip .thumb').nth(n).locator('canvas').click(); await page.waitForTimeout(1200); };
const val = (page, k) => page.locator('#s-' + k).inputValue().then(Number);

test('Match to this photo: a darker, cooler frame gets the exposure and colour of the one on screen', async ({ page }) => {
  const errors = await fresh(page);
  await open2(page);
  await show(page, 0);
  const good = await canvasFingerprint(page);
  await show(page, 1);
  const under0 = await canvasFingerprint(page);
  expect(diff(good, under0)).toBeGreaterThan(25);
  await show(page, 0);
  await expect(page.locator('#matchsel')).toBeHidden();
  await page.locator('#strip .thumb').nth(1).locator('input').check();
  await expect(page.locator('#matchsel')).toBeVisible();
  await page.click('#matchsel');
  await expect(page.locator('#matchdlg')).toBeVisible();
  await expect(page.locator('#matchtitle')).toHaveText('Match 1 ticked photo to this one');
  await page.click('#matchgo');
  await expect(page.locator('#matchdlg')).toBeHidden();
  await page.waitForFunction(() => document.querySelector('#busy')?.hidden !== false, null, { timeout: 30_000 }).catch(() => {});
  await page.waitForTimeout(800);
  expect(await val(page, 'exposure')).toBe(0);          // the photo on screen is not changed
  await show(page, 1);
  const ev = await val(page, 'exposure'), temp = await val(page, 'temp');
  expect(ev).toBeGreaterThan(0.75); expect(ev).toBeLessThan(1.25);   // one stop under
  expect(temp).toBeGreaterThan(0.35); expect(temp).toBeLessThan(0.48);   // the cast added: 0.415
  const under1 = await canvasFingerprint(page);
  expect(diff(good, under1)).toBeLessThan(diff(good, under0) / 3);
  // one step in its History: Undo puts it back
  await page.click('#undo');
  await page.waitForTimeout(800);
  expect(await val(page, 'exposure')).toBe(0);
  expect(errors).toEqual([]);
});

test('Match: exposure only leaves white balance alone; the choice is remembered', async ({ page }) => {
  const errors = await fresh(page);
  await open2(page);
  await show(page, 0);
  await page.locator('#strip .thumb').nth(1).locator('input').check();
  await page.click('#matchsel');
  await page.uncheck('#matchwb');
  await page.click('#matchgo');
  await page.waitForTimeout(1500);
  await show(page, 1);
  expect(await val(page, 'exposure')).toBeGreaterThan(0.75);
  expect(await val(page, 'temp')).toBe(0);
  expect(await val(page, 'tint')).toBe(0);
  // reopened: White balance stays unticked; with neither ticked, Match can't be pressed
  await show(page, 0);
  await page.click('#matchsel');
  await expect(page.locator('#matchwb')).not.toBeChecked();
  await page.uncheck('#matchexp');
  await expect(page.locator('#matchgo')).toBeDisabled();
  await page.click('#matchcancel');
  // only the photo on screen ticked: a hint instead of the box
  await page.locator('#strip .thumb').nth(1).locator('input').uncheck();
  await page.locator('#strip .thumb').nth(0).locator('input').check();
  await page.click('#matchsel');
  await expect(page.locator('#matchdlg')).toBeHidden();
  await expect(page.locator('#toast')).toContainText('Tick the photos to match');
  expect(errors).toEqual([]);
});
