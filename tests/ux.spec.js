// Small things that make it nicer to use: swiping between photos, the screen kept on while exporting.
const { test, expect } = require('@playwright/test');
const path = require('path');
const { fresh } = require('./helpers');

async function openFolder(page) {
  await page.setInputFiles('#openfolder', path.join(__dirname, 'fixtures', 'folder'));
  await page.waitForFunction(() => !document.querySelector('#panel').classList.contains('disabled'), null, { timeout: 60_000 });
  await expect(page.locator('#strip .thumb')).toHaveCount(3);
  await page.waitForTimeout(800);
}

// a real finger (Chrome's touch input), so the page gets touch pointer events
async function swipe(page, dx, dy = 0) {
  const box = await page.locator('#canvas').boundingBox();
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  const cdp = await page.context().newCDPSession(page);
  const at = (px, py) => [{ x: px, y: py, id: 1 }];
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(x, y) });
  for (let i = 1; i <= 5; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at(x + dx * i / 5, y + dy * i / 5) });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

const current = (page) => page.locator('#strip .thumb.current .name');

test.describe('on a phone', () => {
  test.use({ hasTouch: true, viewport: { width: 430, height: 900 } });

  test('swiping the photo goes to the next and previous photo; a short or up-and-down swipe does not', async ({ page }) => {
    const errors = await fresh(page);
    await openFolder(page);
    await page.locator('#strip .thumb').first().click();
    await expect(current(page)).toHaveText('IMG_9.tif');
    await swipe(page, -150);
    await expect(current(page)).toHaveText('IMG_10.jpg');
    await swipe(page, -150);
    await expect(current(page)).toHaveText('IMG_2.jpg');
    await swipe(page, -150);                       // the last photo: stays
    await expect(current(page)).toHaveText('IMG_2.jpg');
    await swipe(page, 150);
    await expect(current(page)).toHaveText('IMG_10.jpg');
    await swipe(page, -20);                        // too short
    await swipe(page, -60, 150);                   // mostly up and down
    await page.waitForTimeout(300);
    await expect(current(page)).toHaveText('IMG_10.jpg');
    expect(errors).toEqual([]);
  });
});

test('the screen is kept on while exporting, and let go after', async ({ page }) => {
  await page.addInitScript(() => {
    window.__wake = [];
    Object.defineProperty(navigator, 'wakeLock', { value: { request: async (t) => {
      window.__wake.push('on ' + t);
      return { release: async () => { window.__wake.push('off'); } };
    } } });
  });
  const errors = await fresh(page);
  await page.setInputFiles('#open', path.join(__dirname, 'fixtures', 'sample.jpg'));
  await page.waitForFunction(() => !document.querySelector('#panel').classList.contains('disabled'), null, { timeout: 60_000 });
  await page.click('#export');
  await expect(page.locator('#exportdlg')).toBeVisible();
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 60_000 }), page.click('#exgo')]);
  expect(dl).toBeTruthy();
  await expect.poll(() => page.evaluate(() => window.__wake)).toEqual(['on screen', 'off']);
  expect(errors).toEqual([]);
});
