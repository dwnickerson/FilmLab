// v1.7: slider and group resets, the Retouch switch, mask names in History, library buttons for selections.
const { test, expect } = require('@playwright/test');
const { fresh, openPhoto } = require('./helpers');

const slide = async (page, id, v) => {
  await page.fill(id, String(v));
  await page.dispatchEvent(id, 'input'); await page.dispatchEvent(id, 'change');
};

test('UX: resets, Retouch switch, history names, selection buttons', async ({ page }) => {
  const errors = await fresh(page);
  await openPhoto(page);
  // the library's buttons for several photos show only once a photo is ticked
  await expect(page.locator('#exportsel')).toBeHidden();
  await page.click('#selall');
  await expect(page.locator('#exportsel')).toBeVisible();
  await page.click('#selall');
  await expect(page.locator('#exportsel')).toBeHidden();

  await page.click('.tabs button[data-tab=light]');
  const row = page.locator('#s-exposure').locator('..');
  await expect(row.locator('.sreset')).toBeHidden();
  await expect(page.locator('#tab-light .groupreset')).toBeHidden();
  await slide(page, '#s-exposure', 0.7);
  await slide(page, '#s-contrast', 0.3);
  await expect(row.locator('.sreset')).toBeVisible();
  await row.locator('.sreset').click();
  await expect(page.locator('#s-exposure')).toHaveValue('0');
  await expect(page.locator('#s-contrast')).toHaveValue('0.3');
  await page.click('#tab-light .groupreset');
  await expect(page.locator('#s-contrast')).toHaveValue('0');
  await expect(page.locator('#tab-light .groupreset')).toBeHidden();

  await page.click('.tabs button[data-tab=local]');
  await page.click('#addgrad');
  await slide(page, '#m-exposure', -1.2);
  await page.click('.drawerbtn[data-drawer=histlist]');
  const steps = await page.$$eval('#histlist button', (b) => b.map((x) => x.textContent));
  expect(steps.slice(0, 2)).toEqual(['Linear gradient 1: Exposure -1.20 EV', 'Add Linear gradient 1']);

  const checked = () => page.$$eval('.seg button', (b) => b.map((x) => x.getAttribute('aria-checked')));
  expect(await checked()).toEqual(['true', 'false', 'false']);
  await page.click('#spotmode');
  expect(await checked()).toEqual(['false', 'true', 'false']);
  await expect(page.locator('#spotedit')).toBeVisible();
  await page.click('#retouchoff');
  expect(await checked()).toEqual(['true', 'false', 'false']);
  await expect(page.locator('#spotedit')).toBeHidden();
  expect(errors).toEqual([]);
});
