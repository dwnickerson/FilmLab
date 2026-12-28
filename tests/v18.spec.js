// v1.8: Lens blur on the graphics card, history kept after a reload, Cancel for AI jobs, Auto's note.
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const { fresh, openPhoto } = require('./helpers');

const slide = async (page, id, v) => {
  await page.fill(id, String(v));
  await page.dispatchEvent(id, 'input'); await page.dispatchEvent(id, 'change');
};

test('lens blur on the graphics card gives the same picture as on the processor', async ({ page }) => {
  await page.goto('index.html');
  // the test browser draws in software, which the app would normally leave to the processor
  await page.evaluate(() => localStorage.setItem('filmlab.glblur', '1'));
  const r = await page.evaluate(async () => {
    const { lensBlur } = await import('./js/lensblur.js');
    const { lensBlurGL } = await import('./js/lensblurgl.js');
    const { toHalf, halfToFloat } = await import('./js/half.js');
    const W = 400, H = 300, half = new Uint16Array(W * H * 4), dd = new Float32Array(100 * 75);
    for (let y = 0; y < 75; y++) for (let x = 0; x < 100; x++) dd[y * 100 + x] = x > 37 && x < 62 && y > 25 && y < 50 ? 0.9 : y / 74 * 0.6;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      half[i] = toHalf((x >> 3) & 1 ? 0.8 : 0.05); half[i + 1] = toHalf(x / W); half[i + 2] = toHalf(y / H); half[i + 3] = toHalf(1);
    }
    const depth = { data: dd, w: 100, h: 75 }, lb = { amount: 1, focus: 0.9, range: 0.1 };
    const a = lensBlur(half, W, H, depth, lb), g = lensBlurGL(half, W, H, depth, lb);
    if (!g) return null;
    const f = halfToFloat();
    let sum = 0, n = 0;
    for (let i = 0; i < a.length; i++) if ((i & 3) !== 3) { sum += Math.abs(f[a[i]] - f[g[i]]); n++; }
    return { mean: sum / n, blurred: Math.abs(f[g[(20 * W + 20) * 4]] - f[g[(20 * W + 28) * 4]]), sharp: Math.abs(f[g[(150 * W + 196) * 4]] - f[g[(150 * W + 204) * 4]]) };
  });
  expect(r).not.toBeNull();
  expect(r.mean).toBeLessThan(0.01);
  expect(r.blurred).toBeLessThan(0.4);     // stripes far away run together
  expect(r.sharp).toBeGreaterThan(0.6);    // in focus they stay apart
});

test('history comes back after a reload; Auto says what it set', async ({ page }) => {
  const errors = await fresh(page);
  await openPhoto(page);
  await expect(page.locator('#autonote')).toBeHidden();
  await page.click('#auto');
  await expect(page.locator('#autonote')).toBeVisible();
  await expect(page.locator('#autonote')).toContainText(/^Auto set: .*Exposure/);
  await page.click('.tabs button[data-tab=light]');
  await slide(page, '#s-contrast', 0.3);
  await page.waitForTimeout(1200);           // saved half a second after the last change
  await page.reload();
  await page.waitForFunction(() => document.querySelectorAll('#strip .thumb').length === 1 && !document.querySelector('#panel').classList.contains('disabled'), null, { timeout: 30_000 });
  await page.click('.drawerbtn[data-drawer=histlist]');
  const steps = await page.$$eval('#histlist li > button:first-child', (b) => b.map((x) => x.textContent));
  expect(steps).toEqual(['Contrast +30', 'Auto', 'Opened']);
  await page.click('#undo');
  await expect(page.locator('#s-contrast')).not.toHaveValue('0.3');
  // Reset all edits: named as such in History (not after the first thing it changed)
  await page.evaluate(() => [...document.querySelectorAll('#films .film')][3].click());
  await page.click('#reset');
  await expect(page.locator('#histlist li > button:first-child').first()).toHaveText('Reset all edits');
  await expect(page.locator('#autonote')).toBeHidden();
  expect(errors).toEqual([]);
});

