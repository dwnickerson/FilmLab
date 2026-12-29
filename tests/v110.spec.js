// v1.10: half-frame diptych export (two photos side by side, each an upright 3:4, in a border with a caption).
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const { fresh, openPhoto } = require('./helpers');

// width, height and a few pixels of a JPEG, decoded by the browser
const look = (page, buf) => page.evaluate(async (b64) => {
  const b = await createImageBitmap(await (await fetch('data:image/jpeg;base64,' + b64)).blob());
  const c = new OffscreenCanvas(b.width, b.height), g = c.getContext('2d');
  g.drawImage(b, 0, 0);
  const at = (x, y) => [...g.getImageData(x, y, 1, 1).data.slice(0, 3)];
  // the caption band under the photos: is there amber (black border) or dark grey (white border) text in it?
  const band = g.getImageData(0, Math.round(b.height * 0.86), b.width, Math.round(b.height * 0.12)).data;
  let amber = 0, grey = 0;
  for (let i = 0; i < band.length; i += 4) {
    const [r, gg, bl] = [band[i], band[i + 1], band[i + 2]];
    if (r > 150 && gg > 80 && gg < 190 && bl < 110) amber++;
    if (r < 110 && Math.abs(r - gg) < 12 && Math.abs(gg - bl) < 12) grey++;
  }
  return { w: b.width, h: b.height, corner: at(2, 2), amber, grey };
}, buf.toString('base64'));

test('half-frame diptych: photos in pairs, black or white border, caption, an odd one on its own', async ({ page }) => {
  const errors = await fresh(page);
  await page.setInputFiles('#openfolder', path.join(__dirname, 'fixtures', 'folder'));
  await expect(page.locator('#strip .thumb')).toHaveCount(3, { timeout: 60_000 });
  await page.waitForTimeout(800);

  // one photo: no layout choice
  await page.click('#export');
  await expect(page.locator('#exlayoutrow')).toBeHidden();
  await page.click('#excancel');

  // three photos: two diptychs in a .zip, the last photo on its own
  await page.click('#selall');
  await page.click('#exportsel');
  await expect(page.locator('#exlayoutrow')).toBeVisible();
  await page.selectOption('#exformat', 'jpeg');
  await page.selectOption('#exsize', '2048');
  await page.selectOption('#exlayout', 'halfframe');
  await page.selectOption('#exigbg', 'black');
  await expect(page.locator('#exlayoutnote')).toContainText('2 diptychs, the last photo on its own');
  await expect(page.locator('#excaprow')).toBeHidden();
  await expect(page.locator('#exigbgrow')).toBeVisible();
  // 16-bit TIFF can't be a diptych: the choice is off and says why
  await page.selectOption('#exformat', 'tiff16');
  await expect(page.locator('#exlayout')).toBeDisabled();
  await expect(page.locator('#exlayoutnote')).toHaveText('A half-frame diptych can be saved as JPEG, AVIF or WebP.');
  await page.selectOption('#exformat', 'jpeg');
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 120_000 }), page.click('#exgo')]);
  const { unzipSync } = await import('../vendor/fflate/fflate.js');
  const files = unzipSync(fs.readFileSync(await dl.path()));
  const names = Object.keys(files);
  expect(names).toHaveLength(2);
  for (const n of names) expect(n).toMatch(/-halfframe\.jpg$/);
  const pair = await look(page, Buffer.from(files[names[0]])), single = await look(page, Buffer.from(files[names[1]]));
  expect(Math.abs(pair.w - 2048)).toBeLessThanOrEqual(2);            // the size is the width of the pair
  expect(pair.h).toBeGreaterThan(pair.w * 0.66); expect(pair.h).toBeLessThan(pair.w * 0.76);
  expect(single.h).toBe(pair.h);                                     // the odd one: one half, same height
  expect(single.w).toBeLessThan(pair.w * 0.6);
  expect(Math.max(...pair.corner)).toBeLessThan(20);                 // black border
  expect(pair.amber).toBeGreaterThan(200);                           // amber caption text

  // two photos and a white border: one file, not a zip
  await page.locator('#strip .thumb').nth(2).locator('input').uncheck();
  await page.click('#export');                                       // the top Export button takes the ticked photos too
  await expect(page.locator('#exportn')).toHaveText('2 photos');
  await expect(page.locator('#exlayout')).toHaveValue('halfframe');  // remembered
  await expect(page.locator('#exlayoutnote')).toContainText('1 diptych.');
  await page.selectOption('#exigbg', 'white');
  const [dl2] = await Promise.all([page.waitForEvent('download', { timeout: 120_000 }), page.click('#exgo')]);
  expect(dl2.suggestedFilename()).toMatch(/-halfframe\.jpg$/);
  const white = await look(page, fs.readFileSync(await dl2.path()));
  expect(Math.min(...white.corner)).toBeGreaterThan(235);            // white border
  expect(white.grey).toBeGreaterThan(200);                           // dark grey caption text
  expect(errors).toEqual([]);
});

