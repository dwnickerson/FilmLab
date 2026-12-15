// v1.19.0: light leaks, dust and scratches differ from photo to photo: each photo gets its own random pattern
// when they are turned on, and pasting edits onto other photos keeps each one's own.
const { test, expect } = require('@playwright/test');
const { fresh, openPhoto } = require('./helpers');

const slide = (page, id, v) => page.evaluate(([id, v]) => { const s = document.querySelector(id); s.value = v; s.dispatchEvent(new Event('input')); s.dispatchEvent(new Event('change')); }, [id, v]);
const shot = async (page) => require('crypto').createHash('sha1').update(await page.locator('#canvas').screenshot()).digest('hex');

test('two photos with the same leak and dust get different patterns; paste keeps each its own', async ({ page }) => {
  const errors = await fresh(page);
  await openPhoto(page);
  await expect(page.locator('label[for=s-dust]')).toHaveText('Dust and scratches');
  await slide(page, '#s-leak', '0.8'); await slide(page, '#s-dust', '0.8');
  await page.waitForTimeout(600);
  const a = await shot(page);
  // the same photo again (a virtual copy) with the same settings pasted on
  await page.click('#copy');
  await page.click("#vcopy");
  await page.waitForTimeout(1200);
  await page.click('#paste');
  await page.click('#pastego');
  await page.waitForTimeout(800);
  expect(await page.locator('#s-leak').inputValue()).toBe('0.8');
  const b = await shot(page);
  expect(b).not.toBe(a);
  expect(errors).toEqual([]);
});

test('the dice: a new light leak keeps the dust, new dust keeps the leak', async ({ page }) => {
  const errors = await fresh(page);
  await openPhoto(page);
  await expect(page.locator('#dice-leak')).toBeDisabled();
  await slide(page, '#s-leak', '0.8'); await slide(page, '#s-dust', '0.9');
  await expect(page.locator('#dice-leak')).toBeEnabled();
  await expect(page.locator('#fxshuffle')).toHaveCount(0);
  // the two patterns, read from the screen: leak alone and dust alone
  const look = async () => { await page.waitForTimeout(600); return shot(page); };
  const both0 = await look();
  await page.click('#dice-dust');
  const both1 = await look();
  expect(both1).not.toBe(both0);
  // leak off: what is left is the dust; rolling the leak must not change it
  await slide(page, '#s-leak', '0');
  const dustOnly = await look();
  await slide(page, '#s-leak', '0.8');
  await page.click('#dice-leak');
  await slide(page, '#s-leak', '0');
  expect(await look()).toBe(dustOnly);
  // and dust off: rolling the dust leaves the leak alone
  await slide(page, '#s-leak', '0.8'); await slide(page, '#s-dust', '0');
  const leakOnly = await look();
  await slide(page, '#s-dust', '0.9');
  await page.click('#dice-dust');
  await slide(page, '#s-dust', '0');
  expect(await look()).toBe(leakOnly);
  expect(errors).toEqual([]);
});