const AI = process.env.FILMLAB_AI;
test('Cancel stops AI denoise and turns it off', async ({ page }) => {
  test.skip(!AI || !fs.existsSync(AI), 'set FILMLAB_AI to run the AI tests');
  test.setTimeout(300_000);
  const errors = await fresh(page);
  await page.route('https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/**', (r) => {
    const f = path.join(AI, 'dist', path.basename(new URL(r.request().url()).pathname));
    r.fulfill({ path: f, headers: { 'content-type': f.endsWith('.wasm') ? 'application/wasm' : 'text/javascript', 'access-control-allow-origin': '*' } });
  });
  await page.route('https://huggingface.co/**', (r) => r.fulfill({
    path: path.join(AI, 'denoise-nafnet-compact.dtmodel'), headers: { 'access-control-allow-origin': '*', 'content-type': 'application/octet-stream' },
  }));
  await openPhoto(page);
  await page.click('.tabs button[data-tab=detail]');
  await slide(page, '#s-aiDenoise', 1);
  await expect(page.locator('#busycancel')).toBeVisible({ timeout: 60_000 });
  await page.click('#busycancel');
  await expect(page.locator('#s-aiDenoise')).toHaveValue('0');
  await expect(page.locator('#busy')).toBeHidden({ timeout: 60_000 });
  // nothing comes back later: the stopped run does not show
  await page.waitForTimeout(3000);
  await expect(page.locator('#busy')).toBeHidden();
  expect(errors).toEqual([]);
});

test('a photo opened with earlier edits starts History from the original', async ({ page }) => {
  const errors = await fresh(page);
  await openPhoto(page);
  await page.click('.tabs button[data-tab=crop]');
  await page.click('button[data-aspect="3:2"]');
  await page.waitForTimeout(1200);
  // forget the history (as for edits saved before v1.8), then open the photo again
  await page.click('#selall'); await page.click('#removesel');
  await page.evaluate(() => new Promise((r) => { const q = indexedDB.open('filmlab', 4); q.onsuccess = () => { const t = q.result.transaction('cache', 'readwrite'); t.objectStore('cache').clear(); t.oncomplete = r; }; }));
  await openPhoto(page);
  await expect(page.locator('.tabs button[data-tab=crop]')).toHaveClass(/edited/);
  await page.click('.drawerbtn[data-drawer=histlist]');
  await expect(page.locator('#histlist li > button:first-child')).toHaveText(['Earlier edits', 'Original']);
  await page.click('#histlist li:nth-child(1) .histdel');
  await expect(page.locator('.tabs button[data-tab=crop]')).not.toHaveClass(/edited/);
  await expect(page.locator('#aspects button.on')).toHaveText('Free');
  expect(errors).toEqual([]);
});

test('an exported JPEG says which film look and edits it has (EXIF User Comment and XMP)', async ({ page }) => {
  const errors = await fresh(page);
  await openPhoto(page);
  const film = await page.evaluate(() => { const f = [...document.querySelectorAll('#films .film')][3]; f.click(); return f.textContent.trim(); });
  await page.click('.tabs button[data-tab=light]');
  await slide(page, '#s-exposure', 0.5);
  await page.click('#export');
  await page.selectOption('#exformat', 'jpeg');
  const dl = page.waitForEvent('download');
  await page.click('#exgo');
  const file = await (await dl).path();
  const exifr = (await import(path.resolve(__dirname, '../vendor/exifr/full.esm.mjs'))).default;
  const t = await exifr.parse(file, { xmp: true, userComment: true, mergeOutput: false });
  const uc = t.userComment ?? t.exif?.UserComment;
  const comment = typeof uc === 'string' ? uc : new TextDecoder().decode(Uint8Array.from(Object.values(uc || {})).slice(8));
  console.log('userComment:', JSON.stringify(uc).slice(0, 300));
  expect(comment).toMatch(/^Filmlab: /);
  expect(comment).toContain('Exposure +0.50 EV');
  const xmp = fs.readFileSync(file).toString('utf8');
  expect(xmp).toContain('<filmlab:Film>');
  expect(xmp).toContain('<xmp:CreatorTool>Filmlab</xmp:CreatorTool>');
  console.log('film tile:', film, '| comment:', comment);
  // the tags the EXIF standard requires of a JPEG (exiftool -validate checks these)
  const all = await exifr.parse(file, { tiff: true, exif: true, translateValues: false, reviveValues: false });
  for (const k of ['XResolution', 'YResolution', 'ResolutionUnit', 'YCbCrPositioning', 'ExifVersion', 'ComponentsConfiguration', 'FlashpixVersion']) expect(all[k], k).toBeDefined();
  expect(errors).toEqual([]);
});