test('a watermark on the border is printed in the caption colour: amber on black, dark grey on white', async ({ page }) => {
  const errors = await fresh(page);
  await page.setInputFiles('#openfolder', path.join(__dirname, 'fixtures', 'folder'));
  await expect(page.locator('#strip .thumb')).toHaveCount(3, { timeout: 60_000 });
  await page.waitForTimeout(800);
  await page.locator('#strip .thumb').nth(0).locator('input').check();
  await page.locator('#strip .thumb').nth(1).locator('input').check();
  await page.click('#export');
  await page.selectOption('#exformat', 'jpeg');
  await page.selectOption('#exsize', '2048');
  await page.selectOption('#exlayout', 'halfframe');
  await page.fill('#exwm', '© WATERMARK TEST');
  await page.selectOption('#exwmpos', 'br');
  await page.selectOption('#exwmop', '0.75');
  // the bottom-right corner of the border, under the caption line's film name: what colours are in it?
  const corner = (buf) => page.evaluate(async (b64) => {
    const b = await createImageBitmap(await (await fetch('data:image/jpeg;base64,' + b64)).blob());
    const c = new OffscreenCanvas(b.width, b.height), g = c.getContext('2d'); g.drawImage(b, 0, 0);
    const d = g.getImageData(Math.round(b.width * 0.6), Math.round(b.height * 0.93), Math.round(b.width * 0.4), Math.round(b.height * 0.07)).data;
    let amber = 0, light = 0, dark = 0;
    for (let i = 0; i < d.length; i += 4) {
      const [r, gg, bl] = [d[i], d[i + 1], d[i + 2]];
      if (r > 180 && gg > 120 && gg < 190 && bl < 110) amber++;
      if (r > 120 && Math.abs(r - gg) < 15 && Math.abs(gg - bl) < 15 && r < 235) light++;
      if (r < 90 && Math.abs(r - gg) < 12 && Math.abs(gg - bl) < 12) dark++;
    }
    return { amber, light, dark };
  }, buf.toString('base64'));
  for (const bg of ['black', 'white']) {
    await page.selectOption('#exigbg', bg);
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 120_000 }), page.click('#exgo')]);
    const c = await corner(fs.readFileSync(await dl.path()));
    if (bg === 'black') { expect(c.amber).toBeGreaterThan(300); expect(c.light).toBeLessThan(40); }   // amber, not grey
    else expect(c.dark).toBeGreaterThan(300);                                                         // dark grey on white
    await page.click('#export');
  }
  expect(errors).toEqual([]);
});

test('half-frame caption names: one film, none, or each half in order', async ({ page }) => {
  await page.goto('index.html');
  const out = await page.evaluate(async () => {
    const { halfFrameFilms } = await import('./js/export.js');
    return [halfFrameFilms(['Kodak Gold 200', 'Kodak Gold 200']), halfFrameFilms(['', '']), halfFrameFilms(['', 'Kodak Gold 200']),
      halfFrameFilms(['Kodak Portra 400', 'Kodak Ektar 100']), halfFrameFilms(['Ilford HP5 Plus 400']), halfFrameFilms([''])];
  });
  expect(out).toEqual([['Kodak Gold 200'], [], ['No film', 'Kodak Gold 200'], ['Kodak Portra 400', 'Kodak Ektar 100'], ['Ilford HP5 Plus 400'], []]);
});

