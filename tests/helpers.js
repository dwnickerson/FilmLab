const path = require('path');

const fixture = (name) => path.join(__dirname, 'fixtures', name);

// Fresh app: no saved photos or settings. Optionally start with a theme.
async function fresh(page, { theme } = {}) {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('index.html');
  await page.evaluate(async (theme) => {
    localStorage.clear();
    if (theme) localStorage.setItem('filmlab.theme', JSON.stringify(theme));
    await new Promise((ok) => { const r = indexedDB.deleteDatabase('filmlab'); r.onsuccess = r.onerror = r.onblocked = ok; });
  }, theme);
  await page.reload();
  return errors;
}

async function openPhoto(page, name = 'sample.jpg') {
  await page.setInputFiles('#open', fixture(name));
  await page.waitForFunction(() => !document.querySelector('#panel').classList.contains('disabled'), null, { timeout: 60_000 });
  await page.waitForTimeout(800);   // first render
}

// Average colour of the photo canvas, as a cheap fingerprint of what is shown.
async function canvasFingerprint(page) {
  const png = await page.locator('#canvas').screenshot();
  return page.evaluate(async (b64) => {
    const bmp = await createImageBitmap(await (await fetch('data:image/png;base64,' + b64)).blob());
    const c = new OffscreenCanvas(32, 32), g = c.getContext('2d');
    g.drawImage(bmp, 0, 0, 32, 32);
    const d = g.getImageData(0, 0, 32, 32).data, s = [0, 0, 0];
    for (let i = 0; i < d.length; i += 4) { s[0] += d[i]; s[1] += d[i + 1]; s[2] += d[i + 2]; }
    return s.map((v) => v / 1024);
  }, png.toString('base64'));
}

const diff = (a, b) => Math.max(...a.map((v, i) => Math.abs(v - b[i])));

async function pickFilm(page, name) {
  await page.evaluate((n) => [...document.querySelectorAll('#films .film')]
    .find((b) => b.title.replace(/ · ISO \d+$/, '') === n).click(), name);
  await page.waitForTimeout(800);
}

module.exports = { fixture, fresh, openPhoto, canvasFingerprint, diff, pickFilm };