test('Remove and forget edits: the photo opens as shot next time', async ({ page }) => {
  const errors = await fresh(page);
  await openPhoto(page);
  await page.click('.tabs button[data-tab=crop]');
  await page.click('button[data-aspect="3:2"]');
  await page.waitForTimeout(1200);
  await page.click('#selall');
  page.once('dialog', (d) => d.accept());
  await page.click('#forgetsel');
  await expect(page.locator('#strip .thumb')).toHaveCount(0);
  await openPhoto(page);
  await expect(page.locator('#aspects button.on')).toHaveText('Free');
  await expect(page.locator('.tabs button.edited')).toHaveCount(0);
  await page.click('.drawerbtn[data-drawer=histlist]');
  await expect(page.locator('#histlist li > button:first-child')).toHaveText(['Opened']);
  expect(errors).toEqual([]);
});

test('Instagram export: the photo at its own size (at least 1080 wide), framed so Instagram never crops it', async ({ page }) => {
  const errors = await fresh(page);
  await openPhoto(page);
  const size = async (opts) => {
    await page.click('#export');
    await page.selectOption('#exformat', 'jpeg');
    await page.selectOption('#exsize', 'ig');
    await page.selectOption('#exig', opts.mode);
    await page.selectOption('#exigbg', opts.bg || 'white');
    const dl = page.waitForEvent('download');
    await page.click('#exgo');
    const buf = fs.readFileSync(await (await dl).path());
    await page.keyboard.press('Escape');
    // SOF0/SOF2 marker: height, width
    for (let i = 2; i < buf.length;) {
      const m = buf[i + 1], len = buf.readUInt16BE(i + 2);
      if (m === 0xc0 || m === 0xc2) return { w: buf.readUInt16BE(i + 7), h: buf.readUInt16BE(i + 5), corner: null, sampling: [0, 1, 2].map((c) => buf[i + 11 + c * 3]) };
      i += 2 + len;
    }
  };
  expect(await size({ mode: 'fit' })).toMatchObject({ w: 1080, h: 720 });
  // a bigger photo goes in at its own pixels (Instagram shrinks it), up to 4096 px wide
  const own = await page.evaluate(async () => {
    const { frameLayout, ownWidth } = await import('./js/export.js');
    const at = (pw, ph, mode) => { const W = ownWidth(pw, ph, { mode }); return [W, frameLayout(pw, ph, { mode, width: W }).w]; };
    return { fit: at(3000, 2000, 'fit'), tall: at(3648, 4864, '3:4'), big: at(9000, 6000, 'fit'), small: at(900, 600, 'fit') };
  });
  expect(own.fit).toEqual([3000, 3000]);
  expect(Math.abs(own.tall[1] - 3648)).toBeLessThanOrEqual(2);
  expect(own.big).toEqual([4096, 4096]);
  expect(own.small).toEqual([1080, 1080]);
  // picking Instagram sharpens for screens and saves at quality 100, colour at full resolution (4:4:4):
  // Instagram compresses it again, so ours shouldn't take detail away first
  expect(await page.inputValue('#exsharp')).toBe('1');
  expect(await page.inputValue('#exq')).toBe('100');
  expect((await size({ mode: 'fit' })).sampling).toEqual([0x11, 0x11, 0x11]);
  expect(await size({ mode: '3:4' })).toMatchObject({ w: 1080, h: 1440 });
  expect(await size({ mode: '4:5', bg: 'black' })).toMatchObject({ w: 1080, h: 1350 });
  // a 2:3 portrait is taller than Instagram keeps: as shot, it gets side borders in a 3:4 frame
  await page.click('.tabs button[data-tab=crop]');
  await page.click('#rotr');
  await page.waitForTimeout(500);
  expect(await size({ mode: 'fit' })).toMatchObject({ w: 1080, h: 1440 });
  expect(errors).toEqual([]);
});

test('Auto perspective makes leaning walls upright (keystone 30%, tilt 2°)', async ({ page }) => {
  const errors = await fresh(page);
  await page.setInputFiles('#open', [path.join(__dirname, 'fixtures', 'keystone.jpg')]);
  await page.waitForFunction(() => !document.querySelector('#panel').classList.contains('disabled'));
  await page.click('.tabs button[data-tab=crop]');
  await page.click('#autoperspective');
  await expect.poll(() => page.inputValue('#s-vertical').then(Number)).toBeGreaterThan(0.26);
  expect(Number(await page.inputValue('#s-vertical'))).toBeLessThan(0.34);
  expect(Math.abs(Number(await page.inputValue('#s-straighten')) - 2)).toBeLessThan(0.4);
  // already upright now: a second press changes nothing
  await page.click('#autoperspective');
  await expect(page.locator('#toast')).toContainText(/already upright|Vertical perspective (2[6-9]|3[0-4])%/);
  expect(errors).toEqual([]);
});

