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
    // and no iPhone text selection or long-press menu over the photo
    expect(await page.evaluate(() => { const v = getComputedStyle(document.querySelector('#viewer')); return [v.userSelect, v.webkitUserSelect]; })).toEqual(['none', 'none']);
    expect(await page.evaluate(() => !document.querySelector('#canvas').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })))).toBe(true);
    // two fingers down and up again, barely moving: undo, and it says what
    const zoomWas = await page.locator('#zoomlevel').textContent();
    // sent together, not one after the other: on a busy machine the round trips put them over 400 ms apart
    await Promise.all([
      cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x - 40, y, id: 1 }, { x: x + 40, y, id: 2 }] }),
      cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }),
    ]);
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

  test('double tap zooms to 100% and back; in Crop, twisting two fingers straightens', async ({ page }) => {
    const errors = await fresh(page);
    await openPhoto(page, 'sample.jpg');
    const box = await page.locator('#canvas').boundingBox();
    const x = box.x + box.width / 2, y = box.y + box.height / 2;
    const cdp = await page.context().newCDPSession(page);
    // two quick taps, sent together as a quick finger would (software rendering is slow between awaited events)
    const doubleTap = () => Promise.all([0, 1].flatMap(() => [
      cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 1 }] }),
      cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })]));
    await doubleTap();
    await expect(page.locator('#zoom100')).toHaveClass(/\bon\b/);
    await page.waitForTimeout(500);
    await doubleTap();
    await expect(page.locator('#zoomfit')).toHaveClass(/\bon\b/);

    await page.locator('.tabs button[data-tab="crop"]').tap();
    const r = 80, deg = (a) => a * Math.PI / 180;
    const pts = (a) => [{ x: x - r * Math.cos(deg(a)), y: y - r * Math.sin(deg(a)), id: 1 }, { x: x + r * Math.cos(deg(a)), y: y + r * Math.sin(deg(a)), id: 2 }];
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pts(0) });
    for (let a = 2; a <= 10; a += 2) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: pts(a) });   // clockwise on screen
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect.poll(() => page.inputValue('#s-straighten')).toBe('-10');
    await page.click('#undo');                               // one step
    await expect.poll(() => page.inputValue('#s-straighten')).toBe('0');
    expect(errors).toEqual([]);
  });

  test('drag sideways on a slider number to nudge it, a step every 8 px', async ({ page }) => {
    const errors = await fresh(page);
    await openPhoto(page, 'sample.jpg');
    await page.locator('.tabs button[data-tab="light"]').tap();
    const out = page.locator('#s-exposure').locator('xpath=..').locator('output');
    await out.scrollIntoViewIfNeeded();
    const b = await out.boundingBox();
    const x = b.x + b.width / 2, y = b.y + b.height / 2;
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 1 }] });
    for (let i = 1; i <= 5; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x - 8 * i, y, id: 1 }] });
    await expect(out).toHaveClass(/scrub/);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect(out).toHaveText('-0.25 EV');
    await expect(out).not.toHaveClass(/scrub/);
    await expect(page.locator('.slider .sval')).toHaveCount(0);       // not the typing box
    await page.locator('#undo').tap();
    await expect(out).toHaveText('0.00 EV');                          // one step in History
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
  await page.locator('#s-grain').scrollIntoViewIfNeeded();   // below the fold since Push / pull (v1.33)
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

test('pasting a picture opens it', async ({ page }) => {
  const errors = await fresh(page);
  await page.evaluate(async () => {
    const blob = await (await fetch('tests/fixtures/sample.jpg')).blob();
    const dt = new DataTransfer();
    dt.items.add(new File([blob], 'image.jpeg', { type: 'image/jpeg' }));
    document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true }));
  });
  await page.waitForFunction(() => !document.querySelector('#panel').classList.contains('disabled'), null, { timeout: 60_000 });
  await expect(page.locator('#strip .thumb .name')).toHaveText([/^Pasted \d{4}-\d\d-\d\d \d\d\.\d\d\.\d\d\.jpg$/]);
  expect(errors).toEqual([]);
});

test('Rate and move on: stars bring up the next photo', async ({ page }) => {
  const errors = await fresh(page);
  await openFolder(page);
  await page.locator('#strip .thumb').first().click();
  await page.keyboard.press('3');
  await expect(current(page)).toHaveText('IMG_9.tif');          // off: stays
  await page.click('#settings');
  await page.check('#ratenext');
  await page.keyboard.press('Escape');
  await page.keyboard.press('4');
  await expect(current(page)).toHaveText('IMG_10.jpg');
  await page.locator('#rating button[data-r="5"]').click();
  await expect(current(page)).toHaveText('IMG_2.jpg');
  expect(await page.locator('#strip .thumb .stars').allTextContents()).toEqual(['★★★★', '★★★★★', '']);
  expect(errors).toEqual([]);
});

