// v1.28.0: Apple's tone map for iPhone ProRAW (the Light tab's "Apple's tone map (ProRAW)" box, off by default): the file's
// ProfileGainTableMap, then BaselineExposure, then its ProfileToneCurve, as the DNG SDK applies them (ported from MOD-ISP).
// Fixture tonemap-jxl.dng (tools/add_tone_map.py): linear-sub-jxl.dng (baseline +0.5, orientation 6) with a 2 × 2 map whose
// gain goes from 2 at the stored picture's left edge to 1 at its right (weight = green), and a straight-line tone curve.
const { test, expect } = require('@playwright/test');
const { fresh, openPhoto, canvasFingerprint, diff } = require('./helpers');

test("Apple's tone map: the map's gain by place, BaselineExposure with it, nothing when it is off", async ({ page }) => {
  const errors = await fresh(page);
  const r = await page.evaluate(async () => {
    const d = await import('./js/decode.js');
    const get = async (n) => new File([await (await fetch('tests/fixtures/' + n)).blob()], n);
    const off = await d.decodeRaw(await get('tonemap-jxl.dng'), { full: true, maxLong: 4096 });
    const on = await d.decodeRaw(await get('tonemap-jxl.dng'), { full: true, maxLong: 4096, toneMap: true });
    const plain = await d.decodeRaw(await get('linear-sub-jxl.dng'), { full: true, maxLong: 4096, toneMap: true });
    const h = d.halfToFloat(), W = on.width, H = on.height;
    // upright (orientation 6): a stored column x is the upright row x, so the gain is 2 − (row + 0.5) / 640
    let worst = 0, n = 0;
    for (let y = 0; y < H; y += 7) for (let x = 0; x < W; x += 7) {
      const i = (y * W + x) * 4, g = 2 - (y + 0.5) / H, want = g * Math.SQRT2;
      const a = [0, 1, 2].map((c) => h[off.half[i + c]]), b = [0, 1, 2].map((c) => h[on.half[i + c]]);
      if (Math.max(...a) * want > 0.8 || Math.min(...a) < 0.02) continue;   // clipped or too dark to measure
      for (let c = 0; c < 3; c++) worst = Math.max(worst, Math.abs(b[c] / a[c] - want) / want);
      n++;
    }
    let same = 0;
    for (let i = 0; i < off.half.length; i++) if ((i & 3) !== 3) same = Math.max(same, Math.abs(h[off.half[i]] - h[plain.half[i]]));
    return { n, worst, on: [on.toneMap, on.meta.toneMap, on.baseEV], off: [off.toneMap, off.meta.toneMap, off.baseEV], plain: [plain.toneMap, !!plain.meta.toneMap, plain.baseEV], same };
  });
  expect(r.n).toBeGreaterThan(500);
  expect(r.worst).toBeLessThan(0.02);                 // the map's gain × 2^0.5, half-float rounding only
  expect(r.on).toEqual([true, true, 0]);              // the exposure is in the look: nothing added on top
  expect(r.off[0]).toBe(false);
  expect(r.off[1]).toBe(true);                        // the file has a map: the box shows
  expect(r.off[2]).toBeCloseTo(1.0, 5);               // off: as before (Filmlab's +0.5 and the baseline +0.5)
  expect(r.plain).toEqual([false, false, r.off[2]]);  // a file without a map is untouched, asked or not
  expect(r.same).toBeLessThan(0.002);                 // and the added tags change nothing when off
  expect(errors).toEqual([]);
});

// the curve by the DNG SDK's RGBTone (tonemap-curve-jxl.dng: the same map, curve (0,0)–(0.5,0.25)–(1,1)): in linear ProPhoto the
// largest and smallest channel go through the curve and the middle one keeps its place between them, so the hue holds
test("Apple's tone map: the tone curve by RGBTone, the hue kept", async ({ page }) => {
  const errors = await fresh(page);
  const r = await page.evaluate(async () => {
    const d = await import('./js/decode.js');
    const get = async (n) => new File([await (await fetch('tests/fixtures/' + n)).blob()], n);
    const a = await d.decodeRaw(await get('tonemap-jxl.dng'), { full: true, maxLong: 4096, toneMap: true });
    const b = await d.decodeRaw(await get('tonemap-curve-jxl.dng'), { full: true, maxLong: 4096, toneMap: true });
    const h = d.halfToFloat(), M = [0.5293, 0.3300, 0.1407, 0.0983, 0.8734, 0.0283, 0.0169, 0.1177, 0.8654];
    const pro = (img, i) => { const [r, g, bb] = [0, 1, 2].map((c) => h[img.half[i + c]]); return [0, 3, 6].map((k) => M[k] * r + M[k + 1] * g + M[k + 2] * bb); };
    const curve = (v) => (v < 0.5 ? v / 2 : 0.25 + (v - 0.5) * 1.5);
    let worst = 0, hue = 0, n = 0;
    for (let i = 0; i < a.half.length; i += 4 * 13) {
      const [r1, r2] = [0, 1, 2].map((c) => [h[a.half[i + c]], h[b.half[i + c]]]).reduce((m, [x, y]) => [Math.min(m[0], x, y), Math.max(m[1], x, y)], [9, -9]);
      if (r1 < 0.03 || r2 > 0.97) continue;            // out of sRGB's range: clipped on the way back
      const p = pro(a, i), q = pro(b, i), hi = Math.max(...p), lo = Math.min(...p);
      if (hi - lo < 0.05) continue;
      const mid = p.find((v, k) => k !== p.indexOf(hi) && k !== p.indexOf(lo)) ?? lo;
      const qm = q[p.indexOf(mid === lo ? hi : mid)], qh = q[p.indexOf(hi)], ql = q[p.indexOf(lo)];
      worst = Math.max(worst, Math.abs(qh - curve(hi)), Math.abs(ql - curve(lo)));
      hue = Math.max(hue, Math.abs((qm - ql) / (qh - ql) - (mid - lo) / (hi - lo)));
      n++;
    }
    return { n, worst, hue };
  });
  expect(r.n).toBeGreaterThan(300);
  expect(r.worst).toBeLessThan(0.01);
  expect(r.hue).toBeLessThan(0.02);
  expect(errors).toEqual([]);
});

test("Apple's tone map: the box shows only for a ProRAW with a map, is off, and switches the photo", async ({ page }) => {
  const errors = await fresh(page);
  await openPhoto(page, 'tonemap-jxl.dng');
  await page.click('[data-tab="light"]');
  await expect(page.locator('#appletonerow')).toBeVisible();
  await expect(page.locator('#appletone')).not.toBeChecked();
  await page.waitForTimeout(800);
  const before = await canvasFingerprint(page);
  await page.check('#appletone');
  await expect.poll(async () => diff(before, await canvasFingerprint(page)), { timeout: 30000 }).toBeGreaterThan(0.6);   // small here: the map's ~1.5 × gain takes the place of +1 EV
  await page.uncheck('#appletone');
  await expect.poll(async () => diff(before, await canvasFingerprint(page)), { timeout: 30000 }).toBeLessThan(0.15);
  await page.click('#undo');                           // back to on: one History step each way
  await expect(page.locator('#appletone')).toBeChecked();
  expect(errors).toEqual([]);
});

test("Apple's tone map: no box for a ProRAW without a map", async ({ page }) => {
  const errors = await fresh(page);
  await openPhoto(page, 'linear-sub-jxl.dng');
  await page.click('[data-tab="light"]');
  await expect(page.locator('#recoverrow')).toBeVisible();
  await expect(page.locator('#appletonerow')).toBeHidden();
  expect(errors).toEqual([]);
});
