// Small things that make it nicer to use: swiping between photos, the screen kept on while exporting.
const { test, expect } = require('@playwright/test');
const path = require('path');
const { fresh, openPhoto, canvasFingerprint, diff, pickFilm } = require('./helpers');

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
const onLook = (page) => page.evaluate(() => document.querySelector('#films .film.on')?.title.split(' · ')[0] ?? null);
const tile = (page, name) => page.locator('#films .film', { has: page.locator('span') }).filter({ hasText: name }).first();
// the looks shown, in the order shown (Recent sorts by CSS order)
const shownLooks = (page) => page.evaluate(() => [...document.querySelectorAll('#films .film')]
  .filter((b) => !b.hidden && b.dataset.key).sort((a, b) => (+a.style.order || 0) - (+b.style.order || 0)).map((b) => b.title.split(' · ')[0]));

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

  test('holding a finger still on the photo shows the original; a two-finger tap undoes', async ({ page }) => {
    const errors = await fresh(page);
    await openPhoto(page, 'sample.jpg');
    await pickFilm(page, 'Ilford HP5 Plus 400');
    const box = await page.locator('#canvas').boundingBox();
    const x = box.x + box.width / 2, y = box.y + box.height / 2;
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 1 }] });
    await expect(page.locator('#before')).toHaveClass(/\bon\b/);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect(page.locator('#before')).not.toHaveClass(/\bon\b/);
    expect(await onLook(page)).toBe('Ilford HP5 Plus 400');
    // two fingers down and up again, barely moving: undo, and it says what
    const zoomWas = await page.locator('#zoomlevel').textContent();
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x - 40, y, id: 1 }, { x: x + 40, y, id: 2 }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect.poll(() => onLook(page)).toBe('No film');
    await expect(page.locator('#toast')).toHaveText('Undone: Film: Ilford HP5 Plus 400');
    expect(await page.locator('#zoomlevel').textContent()).toBe(zoomWas);       // and no zoom
    expect(errors).toEqual([]);
  });

  test('each tab keeps its place in the panel (the tabs stay on top while it scrolls)', async ({ page }) => {
    const errors = await fresh(page);
    await openPhoto(page, 'sample.jpg');
    const top = () => page.evaluate(() => document.querySelector('#panel').scrollTop);
    await page.evaluate(() => { document.querySelector('#panel').scrollTop = 1500; });
    const filmAt = await top();
    expect(filmAt).toBeGreaterThan(1000);
    await page.locator('.tabs button[data-tab="light"]').tap();
    const lightAt = await top();
    await page.evaluate(() => { document.querySelector('#panel').scrollTop = 0; });
    await page.locator('.tabs button[data-tab="film"]').tap();
    expect(await top()).toBe(filmAt);
    await page.locator('.tabs button[data-tab="light"]').tap();
    expect(await top()).toBe(0);
    expect(lightAt).toBeLessThan(filmAt);
    expect(errors).toEqual([]);
  });

  test('pinching the library grid makes its pictures bigger', async ({ page }) => {
    const errors = await fresh(page);
    await openFolder(page);
    await page.click('#gridbtn');
    await expect(page.locator('#gridsize')).toBeHidden();             // a computer's slider, not on a phone
    const h = () => page.locator('#strip .thumb').first().evaluate((t) => t.getBoundingClientRect().height);
    const before = await h();
    const box = await page.locator('#strip').boundingBox();
    const x = box.x + box.width / 2, y = box.y + 120;
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x - 30, y, id: 1 }, { x: x + 30, y, id: 2 }] });
    for (let i = 1; i <= 4; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x - 30 - 10 * i, y, id: 1 }, { x: x + 30 + 10 * i, y, id: 2 }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    expect(await h()).toBeGreaterThan(before * 1.4);
    await page.reload();                                               // remembered
    await page.waitForFunction(() => document.documentElement.style.getPropertyValue('--gridh'));
    expect(await page.evaluate(() => parseFloat(document.documentElement.style.getPropertyValue('--gridh')))).toBeGreaterThan(before * 1.4);
    expect(errors).toEqual([]);
  });

  test('press and hold a look tries it on the photo; letting go puts it back and picks nothing', async ({ page }) => {
    const errors = await fresh(page);
    await openPhoto(page, 'sample.jpg');
    const plain = await canvasFingerprint(page);
    const t = tile(page, 'HP5 Plus 400');
    await t.scrollIntoViewIfNeeded();
    const box = await t.boundingBox();
    const cdp = await page.context().newCDPSession(page);
    const at = [{ x: box.x + box.width / 2, y: box.y + box.height / 3, id: 1 }];
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at });
    await expect(page.locator('#trylook')).toBeVisible();
    await expect(page.locator('#trylook')).toHaveText('Trying Ilford HP5 Plus 400');
    await page.waitForTimeout(800);
    const [r, g, b] = await canvasFingerprint(page);
    expect(Math.max(Math.abs(r - g), Math.abs(g - b))).toBeLessThan(3);   // black and white while held
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect(page.locator('#trylook')).toBeHidden();
    await page.waitForTimeout(800);
    expect(diff(plain, await canvasFingerprint(page))).toBeLessThan(1);
    expect(await onLook(page)).toBe('No film');
    // a plain tap still picks it
    await t.tap();
    await expect.poll(() => onLook(page)).toBe('Ilford HP5 Plus 400');
    expect(errors).toEqual([]);
  });
});

