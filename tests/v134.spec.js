// v1.34: Expired film. Fogged blacks, flatter, more grain; colour film takes a random cast (a die rolls another);
// the caption's film gets "· exp. YEAR".
const { test, expect } = require('@playwright/test');
const { fresh, openPhoto, pickFilm } = require('./helpers');

test('expired film: fog, less contrast, more grain, and a cast from the roll’s seed on colour film', async ({ page }) => {
  await fresh(page);
  const r = await page.evaluate(async () => {
    const { Renderer, DEFAULTS, castOf } = await import('./js/renderer.js');
    const { toHalf } = await import('./js/half.js');
    const R = new Renderer(document.createElement('canvas'));
    await R.loadFilms(new URL('data/', location.href));
    const W = 600, H = 300, half = new Uint16Array(W * H * 4), one = toHalf(1);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const p = (y * W + x) * 4, v = toHalf(0.18 * 2 ** (-5 + 8 * x / (W - 1)));
      half[p] = half[p + 1] = half[p + 2] = v; half[p + 3] = one;
    }
    R.setImage({ width: W, height: H, half, raw: false, baseEV: 0 });
    const look = (film, expired, castSeed) => {
      const st = { ...DEFAULTS, film, expired, castSeed };
      const clean = R.render({ ...st, grain: 0 }, null, { w: W, h: H, read: true });
      const at = (x) => { const a = [0, 0, 0]; for (let y = 100; y < 200; y++) for (let c = 0; c < 3; c++) a[c] += clean[(y * W + x) * 4 + c] / 100; return a; };
      const px = R.render(st, null, { w: W, h: H, read: true });
      const g = []; for (let y = 50; y < 250; y++) for (let x = 370; x < 380; x++) g.push(px[(y * W + x) * 4 + 1] - clean[(y * W + x) * 4 + 1]);
      const sh = at(40), hi = at(520);
      return { black: (sh[0] + sh[1] + sh[2]) / 3, span: (hi[0] + hi[1] + hi[2]) / 3 - (sh[0] + sh[1] + sh[2]) / 3, tint: Math.max(...sh) - Math.min(...sh), rgb: sh, grain: Math.sqrt(g.reduce((a, b) => a + b * b, 0) / g.length) };
    };
    // two seeds with different families
    const seeds = []; for (let s = 2; s < 400 && seeds.length < 2; s++) if (!seeds.length || castOf(s).name !== castOf(seeds[0]).name) seeds.push(s);
    return {
      t0: look('spl-tri-x-400', 0, null), t30: look('spl-tri-x-400', 30, 7),
      p0: look('portra400', 0, null), p15a: look('portra400', 15, seeds[0]), p15b: look('portra400', 15, seeds[1]),
      names: seeds.map((s) => castOf(s).name),
      spread: Object.fromEntries(['magenta', 'green', 'cyan', 'yellow-brown'].map((n) => [n, Array.from({ length: 995 }, (_, k) => castOf(k + 2)).filter((c) => c.name === n).length])),
    };
  });
  console.log(JSON.stringify(r));
  expect(r.t30.black).toBeGreaterThan(r.t0.black + 8);          // fogged blacks
  expect(r.t30.span).toBeLessThan(r.t0.span - 15);              // flatter
  expect(r.t30.grain).toBeGreaterThan(r.t0.grain * 1.5);        // more grain
  expect(r.t30.tint).toBeLessThan(1.5);                         // black and white: no cast
  expect(r.p15a.tint).toBeGreaterThan(r.p0.tint + 4);           // colour: a cast in the shadows
  expect(r.p15a.rgb.map(Math.round)).not.toEqual(r.p15b.rgb.map(Math.round));   // another roll, another cast
  expect(r.names[0]).not.toBe(r.names[1]);
  for (const n of Object.values(r.spread)) expect(n).toBeGreaterThan(80);       // every family comes up
});

test('the Expired buttons: need a look, a cast picked once, the die rolls another, the caption gets the year', async ({ page }) => {
  const errors = await fresh(page);
  await openPhoto(page);
  const btns = page.locator('#expsteps button');
  expect(await btns.allTextContents()).toEqual(['Fresh', '~5 yrs', '~15 yrs', '~30 yrs']);
  await expect(btns.nth(2)).toBeDisabled();
  expect(await page.evaluate(() => document.querySelector('.pushrow').nextElementSibling.className)).toBe('pushrow exprow off');
  await pickFilm(page, 'Kodak Portra 400');
  await expect(page.locator('#expnote')).toHaveText('Fresh film, used before its date.');
  await expect(page.locator('#dice-cast')).toBeDisabled();
  await btns.nth(2).click();
  await expect(btns.nth(2)).toHaveClass(/on/);
  await expect(page.locator('#expnote')).toHaveText(/^Expired about 15 years: fogged blacks, flatter and faded, more grain, a (magenta|green|cyan|yellow-brown) cast\. The die rolls another cast\.$/);
  const note1 = await page.locator('#expnote').textContent();
  await expect(page.locator('#dice-cast')).toBeEnabled();
  // roll until the cast's family changes (the die always gives a new seed; the name may repeat)
  let note2 = note1;
  for (let k = 0; k < 12 && note2 === note1; k++) { await page.click('#dice-cast'); note2 = await page.locator('#expnote').textContent(); }
  expect(note2).not.toBe(note1);
  await page.waitForTimeout(700);
  await expect(page.locator('.tabs button[data-tab=film]')).toHaveAttribute('data-changes', /Expired film: Fresh → ~15 yrs/);
  // the caption's film: the year taken less 15
  const f = await page.evaluate(async () => {
    const { printedFilm } = await import('./js/export.js');
    const R = { filmByKey: { portra400: { name: 'Kodak Portra 400' } } };
    const item = (over) => ({ file: { lastModified: Date.UTC(2026, 5, 1) }, settings: { film: 'portra400', expired: 15 }, ...over });
    return [printedFilm(R, item({})), printedFilm(R, item({ shot: { time: 'Oct 2019' } })), printedFilm(R, item({ settings: { film: 'portra400', expired: 0 } })), printedFilm(R, item({ settings: { film: null, expired: 15 } }))];
  });
  expect(f).toEqual(['Kodak Portra 400 · exp. 2011', 'Kodak Portra 400 · exp. 2004', 'Kodak Portra 400', '']);
  await page.click('#undo');
  await page.click('#undo');
  expect(errors).toEqual([]);
});
