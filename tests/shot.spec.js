// v1.20.0: camera details typed in for film cameras and scans (the owner picked mockup P + R): every camera row in
// the details under the photo is a box (grey: the file's, amber: typed), Roll details sets a roll's camera, lens, film,
// speed and date on the ticked photos. Typed details go on the border, into the exported file and on diptychs.
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { fresh, openPhoto } = require('./helpers');

const type = async (page, k, v) => { await page.fill('#shot-' + k, v); await page.press('#shot-' + k, 'Enter'); await page.waitForTimeout(150); };

test('type a film camera’s details: kept, shown, and written into the export', async ({ page }) => {
  const errors = await fresh(page);
  await openPhoto(page);                                     // sample.jpg: no camera info, like a scan
  await page.click('#pinfohead');
  await expect(page.locator('#shot-camera')).toHaveAttribute('placeholder', 'not in the file');
  await expect(page.locator('#shotclear')).toHaveCount(0);
  await type(page, 'camera', 'Pentax K1000');
  await type(page, 'lens', 'SMC Pentax-M 50mm f/1.7');
  await type(page, 'focal', '50');
  await type(page, 'aperture', '8');
  await type(page, 'shutter', '1/125');
  await type(page, 'iso', '400');
  await type(page, 'film', 'Kodak Gold 200');
  await type(page, 'time', '12 Oct 2026 14:30');
  await expect(page.locator('#shot-aperture')).toHaveValue('f/8');           // tidied
  await expect(page.locator('#shot-focal')).toHaveValue('50 mm');
  await expect(page.locator('#shot-camera')).toHaveClass(/typed/);
  await expect(page.locator('#pinfoline')).toHaveText('Pentax K1000 · 50 mm · f/8 · 1/125 · ISO 400');
  // kept for next time
  await page.reload();
  await openPhoto(page);
  await expect(page.locator('#shot-film')).toHaveValue('Kodak Gold 200');
  await expect(page.locator('#pinfoline')).toHaveText('Pentax K1000 · 50 mm · f/8 · 1/125 · ISO 400');
  // the export: camera info and the film under the photo; the details in the file's own EXIF
  await page.click('#export');
  await page.selectOption('#exformat', 'jpeg');
  await page.selectOption('#exsize', '2048');
  await page.selectOption('#excap', 'on');
  await page.selectOption('#excam', 'on');
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 120_000 }), page.click('#exgo')]);
  const file = await dl.path();
  const exifr = (await import(path.resolve(__dirname, '../vendor/exifr/full.esm.mjs'))).default;
  const t = await exifr.parse(file, { tiff: true, exif: true, xmp: true, translateValues: false, reviveValues: false });
  expect(t.Make).toBeUndefined();
  expect(t.Model).toBe('Pentax K1000');
  expect(t.LensModel).toBe('SMC Pentax-M 50mm f/1.7');
  expect(t.FNumber).toBe(8);
  expect(t.ISO).toBe(400);
  expect(t.FocalLength).toBe(50);
  expect(Math.round(1 / t.ExposureTime)).toBe(125);
  expect(t.DateTimeOriginal).toBe('2026:10:12 14:30:00');
  expect(t.ImageDescription).toBe('Kodak Gold 200');              // no caption of its own: the film
  expect(String(fs.readFileSync(file))).toContain('<filmlab:FilmStock>Kodak Gold 200</filmlab:FilmStock>');
  // back to the file's own
  await page.click('#shotclear');
  await expect(page.locator('#shot-camera')).toHaveValue('');
  await expect(page.locator('#pinfoline')).toHaveText('sample.jpg');
  expect(errors).toEqual([]);
});

test('typed film on the border: in the film’s place with the caption, after the ISO without it', async ({ page }) => {
  const errors = await fresh(page);
  await openPhoto(page);
  await page.click('#pinfohead');
  await type(page, 'camera', 'Pentax K1000');
  await type(page, 'film', 'Kodak Gold 200');
  // the caption line as drawn: read back through the export module with the same item
  const lines = await page.evaluate(async () => {
    const { cameraLine } = await import('./js/export.js');
    const { withShot } = await import('./js/exif.js');
    return cameraLine(withShot({}, { camera: 'Pentax K1000', aperture: 'f/8', iso: '400' }));
  });
  expect(lines).toEqual({ camera: 'PENTAX K1000', settings: 'F/8 · ISO 400' });
  // ink in the caption band: with the caption on, FILMLAB + camera + film; off: camera + film
  const ink = () => page.evaluate(async () => {
    const c = document.querySelector('#expvc'); if (!c.width) return -1;
    const b = await createImageBitmap(c);
    const o = new OffscreenCanvas(b.width, b.height), x = o.getContext('2d'); x.drawImage(b, 0, 0);
    const d = x.getImageData(Math.round(b.width * 0.6), Math.round(b.height * 0.75), Math.round(b.width * 0.38), Math.round(b.height * 0.25)).data;
    let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] > 100 && d[i] > d[i + 2] + 50) n++; return n;
  });
  await page.click('#export');
  await page.selectOption('#exformat', 'jpeg');
  await page.selectOption('#exsize', '2048');
  await page.selectOption('#excap', 'off');
  await page.selectOption('#excam', 'on');
  await page.selectOption('#exigbg', 'black');
  await expect.poll(ink, { timeout: 30_000 }).toBeGreaterThan(30);    // the film at the right, after the (empty) settings
  expect(errors).toEqual([]);
});