test('export caption: FILMLAB left, the film right, under the photo', async ({ page }) => {
  const errors = await fresh(page);
  await openPhoto(page);
  await page.evaluate(() => [...document.querySelectorAll('#films .film')][3].click());
  await page.waitForTimeout(400);
  const shot = async (opts) => {
    await page.click('#export');
    await page.selectOption('#exformat', 'jpeg');
    await page.selectOption('#exsize', opts.size);
    if (opts.mode) await page.selectOption('#exig', opts.mode);
    await page.selectOption('#excap', 'on');
    await page.selectOption('#exigbg', opts.bg || 'white');
    const dl = page.waitForEvent('download');
    await page.click('#exgo');
    const file = await (await dl).path();
    await page.keyboard.press('Escape');
    const b64 = fs.readFileSync(file).toString('base64');
    if (opts.save) fs.writeFileSync(opts.save, Buffer.from(b64, 'base64'));
    // in the page: size, and dark (or light) text in the band below the photo, left and right
    return page.evaluate(async ([b64, black]) => {
      const bm = await createImageBitmap(await (await fetch('data:image/jpeg;base64,' + b64)).blob());
      const c = new OffscreenCanvas(bm.width, bm.height), x = c.getContext('2d');
      x.drawImage(bm, 0, 0);
      const W = bm.width, H = bm.height, d = x.getImageData(0, 0, W, H).data;
      // ink in rows where the middle column is frame, not photo (the photo covers the middle)
      const bg = (v) => (black ? v < 40 : v > 215), isInk = (v) => (black ? v > 120 : v < 160);
      const rows = [];
      for (let y = Math.round(H / 2); y < H; y++) if (bg(d[(y * W + Math.round(W / 2)) * 4]) && bg(d[(y * W + Math.round(W / 2) + 7) * 4])) rows.push(y);
      const ink = (x0, x1) => { let n = 0; for (const y of rows) for (let xx = Math.round(x0); xx < Math.round(x1); xx++) if (isInk(d[(y * W + xx) * 4])) n++; return n; };
      return { w: W, h: H, left: ink(0, W / 3), right: ink(W * 2 / 3, W), mid: ink(W * 0.45, W * 0.55) };
    }, [b64, opts.bg === 'black']);
  };
  const a = await shot({ size: '2048', save: test.info().outputPath('caption-2048.jpg') });
  expect(Math.max(a.w, a.h)).toBe(2048);
  expect(a.left).toBeGreaterThan(30);
  expect(a.right).toBeGreaterThan(50);
  expect(a.mid).toBe(0);
  const b = await shot({ size: 'ig', mode: '3:4', bg: 'black', save: test.info().outputPath('caption-ig-black.jpg') });
  expect(b).toMatchObject({ w: 1080, h: 1440 });
  expect(b.left).toBeGreaterThan(20);
  const c = await shot({ size: 'ig', mode: 'fit' });
  expect(c.w).toBe(1080);
  expect(c.h / c.w).toBeLessThanOrEqual(4 / 3);
  expect(c.h / c.w).toBeGreaterThanOrEqual(1 / 1.91);
  expect(c.left).toBeGreaterThan(20);
  expect(errors).toEqual([]);
});

test('half floats round to the nearest value (cutting the bits off made pictures 0.04% darker)', async ({ page }) => {
  await page.goto('index.html');
  const r = await page.evaluate(async () => {
    const { toHalf, halfToFloat } = await import('./js/half.js');
    const h = halfToFloat();
    let bias = 0, worst = 0;
    for (let k = 0; k < 50000; k++) { const v = Math.exp((k / 50000) * 18 - 9.5); const e = (h[toHalf(v)] - v) / v; bias += e; worst = Math.max(worst, Math.abs(e)); }
    return { bias: bias / 50000, worst, big: h[toHalf(1e6)], one: h[toHalf(1)], zero: toHalf(0) };
  });
  expect(Math.abs(r.bias)).toBeLessThan(5e-5);
  expect(r.worst).toBeLessThanOrEqual(2 ** -11 + 1e-9);
  expect(r).toMatchObject({ big: 65504, one: 1, zero: 0 });
});

