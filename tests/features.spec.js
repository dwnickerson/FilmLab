// v1.3: grid, contact sheet, Lightroom presets, range masks, colour grading, .cube export, vignette.
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const { fixture, fresh, openPhoto, canvasFingerprint, diff } = require('./helpers');

// colours of the photo at points given as fractions of the photo (sample.jpg fits the canvas)
async function photoAt(page, pts) {
  const png = await page.locator('#canvas').screenshot();
  return page.evaluate(async ({ b64, pts }) => {
    const load = async (u) => createImageBitmap(await (await fetch(u)).blob());
    const shot = await load('data:image/png;base64,' + b64), orig = await load('tests/fixtures/sample.jpg');
    const c = new OffscreenCanvas(shot.width, shot.height), g = c.getContext('2d');
    g.drawImage(shot, 0, 0);
    const ar = orig.width / orig.height, W = shot.width, H = shot.height, pad = 8;
    let w = W - 2 * pad, h = w / ar;
    if (h > H - 2 * pad) { h = H - 2 * pad; w = h * ar; }
    const x0 = (W - w) / 2, y0 = (H - h) / 2;
    return pts.map(([u, v]) => [...g.getImageData(Math.round(x0 + u * w), Math.round(y0 + v * h), 1, 1).data.slice(0, 3)]);
  }, { b64: png.toString('base64'), pts });
}
const RED = [0.13, 0.78], GREEN = [0.42, 0.78], BLUE = [0.56, 0.78], MID = [0.5, 0.5], CORNER = [0.02, 0.04];
const slide = async (page, id, v) => {
  await page.locator(id).scrollIntoViewIfNeeded();
  await page.fill(id, String(v));
  await page.dispatchEvent(id, 'input'); await page.dispatchEvent(id, 'change');
  await page.waitForTimeout(400);
};
const tab = (page, t) => page.click(`.tabs button[data-tab=${t}]`);

test('vignette darkens the edges of the crop, not the middle', async ({ page }) => {
  const errors = await fresh(page);
  await openPhoto(page);
  const [mid0, corner0] = await photoAt(page, [MID, CORNER]);
  await page.click('[data-fold=vig2]');
  await slide(page, '#s-vigAmount', -0.8);
  const [mid1, corner1] = await photoAt(page, [MID, CORNER]);
  expect(diff(mid0, mid1)).toBeLessThan(4);
  expect(corner0[2] - corner1[2]).toBeGreaterThan(40);
  expect(errors).toEqual([]);
});

test('black & white uses the mixer, and colour grading tints', async ({ page }) => {
  const errors = await fresh(page);
  await openPhoto(page);
  await tab(page, 'color');
  await page.check('#bw');
  await page.waitForTimeout(400);
  const [red, blue] = await photoAt(page, [RED, BLUE]);
  for (const c of [red, blue]) expect(Math.max(...c) - Math.min(...c)).toBeLessThan(4);
  await expect(page.locator('#mixhead')).toHaveText('Black & white mix');
  // the red band lighter: the red patch turns lighter grey
  await page.click('#bands button[title=Red]');
  await slide(page, '#x-2', 1);
  const [red2] = await photoAt(page, [RED]);
  expect(red2[0] - red[0]).toBeGreaterThan(15);
  await page.uncheck('#bw');
  // grading: a blue push on the whole picture
  const before = await canvasFingerprint(page);
  await page.locator('#wheels').scrollIntoViewIfNeeded();
  const w = await page.locator('.wheel').nth(3).boundingBox();
  await page.mouse.click(w.x + w.width * 0.275, w.y + w.height * 0.11);    // 240°: blue
  await page.waitForTimeout(400);
  const after = await canvasFingerprint(page);
  expect(after[2] - before[2]).toBeGreaterThan(5);
  expect(after[0] - before[0]).toBeLessThan(0);
  // older edits' split toning is the shadows and highlights wheels
  const g = await page.evaluate(async () => (await import('./js/renderer.js')).gradeOf({ tone: [220, 0.5, 40, 0.3, 0.2] }));
  expect(g).toMatchObject({ shadows: [220, 0.5, 0], highs: [40, 0.3, 0], blend: 0.5, balance: -0.2 });
  expect(errors).toEqual([]);
});

