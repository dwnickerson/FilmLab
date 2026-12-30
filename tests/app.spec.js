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
  expect(await visible()).toEqual(['Kodak Tri-X 400']);   // one look per film since v1.21.1
  await expect(page.locator('#kindcount')).toContainText('match');
  await page.fill('#filmsearch', 'tmax 3200');
  expect((await visible()).every((n) => /t-max.*3200/i.test(n))).toBe(true);
  await page.fill('#filmsearch', 'double x 2302 cinema');            // group names count too
  expect(await visible()).toEqual(['Kodak Double-X 5222 · 2302 print']);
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
  await pickFilm(page, 'Fujifilm Velvia 50');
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

test('no two looks are the same table; a dropped copy\'s favorite moves to its twin; Kodak 2238 sees blue (v1.21.0)', async ({ page }) => {
  const errors = await fresh(page);
  await page.evaluate(() => localStorage.setItem('filmlab.favs', JSON.stringify(['gmic-negative-old-ilford-delta-3200', 'portra400'])));
  await page.reload();
  await expect(page.locator('#kindcount')).toHaveText(`${FILMS.length} looks`);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('filmlab.favs')))).toEqual(['delta3200', 'portra400']);
  const got = await page.evaluate(async () => {
    const meta = await (await fetch('data/films.json')).json();
    const img = await createImageBitmap(await (await fetch('data/films.png')).blob());
    const c = new OffscreenCanvas(img.width, img.height), g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(img, 0, 0);
    const G = meta.grid, seen = new Map(), same = [];
    for (const f of meta.films) {
      const x = (f.index % meta.cols) * G * G, y = Math.floor(f.index / meta.cols) * G;
      const d = g.getImageData(x, y, G * G, G).data;
      let h = 0; for (let i = 0; i < d.length; i += 7) h = (h * 31 + d[i]) >>> 0;
      const k = h + ':' + d.length;
      if (seen.has(k)) same.push(seen.get(k) + ' = ' + f.name); else seen.set(k, f.name);
    }
    // 2238: a blue and a red of the same strength (around mid grey on the grid): the blue comes out far lighter
    const f = meta.films.find((q) => q.key === 'sfl-kodak-2238');
    const at = (r, gg, b) => { const x = (f.index % meta.cols) * G * G + b * G + r, y = Math.floor(f.index / meta.cols) * G + gg; return g.getImageData(x, y, 1, 1).data[0]; };
    // Kodachrome 25 (v1.21.3), made from Kodak's E-55: a light grey stays grey (the old table turned it blue)
    const k = meta.films.find((q) => q.key === meta.same.kodachrome25);
    const x = (k.index % meta.cols) * G * G + 22 * G + 22, y = Math.floor(k.index / meta.cols) * G + 22;
    const grey = [...g.getImageData(x, y, 1, 1).data.slice(0, 3)];
    return { same, dropped: Object.keys(meta.same || {}), f: f && { name: f.name, kind: f.kind, mono: f.mono }, blue: at(10, 10, 18), red: at(18, 10, 10), mid: at(15, 15, 15), light: at(19, 19, 19),
      k25: { key: k.key, name: k.name, kind: k.kind, iso: k.iso }, grey };
  });
  expect(got.same).toEqual([]);
  // one look per film (v1.21.1): no two names for the same film, and old keys go to the look kept
  const film = (n) => n.toLowerCase().replace(/\((g'mic|alt|datasheet)\)|fujichrome|fujicolor|fujifilm|kodak|ilford|plus|[^a-z0-9]/g, '');
  const names = FILMS.map((f) => film(f.name));
  expect(names.filter((n, i) => names.indexOf(n) !== i)).toEqual([]);
  // one naming (v1.21.2): no note of where a look came from
  expect(FILMS.filter((f) => /\((datasheet|approximate|g'mic|alt|picturefx)\)/i.test(f.name)).map((f) => f.name)).toEqual([]);
  // one group per look (v1.21.2): every tile is in exactly one group
  expect(await page.locator('#films .film').evaluateAll((t) => t.filter((x) => x.dataset.kind.includes(' ')).map((x) => x.title))).toEqual([]);
  expect(got.dropped.length).toBeGreaterThanOrEqual(21);
  expect(got.f).toEqual({ name: 'Kodak 2238', kind: 'cine', mono: true });
  expect(got.blue).toBeGreaterThan(got.red + 60);
  // 2238 not too dark (v1.22.1; it gave 18% grey 21): a grey a little over the middle comes out near the middle, and a
  // light grey (~sRGB 195) keeps detail, below white, as in the owner's own 2238 scans
  expect(got.mid).toBeGreaterThan(80); expect(got.mid).toBeLessThan(150);
  expect(got.light).toBeLessThan(246);
  expect(got.k25).toEqual({ key: 'spk-kodak_kodachrome_25', name: 'Kodak Kodachrome 25', kind: 'slide', iso: 25 });
  expect(got.grey[2]).toBeLessThanOrEqual(got.grey[0] + 4);
  expect(errors).toEqual([]);
});

test('looks are in A to Z order, numbers as numbers (v1.21.4)', async ({ page }) => {
  const errors = await fresh(page);
  await expect(page.locator('#films .film')).toHaveCount(FILMS.length + 1);
  const names = await page.locator('#films .film').evaluateAll((t) => t.slice(1).map((x) => x.title.replace(/ · ISO \d+$/, '')));
  expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, 'en', { numeric: true, sensitivity: 'base' })));
  const k = names.filter((n) => /^Kodak Kodachrome \d+$/.test(n));   // the films, not their prints (v1.26.0: dye transfer)
  expect(k).toEqual(['Kodak Kodachrome 25', 'Kodak Kodachrome 64', 'Kodak Kodachrome 200']);
  expect(names.indexOf(k[1])).toBe(names.indexOf(k[0]) + 1);
  expect(names[names.indexOf(k[1]) + 1]).toBe('Kodak Kodachrome 64 · dye transfer print');   // a print right after its film
  expect(errors).toEqual([]);
});

test('every film has its speed, one way of naming prints, the makers\' names (v1.21.5)', async ({ page }) => {
  const errors = await fresh(page);
  await page.evaluate(() => localStorage.setItem('filmlab.favs', JSON.stringify(['superia400'])));
  await page.reload();
  await expect(page.locator('#films .film')).toHaveCount(FILMS.length + 1);
  // Superia 400 was renamed X-TRA 400 by Fujifilm: one film, the measured look kept, a favorite moved over
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('filmlab.favs')))).toEqual(['spk-fujifilm_xtra_400']);
  expect(FILMS.find((f) => f.name === 'Fujifilm Superia 400')).toBeUndefined();
  // every real film shows its ISO (the Fujifilm camera simulations aren't films)
  expect(FILMS.filter((f) => !f.iso && !f.key.startsWith('gmic-fujixtransiii-')).map((f) => f.name)).toEqual([]);
  const iso = (n) => FILMS.find((f) => f.name === n).iso;
  expect([iso('Ilford HP5 Plus 400'), iso('Fujifilm FP-100C'), iso('Fujifilm FP-3000B'), iso('Polaroid 665'), iso('Polaroid PX-680')]).toEqual([400, 100, 3000, 80, 640]);
  // every look starts with its maker, by the film's usual short name (the owner, v1.22.3): Kodak 2238, not Kodak's long
  // data-sheet name; Double-X under Kodak, not its Eastman brand
  expect(FILMS.filter((f) => !/^(Agfa|CineStill|Fujifilm|Ilford|Kodak|Lomography|Polaroid|Rollei) /.test(f.name)).map((f) => f.name)).toEqual([]);
  expect(FILMS.filter((f) => f.name.split(' · ')[0].length > 32).map((f) => f.name)).toEqual([]);   // the film part (prints add the paper)
  // and the tiles show it whole, maker included ("who makes APX 25?")
  await expect(page.locator('#films .film[title^="Agfa APX 25"] span')).toHaveText('Agfa APX 25');
  // prints: "film · paper print", never "→" or "on"
  const prints = FILMS.filter((f) => /print/.test(f.name)).map((f) => f.name);
  expect(prints.filter((n) => !/^.+ · .+ print( \(pre-flashed\))?$/.test(n))).toEqual([]);
  expect(prints).toContain('Kodak Portra 400 · Kodak Supra Endura print');
  expect(prints).toContain('Kodak Vision3 50D · 2383 print');
  // the Fujifilm cameras' own names
  const fuji = FILMS.filter((f) => f.key.startsWith('gmic-fujixtransiii-')).map((f) => f.name);
  for (const n of ['Fujifilm PROVIA/Standard', 'Fujifilm Velvia/Vivid', 'Fujifilm ASTIA/Soft', 'Fujifilm PRO Neg. Hi', 'Fujifilm ACROS+Ye Filter', 'Fujifilm Monochrome']) expect(fuji).toContain(n);
  for (const n of ['Kodak Portra 800HC', 'Kodak Elite Chrome 100 X-Pro', 'Kodak Ektachrome E100']) expect(FILMS.map((f) => f.name)).toContain(n);
  expect(errors).toEqual([]);
});