test('Copy puts the finished picture on the clipboard (button or Ctrl+C)', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const errors = await fresh(page);
  await openPhoto(page, 'sample.jpg');
  await pickFilm(page, 'Ilford HP5 Plus 400');
  const read = () => page.evaluate(async () => {
    const [it] = await navigator.clipboard.read();
    const bmp = await createImageBitmap(await it.getType('image/png'));
    const c = new OffscreenCanvas(bmp.width, bmp.height), g = c.getContext('2d'); g.drawImage(bmp, 0, 0);
    const d = g.getImageData(0, 0, bmp.width, bmp.height).data; let gray = 0;
    for (let i = 0; i < d.length; i += 4) gray = Math.max(gray, Math.abs(d[i] - d[i + 1]), Math.abs(d[i + 1] - d[i + 2]));
    return { w: bmp.width, h: bmp.height, gray };
  });
  await page.click('#copypic');
  await expect(page.locator('#toast')).toHaveText('Copied. Paste it anywhere.');
  const a = await read();
  expect(a.w).toBeGreaterThan(100);
  expect(Math.max(a.w, a.h)).toBeLessThanOrEqual(2048);
  expect(a.gray).toBeLessThan(12);                    // black and white, as edited
  await page.evaluate(() => navigator.clipboard.writeText('x'));
  await page.locator('#canvas').click();
  await page.keyboard.press('Control+c');
  await expect.poll(() => page.evaluate(async () => (await navigator.clipboard.read())[0].types.join()), { timeout: 30000 }).toBe('image/png');
  expect((await read()).w).toBe(a.w);
  expect(errors).toEqual([]);
});

test('Draw a level line: the photo turns so the line is level, or upright', async ({ page }) => {
  const errors = await fresh(page);
  await openPhoto(page, 'sample.jpg');
  await page.click('.tabs button[data-tab="crop"]');
  const c = await page.locator('#canvas').boundingBox();
  const x = c.x + c.width / 2 - 150, y = c.y + c.height / 2;
  const t5 = Math.tan(5 * Math.PI / 180);
  await page.click('#levelline');
  await expect(page.locator('#levelline')).toHaveClass(/\bon\b/);
  await page.mouse.move(x, y); await page.mouse.down();
  await page.mouse.move(x + 300, y + 300 * t5, { steps: 4 });
  await expect(page.locator('#levelang')).toHaveText('5.0°');
  await page.mouse.up();
  await expect.poll(() => page.inputValue('#s-straighten')).toBe('5');
  await expect(page.locator('#levelline')).not.toHaveClass(/\bon\b/);   // back to cropping
  await expect(page.locator('#levelov')).toBeHidden();
  // an upright that leans: its top to the left by 3°
  await page.click('#levelline');
  const cx = c.x + c.width / 2;
  await page.mouse.move(cx, c.y + 40); await page.mouse.down();
  await page.mouse.move(cx + 200 * Math.tan(3 * Math.PI / 180), c.y + 240, { steps: 4 });
  await page.mouse.up();
  await expect.poll(() => page.inputValue('#s-straighten')).toBe('2');
  expect(errors).toEqual([]);
});

test('Compare ▸ Another look: the edit and another look side by side; Use it swaps it in', async ({ page }) => {
  const errors = await fresh(page);
  await openPhoto(page, 'sample.jpg');
  await pickFilm(page, 'Kodak Portra 400');
  await page.click('#compare');
  await expect(page.locator('#cmpbar')).toBeVisible();
  await expect(page.locator('#splitline')).toBeVisible();          // Original: the split, as before
  await page.click('#cmpbar [data-cmp="look"]');
  await expect(page.locator('#splitline')).toBeHidden();
  await expect(page.locator('#cmpl')).toHaveText('Kodak Portra 400');
  await expect(page.locator('#cmpr')).toHaveText('Tap a look to compare');
  await pickFilm(page, 'Ilford HP5 Plus 400');
  await expect(page.locator('#cmpr')).toHaveText('Ilford HP5 Plus 400 · Use it');
  expect(await onLook(page)).toBe('Kodak Portra 400');             // the edit is unchanged
  // right half grey, left half in colour
  const halves = await page.locator('#canvas').screenshot().then((png) => page.evaluate(async (b64) => {
    const bmp = await createImageBitmap(await (await fetch('data:image/png;base64,' + b64)).blob());
    const c = new OffscreenCanvas(bmp.width, bmp.height), g = c.getContext('2d'); g.drawImage(bmp, 0, 0);
    const sat = (x0) => { const d = g.getImageData(x0, bmp.height * 0.3, bmp.width * 0.4, bmp.height * 0.4).data; let m = 0; for (let i = 0; i < d.length; i += 4) m += Math.max(d[i], d[i + 1], d[i + 2]) - Math.min(d[i], d[i + 1], d[i + 2]); return m / (d.length / 4); };
    return [sat(bmp.width * 0.05), sat(bmp.width * 0.55)];
  }, png.toString('base64')));
  expect(halves[0]).toBeGreaterThan(20);
  expect(halves[1]).toBeLessThan(5);
  await page.click('#cmpuse');
  await expect.poll(() => onLook(page)).toBe('Ilford HP5 Plus 400');
  await expect(page.locator('#cmpr')).toHaveText('Tap a look to compare');
  await page.click('#compare');
  await expect(page.locator('#cmplabels')).toBeHidden();
  expect(errors).toEqual([]);
});