test('AVIF, WebP and 16-bit TIFF exports carry the camera details, the film and the edits too', async ({ page }) => {
  test.setTimeout(240000);
  const errors = await fresh(page);
  await openPhoto(page);
  await page.evaluate(() => [...document.querySelectorAll('#films .film')][3].click());
  await page.waitForTimeout(400);
  const exifr = (await import(path.resolve(__dirname, '../vendor/exifr/full.esm.mjs'))).default;
  for (const fmt of ['avif', 'webp', 'tiff16']) {
    await page.click('#export');
    await page.selectOption('#exformat', fmt);
    await page.selectOption('#exsize', '2048');
    const dl = page.waitForEvent('download', { timeout: 200000 });
    await page.click('#exgo');
    const file = await (await dl).path();
    await page.keyboard.press('Escape');
    const buf = fs.readFileSync(file), text = buf.toString('latin1');
    expect(text, fmt).toContain('<filmlab:Film>');                 // XMP
    expect(text, fmt).toContain('ASCII\0\0\0Filmlab: ');            // EXIF User Comment
    if (fmt === 'webp') {
      expect(text.slice(12, 16)).toBe('VP8X');
      expect(text).toContain('EXIF');
    } else {
      const t = await exifr.parse(buf, { userComment: true });
      expect(t?.Software ?? t?.CreatorTool, fmt).toBe('Filmlab');
    }
    // and it is still a picture the browser opens
    const size = await page.evaluate(async ([b64, type]) => {
      if (type === 'image/tiff') return 'tiff';
      const bm = await createImageBitmap(await (await fetch(`data:${type};base64,${b64}`)).blob());
      return bm.width;
    }, [buf.toString('base64'), { avif: 'image/avif', webp: 'image/webp', tiff16: 'image/tiff' }[fmt]]);
    if (fmt !== 'tiff16') expect(size).toBeGreaterThan(100);
  }
  expect(errors).toEqual([]);
});

test('camera info line: names tidied, settings written the usual way, nothing for a photo with no EXIF', async ({ page }) => {
  await page.goto('index.html');
  const r = await page.evaluate(async () => {
    const { cameraLine } = await import('./js/export.js');
    return [
      cameraLine({ make: 'Fujifilm', model: 'X100', focal: 23, aperture: 9, shutter: 1 / 750, iso: 200 }),
      cameraLine({ make: 'Canon', model: 'Canon EOS R5', focal: 35.4, aperture: 2.8, shutter: 2, iso: 6400 }),
      cameraLine({ make: 'NIKON CORPORATION', model: 'NIKON Z 6', aperture: 5.6, shutter: 1 / 125 }),
      cameraLine({ make: 'SONY', model: 'ILCE-7M3', iso: 100 }),
      cameraLine({}),
      cameraLine({ make: 'FUJIFILM', model: 'X-HF1', focal: 10.8, focal35: 32, aperture: 2.8 }),   // the X half: 32 mm equivalent
      cameraLine({ make: 'FUJIFILM', model: 'X-HF1', focal: 10.8 }),
      cameraLine({ make: 'SONY', model: 'ILCE-7M2', focal: 70, aperture: 8 }),   // v1.24.3: the name on the body
      cameraLine({ make: 'Canon', model: 'Canon PowerShot SD800 IS', focal: 4.6 }),
    ];
  });
  expect(r[0]).toEqual({ camera: 'FUJIFILM X100 · 23MM', settings: 'F/9 · 1/750 · ISO 200' });
  expect(r[1]).toEqual({ camera: 'CANON EOS R5 · 35MM', settings: 'F/2.8 · 2S · ISO 6400' });
  expect(r[2]).toEqual({ camera: 'NIKON Z 6', settings: 'F/5.6 · 1/125' });
  expect(r[3]).toEqual({ camera: 'SONY A7 III', settings: 'ISO 100' });   // ILCE-7M3, by its name since v1.24.3
  expect(r[4]).toBeNull();
  expect(r[5]).toEqual({ camera: 'FUJIFILM X HALF · 32MM', settings: 'F/2.8' });   // v1.24.2: the name on the body
  expect(r[6]).toEqual({ camera: 'FUJIFILM X HALF · 10.8MM', settings: '' });
  expect(r[7]).toEqual({ camera: 'SONY A7 II · 70MM', settings: 'F/8' });
  expect(r[8].camera).toBe('CANON POWERSHOT SD800 IS · 4.6MM');   // a name already: unchanged
});

