// v1.22.0: framing by dragging the photo (the owner picked mockups A and X)
const { test, expect } = require('@playwright/test');
const { fresh, openPhoto, fixture } = require('./helpers');

const box = (page, sel) => page.locator(sel).evaluate((e) => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(Math.round); });
// the mean colour of a part of the page, from a screenshot
async function meanOf(page, [x, y, w, h]) {
  const png = await page.screenshot({ clip: { x, y, width: w, height: h } });
  return page.evaluate(async (b64) => {
    const bmp = await createImageBitmap(await (await fetch('data:image/png;base64,' + b64)).blob());
    const c = new OffscreenCanvas(16, 16), g = c.getContext('2d'); g.drawImage(bmp, 0, 0, 16, 16);
    const d = g.getImageData(0, 0, 16, 16).data; let s = 0;
    for (let i = 0; i < d.length; i += 4) s += d[i] + d[i + 1] + d[i + 2];
    return s / 768;
  }, png.toString('base64'));
}

test('Crop: the frame fills the view and the photo slides under it; resizing holds the photo, then fills again (mockup A)', async ({ page }) => {
  const errors = await fresh(page);
  await openPhoto(page, 'keystone.jpg');            // 900 × 600: a 1:1 frame leaves room left and right
  await page.click('[data-tab="crop"]');
  await page.click('#aspects [data-aspect="1:1"]');
  await page.waitForTimeout(600);
  const v = await box(page, '#viewer'), f0 = await box(page, '#cropframe');
  // the frame is in the middle of the view and fills it (but for a margin)
  expect(Math.abs(f0[0] + f0[2] / 2 - (v[0] + v[2] / 2))).toBeLessThan(3);
  expect(Math.abs(f0[1] + f0[3] / 2 - (v[1] + v[3] / 2))).toBeLessThan(3);
  expect(f0[3]).toBeGreaterThan(Math.min(v[2], v[3]) - 70);
  const inside = [f0[0] + 10, f0[1] + 10, f0[2] - 20, f0[3] - 20];
  const before = await meanOf(page, inside);
  // drag the photo to the right: the frame stays where it is, the picture in it changes
  const cx = f0[0] + f0[2] / 2, cy = f0[1] + f0[3] / 2;
  await page.mouse.move(cx, cy); await page.mouse.down();
  await page.mouse.move(cx + f0[2] * 0.3, cy, { steps: 5 }); await page.mouse.up();
  await page.waitForTimeout(500);
  expect(await box(page, '#cropframe')).toEqual(f0);
  expect(Math.abs(await meanOf(page, inside) - before)).toBeGreaterThan(2);
  // a corner: the frame follows the finger while the photo holds still…
  await page.mouse.move(f0[0] + f0[2] - 1, f0[1] + f0[3] - 1); await page.mouse.down();
  await page.mouse.move(f0[0] + f0[2] * 0.6, f0[1] + f0[3] * 0.6, { steps: 5 });
  await page.waitForTimeout(300);
  const held = await box(page, '#cropframe');
  expect(held[2]).toBeLessThan(f0[2] * 0.75);
  expect(Math.abs(held[0] - f0[0])).toBeLessThan(3);        // the corner opposite stays put
  await page.mouse.up();
  // …then it grows back to fill the view, in the middle
  await page.waitForTimeout(800);
  const after = await box(page, '#cropframe');
  expect(Math.abs(after[2] - f0[2])).toBeLessThan(3);
  expect(Math.abs(after[0] - f0[0])).toBeLessThan(3);
  expect(errors).toEqual([]);
});

test('Diptych: drag a photo inside its half on the Export preview; it is kept with the photo (mockup X)', async ({ page }) => {
  const errors = await fresh(page);
  await page.setInputFiles('#open', [fixture('keystone.jpg'), fixture('sample.jpg')]);
  await page.waitForFunction(() => !document.querySelector('#panel').classList.contains('disabled'), null, { timeout: 60_000 });
  await page.waitForTimeout(800);
  await page.click('#selall');
  await page.click('#export');
  await page.selectOption('#exlayout', 'halfframe');
  await expect(page.locator('#expvswap')).toBeVisible({ timeout: 20_000 });
  await page.waitForTimeout(800);
  await expect(page.locator('#exlayoutnote')).toContainText('drag a photo on the preview');
  const c = await box(page, '#expvc');
  // the left half: from the diptych's layout (margin 4.5% of the width, each half 44.9%, 3:4)
  const m = c[2] * 0.045, hw = c[2] * 0.449, hh = hw * 4 / 3;
  const left = [Math.round(c[0] + m + 4), Math.round(c[1] + m + 4), Math.round(hw - 8), Math.round(hh - 8)];
  const right = [Math.round(c[0] + m + hw + c[2] * 0.012 + 4), left[1], left[2], left[3]];
  const l0 = await meanOf(page, left), r0 = await meanOf(page, right);
  const x = left[0] + left[2] / 2, y = left[1] + left[3] / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await expect(page.locator('#expvhalf')).toBeVisible();
  await page.mouse.move(x + left[2] * 0.6, y, { steps: 6 });
  await page.mouse.up();
  await expect(page.locator('#expvhalf')).toBeHidden();
  await page.waitForTimeout(1500);
  const l1 = await meanOf(page, left);
  expect(Math.abs(l1 - l0)).toBeGreaterThan(2);                       // the left photo shows another part
  expect(Math.abs(await meanOf(page, right) - r0)).toBeLessThan(1);   // the right one is as it was
  // kept: close and open the dialog again
  await page.keyboard.press('Escape');
  await page.click('#export');
  await page.selectOption('#exlayout', 'halfframe');
  await expect(page.locator('#expvswap')).toBeVisible({ timeout: 20_000 });
  await page.waitForTimeout(1500);
  expect(Math.abs(await meanOf(page, left) - l1)).toBeLessThan(1);
  expect(errors).toEqual([]);
});

test('the film search box sits above the film settings; while searching they step aside (v1.22.2)', async ({ page }) => {
  const errors = await fresh(page);
  await openPhoto(page);
  const top = (sel) => page.locator(sel).evaluate((e) => e.getBoundingClientRect().top);
  expect(await top('#filmsearch')).toBeLessThan(await top('#filmsliders'));
  await page.fill('#filmsearch', 'tri-x');
  await expect(page.locator('#filmsliders')).toBeHidden();
  await expect(page.locator('#films .film:visible').first()).toBeVisible();
  await page.fill('#filmsearch', '');
  await expect(page.locator('#filmsliders')).toBeVisible();
  expect(errors).toEqual([]);
});
