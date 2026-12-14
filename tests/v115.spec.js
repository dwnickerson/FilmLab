// v1.15: keeping the edits. At the first edit Filmlab asks the browser to keep its storage for good
// (navigator.storage.persist), once, so Safari's 7-day clean-up and Chrome's clean-up when the disk is
// full leave the edits alone.
const { test, expect } = require('@playwright/test');
const { fresh, openPhoto } = require('./helpers');

test('the first edit asks the browser to keep the storage, once', async ({ page }) => {
  await page.addInitScript(() => {
    window.__persist = 0;
    navigator.storage.persisted = async () => false;
    navigator.storage.persist = async () => { window.__persist++; return true; };
  });
  const errors = await fresh(page);
  await openPhoto(page);
  await page.evaluate((v) => { const s = document.querySelector('#s-dehaze'); s.value = v; s.dispatchEvent(new Event('input')); s.dispatchEvent(new Event('change')); }, '0.2');
  await page.waitForTimeout(800);
  await page.evaluate((v) => { const s = document.querySelector('#s-dehaze'); s.value = v; s.dispatchEvent(new Event('input')); s.dispatchEvent(new Event('change')); }, '0.4');
  await page.waitForTimeout(800);
  expect(await page.evaluate(() => window.__persist)).toBe(1);
  expect(errors).toEqual([]);
});
