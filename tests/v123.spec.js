// v1.23.0: a Filters tab (the owner picked mockup C: Tiffen's grades as buttons and a Fine tune slider; Y: the tab
// names a little smaller so all eight tabs fit on a phone). Diffusion: Black Pro-Mist, Pro-Mist, CineBloom (darktable's
// bloom method: the light over a threshold blurred and added back, plus a share of all light scattered); black and
// white: RawTherapee's colour filters.
const { test, expect } = require('@playwright/test');
const { fresh } = require('./helpers');

// a picture made in the page, opened as a file
async function openMade(page, draw, name = 'made.png') {
  const png = await page.evaluate(async (src) => {
    const c = new OffscreenCanvas(400, 300), g = c.getContext('2d');
    new Function('g', src)(g);
    return [...new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer())];
  }, draw);
  await page.setInputFiles('#open', { name, mimeType: 'image/png', buffer: Buffer.from(png) });
  await page.waitForFunction(() => !document.querySelector('#panel').classList.contains('disabled'), null, { timeout: 60_000 });
  await page.waitForTimeout(800);
}
// the canvas's colour at places given as fractions of it (each the mean of a 5 × 5 px patch)
async function colours(page, at) {
  const png = await page.locator('#canvas').screenshot();
  return page.evaluate(async ([b64, at]) => {
    const bmp = await createImageBitmap(await (await fetch('data:image/png;base64,' + b64)).blob());
    const c = new OffscreenCanvas(bmp.width, bmp.height), g = c.getContext('2d'); g.drawImage(bmp, 0, 0);
    return at.map(([fx, fy]) => {
      const d = g.getImageData(Math.round(fx * bmp.width) - 2, Math.round(fy * bmp.height) - 2, 5, 5).data, s = [0, 0, 0];
      for (let i = 0; i < d.length; i += 4) for (let k = 0; k < 3; k++) s[k] += d[i + k] / 25;
      return s;
    });
  }, [png.toString('base64'), at]);
}
const lum = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

test('the Filters tab: eight tabs fit on a phone; grades and Fine tune; History and the tab dot', async ({ page }) => {
  await page.setViewportSize({ width: 440, height: 956 });
  const errors = await fresh(page);
  await openMade(page, "g.fillStyle = '#202020'; g.fillRect(0, 0, 400, 300); g.fillStyle = '#fff'; g.beginPath(); g.arc(200, 150, 8, 0, 7); g.fill();");
  const fit = await page.evaluate(() => { const t = document.querySelector('#panel > .tabs'); return [t.scrollWidth, t.clientWidth, t.querySelectorAll('button').length]; });
  expect(fit[2]).toBe(8);
  expect(fit[0]).toBeLessThanOrEqual(fit[1]);
  await page.click('[data-tab="filters"]');
  await expect(page.locator('#mistkinds button.on')).toHaveText('None');
  await expect(page.locator('#s-mistAmt').locator('xpath=..')).toHaveClass(/off/);
  await page.click('#mistgrades [data-grade="0.25"]');            // a grade alone picks Black Pro-Mist
  await expect(page.locator('#mistkinds button.on')).toHaveText('Black Pro-Mist');
  await expect(page.locator('#mistgrades button.on')).toHaveText('¼');
  await expect(page.locator('#s-mistAmt')).toHaveValue('0.25');
  await page.evaluate(() => { const s = document.querySelector('#s-mistAmt'); s.value = '0.4'; s.dispatchEvent(new Event('input')); s.dispatchEvent(new Event('change')); });
  await expect(page.locator('#mistgrades button.on')).toHaveCount(0);  // in between the grades
  await page.click('#mistkinds [data-mist="cb"]');
  await page.click('#lensfilters [data-lf="red"]');
  await expect(page.locator('[data-tab="filters"]')).toHaveClass(/edited/);
  await page.click('[data-drawer="histlist"]');
  const names = await page.locator('#histlist').innerText();
  expect(names).toMatch(/Diffusion strength 0\.25/);
  expect(names).toMatch(/Diffusion filter/);
  expect(names).toMatch(/Black & white filter/);
  expect(errors).toEqual([]);
});