test('Fujifilm camera: the cameras\' film simulations only in their own group (v1.21.0)', async ({ page }) => {
  const errors = await fresh(page);
  const fuji = FILMS.filter((f) => f.key.startsWith('gmic-fujixtransiii-'));
  expect(fuji.length).toBe(15);
  await openPhoto(page, 'sample.jpg');
  const kinds = page.locator('#filmkinds button');
  await expect(kinds.filter({ hasText: 'Fujifilm camera' })).toHaveCount(1);
  const order = await kinds.evaluateAll((b) => b.map((x) => x.dataset.kind).filter(Boolean));
  expect(order.indexOf('fuji')).toBe(order.indexOf('ir') + 1);
  await kinds.filter({ hasText: 'Fujifilm camera' }).click();
  const shown = await page.locator('#films .film:not([hidden])').evaluateAll((t) => t.map((x) => x.dataset.key).filter(Boolean));
  expect(shown.sort()).toEqual(fuji.map((f) => f.key).sort());
  for (const g of ['neg', 'slide', 'bw']) {
    await page.click(`#filmkinds button[data-kind="${g}"]`);
    expect(await page.locator('#films .film:not([hidden])').evaluateAll((t) => t.filter((x) => /fujixtransiii/.test(x.dataset.key)).length)).toBe(0);
  }
  expect(errors).toEqual([]);
});