test('range mask: a filter that only changes the picked colour', async ({ page }) => {
  const errors = await fresh(page);
  await openPhoto(page);
  const [red0, green0, blue0] = await photoAt(page, [RED, GREEN, BLUE]);
  await tab(page, 'local');
  await page.click('#addgrad');
  await page.check('#maskinv');
  await slide(page, '#m-exposure', -2);
  const box = await page.locator('#canvas').boundingBox();
  // tap the blue patch with Pick a color: its screen position from the photo box
  const ar = await page.evaluate(async () => { const b = await createImageBitmap(await (await fetch('tests/fixtures/sample.jpg')).blob()); return b.width / b.height; });
  let w = box.width - 16, h = w / ar; if (h > box.height - 16) { h = box.height - 16; w = h * ar; }
  await page.click('#rangepick');
  await page.mouse.click(box.x + (box.width - w) / 2 + BLUE[0] * w, box.y + (box.height - h) / 2 + BLUE[1] * h);
  await page.waitForTimeout(500);
  await expect(page.locator('#rangeswatch')).toBeVisible();
  const [red1, green1, blue1] = await photoAt(page, [RED, GREEN, BLUE]);
  expect(diff(red0, red1)).toBeLessThan(4);
  expect(diff(green0, green1)).toBeLessThan(4);
  expect(blue0[2] - blue1[2]).toBeGreaterThan(50);
  expect(errors).toEqual([]);
});

const cubeRows = (t) => t.split('\n').filter((l) => /^[\d.]+ [\d.]+ [\d.]+$/.test(l)).map((l) => l.split(' ').map(Number));
async function saveCube(page) {
  await page.click('#export');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#excube')]);
  await page.keyboard.press('Escape');
  return { name: dl.suggestedFilename(), text: fs.readFileSync(await dl.path(), 'utf8') };
}

test('.cube LUT: no edit is the identity, a look matches what is shown', async ({ page }) => {
  const errors = await fresh(page);
  await openPhoto(page);
  const N = 33, id = cubeRows((await saveCube(page)).text);
  expect(id).toHaveLength(N ** 3);
  let maxe = 0;
  id.forEach((v, i) => { maxe = Math.max(maxe, Math.abs(v[0] - (i % N) / 32), Math.abs(v[1] - (Math.floor(i / N) % N) / 32), Math.abs(v[2] - Math.floor(i / N / N) / 32)); });
  expect(maxe * 255).toBeLessThan(1);

  await page.evaluate(() => [...document.querySelectorAll('#films .film')].find((x) => x.title.startsWith('Kodak Portra 400')).click());
  await page.waitForTimeout(600);
  const { name, text } = await saveCube(page);
  expect(name).toBe('sample-Kodak-Portra-400.cube');
  expect(text).toMatch(/^TITLE "Kodak Portra 400 \(sample\)"/);
  expect(text).toMatch(/\nLUT_3D_SIZE 33\n/);
  const T = cubeRows(text);
  const look = (rgb) => {      // trilinear lookup
    const x = rgb.map((v) => (v / 255) * 32), i = x.map((v) => Math.min(31, Math.floor(v))), f = x.map((v, k) => v - i[k]);
    const out = [0, 0, 0];
    for (let a = 0; a < 2; a++) for (let b = 0; b < 2; b++) for (let c = 0; c < 2; c++) {
      const wt = (a ? f[0] : 1 - f[0]) * (b ? f[1] : 1 - f[1]) * (c ? f[2] : 1 - f[2]);
      const v = T[((i[2] + c) * N + i[1] + b) * N + i[0] + a];
      for (let k = 0; k < 3; k++) out[k] += wt * v[k];
    }
    return out.map((v) => v * 255);
  };
  const shown = await photoAt(page, [RED, GREEN, BLUE]);
  const orig = await page.evaluate(async (pts) => {
    const b = await createImageBitmap(await (await fetch('tests/fixtures/sample.jpg')).blob());
    const g = new OffscreenCanvas(b.width, b.height).getContext('2d'); g.drawImage(b, 0, 0);
    return pts.map(([u, v]) => [...g.getImageData(Math.round(u * b.width), Math.round(v * b.height), 1, 1).data.slice(0, 3)]);
  }, [RED, GREEN, BLUE]);
  orig.forEach((o, k) => expect(diff(look(o), shown[k])).toBeLessThan(6));
  expect(errors).toEqual([]);
});

