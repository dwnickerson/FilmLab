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

test('Open folder: every photo inside, in folder order, hidden and sidecar files skipped', async ({ page }) => {
  const errors = await fresh(page);
  await expect(page.locator('#openfolder')).toBeAttached();
  await page.setInputFiles('#openfolder', require('path').join(__dirname, 'fixtures', 'folder'));
  await page.waitForFunction(() => !document.querySelector('#panel').classList.contains('disabled'), null, { timeout: 60_000 });
  await expect(page.locator('#strip .thumb')).toHaveCount(3);
  // numeric order within the folder: IMG_9 before IMG_10, then the subfolder
  expect(await page.locator('#strip .thumb .name').allTextContents()).toEqual(['IMG_9.tif', 'IMG_10.jpg', 'IMG_2.jpg']);
  await expect(page.locator('#toast')).toContainText('3 photos from folder');
  expect(errors).toEqual([]);
});

test('Open folder in Chrome uses showDirectoryPicker (no "upload" prompt)', async ({ page }) => {
  await fresh(page);
  // a stand-in for the browser's folder picker: the fixtures folder as directory handles
  const dir = require('path').join(__dirname, 'fixtures', 'folder');
  const tree = (d) => fs.readdirSync(d, { withFileTypes: true }).map((x) => x.isDirectory()
    ? { name: x.name, kind: 'directory', children: tree(require('path').join(d, x.name)) }
    : { name: x.name, kind: 'file', b64: fs.readFileSync(require('path').join(d, x.name)).toString('base64') });
  await page.evaluate((t) => {
    const handle = (n) => n.kind === 'directory'
      ? { name: n.name, kind: 'directory', async *entries() { for (const c of n.children) yield [c.name, handle(c)]; } }
      : { name: n.name, kind: 'file', getFile: async () => new File([Uint8Array.from(atob(n.b64), (c) => c.charCodeAt(0))], n.name) };
    window.showDirectoryPicker = async () => handle({ name: 'folder', kind: 'directory', children: t });
  }, tree(dir));
  await page.click('.bar .folderbtn');
  await page.waitForFunction(() => !document.querySelector('#panel').classList.contains('disabled'), null, { timeout: 60_000 });
  await expect(page.locator('#strip .thumb .name')).toHaveText(['IMG_9.tif', 'IMG_10.jpg', 'IMG_2.jpg']);
});

test('a JPEG with no file type still opens (Firefox gives folder files none)', async ({ page }) => {
  await fresh(page);
  const buffer = fs.readFileSync(require('path').join(__dirname, 'fixtures', 'sample.jpg'));
  await page.setInputFiles('#open', { name: 'typeless.jpg', mimeType: '', buffer });
  await page.waitForFunction(() => !document.querySelector('#panel').classList.contains('disabled'), null, { timeout: 60_000 });
  await expect(page.locator('#strip .thumb .name')).toHaveText(['typeless.jpg']);
});

test('film search finds looks across groups, ignoring dashes and case', async ({ page }) => {
  await fresh(page);
  await openPhoto(page);
  const visible = () => page.evaluate(() => [...document.querySelectorAll('#films .film')].filter((b) => !b.hidden).map((b) => b.title.replace(/ · ISO \d+$/, '')));
  await page.click('#filmkinds button[data-kind=slide]');          // a group that has no Tri-X in it
  await page.fill('#filmsearch', 'trix');
  const trix = await visible();
  expect(trix.length).toBeGreaterThan(2);
  expect(trix.every((n) => /tri-x/i.test(n))).toBe(true);
  await expect(page.locator('#kindcount')).toContainText('match');
  await page.fill('#filmsearch', 'tmax 3200');
  expect((await visible()).every((n) => /t-max.*3200/i.test(n))).toBe(true);
  await page.fill('#filmsearch', 'double x cinema');                 // group names count too
  expect(await visible()).toEqual(['Eastman Double-X 5222 → 2302 print']);
  await page.press('#filmsearch', 'Enter');                          // Enter picks the first match
  await expect(page.locator('#films .film.on, #films .film[aria-pressed=true]').first()).toHaveAttribute('title', /2302/);
  await page.fill('#filmsearch', 'zzzz');
  await expect(page.locator('#kindcount')).toHaveText('No look matches');
  await page.press('#filmsearch', 'Escape');                         // Escape clears it: back to the group
  expect(await page.inputValue('#filmsearch')).toBe('');
  expect((await visible()).length).toBeGreaterThan(5);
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
