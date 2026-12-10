// v1.6: library sort / search / keywords, history list, Texture, kelvin, AVIF / WebP / HDR export.
const { test, expect } = require('@playwright/test');
const { fresh, openPhoto, canvasFingerprint, diff } = require('./helpers');

const jpeg = async (page, colour) => page.evaluate(async (colour) => {
  const c = new OffscreenCanvas(240, 160), g = c.getContext('2d');
  g.fillStyle = colour; g.fillRect(0, 0, 240, 160);
  for (let x = 0; x < 240; x += 6) { g.fillStyle = x % 12 ? '#fff' : '#333'; g.fillRect(x, 60, 3, 40); }
  return [...new Uint8Array(await (await c.convertToBlob({ type: 'image/jpeg', quality: 0.95 })).arrayBuffer())];
}, colour);

test('library: sort by name, search by name and keywords, keywords go into the export', async ({ page }) => {
  const errors = await fresh(page);
  const files = [];
  for (const [name, col] of [['b-red.jpg', '#c33'], ['a-blue.jpg', '#36c'], ['c-green.jpg', '#3a3']]) files.push({ name, mimeType: 'image/jpeg', buffer: Buffer.from(await jpeg(page, col)) });
  await page.setInputFiles('#open', files);
  await page.waitForFunction(() => document.querySelectorAll('#strip .thumb').length === 3 && !document.querySelector('#panel').classList.contains('disabled'));
  const names = () => page.$$eval('#strip .thumb', (t) => t.filter((x) => !x.hidden).map((x) => x.querySelector('.name').textContent));
  expect(await names()).toEqual(['b-red.jpg', 'a-blue.jpg', 'c-green.jpg']);
  await page.selectOption('#libsort', 'name');
  expect(await names()).toEqual(['a-blue.jpg', 'b-red.jpg', 'c-green.jpg']);
  await page.fill('#libsearch', 'green');
  await expect.poll(names).toEqual(['c-green.jpg']);
  await page.fill('#libsearch', '');
  // keywords on the photo being edited (b-red, opened first)
  await page.click('.drawerbtn[data-drawer=tagbox]');
  await page.fill('#kw', 'holiday, sea');
  await page.press('#kw', 'Tab');
  await page.fill('#caption', 'A red one');
  await page.press('#caption', 'Tab');
  await page.fill('#libsearch', 'sea');
  await expect.poll(names).toEqual(['b-red.jpg']);
  await page.fill('#libsearch', '');
  await expect.poll(names).toHaveLength(3);
  // export: XMP dc:subject and the caption in EXIF
  await page.click('#export');
  await page.selectOption('#exformat', 'jpeg');
  const dl = page.waitForEvent('download');
  await page.click('#exgo');
  const buf = require('fs').readFileSync(await (await dl).path()).toString('latin1');
  expect(buf).toContain('<rdf:li>holiday</rdf:li><rdf:li>sea</rdf:li>');
  expect(buf).toContain('A red one');
  expect(errors).toEqual([]);
});

test('history: lists the steps, a tap goes back and forward', async ({ page }) => {
  const errors = await fresh(page);
  await openPhoto(page);
  await page.click('[data-tab=light]');
  for (const v of ['0.5', '1']) {
    await page.$eval('#s-exposure', (e, v) => { e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); }, v);
  }
  await page.click('.drawerbtn[data-drawer=histlist]');
  const steps = () => page.$$eval('#histlist li', (l) => l.map((x) => `${x.className}:${x.firstChild.textContent}`));
  expect(await steps()).toEqual(['on:Exposure +1.00 EV', ':Exposure +0.50 EV', ':Opened']);
  await page.click('#histlist li:last-child button');
  expect(await page.inputValue('#s-exposure')).toBe('0');
  expect(await steps()).toEqual(['undone:Exposure +1.00 EV', 'undone:Exposure +0.50 EV', 'on:Opened']);
  await page.click('#histlist li:nth-child(2) button:first-child');
  expect(await page.inputValue('#s-exposure')).toBe('0.5');
  expect(errors).toEqual([]);
});