test('grid view and contact sheet', async ({ page }) => {
  const errors = await fresh(page);
  await page.setInputFiles('#openfolder', path.join(__dirname, 'fixtures', 'folder'));
  await expect(page.locator('#strip .thumb')).toHaveCount(3, { timeout: 60_000 });
  await page.waitForTimeout(1000);
  await page.keyboard.press('g');
  await expect(page.locator('body')).toHaveClass(/grid/);
  await expect(page.locator('#viewer')).toBeHidden();
  expect((await page.locator('#strip .thumb').first().boundingBox()).height).toBeGreaterThan(130);
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('.thumb.current .name')).toHaveText('IMG_10.jpg');
  await page.keyboard.press('4');
  await expect(page.locator('.thumb.current .stars')).toHaveText('★★★★');
  await page.locator('#strip .thumb').nth(2).dblclick();
  await expect(page.locator('body')).not.toHaveClass(/grid/);
  await expect(page.locator('.thumb.current .name')).toHaveText('IMG_2.jpg');

  await page.click('#contactsel');
  await expect(page.locator('#contactdlg')).toBeVisible();
  await expect(page.locator('#ctwhat')).toHaveValue('photos');
  await expect(page.locator('#ctlooksrow')).toBeHidden();
  await expect(page.locator('#ctnote')).toHaveText('3 photos on 1 sheet.');
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 60_000 }), page.click('#ctgo')]);
  expect(dl.suggestedFilename()).toMatch(/^contact-sheet-\d{4}-\d\d-\d\d\.jpg$/);
  const size = await page.evaluate(async (b64) => { const b = await createImageBitmap(await (await fetch('data:image/jpeg;base64,' + b64)).blob()); return [b.width, b.height]; },
    fs.readFileSync(await dl.path()).toString('base64'));
  expect(size).toEqual([3508, 2480]);
  await expect(page.locator('#toast')).toHaveText('Contact sheet of 3 photos.');
  expect(errors).toEqual([]);
});

test('film test: one photo in looks ticked in a list, 12 large frames to a sheet, no copies', async ({ page }) => {
  const errors = await fresh(page);
  await openPhoto(page);
  await page.click('#contactsel');
  await page.selectOption('#ctwhat', 'looks');
  await expect(page.locator('#ctwhat option[value=looks]')).toHaveText('This photo in different film looks (sample.jpg)');
  await page.selectOption('#ctlooks', 'fav');
  await expect(page.locator('#ctnote')).toContainText('No favorites yet');
  await expect(page.locator('#ctgo')).toBeDisabled();
  // one group: every black-and-white look (25 since v1.21.2), 12 a sheet -> more than one sheet
  await page.selectOption('#ctlooks', 'group');
  await page.selectOption('#ctgroup', 'bw');
  await page.selectOption('#ctper', '12');
  await expect(page.locator('#ctnote')).toContainText(/^\d+ looks on 3 sheets \(in one \.zip\)/);
  // tick three looks found by search
  await page.selectOption('#ctlooks', 'pick');
  await page.fill('#ctsearch', 'portra 400');
  await expect(page.locator('#ctlist label:not([hidden])').first()).toBeVisible();
  await page.locator('#ctlist label:not([hidden]) input').first().check();
  await page.fill('#ctsearch', 'vision3 500t');
  await page.locator('#ctlist label:not([hidden]) input').first().check();
  await page.fill('#ctsearch', 'hp5');
  await page.locator('#ctlist label:not([hidden]) input').first().check();
  await expect(page.locator('#ctcount')).toHaveText('3 ticked');
  await page.selectOption('#ctper', '12');
  await expect(page.locator('#ctnote')).toContainText('3 looks on 1 sheet. Your other edits');
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 60_000 }), page.click('#ctgo')]);
  expect(dl.suggestedFilename()).toMatch(/^film-test-sample-\d{4}-\d\d-\d\d\.jpg$/);
  const size = await page.evaluate(async (b64) => { const b = await createImageBitmap(await (await fetch('data:image/jpeg;base64,' + b64)).blob()); return [b.width, b.height]; },
    fs.readFileSync(await dl.path()).toString('base64'));
  expect(size).toEqual([3508, 2480]);
  await expect(page.locator('#toast')).toHaveText('Film test of 3 looks.');
  // still one photo in the library, and its own edit is unchanged
  await expect(page.locator('#strip .thumb')).toHaveCount(1);
  expect(await page.evaluate(() => document.querySelector('#films .film.on')?.title)).toBe('No film');
  // the choices come back next time
  await page.click('#contactsel');
  await expect(page.locator('#ctwhat')).toHaveValue('looks');
  await expect(page.locator('#ctlooks')).toHaveValue('pick');
  await expect(page.locator('#ctper')).toHaveValue('12');
  await expect(page.locator('#ctcount')).toHaveText('3 ticked');
  expect(errors).toEqual([]);
});

