// The main things a person does, plus the bugs we have already fixed once.
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const { fresh, openPhoto, canvasFingerprint, diff, pickFilm } = require('./helpers');

const FILMS = JSON.parse(fs.readFileSync(require('path').join(__dirname, '..', 'data', 'films.json'))).films;

test('loads every film look with no errors', async ({ page }) => {
  const errors = await fresh(page);
  await expect(page.locator('#kindcount')).toHaveText(`${FILMS.length} looks`);
  await expect(page.locator('#films .film')).toHaveCount(FILMS.length + 1);   // + "No film"
  expect(await page.evaluate(() => document.querySelector('#toast')?.textContent || '')).not.toMatch(/newer looks/);
  expect(errors).toEqual([]);
});

test('JPEG: a film look changes the picture, and export makes a JPEG', async ({ page }) => {
  const errors = await fresh(page);
  await openPhoto(page, 'sample.jpg');
  const plain = await canvasFingerprint(page);
  await pickFilm(page, 'Kodak Portra 400');
  const portra = await canvasFingerprint(page);
  expect(diff(plain, portra)).toBeGreaterThan(2);
  await pickFilm(page, 'Ilford HP5 Plus 400');
  const [r, g, b] = await canvasFingerprint(page);
  expect(Math.max(Math.abs(r - g), Math.abs(g - b))).toBeLessThan(3);   // black and white

  await page.click('#export');
  await expect(page.locator('#exportdlg')).toBeVisible();
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#exgo')]);
  const file = await dl.path();
  const head = fs.readFileSync(file).subarray(0, 3);
  expect([...head]).toEqual([0xff, 0xd8, 0xff]);
  expect(dl.suggestedFilename()).toMatch(/sample.*\.jpe?g$/i);
  expect(errors).toEqual([]);
});

test('TIFF opens', async ({ page }) => {
  const errors = await fresh(page);
  await openPhoto(page, 'sample.tif');
  const [r, g, b] = await canvasFingerprint(page);
  expect(r + g + b).toBeGreaterThan(60);   // not a black canvas
  expect(errors).toEqual([]);
});

test('undo puts the picture back', async ({ page }) => {
  await fresh(page);
  await openPhoto(page);
  const before = await canvasFingerprint(page);
  await pickFilm(page, 'Fujichrome Velvia 50');
  expect(diff(before, await canvasFingerprint(page))).toBeGreaterThan(2);
  await page.click('#undo');
  await page.waitForTimeout(800);
  expect(diff(before, await canvasFingerprint(page))).toBeLessThan(1.5);
});

test('crop frame goes away when the photo is removed (fixed in v1.0.9)', async ({ page }) => {
  await fresh(page);
  await openPhoto(page);
  await page.click('.tabs button[data-tab=crop]');
  await expect(page.locator('#cropframe')).toBeVisible();
  await page.evaluate(() => { const a = document.querySelector('#selall'); a.checked = true; a.dispatchEvent(new Event('change')); });
  await page.evaluate(() => document.querySelector('#removesel').click());
  await expect(page.locator('#empty')).toBeVisible();
  await expect(page.locator('#cropframe')).toBeHidden();
});

test('works offline after the first visit, with every film preview (v1.0.7, v1.1.1)', async ({ page, context }) => {
  await fresh(page);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator('#kindcount')).toHaveText(`${FILMS.length} looks`);
  await openPhoto(page);
  const plain = await canvasFingerprint(page);
  // the newest looks sit at the end of the film atlas: a stale atlas shows them black
  await pickFilm(page, FILMS[FILMS.length - 1].name);
  const last = await canvasFingerprint(page);
  expect(last.reduce((a, b) => a + b)).toBeGreaterThan(60);
  expect(diff(plain, last)).toBeGreaterThan(1);
  await context.setOffline(false);
});

test('theme choice is applied and remembered', async ({ page }) => {
  await fresh(page);
  for (const t of ['contact', 'booth', 'safelight', 'mask', 'classic']) {
    await page.click('#settings');
    await page.locator(`#setdlg label:has(input[value=${t}])`).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', t);
    await page.keyboard.press('Escape');
  }
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'classic');
});

for (const width of [360, 390, 430]) {
  test(`phone ${width}px: top bar fits`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await fresh(page);
    await openPhoto(page);
    const over = await page.evaluate(() => [...document.querySelectorAll('.bar')]
      .map((b) => b.scrollWidth - b.clientWidth).filter((d) => d > 1));
    expect(over).toEqual([]);
  });
}