test('camera info on with a photo that has no camera data: a plain border, no error', async ({ page }) => {
  const errors = await fresh(page);
  await openPhoto(page);
  await page.click('#export');
  await page.selectOption('#exformat', 'jpeg');
  await page.selectOption('#exsize', 'ig');
  await page.selectOption('#exig', '4:5');
  await page.selectOption('#excap', 'off');
  await page.selectOption('#excam', 'on');
  const dl = page.waitForEvent('download');
  await page.click('#exgo');
  const buf = fs.readFileSync(await (await dl).path());
  expect(buf[0]).toBe(0xff);
  expect(errors).toEqual([]);
});

test('lens blur in strips (how a big export fits in a phone) gives exactly the whole-picture result', async ({ page }) => {
  await page.goto('index.html');
  const r = await page.evaluate(async () => {
    const { lensBlur } = await import('./js/lensblur.js');
    const { toHalf, halfToFloat } = await import('./js/half.js');
    const W = 500, H = 360, half = new Uint16Array(W * H * 4);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = (y * W + x) * 4; half[i] = toHalf(((x >> 3) + (y >> 3)) & 1 ? 0.9 : 0.05); half[i + 1] = toHalf(x / W); half[i + 2] = toHalf(y / H); half[i + 3] = toHalf(1); }
    const dd = new Float32Array(60 * 40);
    for (let y = 0; y < 40; y++) for (let x = 0; x < 60; x++) dd[y * 60 + x] = x > 20 && x < 40 && y > 12 && y < 28 ? 0.85 : y / 40;
    const depth = { w: 60, h: 40, data: dd }, lb = { amount: 1, focus: 0.85, range: 0.1 };
    const whole = lensBlur(half, W, H, depth, lb, 1e12), strips = lensBlur(half, W, H, depth, lb, 1.5e6);
    // the same but for float rounding (the running sums start at another row): one half-float step at most
    const f = halfToFloat();
    let worst = 0, n = 0;
    for (let i = 0; i < whole.length; i++) if (whole[i] !== strips[i]) { n++; worst = Math.max(worst, Math.abs(f[whole[i]] - f[strips[i]]) / Math.max(1e-3, Math.abs(f[whole[i]]))); }
    return { n, worst, blurred: whole[(10 * W + 10) * 4] !== half[(10 * W + 10) * 4] };
  });
  console.log('strips vs whole:', JSON.stringify(r));
  expect(r.blurred).toBe(true);
  expect(r.n).toBeLessThan(50);
  expect(r.worst).toBeLessThanOrEqual(2 ** -10 + 1e-6);
});

test('camera info between FILMLAB and the film is printed in the same colour (v1.20.8)', async ({ page }) => {
  const errors = await fresh(page);
  await openPhoto(page, 'details.jpg');
  await page.click('#export');
  await page.selectOption('#exformat', 'jpeg');
  await page.selectOption('#exsize', '2048');
  await page.selectOption('#excap', 'on');
  await page.selectOption('#excam', 'on');
  await page.selectOption('#exigbg', 'black');
  const dl = page.waitForEvent('download');
  await page.click('#exgo');
  const b64 = fs.readFileSync(await (await dl).path()).toString('base64');
  // the brightest red in the band under the photo: FILMLAB (left fifth) and the camera line (middle fifth)
  const r = await page.evaluate(async (b64) => {
    const bm = await createImageBitmap(await (await fetch('data:image/jpeg;base64,' + b64)).blob());
    const c = new OffscreenCanvas(bm.width, bm.height), x = c.getContext('2d');
    x.drawImage(bm, 0, 0);
    const W = bm.width, H = bm.height, band = x.getImageData(0, Math.round(H * 0.9), W, H - Math.round(H * 0.9)).data;
    const peak = (a, b) => { let m = 0; for (let i = 0; i < band.length; i += 4) { const px = (i / 4) % W; if (px >= a * W && px < b * W) m = Math.max(m, band[i]); } return m; };
    return { left: peak(0, 0.2), mid: peak(0.4, 0.6) };
  }, b64);
  expect(r.mid).toBeGreaterThan(205);                 // #e8a03c (232), not the old dimmer #aa7832 (170)
  expect(Math.abs(r.mid - r.left)).toBeLessThan(20);
  expect(errors).toEqual([]);
});