test('a film test shows its progress while it is made (the page gets to draw between frames)', async ({ page }) => {
  const errors = await fresh(page);
  await openPhoto(page);
  await page.click('#contactsel');
  await page.selectOption('#ctwhat', 'looks');
  await page.selectOption('#ctlooks', 'group');
  await page.selectOption('#ctgroup', 'bw');
  await page.selectOption('#ctper', '12');                           // 25 looks: 3 sheets
  // what the page shows, sampled on its own timer: it only runs when the page isn't busy
  await page.evaluate(() => { window.__seen = new Set(); setInterval(() => { if (!document.querySelector('#busy').hidden) window.__seen.add(document.querySelector('#busytext').textContent); }, 20); });
  await Promise.all([page.waitForEvent('download', { timeout: 120_000 }), page.click('#ctgo')]);
  const seen = await page.evaluate(() => [...window.__seen]);
  expect(seen.filter((t) => /^Film test: \d+ of \d+$/.test(t)).length).toBeGreaterThan(3);
  expect(seen).toContain('Film test: saving sheet 2 of 3…');
  expect(seen).toContain('Film test: putting the sheets in a .zip…');
  expect(errors).toEqual([]);
});

test('Lightroom presets: a .zip of .xmp and .lrtemplate files becomes presets', async ({ page }) => {
  const errors = await fresh(page);
  await openPhoto(page);
  await page.setInputFiles('#presets input[type=file]', fixture('presets.zip'));
  await expect(page.locator('#toast')).toContainText('Imported 3 presets');
  await expect(page.locator('#toast')).toContainText('grain');
  await expect(page.locator('#presets button.preset')).toHaveText(['Test Mono Red Filter', 'Test Warm Grade', 'Test Faded']);
  await page.click('#presets button.preset >> text=Test Mono Red Filter');
  await page.waitForTimeout(500);
  const [red, blue] = await photoAt(page, [RED, BLUE]);
  for (const c of [red, blue]) expect(Math.max(...c) - Math.min(...c)).toBeLessThan(4);
  expect(red[0]).toBeGreaterThan(blue[0] + 30);          // red filter: red light, blue dark
  await tab(page, 'color');
  await expect(page.locator('#bw')).toBeChecked();
  await tab(page, 'film');
  await expect(page.locator('#s-vigAmount')).toHaveValue('-0.3');
  await page.click('#presets button.preset >> text=Test Warm Grade');
  await tab(page, 'color');
  await expect(page.locator('#bw')).not.toBeChecked();
  await expect(page.locator('#s-temp')).toHaveValue('0.2');
  // a single preset dropped or opened like a photo is imported too
  await page.setInputFiles('#open', path.join(__dirname, 'fixtures', 'presets', 'Test Warm Grade.xmp'));
  await expect(page.locator('#toast')).toContainText('Imported 1 preset');
  await expect(page.locator('#presets button.preset')).toHaveCount(3);
  expect(errors).toEqual([]);
});