test('Random picks a look from the ones shown and names it over the photo; Recent lists the looks used, newest first', async ({ page }) => {
  const errors = await fresh(page);
  await openPhoto(page, 'sample.jpg');
  await expect(page.locator('#filmrandom')).toBeVisible();
  await page.click('#filmkinds button[data-kind="bw"]');
  const bw = await shownLooks(page);
  await page.click('#filmrandom');
  const first = await onLook(page);
  expect(bw).toContain(first);
  await expect(page.locator('#lookname')).toHaveText(first);
  await expect(page.locator('#lookname')).toBeVisible();
  await expect(page.locator('#lookname')).toBeHidden({ timeout: 4000 });   // fades after a moment
  await page.click('#filmrandom');
  const second = await onLook(page);
  expect(second).not.toBe(first);
  expect(bw).toContain(second);

  await page.click('#filmkinds button[data-kind="all"]');
  await pickFilm(page, 'Kodak Portra 400');
  await expect(page.locator('#lookname')).toHaveText('Kodak Portra 400');
  await page.click('#filmkinds button[data-kind="recent"]');
  expect(await shownLooks(page)).toEqual(['Kodak Portra 400', second, first]);
  await expect(page.locator('#kindcount')).toHaveText("3 looks used last");
  await pickFilm(page, first);                     // used again: to the front
  expect(await shownLooks(page)).toEqual([first, 'Kodak Portra 400', second]);
  await page.reload();                             // kept
  await page.waitForFunction(() => document.querySelectorAll('#films .film').length > 100);
  await page.click('#filmkinds button[data-kind="recent"]');
  expect(await shownLooks(page)).toEqual([first, 'Kodak Portra 400', second]);
  expect(errors).toEqual([]);
});

test('tap a slider number to type a value: in the units shown, Enter sets it, Esc leaves it', async ({ page }) => {
  const errors = await fresh(page);
  await openPhoto(page, 'sample.jpg');
  await page.click('.tabs button[data-tab="light"]');
  const out = page.locator('#s-exposure').locator('xpath=..').locator('output');
  await out.click();
  const box = page.locator('.slider .sval');
  await expect(box).toBeFocused();
  await expect(box).toHaveValue('0');
  await box.fill('1.5'); await box.press('Enter');
  await expect(box).toHaveCount(0);
  await expect(out).toHaveText('+1.50 EV');
  expect(await page.inputValue('#s-exposure')).toBe('1.5');
  await out.click(); await page.locator('.slider .sval').fill('-3'); await page.locator('.slider .sval').press('Escape');
  await expect(out).toHaveText('+1.50 EV');
  const cOut = page.locator('#s-contrast').locator('xpath=..').locator('output');
  await cOut.click(); await page.locator('.slider .sval').fill('-25'); await page.locator('.slider .sval').press('Enter');
  await expect(cOut).toHaveText('-25');
  expect(await page.inputValue('#s-contrast')).toBe('-0.25');
  await cOut.click(); await page.locator('.slider .sval').fill('900'); await page.locator('.slider .sval').press('Enter');
  await expect(cOut).toHaveText('+100');          // kept within the slider
  await page.click('#undo');
  await expect(cOut).toHaveText('-25');            // one step in History
  expect(errors).toEqual([]);
});

test('resting the mouse on a look tries it; moving off puts it back', async ({ page }) => {
  const errors = await fresh(page);
  await openPhoto(page, 'sample.jpg');
  const plain = await canvasFingerprint(page);
  const t = tile(page, 'HP5 Plus 400');
  await t.scrollIntoViewIfNeeded();
  await t.hover();
  await expect(page.locator('#trylook')).toHaveText('Trying Ilford HP5 Plus 400');
  await page.waitForTimeout(800);
  const [r, g, b] = await canvasFingerprint(page);
  expect(Math.max(Math.abs(r - g), Math.abs(g - b))).toBeLessThan(3);
  await page.mouse.move(5, 5);
  await expect(page.locator('#trylook')).toBeHidden();
  await page.waitForTimeout(800);
  expect(diff(plain, await canvasFingerprint(page))).toBeLessThan(1);
  expect(await onLook(page)).toBe('No film');
  expect(errors).toEqual([]);
});

