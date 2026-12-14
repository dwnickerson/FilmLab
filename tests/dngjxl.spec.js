// v1.16: linear DNGs with JPEG XL tiles (iPhone ProRAW saved as JPEG XL), which LibRaw can't read:
// decoded by jxl-oxide and developed as LibRaw develops the same file uncompressed. The fixtures are one
// picture saved twice by tifffile (linear.dng uncompressed, linear-jxl.dng with lossless JPEG XL tiles),
// orientation 6, black 256, white 16000, two colour matrices (A and D65), as-shot neutral, baseline +0.5.
const { test, expect } = require('@playwright/test');
const { fresh, openPhoto } = require('./helpers');

test('JPEG XL linear DNG: the same picture as LibRaw gives uncompressed', async ({ page }) => {
  const errors = await fresh(page);
  const r = await page.evaluate(async () => {
    const d = await import('./js/decode.js');
    const get = async (n) => new File([await (await fetch('tests/fixtures/' + n)).blob()], n);
    const a = await d.decodeRaw(await get('linear.dng'), { full: true, maxLong: 4096 });
    const j = await d.decodeRaw(await get('linear-jxl.dng'), { full: true, maxLong: 4096 });
    const h = d.halfToFloat();
    let worst = 0, sum = 0, n = 0;
    for (let i = 0; i < a.half.length; i++) { if ((i & 3) === 3) continue; const e = Math.abs(h[a.half[i]] - h[j.half[i]]); sum += e; n++; worst = Math.max(worst, e); }
    const p = await d.decodeRaw(await get('linear-jxl.dng'), { maxLong: 320 });
    return { a: [a.width, a.height, a.fullW, a.fullH, a.baseEV, !!a.fallback], j: [j.width, j.height, j.fullW, j.fullH, j.baseEV, !!j.fallback],
      worst, mean: sum / n, wb: j.meta.wb, raw: j.raw, model: j.meta.model, preview: [p.width, p.height, p.fullW, p.fullH] };
  });
  expect(r.j).toEqual(r.a);                          // upright 480 x 640, same baseline exposure, not a fallback
  expect(r.j.slice(0, 2)).toEqual([480, 640]);
  expect(r.worst).toBeLessThan(0.002);               // rounding only
  expect(r.mean).toBeLessThan(0.0002);
  expect(r.raw).toBe(true);
  expect(r.model).toBe('Test Phone');
  expect(r.wb.mul[0]).toBeCloseTo(1 / 0.52, 3);      // white balance in kelvin works from these
  expect(r.preview).toEqual([240, 320, 480, 640]);
  expect(errors).toEqual([]);
});

test('JPEG XL linear DNG: opens in the app as a RAW, no fallback note', async ({ page }) => {
  const errors = await fresh(page);
  await openPhoto(page, 'linear-jxl.dng');
  await expect(page.locator('body')).not.toContainText("Editing the camera's embedded preview");
  await expect(page.locator('#strip .thumb')).toHaveCount(1);
  expect(errors).toEqual([]);
});
