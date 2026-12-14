// v1.12: the preview in the Export dialog (the file as it will come out, its size, ‹ n of N › through the files).
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const { fresh } = require('./helpers');

const canvas = (page) => page.evaluate(() => {
  const c = document.querySelector('#expvc'), g = c.getContext('2d');
  const d = c.width ? g.getImageData(0, 0, c.width, c.height).data : [];
  let lit = 0;
  for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] > 60) lit++;
  return { w: c.width, h: c.height, lit, corner: c.width ? [...g.getImageData(1, 1, 1, 1).data.slice(0, 3)] : null };
});
const size = async (page) => (await page.locator('#expvsize').textContent()).match(/(\d+) × (\d+) px/).slice(1).map(Number);

test('export preview: always there, follows the options, steps through the files', async ({ page }) => {
  const errors = await fresh(page);
  await page.setInputFiles('#openfolder', path.join(__dirname, 'fixtures', 'folder'));
  await expect(page.locator('#strip .thumb')).toHaveCount(3, { timeout: 60_000 });
  await page.waitForTimeout(800);

  // one photo: a preview and its size, no ‹ › (one file)
  await page.click('#export');
  await page.selectOption('#exformat', 'jpeg');
  await page.selectOption('#exsize', '2048');
  await page.selectOption('#excap', 'off');
  await page.selectOption('#excam', 'off');
  await expect(page.locator('#expvsize')).toContainText(' px', { timeout: 30_000 });
  expect((await canvas(page)).lit).toBeGreaterThan(1000);
  await expect(page.locator('#expvnav')).toBeHidden();
  const [w1, h1] = await size(page);
  expect(Math.max(w1, h1)).toBeLessThanOrEqual(2048);
  // the size shown is the size of the file
  const [dl1] = await Promise.all([page.waitForEvent('download', { timeout: 120_000 }), page.click('#exgo')]);
  const dims = (buf) => page.evaluate(async (b64) => { const b = await createImageBitmap(await (await fetch('data:image/jpeg;base64,' + b64)).blob()); return [b.width, b.height]; }, buf.toString('base64'));
  expect(await dims(fs.readFileSync(await dl1.path()))).toEqual([w1, h1]);

  // the caption border shows in the preview: a white border puts white in the corner
  await page.click('#export');
  await page.selectOption('#excap', 'on');
  await page.selectOption('#exigbg', 'white');
  await expect.poll(async () => (await canvas(page)).corner?.[0], { timeout: 30_000 }).toBeGreaterThan(240);
  await page.selectOption('#excap', 'off');
  await page.click('#excancel');

  // three photos: 1 of 3, then as diptychs 1 of 2 → 2 of 2 (the odd one alone: a narrower picture)
  await page.click('#selall');
  await page.click('#exportsel');
  await page.selectOption('#exlayout', 'single');
  await expect(page.locator('#expvnav')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('#expvn')).toHaveText('1 of 3');
  await expect(page.locator('#expvprev')).toBeDisabled();
  await page.click('#expvnext');
  await expect(page.locator('#expvn')).toHaveText('2 of 3');
  await page.selectOption('#exlayout', 'halfframe');
  await page.selectOption('#exigbg', 'black');
  await expect(page.locator('#expvn')).toHaveText('2 of 2');
  await expect(page.locator('#expvnext')).toBeDisabled();
  await expect.poll(async () => { const c = await canvas(page); return c.w && c.w / c.h; }, { timeout: 30_000 }).toBeLessThan(0.8);
  const [sw] = await size(page);
  await page.click('#expvprev');
  await expect(page.locator('#expvn')).toHaveText('1 of 2');
  await expect.poll(async () => { const c = await canvas(page); return c.w / c.h; }, { timeout: 30_000 }).toBeGreaterThan(1.2);
  const [pw, ph] = await size(page);
  expect(Math.abs(pw - 2048)).toBeLessThanOrEqual(2);
  expect(sw).toBeLessThan(pw * 0.6);            // one half and its border
  expect(ph).toBeGreaterThan(pw * 0.66);
  expect(errors).toEqual([]);
});
