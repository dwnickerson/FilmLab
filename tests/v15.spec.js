// v1.5: Lens blur, + Object (click to select), AI upscale.
// Lens blur's blur itself needs no model and always runs. The others need models from the
// internet: Upscale runs with FILMLAB_AI (see v14.spec.js); + Object, Tap to remove and the depth
// model need FILMLAB_NET=1 (and use HTTPS_PROXY when set).
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const { fresh, openPhoto, canvasFingerprint, diff } = require('./helpers');

test('lens blur: far things blur, the focus stays sharp, nothing smears across its edge', async ({ page }) => {
  await page.goto('index.html');
  const r = await page.evaluate(async () => {
    const { lensBlur } = await import('./js/lensblur.js');
    const { toHalf, halfToFloat } = await import('./js/half.js');
    const W = 400, H = 300, half = new Uint16Array(W * H * 4), dd = new Float32Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const near = x > 150 && x < 250 && y > 100 && y < 200, i = (y * W + x) * 4;
      half[i] = half[i + 1] = half[i + 2] = toHalf(near ? 0.5 : (x >> 3) & 1 ? 0.8 : 0.05); half[i + 3] = toHalf(1);
      dd[y * W + x] = near ? 0.9 : 0.1;
    }
    const out = lensBlur(half, W, H, { data: dd, w: W, h: H }, { amount: 1, focus: 0.9, range: 0.1 });
    const h2f = halfToFloat(), at = (x, y) => h2f[out[(y * W + x) * 4]];
    return { a: at(20, 20), b: at(28, 20), subject: at(200, 150), outside: at(140, 150) };
  });
  expect(Math.abs(r.a - r.b)).toBeLessThan(0.4);      // stripes 0.05 / 0.8 are blurred together
  expect(r.subject).toBeCloseTo(0.5, 2);
  expect(r.outside).toBeLessThan(0.65);               // the grey subject does not spread onto the background
});

const AI = process.env.FILMLAB_AI;
test('AI upscale: a 4x export is 4 times as big, made by the model', async ({ page }) => {
  test.skip(!AI || !fs.existsSync(AI), 'set FILMLAB_AI to run the AI tests');
  test.setTimeout(300_000);
  const errors = await fresh(page);
  await page.route('https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/**', (r) => {
    const f = path.join(AI, 'dist', path.basename(new URL(r.request().url()).pathname));
    r.fulfill({ path: f, headers: { 'content-type': f.endsWith('.wasm') ? 'application/wasm' : 'text/javascript', 'access-control-allow-origin': '*' } });
  });
  // a small picture with hard edges
  const png = await page.evaluate(async () => {
    const c = new OffscreenCanvas(160, 120), g = c.getContext('2d');
    g.fillStyle = '#6a8a3a'; g.fillRect(0, 0, 160, 120); g.fillStyle = '#2255cc'; g.fillRect(40, 30, 60, 50);
    return [...new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer())];
  });
  await page.setInputFiles('#open', { name: 'small.png', mimeType: 'image/png', buffer: Buffer.from(png) });
  await page.waitForFunction(() => !document.querySelector('#panel').classList.contains('disabled'));
  await page.click('#export');
  await page.selectOption('#exup', '4');
  await expect(page.locator('#exupnote')).toBeVisible();
  const dl = page.waitForEvent('download', { timeout: 240_000 });
  await page.click('#exgo');
  const file = await (await dl).path();
  const res = await page.evaluate(async ({ b64, small }) => {
    const bmp = await createImageBitmap(await (await fetch('data:image/jpeg;base64,' + b64)).blob());
    // the blue patch's left edge (x = 160 in the 4x picture): how many px it takes to go from
    // the green side's level to the blue side's (each the mean of 6 px away from the edge)
    const edge = (g) => {
      const row = g.getImageData(140, 200, 40, 1).data, blue = [];
      for (let i = 0; i < 40; i++) blue.push(row[i * 4 + 2]);
      const lo = blue.slice(0, 6).reduce((a, b) => a + b) / 6, hi = blue.slice(-6).reduce((a, b) => a + b) / 6;
      const ramp = blue.filter((v) => v > lo + 0.2 * (hi - lo) && v < hi - 0.2 * (hi - lo)).length;
      return { ramp, blue };
    };
    const c = new OffscreenCanvas(bmp.width, bmp.height), g = c.getContext('2d'); g.drawImage(bmp, 0, 0);
    // the same picture made 4x as big by the browser's best resize
    const sm = await createImageBitmap(new Blob([new Uint8Array(small)], { type: 'image/png' }));
    const c2 = new OffscreenCanvas(640, 480), g2 = c2.getContext('2d');
    g2.imageSmoothingQuality = 'high'; g2.drawImage(sm, 0, 0, 640, 480);
    const a = edge(g), b = edge(g2);
    return { w: bmp.width, h: bmp.height, ramp: a.ramp, resized: b.ramp, differs: Math.max(...a.blue.map((v, i) => Math.abs(v - b.blue[i]))) };
  }, { b64: fs.readFileSync(file).toString('base64'), small: png });
  expect([res.w, res.h]).toEqual([640, 480]);
  expect(res.ramp).toBeLessThanOrEqual(res.resized);    // no softer than resizing
  expect(res.differs).toBeGreaterThan(10);             // and not just a resize: the model made it
  expect(errors).toEqual([]);
});