test('after a one-file export on a computer, the message shows the file with an Open button', async ({ page }) => {
  const errors = await fresh(page);
  await openPhoto(page, 'sample.jpg');
  await page.click('#export');
  await expect(page.locator('#exportdlg')).toBeVisible();
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 60_000 }), page.click('#exgo')]);
  await expect(page.locator('#toast.rich')).toBeVisible();
  await expect(page.locator('#toast b')).toHaveText(dl.suggestedFilename());
  await expect(page.locator('#toast img')).toHaveJSProperty('complete', true);
  expect(await page.locator('#toast img').evaluate((i) => i.naturalWidth)).toBeGreaterThan(0);
  const [tab] = await Promise.all([page.waitForEvent('popup'), page.click('#toastopen')]);
  expect(tab.url()).toMatch(/^blob:/);
  await expect(page.locator('#toast')).toBeHidden();
  expect(errors).toEqual([]);
});

test('Undo and Redo say what they did', async ({ page }) => {
  const errors = await fresh(page);
  await openPhoto(page, 'sample.jpg');
  await pickFilm(page, 'Kodak Portra 400');
  await page.keyboard.press('Control+z');
  await expect(page.locator('#toast')).toHaveText('Undone: Film: Kodak Portra 400');
  await page.keyboard.press('Control+Shift+z');
  await expect(page.locator('#toast')).toHaveText('Redone: Film: Kodak Portra 400');

  expect(errors).toEqual([]);
});

test('a round 100% loupe shows the tapped spot while Grain is dragged', async ({ page }) => {
  const errors = await fresh(page);
  await openPhoto(page, 'sample.jpg');
  await pickFilm(page, 'Kodak Portra 400');
  const c = await page.locator('#canvas').boundingBox();
  await page.mouse.click(c.x + c.width * 0.3, c.y + c.height * 0.4);   // the spot
  await expect(page.locator('#loupe')).toBeHidden();
  const g = await page.locator('#s-grain').boundingBox();
  await page.mouse.move(g.x + g.width * 0.5, g.y + g.height / 2);
  await page.mouse.down();
  await page.mouse.move(g.x + g.width * 0.8, g.y + g.height / 2, { steps: 3 });
  await expect(page.locator('#loupe')).toBeVisible();
  const l = await page.locator('#loupe').boundingBox();
  expect(Math.abs(l.x + l.width / 2 - (c.x + c.width * 0.3))).toBeLessThan(3);
  expect(Math.abs(l.y + l.height / 2 - (c.y + c.height * 0.4))).toBeLessThan(3);
  // it shows the picture (not an empty black circle)
  const lit = await page.locator('#loupe').evaluate((el) => { const d = el.getContext('2d').getImageData(0, 0, el.width, el.height).data; let s = 0; for (let i = 0; i < d.length; i += 4) s += d[i] + d[i + 1] + d[i + 2]; return s / (d.length / 4) / 3; });
  expect(lit).toBeGreaterThan(40);
  await page.mouse.up();
  await expect(page.locator('#loupe')).toBeHidden();
  expect(errors).toEqual([]);
});

test('exported photos get a tick, and Show can pick them out; the grid size slider on a computer', async ({ page }) => {
  const errors = await fresh(page);
  await openFolder(page);
  await expect(page.locator('#strip .thumb .done:visible')).toHaveCount(0);
  await page.locator('#strip .thumb').nth(1).click();
  await page.waitForTimeout(500);
  await page.click('#export');
  await Promise.all([page.waitForEvent('download', { timeout: 60_000 }), page.click('#exgo')]);
  await expect(page.locator('#strip .thumb .done:visible')).toHaveCount(1);
  await expect(page.locator('#strip .thumb.current .done')).toBeVisible();
  await page.selectOption('#libfilter', 'notexported');
  await expect(page.locator('#strip .thumb:visible')).toHaveCount(2);
  await page.selectOption('#libfilter', 'exported');
  await expect(page.locator('#strip .thumb:visible .name')).toHaveText(['IMG_10.jpg']);
  await page.selectOption('#libfilter', 'all');

  await page.click('#gridbtn');
  await expect(page.locator('#gridsize')).toBeVisible();
  await page.locator('#gridsize').fill('300');
  expect(await page.locator('#strip .thumb').first().evaluate((t) => Math.round(t.getBoundingClientRect().height))).toBe(300);
  expect(errors).toEqual([]);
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
