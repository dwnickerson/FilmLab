// v1.15: HEIC / HEIF (iPhone photos) in browsers that can't decode them (Chrome, Edge, Firefox on
// Windows, Linux, Android): libheif in a worker, with the file's colour profile applied.
const { test, expect } = require('@playwright/test');
const { fresh, openPhoto } = require('./helpers');

// P3 (128, 179, 77) with the sRGB curve, to linear sRGB (the matrix in decode.js, from the P3 and sRGB primaries)
const lin = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
const P3 = [128, 179, 77].map((v) => lin(v / 255));
const M = [1.2249401, -0.2249404, 0, -0.0420569, 1.0420571, 0, -0.0196376, -0.0786361, 1.0982735];
const WANT = [0, 1, 2].map((i) => Math.max(0, M[i * 3] * P3[0] + M[i * 3 + 1] * P3[1] + M[i * 3 + 2] * P3[2]));

test('HEIC: decoded here although the browser cannot, colour profile applied', async ({ page }) => {
  const errors = await fresh(page);
  const out = await page.evaluate(async () => {
    const d = await import('./js/decode.js');
    const file = async (n) => new File([await (await fetch('tests/fixtures/' + n)).blob()], n, { type: 'image/heic' });
    const browser = await createImageBitmap(await file('sample.heic')).then(() => true, () => false);
    const centre = async (n, fx = 0.5) => {
      const img = await d.decode(await file(n), { maxLong: 4096 });
      const h2f = d.halfToFloat(), p = (Math.floor(img.height / 2) * img.width + Math.floor(img.width * fx)) * 4;
      return { w: img.fullW, h: img.fullH, rgb: [0, 1, 2].map((k) => h2f[img.half[p + k]]) };
    };
    return { browser, nclx: await centre('p3.heic'), icc: await centre('p3icc.heic'), big: await centre('sample.heic', 800 / 1200) };
  });
  expect(out.browser).toBe(false);                     // this Chromium can't: libheif did it
  expect([out.nclx.w, out.nclx.h]).toEqual([300, 200]);
  expect([out.big.w, out.big.h]).toEqual([1200, 800]);
  for (const r of [out.nclx, out.icc]) for (let k = 0; k < 3; k++) expect(Math.abs(r.rgb[k] - WANT[k])).toBeLessThan(0.012);
  // the grey patch (800, 400) of the 1200 x 800 picture stays grey (sRGB, no matrix)
  expect(Math.abs(out.big.rgb[0] - lin(128 / 255))).toBeLessThan(0.02);
  expect(Math.abs(out.big.rgb[0] - out.big.rgb[2])).toBeLessThan(0.01);
  expect(errors).toEqual([]);
});

test('HEIC: opens in the app, with a thumbnail and the camera from its EXIF', async ({ page }) => {
  const errors = await fresh(page);
  await openPhoto(page, 'sample.heic');
  await expect(page.locator('#strip .thumb')).toHaveCount(1);
  const lit = await page.evaluate(() => {
    const c = document.querySelector('#strip .thumb canvas');
    if (!c?.width) return 0;
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] > 60) n++;
    return n;
  });
  expect(lit).toBeGreaterThan(100);
  // the camera, from the HEIC's EXIF (exifr, with the iloc base offset fixed): offered in the library search
  await page.fill('#libsearch', 'iphone 16');
  await expect(page.locator('#strip .thumb:visible')).toHaveCount(1);
  await page.fill('#libsearch', 'canon');
  await expect(page.locator('#strip .thumb:visible')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('HEIC from an iPhone 16 (iOS 27): its 52-byte ftyp box, nine brands ending in tmap, still has its EXIF read', async ({ page }) => {
  const errors = await fresh(page);
  const r = await page.evaluate(async () => {
    const exifr = (await import('./vendor/exifr/full.esm.mjs')).default;
    const d = await import('./js/decode.js');
    const file = new File([await (await fetch('tests/fixtures/sample-ftyp52.heic')).blob()], 'IMG_0001.HEIC');
    const t = await exifr.parse(file, { tiff: true, mergeOutput: true }).catch((e) => ({ err: e.message }));
    const img = await d.decode(file, { maxLong: 600 });
    return { make: t.Make, model: t.Model, err: t.err, size: [img.fullW, img.fullH] };
  });
  expect(r).toEqual({ make: 'Apple', model: 'iPhone 16 Pro Max', err: undefined, size: [1200, 800] });
  expect(errors).toEqual([]);
});