test('Roll details for the ticked photos, earlier cameras offered, Apply to ticked, shared by virtual copies', async ({ page }) => {
  const errors = await fresh(page);
  await page.setInputFiles('#openfolder', path.join(__dirname, 'fixtures', 'folder'));
  await expect(page.locator('#strip .thumb')).toHaveCount(3, { timeout: 60_000 });
  await page.waitForTimeout(800);
  await expect(page.locator('#rollsel')).toBeHidden();
  await page.click('#selall');
  await expect(page.locator('#rollsel')).toBeVisible();
  await page.click('#rollsel');
  await expect(page.locator('#rolltitle')).toHaveText('Roll details · 3 photos');
  await page.fill('#roll-camera', 'Pentax K1000');
  await page.fill('#roll-film', 'Kodak Gold 200');
  await page.fill('#roll-iso', '400');
  await page.fill('#roll-time', 'Oct 2026');
  await page.press('#roll-time', 'Enter');                  // Enter saves
  await expect(page.locator('#rolldlg')).not.toHaveAttribute('open', '');
  await expect(page.locator('#toast')).toContainText('Roll details saved for 3 photos');
  for (let k = 0; k < 3; k++) {
    await page.locator('#strip .thumb canvas').nth(k).click(); await page.waitForTimeout(500);
    if (k === 0) await page.click('#pinfohead');
    await expect(page.locator('#shot-camera')).toHaveValue('Pentax K1000');
    await expect(page.locator('#shot-iso')).toHaveValue('400');
  }
  // one frame on another film: the roll shows the camera, the film as mixed; Cancel changes nothing
  await type(page, 'film', 'Kodak Portra 400');
  await page.click('#rollsel');
  await expect(page.locator('#roll-camera')).toHaveValue('Pentax K1000');
  await expect(page.locator('#roll-film')).toHaveValue('');
  await expect(page.locator('#roll-film')).toHaveAttribute('placeholder', 'mixed');
  await page.click('#rollcancel');
  await expect(page.locator('#shot-film')).toHaveValue('Kodak Portra 400');
  // earlier cameras offered as you type
  await page.fill('#shot-camera', '');
  await page.type('#shot-camera', 'pen');
  await expect(page.locator('#pinfo .sug div').first()).toHaveText('Pentax K1000');
  await page.fill('#shot-camera', 'Olympus OM-1'); await page.press('#shot-camera', 'Enter');
  await type(page, 'iso', '800');
  await type(page, 'focal', '35');
  await type(page, 'aperture', '4');
  // Apply camera, lens, focal length, ISO and film to the other ticked photos (not the aperture)
  await expect(page.locator('#shotapply')).toHaveText('Apply camera, lens, focal length, ISO and film to 2 ticked');
  await page.click('#shotapply');
  await page.locator('#strip .thumb canvas').nth(0).click(); await page.waitForTimeout(500);
  await expect(page.locator('#shot-camera')).toHaveValue('Olympus OM-1');
  await expect(page.locator('#shot-film')).toHaveValue('Kodak Portra 400');
  await expect(page.locator('#shot-iso')).toHaveValue('800');
  await expect(page.locator('#shot-focal')).toHaveValue('35 mm');
  await expect(page.locator('#shot-aperture')).toHaveValue('');     // each frame's own
  // a virtual copy shares its original's details
  await page.click('#selall');                              // untick all
  await page.click('#vcopy');
  await page.waitForTimeout(800);
  await expect(page.locator('#shot-camera')).toHaveValue('Olympus OM-1');
  await type(page, 'camera', 'Nikon FM2');
  await page.locator('#strip .thumb canvas').nth(0).click(); await page.waitForTimeout(500);
  await expect(page.locator('#shot-camera')).toHaveValue('Nikon FM2');
  expect(errors).toEqual([]);
});