test('diptych: each photo’s camera info along the top edge, and ⇄ on the preview swaps the two photos', async ({ page }) => {
  const errors = await fresh(page);
  await page.setInputFiles('#open', ['details.jpg', 'sample.jpg'].map((f) => path.join(__dirname, 'fixtures', f)));   // details.jpg has camera info, sample.jpg none
  await expect(page.locator('#strip .thumb')).toHaveCount(2, { timeout: 60_000 });
  await page.waitForTimeout(800);
  for (const t of await page.locator('#strip .thumb input').all()) await t.check();
  await page.click('#export');
  await page.selectOption('#exformat', 'jpeg');
  await page.selectOption('#exsize', '2048');
  await page.selectOption('#exlayout', 'halfframe');
  await page.selectOption('#exigbg', 'black');
  await expect(page.locator('#excamrow')).toBeVisible();
  await expect(page.locator('#excamlabel')).toHaveText('Camera info above each photo');
  await page.selectOption('#excam', 'on');
  // printed ink in the top margin over the left and the right photo
  const ink = (b64) => page.evaluate(async (b64) => {
    if (b64 === 'data:,') return [-1, -1];      // the preview isn't drawn yet
    const b = await createImageBitmap(await (await fetch(b64.startsWith('data:') ? b64 : 'data:image/jpeg;base64,' + b64)).blob());
    const c = new OffscreenCanvas(b.width, b.height), g = c.getContext('2d'); g.drawImage(b, 0, 0);
    const count = (x0) => { const d = g.getImageData(Math.round(b.width * x0), 0, Math.round(b.width * 0.45), Math.round(b.width * 0.045)).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] > 100 && d[i] > d[i + 2] + 50) n++; return n; };
    return [count(0.045), count(0.51)];
  }, b64);
  const preview = () => page.evaluate(() => document.querySelector('#expvc').toDataURL());
  await expect.poll(async () => { const [l, r] = await ink(await preview()); return l > 100 && r === 0; }, { timeout: 30_000 }).toBe(true);
  await expect(page.locator('#expvswap')).toBeVisible();
  await page.click('#expvswap');
  await expect.poll(async () => { const [l, r] = await ink(await preview()); return l === 0 && r > 100; }, { timeout: 30_000 }).toBe(true);
  // the file comes out swapped too
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 120_000 }), page.click('#exgo')]);
  const [l, r] = await ink(fs.readFileSync(await dl.path()).toString('base64'));
  expect(l).toBe(0); expect(r).toBeGreaterThan(200);
  // one photo per file: no swap
  await page.click('#export');
  await page.selectOption('#exlayout', 'single');
  await expect(page.locator('#expvswap')).toBeHidden();
  await expect(page.locator('#excamlabel')).toHaveText('Camera info under the photo');
  expect(errors).toEqual([]);
});

test('diptych on two films: each film under its own photo, the frame numbers under the gap', async ({ page }) => {
  const errors = await fresh(page);
  await page.setInputFiles('#open', ['details.jpg', 'sample.jpg'].map((f) => path.join(__dirname, 'fixtures', f)));
  await expect(page.locator('#strip .thumb')).toHaveCount(2, { timeout: 60_000 });
  await page.waitForTimeout(800);
  const film = (n) => page.evaluate((n) => [...document.querySelectorAll('#films .film')].find((b) => b.title.replace(/ · ISO \d+$/, '') === n).click(), n);
  await page.locator('#strip .thumb').nth(0).click(); await page.waitForTimeout(600); await film('Kodak Gold 200');
  await page.locator('#strip .thumb').nth(1).click(); await page.waitForTimeout(600); await film('Kodak Portra 400');
  await page.waitForTimeout(500);
  for (const t of await page.locator('#strip .thumb input').all()) await t.check();
  await page.click('#export');
  await page.selectOption('#exformat', 'jpeg');
  await page.selectOption('#exsize', '2048');
  await page.selectOption('#exlayout', 'halfframe');
  await page.selectOption('#exigbg', 'black');
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 120_000 }), page.click('#exgo')]);
  // amber ink in the caption band, in slices across the width
  const cols = await page.evaluate(async (b64) => {
    const b = await createImageBitmap(await (await fetch('data:image/jpeg;base64,' + b64)).blob());
    const c = new OffscreenCanvas(b.width, b.height), g = c.getContext('2d'); g.drawImage(b, 0, 0);
    const y0 = Math.round(b.height * 0.91), d = g.getImageData(0, y0, b.width, b.height - y0).data, n = new Array(20).fill(0);   // under the photos
    for (let i = 0; i < d.length; i += 4) if (d[i] > 150 && d[i + 1] > 80 && d[i + 1] < 190 && d[i + 2] < 110) n[Math.floor(((i / 4) % b.width) / b.width * 20)]++;
    return n;
  }, fs.readFileSync(await dl.path()).toString('base64'));
  const at = (a, z) => cols.slice(a, z).reduce((x, y) => x + y, 0);
  expect(at(9, 11)).toBeGreaterThan(50);    // HALF FRAME across the middle (under the gap)
  expect(at(4, 7)).toBeGreaterThan(50);     // GOLD 200 under the left photo
  expect(at(14, 17)).toBeGreaterThan(50);   // PORTRA 400 under the right photo
  expect(at(18, 20)).toBeLessThan(at(14, 17));   // not pushed to the right end as before
  expect(errors).toEqual([]);
});