test('Shift while dragging a slider: 10× finer', async ({ page }) => {
  const errors = await fresh(page);
  await openPhoto(page, 'sample.jpg');
  await page.click('.tabs button[data-tab="light"]');
  const s = await page.locator('#s-contrast').boundingBox();
  const mid = s.x + s.width / 2, y = s.y + s.height / 2;
  await page.mouse.move(mid, y); await page.mouse.down();
  await page.keyboard.down('Shift');
  await page.mouse.move(mid + s.width * 0.25, y, { steps: 5 });     // a quarter of the slider: +50 normally
  await page.mouse.up();
  await page.keyboard.up('Shift');
  const v = parseFloat(await page.inputValue('#s-contrast'));
  expect(v).toBeGreaterThan(0.02);
  expect(v).toBeLessThan(0.08);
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

test('search in the help: matches lit where they are, ‹ › and Enter step through them, Esc clears', async ({ page }) => {
  const errors = await fresh(page);
  await page.click('#help');
  const marks = page.locator('.helpbody mark');
  const n = (await page.locator('.helpbody').innerText()).toLowerCase().split('straighten').length - 1;
  expect(n).toBeGreaterThan(2);
  await page.fill('#helpq', 'Straighten');
  await expect(marks).toHaveCount(n);
  await expect(page.locator('#helpn')).toHaveText(`1 of ${n}`);
  await expect(page.locator('.helpbody mark.cur')).toHaveCount(1);
  await expect(page.locator('.helpbody mark.cur')).toBeInViewport();
  await page.click('#helpnext');
  await expect(page.locator('#helpn')).toHaveText(`2 of ${n}`);
  await expect(marks.nth(1)).toHaveClass(/cur/);
  await page.click('#helpprev'); await page.click('#helpprev');
  await expect(page.locator('#helpn')).toHaveText(`${n} of ${n}`);           // round to the last
  await page.locator('#helpq').press('Enter');
  await expect(page.locator('#helpn')).toHaveText(`1 of ${n}`);
  await expect(page.locator('#helpdlg')).toBeVisible();                      // Enter doesn't close the help
  await page.fill('#helpq', 'zzqx');
  await expect(page.locator('#helpn')).toHaveText('Not found');
  await expect(page.locator('#helpnext')).toBeHidden();
  await page.locator('#helpq').press('Escape');                              // first Esc: clears the search
  await expect(page.locator('#helpq')).toHaveValue('');
  await expect(page.locator('#helpdlg')).toBeVisible();
  await page.fill('#helpq', 'export');
  await expect(marks.first()).toBeVisible();
  const text = await page.locator('.helpbody').innerText();
  await page.keyboard.press('Escape'); await page.keyboard.press('Escape');  // clear, then close
  await expect(page.locator('#helpdlg')).toBeHidden();
  await page.click('#help');
  await expect(marks).toHaveCount(0);                                       // the text is as it was
  expect(await page.locator('.helpbody').innerText()).toBe(text);
  await page.keyboard.press('Control+f');
  await expect(page.locator('#helpq')).toBeFocused();
  expect(errors).toEqual([]);
});

// v1.20.1: the tabs stay at the top of the panel on a computer too, so the next tab is a tap away; a tab opened
// for the first time starts right under them
test('tabs stay at the top of the panel while it scrolls (computer)', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 951 });
  const errors = await fresh(page);
  await openPhoto(page);
  await page.click('.tabs button[data-tab=light]');
  await page.evaluate(() => { document.querySelector('#panel').scrollTop = 900; });
  await page.waitForTimeout(200);
  const at = () => page.evaluate(() => {
    const p = document.querySelector('#panel'), t = document.querySelector('#panel > .tabs');
    return { dy: Math.round(t.getBoundingClientRect().top - p.getBoundingClientRect().top), stuck: t.classList.contains('stuck'), st: p.scrollTop };
  });
  const a = await at();
  expect(a.st).toBeGreaterThan(100);
  expect(a.dy).toBeLessThanOrEqual(1);
  expect(a.stuck).toBe(true);
  await page.click('.tabs button[data-tab=color]');
  const gap = await page.evaluate(() => document.querySelector('#tab-color').getBoundingClientRect().top - document.querySelector('#panel > .tabs').getBoundingClientRect().bottom);
  expect(Math.round(gap)).toBe(10);                          // the Color tab from its top
  await page.click('.tabs button[data-tab=light]');
  expect((await at()).st).toBe(a.st);                        // back where Light was
  await page.evaluate(() => { document.querySelector('#panel').scrollTop = 0; });
  await page.waitForTimeout(200);
  expect((await at()).stuck).toBe(false);
  expect(errors).toEqual([]);
});