// v1.22.5: the owner's Canon PowerShot SD800 IS (4.6 mm) read "5 mm" in the line under the photo; the border kept the tenth
test('a short focal length keeps its tenth in the line under the photo, as on the border', async ({ page }) => {
  const errors = await fresh(page);
  await openPhoto(page);
  await page.click('#pinfohead');
  await type(page, 'camera', 'Canon PowerShot SD800 IS');
  await type(page, 'focal', '4.6');
  await type(page, 'aperture', '2.8');
  await type(page, 'shutter', '1/40');
  await type(page, 'iso', '100');
  await expect(page.locator('#pinfoline')).toHaveText('Canon PowerShot SD800 IS · 4.6 mm · f/2.8 · 1/40 · ISO 100');
  const line = await page.evaluate(async () => (await import('./js/export.js')).cameraLine({ model: 'Canon PowerShot SD800 IS', focal: 4.6, aperture: 2.8, shutter: 1 / 40, iso: 100 }));
  expect(JSON.stringify(line)).toContain('4.6MM');
  await type(page, 'focal', '35');
  await expect(page.locator('#pinfoline')).toHaveText('Canon PowerShot SD800 IS · 35 mm · f/2.8 · 1/40 · ISO 100');
  expect(errors).toEqual([]);
});

// v1.24.1: "I thought we fixed it to where the focal length was printed in the full frame equivalent": the owner's SD800
// IS files have no FocalLengthIn35mmFormat, so the border printed 4.6MM. Now worked out from the sensor size, as ExifTool
// does (fixture: the SD800's 1/2.5" sensor, 5.76 × 4.29 mm, in its focal plane tags; 4.6 mm → 27.7 → 28 mm).
test('a compact that records no 35 mm equivalent gets one from its sensor size', async ({ page }) => {
  const errors = await fresh(page);
  await openPhoto(page, 'compact.jpg');
  await expect(page.locator('#pinfoline')).toContainText('· 28 mm · f/2.8');
  const got = await page.evaluate(async () => {
    const { exifFields } = await import('./js/exif.js'), { cameraLine } = await import('./js/export.js');
    const file = new File([await (await fetch('tests/fixtures/compact.jpg')).blob()], 'compact.jpg', { type: 'image/jpeg' });
    const f = await exifFields(file, {});
    return { est: f.focal35est, tag: f.focal35, line: JSON.stringify(cameraLine(f)) };
  });
  expect(got.est).toBeCloseTo(27.7, 1);
  expect(got.tag).toBeFalsy();                 // not written into the export's EXIF as if the camera had said it
  expect(got.line).toContain('28MM');
  expect(errors).toEqual([]);
});

// v1.24.1: "It does it for the Fuji x half but not the Fuji x100": the X100 records no 35 mm equivalent, so 23MM was
// printed. Lensfun's crop factor for the camera (1.523) gives 35 mm.
test('a camera Lensfun knows gets its 35 mm equivalent from the crop factor', async ({ page }) => {
  await page.goto('index.html');
  const got = await page.evaluate(async () => {
    const { cropFactor } = await import('./js/lens.js'), { cameraLine } = await import('./js/export.js');
    const crop = await cropFactor('FUJIFILM', 'X100');
    return { crop, line: JSON.stringify(cameraLine({ make: 'FUJIFILM', model: 'X100', focal: 23, focal35est: 23 * crop, aperture: 8, shutter: 1 / 60, iso: 200 })), none: await cropFactor('Nobody', 'Camera 9') };
  });
  expect(got.crop).toBeCloseTo(1.523, 3);
  expect(got.line).toContain('35MM');
  expect(got.none).toBe(0);
});

// v1.26.1: the X100's built-in lens wasn't found for lens correction: its files say "X100", Lensfun "FinePix X100"
test('lens correction finds an X100\'s built-in lens by either name', async ({ page }) => {
  await page.goto('index.html');
  const got = await page.evaluate(async () => {
    const { lensProfile } = await import('./js/lens.js');
    const name = async (model) => (await lensProfile({ make: 'FUJIFILM', model, focal: 23, aperture: 4 })).name;
    return [await name('X100'), await name('FinePix X100'), await name('X100S')];
  });
  expect(got).toEqual(['Fujifilm X100 & compatibles (Standard)', 'Fujifilm X100 & compatibles (Standard)', 'Fujifilm X100 & compatibles (Standard)']);
});