const NET = !!process.env.FILMLAB_NET;
const proxy = process.env.HTTPS_PROXY || process.env.https_proxy;
test.describe('models from the internet', () => {
  test.skip(!NET, 'set FILMLAB_NET=1 to run the tests that download models');
  if (proxy) test.use({ proxy: { server: proxy, bypass: 'localhost,127.0.0.1' }, ignoreHTTPSErrors: true });
  const idle = async (page) => { await page.waitForTimeout(400); await page.waitForFunction(() => document.querySelector('#busy').hidden, null, { timeout: 240_000 }); };
  // centre of a colour patch of sample.jpg, in page px (the photo fits the canvas)
  const at = async (page, u, v) => {
    const box = await page.locator('#canvas').boundingBox(), w = box.width - 16, h = w / 1.5;
    return [box.x + 8 + u * w, box.y + (box.height - h) / 2 + v * h];
  };

  test('+ Object selects the tapped thing; Tap a thing to remove it', async ({ page }) => {
    test.setTimeout(300_000);
    const errors = await fresh(page);
    await openPhoto(page);
    await page.click('.tabs button[data-tab=local]');
    await page.click('#addobject');
    await page.mouse.click(...await at(page, 0.56, 0.78));       // the blue patch
    await idle(page);
    await expect(page.locator('#masklist button')).toHaveText(['Object 1']);
    await expect(page.locator('#objtools')).toBeVisible();
    await page.click('#removemode');
    await page.click('#removeobj');
    await page.mouse.click(...await at(page, 0.13, 0.78));       // the red patch
    await idle(page);
    await expect(page.locator('#removeundo')).toBeEnabled();
    expect(errors).toEqual([]);
  });

  test('Lens blur turns on with a focus found by itself', async ({ page }) => {
    test.setTimeout(300_000);
    const errors = await fresh(page);
    await openPhoto(page);
    await page.click('.tabs button[data-tab=detail]');
    await page.check('#lensblur');
    await idle(page);
    await expect(page.locator('#lensedit')).toBeVisible();
    await expect(page.locator('#lensblur')).toBeChecked();
    // Show focus: the view changes (green for the sharp zone) and follows the focus slider live
    const before = await canvasFingerprint(page);
    await page.click('#showfocus');
    await expect(page.locator('#showfocus')).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(async () => diff(before, await canvasFingerprint(page))).toBeGreaterThan(5);
    const shown = await canvasFingerprint(page);
    await page.$eval('#lb-focus', (e) => { e.value = e.value > 0.5 ? '0.05' : '0.95'; e.dispatchEvent(new Event('input', { bubbles: true })); });
    await expect.poll(async () => diff(shown, await canvasFingerprint(page))).toBeGreaterThan(1);
    await page.click('#showfocus');
    await expect.poll(async () => diff(before, await canvasFingerprint(page))).toBeLessThan(2);
    expect(errors).toEqual([]);
  });
});
