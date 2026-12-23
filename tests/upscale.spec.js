// v1.20.7: AI upscale says when it won't run for the photo being exported, and why (it used to skip silently:
// the owner's 17.7 MP Fujifilm X half photos are over its 36 MP limit at 2×). No model needed.
const { test, expect } = require('@playwright/test');
const { fresh, openPhoto } = require('./helpers');

test('AI upscale note: too big for the limit, or the export not bigger than the photo', async ({ page }) => {
  const errors = await fresh(page);
  // a 12 MP picture: 2× would be 48 MP, over the 36 MP limit
  const png = await page.evaluate(async () => {
    const c = new OffscreenCanvas(4000, 3000), g = c.getContext('2d');
    g.fillStyle = '#6a8a3a'; g.fillRect(0, 0, 4000, 3000); g.fillStyle = '#2255cc'; g.fillRect(800, 600, 1200, 900);
    return [...new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer())];
  });
  await page.setInputFiles('#open', { name: 'big.png', mimeType: 'image/png', buffer: Buffer.from(png) });
  await page.waitForFunction(() => !document.querySelector('#panel').classList.contains('disabled'), null, { timeout: 60_000 });
  await page.click('#export');
  await page.selectOption('#exsize', '0');
  await page.selectOption('#exup', '1');
  await expect(page.locator('#exupwhy')).toBeHidden();
  await page.selectOption('#exup', '2');
  await expect(page.locator('#exupwhy')).toHaveText('This photo is 12 MP: 2× would make 48 MP, over the 36 MP limit, so it won’t be upscaled. AI upscale 2× is for photos up to 9 MP.');
  await page.selectOption('#exup', '4');
  await expect(page.locator('#exupwhy')).toHaveText('This photo is 12 MP: 4× would make 192 MP, over the 36 MP limit, so it won’t be upscaled. AI upscale 4× is for photos up to 2.3 MP.');
  await page.click('#excancel');

  // a 900 × 600 photo: 2× at full size runs (no line); at a Custom 800 px the export isn't bigger than the photo
  await openPhoto(page);
  await page.locator('#strip .thumb').nth(1).click();   // (opening puts the first photo on screen)
  await page.waitForTimeout(800);
  await page.click('#export');
  await page.selectOption('#exsize', '0');
  await page.selectOption('#exup', '2');
  await expect(page.locator('#exupwhy')).toBeHidden();
  await page.selectOption('#exsize', 'custom');
  await page.fill('#excustom', '800');
  await page.locator('#excustom').dispatchEvent('change');
  await expect(page.locator('#exupwhy')).toHaveText('The export isn’t bigger than the photo (900 px long side), so it won’t be upscaled. Pick Full size, or a Custom size over 900 px.');
  // 4× of 900 × 600 is 8.6 MP: runs at 4×; nothing to say
  await page.selectOption('#exsize', '0');
  await page.selectOption('#exup', '4');
  await expect(page.locator('#exupwhy')).toBeHidden();
  await page.selectOption('#exup', '1');
  expect(errors).toEqual([]);
});

// v1.22.4: the owner's iPhone (WebGPU) put a piece of an upscaled photo 592 px from its place: the lens
// ring's text inside the lens. Every piece is now checked against what it was made from (`pieceOff`),
// run again when wrong, then on the processor.
test('AI pieces: one from elsewhere in the photo is told from a right one', async ({ page }) => {
  await page.goto('index.html');
  const r = await page.evaluate(async () => {
    const { pieceOff, PIECE_OFF } = await import('./js/ai.js');
    const T = 192, m = 4, W = 600, plane = T * T, T2 = T * m;
    // text-like stripes and blobs across a wide strip; a piece is 192 px of it
    const at = (x, y, c) => 0.5 + 0.4 * Math.sin(x * 0.21 + c) * Math.cos(y * 0.13 + x * 0.011) * (((x >> 5) + (y >> 4)) & 1 ? 1 : 0.3);
    const piece = (X) => { const a = new Float32Array(3 * plane); for (let c = 0; c < 3; c++) for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) a[c * plane + y * T + x] = at(X + x, y, c); return a; };
    const big = (X) => { const a = new Float32Array(3 * T2 * T2); for (let c = 0; c < 3; c++) for (let y = 0; y < T2; y++) for (let x = 0; x < T2; x++) a[c * T2 * T2 + y * T2 + x] = at(X + x / m, y / m, c); return a; };
    return { limit: PIECE_OFF, right: pieceOff(piece(0), big(0), T, m), wrong: pieceOff(piece(176), big(0), T, m) };
  });
  expect(r.right).toBeLessThan(r.limit / 4);
  expect(r.wrong).toBeGreaterThan(r.limit * 1.5);
});

const fs = require('fs');
const path = require('path');
const AI = process.env.FILMLAB_AI;
test('AI upscale: a piece the model hands back wrong is made again', async ({ page }) => {
  test.skip(!AI || !fs.existsSync(AI), 'set FILMLAB_AI to run the AI tests');
  test.setTimeout(300_000);
  await page.route('https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/**', (r) => {
    const f = path.join(AI, 'dist', path.basename(new URL(r.request().url()).pathname));
    r.fulfill({ path: f, headers: { 'content-type': f.endsWith('.wasm') ? 'application/wasm' : 'text/javascript', 'access-control-allow-origin': '*' } });
  });
  await page.goto('index.html');
  const r = await page.evaluate(async () => {
    const { upscale, redonePieces } = await import('./js/ai.js');
    const { toHalf } = await import('./js/half.js');
    const W = 320, H = 240, c = new OffscreenCanvas(W, H), g = c.getContext('2d');
    g.fillStyle = '#5a1010'; g.fillRect(0, 0, W, H); g.fillStyle = '#eee'; g.font = 'bold 22px sans-serif';
    for (let y = 20, n = 0; y < H; y += 34) for (let x = 0; x < W; x += 120) g.fillText('CANON ' + ++n, x + 10, y);
    const d = g.getImageData(0, 0, W, H).data, half = new Uint16Array(W * H * 4);
    for (let i = 0; i < W * H; i++) { for (let k = 0; k < 3; k++) half[i * 4 + k] = toHalf((d[i * 4 + k] / 255) ** 2.2); half[i * 4 + 3] = toHalf(1); }
    const clean = await upscale({ width: W, height: H, half, baseEV: 0 }, 2);
    // the second piece and its first run again come back as the first piece's result
    const ort = await import('https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/ort.all.min.mjs');
    const run0 = ort.InferenceSession.prototype.run;
    let calls = 0, first = null;
    ort.InferenceSession.prototype.run = async function (...a) {
      const res = await run0.apply(this, a);
      if (++calls === 1) first = res;
      return calls === 2 || calls === 3 ? first : res;
    };
    const out = await upscale({ width: W, height: H, half, baseEV: 0 }, 2).finally(() => { ort.InferenceSession.prototype.run = run0; });
    let diff = 0;
    for (let i = 0; i < out.half.length; i++) if (out.half[i] !== clean.half[i]) diff++;
    return { calls, diff, redone: redonePieces() };
  });
  expect(r.redone).toBe(1);
  expect(r.calls).toBe(6);       // 4 pieces, the bad one twice more (the last time on the processor)
  expect(r.diff).toBe(0);
});