test('diffusion: Black Pro-Mist glows round a light and keeps far blacks; Pro-Mist lifts them; CineBloom only glows', async ({ page }) => {
  const errors = await fresh(page);
  await openMade(page, "g.fillStyle = '#080808'; g.fillRect(0, 0, 400, 300); g.fillStyle = '#fff'; g.beginPath(); g.arc(200, 150, 10, 0, 7); g.fill();");
  await page.click('[data-tab="filters"]');
  const at = [[0.5 + 16 / 400, 0.5], [0.85, 0.15]];          // just outside the light; far from it (clear of the zoom bar)
  const look = async (m) => {
    await page.click(`#mistkinds [data-mist="${m}"]`);
    if (m) await page.click('#mistgrades [data-grade="1"]');
    await page.waitForTimeout(700);
    return (await colours(page, at)).map(lum);
  };
  const none = await look(''), bpm = await look('bpm'), pm = await look('pm'), cb = await look('cb');
  expect(bpm[0]).toBeGreaterThan(none[0] + 6);              // a glow round the light
  expect(cb[0]).toBeGreaterThan(none[0] + 3);
  expect(Math.abs(bpm[1] - none[1])).toBeLessThan(4);        // the far blacks stay black
  expect(Math.abs(cb[1] - none[1])).toBeLessThan(3);
  expect(pm[1]).toBeGreaterThan(none[1] + 4);                // Pro-Mist: hazier, the blacks lifted
  // off again: the picture as before
  expect(Math.max(...(await look('')).map((v, i) => Math.abs(v - none[i])))).toBeLessThan(1);
  expect(errors).toEqual([]);
});

test('black-and-white filters: red darkens blue and lightens red; a grey keeps its brightness', async ({ page }) => {
  const errors = await fresh(page);
  await openMade(page, "g.fillStyle = '#777'; g.fillRect(0, 0, 400, 300); g.fillStyle = '#3060d0'; g.fillRect(40, 60, 120, 180); g.fillStyle = '#c03020'; g.fillRect(240, 60, 120, 180);");
  await page.click('[data-tab="color"]');
  await page.check('#bw');
  await page.waitForTimeout(500);
  await page.click('[data-tab="filters"]');
  const at = [[0.25, 0.5], [0.75, 0.5], [0.5, 0.1]];        // blue, red, grey
  const look = async (f) => { await page.click(`#lensfilters [data-lf="${f}"]`); await page.waitForTimeout(600); return (await colours(page, at)).map(lum); };
  const none = await look(''), red = await look('red'), blue = await look('blue'), green = await look('green'), yellow = await look('yellow');
  expect(yellow[0]).toBeLessThan(none[0] - 10);   // v1.23.2: even Yellow shows (weighting the luminance, it barely did)
  expect(red[0]).toBeLessThan(none[0] - 25);       // blue sky goes dark
  expect(red[1]).toBeGreaterThan(none[1] + 25);    // red goes light
  expect(blue[0]).toBeGreaterThan(none[0] + 20);
  expect(blue[1]).toBeLessThan(none[1] - 25);
  for (const v of [red, blue, green, yellow]) expect(Math.abs(v[2] - none[2])).toBeLessThan(4);   // the grey stays
  expect(errors).toEqual([]);
});

// v1.23.1: the owner picked Yellow on a colour photo with no look and got a yellow-green photo
test('a black-and-white filter on a colour photo makes it black and white, not tinted', async ({ page }) => {
  const errors = await fresh(page);
  await openMade(page, "g.fillStyle = '#777'; g.fillRect(0, 0, 400, 300); g.fillStyle = '#3060d0'; g.fillRect(40, 60, 120, 180); g.fillStyle = '#40a040'; g.fillRect(240, 60, 120, 180);");
  await page.click('[data-tab="filters"]');
  const at = [[0.25, 0.5], [0.75, 0.5], [0.5, 0.1]];
  for (const f of ['yellow', 'red', 'green']) {
    await page.click(`#lensfilters [data-lf="${f}"]`);
    await page.waitForTimeout(600);
    for (const c of await colours(page, at)) expect(Math.max(...c) - Math.min(...c)).toBeLessThan(4);   // grey
  }
  await page.click('#lensfilters [data-lf=""]');
  await page.waitForTimeout(600);
  const [blue] = await colours(page, at);
  expect(blue[2] - blue[0]).toBeGreaterThan(60);      // colour again with no filter
  expect(errors).toEqual([]);
});

// v1.23.3: v1.23.2 added one more setting (uniform) to the main shader and photos stopped loading on the owner's iPhone;
// phones allow only so many. Keep the main shader at most at v1.23.1's count (rows as GLSL counts them, unpacked).
test('the main shader has no more settings than the phone took in v1.23.1', async () => {
  const { MAIN_FRAG } = await import('../js/shaders.js');
  const rows = { mat2: 2, mat3: 3, mat4: 4 };
  let n = 0;
  for (const [, type, names] of MAIN_FRAG.matchAll(/uniform\s+(\w+)\s+([^;]+);/g)) {
    if (type.startsWith('sampler')) continue;
    for (const nm of names.split(',')) { const a = nm.match(/\[(\d+)\]/); n += (rows[type] || 1) * (a ? +a[1] : 1); }
  }
  expect(n).toBeLessThanOrEqual(188);
});