test('diptych pairs follow the order the photos were ticked', async ({ page }) => {
  const errors = await fresh(page);
  await page.setInputFiles('#open', ['details.jpg', 'sample.jpg'].map((f) => path.join(__dirname, 'fixtures', f)));   // details.jpg has camera info
  await expect(page.locator('#strip .thumb')).toHaveCount(2, { timeout: 60_000 });
  await page.waitForTimeout(800);
  const thumbs = page.locator('#strip .thumb input');
  await thumbs.nth(1).check();                 // sample.jpg first,
  await thumbs.nth(0).check();                 // then details.jpg
  await page.click('#export');
  await page.selectOption('#exformat', 'jpeg');
  await page.selectOption('#exsize', '2048');
  await page.selectOption('#exlayout', 'halfframe');
  await expect(page.locator('#exlayoutnote')).toContainText('in the order you ticked them');
  await page.selectOption('#exigbg', 'black');
  await page.selectOption('#excam', 'on');
  const ink = () => page.evaluate(() => {
    const c = document.querySelector('#expvc'); if (!c.width) return [-1, -1];
    const g = c.getContext('2d'), count = (x0) => { const d = g.getImageData(Math.round(c.width * x0), 0, Math.round(c.width * 0.45), Math.round(c.width * 0.045)).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] > 100 && d[i] > d[i + 2] + 50) n++; return n; };
    return [count(0.045), count(0.51)];
  });
  // the camera line belongs to details.jpg, ticked second: over the right photo
  await expect.poll(async () => { const [l, r] = await ink(); return l === 0 && r > 50; }, { timeout: 30_000 }).toBe(true);
  // untick both, tick in library order: back on the left
  await page.click('#excancel');
  await thumbs.nth(1).uncheck(); await thumbs.nth(0).uncheck();
  await thumbs.nth(0).check(); await thumbs.nth(1).check();
  await page.click('#export');
  await expect.poll(async () => { const [l, r] = await ink(); return l > 50 && r === 0; }, { timeout: 30_000 }).toBe(true);
  expect(errors).toEqual([]);
});

// v1.24.4: "New issue!": the owner's name as a watermark came out white on a Wide white border from the Film tab (drawn as
// part of the picture, so the watermark took it for photo). Now dark grey there (the thin Black border leaves it on the photo).
test('a watermark on a Film tab border is printed in the caption colour too', async ({ page }) => {
  const errors = await fresh(page);
  await openPhoto(page);
  for (const [border, want] of [['wide', 'dark'], ['instant', 'dark']]) {
    await page.evaluate((k) => document.querySelector(`#borders button[data-border="${k}"]`).click(), border);
    await page.click('#export');
    await page.selectOption('#exformat', 'jpeg');
    await page.selectOption('#exsize', '2048');
    await page.selectOption('#excap', 'off');
    await page.selectOption('#excam', 'off');
    await page.fill('#exwm', 'WATERMARK TEST NAME');
    await page.selectOption('#exwmpos', 'bc');
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 120_000 }), page.click('#exgo')]);
    const c = await page.evaluate(async (b64) => {
      const b = await createImageBitmap(await (await fetch('data:image/jpeg;base64,' + b64)).blob());
      const cv = new OffscreenCanvas(b.width, b.height), g = cv.getContext('2d'); g.drawImage(b, 0, 0);
      // the bottom middle of the border, under the photo
      const d = g.getImageData(Math.round(b.width * 0.3), Math.round(b.height * 0.955), Math.round(b.width * 0.4), Math.round(b.height * 0.04)).data;
      let amber = 0, dark = 0, white = 0;
      for (let i = 0; i < d.length; i += 4) {
        const [r, gg, bl] = [d[i], d[i + 1], d[i + 2]];
        if (r > 180 && gg > 120 && gg < 190 && bl < 110) amber++;
        if (r < 90 && Math.abs(r - gg) < 12 && Math.abs(gg - bl) < 12) dark++;
        if (r > 250 && gg > 250 && bl > 250) white++;
      }
      return { amber, dark, white };
    }, fs.readFileSync(await dl.path()).toString('base64'));
    expect(c.dark).toBeGreaterThan(80);        // was white text, shadowed, on white: none
  }
  expect(errors).toEqual([]);
});