test('texture changes the picture both ways', async ({ page }) => {
  const errors = await fresh(page);
  await openPhoto(page);
  await page.click('[data-tab=light]');
  const at = async (v) => {
    await page.$eval('#s-texture', (e, v) => { e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); }, v);
    await page.waitForTimeout(500);
    return page.locator('#canvas').screenshot();
  };
  const zero = await at('0'), up = await at('1'), down = await at('-1');
  expect(Buffer.compare(zero, up)).not.toBe(0);
  expect(Buffer.compare(zero, down)).not.toBe(0);
  expect(errors).toEqual([]);
});

test('kelvin: the Planckian locus, and sliders <-> kelvin round trip', async ({ page }) => {
  await page.goto('index.html');
  const r = await page.evaluate(async () => {
    const { planckXY, wbData, slidersFor, kelvinOf, setKelvin } = await import('./js/kelvin.js');
    // Sony ILME-FX30, as LibRaw reports it
    const wb = wbData({ color_data: { cam_mul: [2643, 1024, 1590, 1024], pre_mul: [2.8, 0.93, 1.37, 0],
      rgb_cam: [[1.5708, -0.3946, -0.1762, 0], [-0.1713, 1.6316, -0.4602, 0], [-0.0181, -0.4145, 1.4325, 0]],
      cam_xyz: [[0.6972, -0.2408, -0.06], [-0.433, 1.2101, 0.2515], [-0.0388, 0.1277, 0.5847], [0, 0, 0]] } });
    return { d65: planckXY(6504), asShot: kelvinOf(wb, 0), trip: kelvinOf(wb, slidersFor(wb, 3200).temp), set: setKelvin(wb, 3200, 0, 0), none: wbData({ color_data: { cam_mul: [0, 0, 0, 0] } }) };
  });
  expect(r.d65[0]).toBeCloseTo(0.3135, 2);              // the Planckian at 6504 K (D65 sits just above it)
  expect(r.asShot).toBeGreaterThan(4500);               // a daylight shot
  expect(r.asShot).toBeLessThan(6500);
  expect(r.trip).toBeCloseTo(3200, -1);
  expect(r.set.temp).toBeLessThan(-0.5);                // 3200 K from daylight: much cooler
  expect(r.none).toBeNull();
});

test('export: WebP, AVIF and an HDR JPEG with its gain map', async ({ page }) => {
  test.setTimeout(180_000);
  const errors = await fresh(page);
  await openPhoto(page);
  const run = async (fmt) => {
    await page.click('#export');
    await page.selectOption('#exformat', fmt);
    const dl = page.waitForEvent('download', { timeout: 150_000 });
    await page.click('#exgo');
    const d = await dl;
    return [d.suggestedFilename(), require('fs').readFileSync(await d.path())];
  };
  const [wn, w] = await run('webp');
  expect(wn).toMatch(/\.webp$/);
  expect(w.subarray(8, 12).toString()).toBe('WEBP');
  const [an, a] = await run('avif');
  expect(an).toMatch(/\.avif$/);
  expect(a.subarray(4, 12).toString()).toBe('ftypavif');
  // HDR: brighten so there is something above white, then the file holds MPF + a second JPEG
  await page.click('[data-tab=light]');
  await page.$eval('#s-exposure', (e) => { e.value = '2'; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); });
  const [hn, h] = await run('hdr');
  expect(hn).toMatch(/\.jpg$/);
  const s = h.toString('latin1');
  expect(s).toContain('hdrgm:Version="1.0"');
  expect(s).toContain('MPF\0');
  expect(s.indexOf('\xff\xd8', 100)).toBeGreaterThan(1000);
  expect(errors).toEqual([]);
});
