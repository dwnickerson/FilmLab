// v1.17.1: a fine pattern drawn much smaller (the fitted view, film thumbnails) is averaged, not turned into
// bands (moiré): the picture is sampled from mipmaps there. At 1:1 (exports) nothing changes.
const { test, expect } = require('@playwright/test');

test('fine stripes drawn small come out an even grey; at 1:1 they stay sharp', async ({ page }) => {
  await page.goto('/index.html');
  const r = await page.evaluate(async () => {
    const { Renderer } = await import('./js/renderer.js');
    const { toHalf } = await import('./js/half.js');
    const R = new Renderer(document.createElement('canvas'));
    await R.loadFilms(new URL('data/', location.href));
    // 1-pixel black and white columns, slightly off a whole number per output pixel so plain sampling beats
    const W = 1536, H = 1024, half = new Uint16Array(W * H * 4);
    const on = toHalf(0.8), off = toHalf(0.02), one = toHalf(1);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const p = (y * W + x) * 4, v = x % 2 ? on : off; half[p] = half[p + 1] = half[p + 2] = v; half[p + 3] = one; }
    R.setImage({ width: W, height: H, half, raw: false, baseEV: 0 });
    const spread = (w, h) => {
      const px = R.render({}, null, { w, h, read: true });
      const row = []; for (let x = 0; x < w; x++) row.push(px[((h >> 1) * w + x) * 4 + 1]);
      return { min: Math.min(...row), max: Math.max(...row) };
    };
    return { small: spread(150, 100), full: spread(W, H) };
  });
  expect(r.small.max - r.small.min).toBeLessThan(12);        // before: bands from near black to near white
  expect(r.full.max - r.full.min).toBeGreaterThan(150);      // 1:1: every column still its own
});
