// v1.25.0: fine-art prints (the owner: "add us a section so we can name the photo and then add our name like a fine art
// print"; picked mockup B): white paper, the title in Cormorant Garamond italic centred under the photo, the name and
// the year it was taken under it in spaced capitals. Title per photo in its details, the name in Export.
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const { fresh, openPhoto } = require('./helpers');

test('fine-art print: title, name and year under the photo on white paper, and in the file', async ({ page }) => {
  const errors = await fresh(page);
  await openPhoto(page, 'details.jpg');
  if (await page.locator('#pinfo').isHidden()) await page.click('#pinfoline');
  await expect(page.locator('#shot-title')).toHaveAttribute('placeholder', 'Untitled');
  await page.fill('#shot-title', 'Peeking Out');
  await page.locator('#shot-title').press('Enter');
  // v1.25.1: the Film tab's border is left out on a fine-art print (a Wide white one doubled the margin)
  await page.evaluate(() => document.querySelector('#borders button[data-border="wide"]').click());
  await page.click('#export');
  await page.selectOption('#exformat', 'jpeg');
  await page.selectOption('#exsize', '2048');
  await page.fill('#exwm', 'NOT ON A FINE ART PRINT');
  await page.selectOption('#excap', 'art');
  await expect(page.locator('#exartistrow')).toBeVisible();
  await expect(page.locator('#excamrow')).toBeHidden();
  await page.fill('#exartist', 'Test Person');
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 120_000 }), page.click('#exgo')]);
  const buf = fs.readFileSync(await dl.path());
  if (process.env.KEEP) fs.writeFileSync(process.env.KEEP, buf);
  const r = await page.evaluate(async (b64) => {
    const b = await createImageBitmap(await (await fetch('data:image/jpeg;base64,' + b64)).blob());
    const c = new OffscreenCanvas(b.width, b.height), g = c.getContext('2d'); g.drawImage(b, 0, 0);
    const rows = (y0, y1) => { const d = g.getImageData(0, y0, b.width, y1 - y0).data; let dark = 0, white = 0; for (let i = 0; i < d.length; i += 4) { if (d[i] < 120) dark++; if (d[i] > 245 && d[i + 1] > 245 && d[i + 2] > 245) white++; } return { dark, white, n: d.length / 4 }; };
    const edge = g.getImageData(0, Math.round(b.width * 0.07), b.width, 1).data; let photo = 0; for (let i = 0; i < edge.length; i += 4) if (edge[i] < 230) photo++;
    return { photoRow: photo / b.width, w: b.width, h: b.height, top: rows(0, Math.round(b.height * 0.03)), title: rows(Math.round(b.height * 0.88), Math.round(b.height * 0.93)), name: rows(Math.round(b.height * 0.93), Math.round(b.height * 0.97)) };
  }, buf.toString('base64'));
  expect(Math.max(r.w, r.h)).toBe(2048);
  expect(r.photoRow).toBeGreaterThan(0.8);                     // the photo starts after the paper's margin, no border inside it
  expect(r.top.white / r.top.n).toBeGreaterThan(0.98);         // white paper above the photo
  expect(r.title.dark).toBeGreaterThan(300);                  // the title
  expect(r.name.dark).toBeGreaterThan(100);                   // the name and year
  const s = buf.toString('latin1');
  expect(s).toContain('<dc:title><rdf:Alt><rdf:li xml:lang="x-default">Peeking Out</rdf:li>');
  expect(s).toContain('Test Person');                          // Artist and dc:creator
  expect(s).not.toContain('NOT ON A FINE ART PRINT');
  expect(errors).toEqual([]);
});
