// v1.13: the film simulation set in a Fujifilm camera, read from the RAF's maker notes (js/tiff.js fujiSim).
// The look it names must be one of the app's looks; files from other makers have none.
const { test, expect } = require('@playwright/test');

test('Fujifilm film simulation: read from the maker notes, and a look the app has', async ({ page }) => {
  await page.goto('index.html');
  const got = await page.evaluate(async () => {
    const { fujiSim } = await import('./js/tiff.js');
    const films = new Set((await (await fetch('data/films.json')).json()).films.map((f) => f.key));
    // a made-up RAF: its header, then maker notes with the given 16-bit tags
    const raf = (tags) => {
      const b = new Uint8Array(400), v = new DataView(b.buffer), at = 100;
      b.set(new TextEncoder().encode('FUJIFILMCCD-RAW 0201'), 0);
      b.set(new TextEncoder().encode('FUJIFILM'), at); v.setUint32(at + 8, 12, true);
      const t = Object.entries(tags); v.setUint16(at + 12, t.length, true);
      t.forEach(([k, x], i) => { const e = at + 14 + 12 * i; v.setUint16(e, +k, true); v.setUint16(e + 2, 3, true); v.setUint32(e + 4, 1, true); v.setUint16(e + 8, x, true); });
      return b.buffer;
    };
    const cases = {
      x100Provia: { 0x1003: 0, 0x1401: 0, 0x1424: 0x1000 }, x100Velvia: { 0x1003: 0, 0x1401: 0, 0x1424: 0x1120 },
      x100Astia: { 0x1424: 0x1200 }, x100Yellow: { 0x1003: 0x302, 0x1424: 0x1000 }, x100Sepia: { 0x1003: 0x310, 0x1424: 0x1000 },
      acrosRed: { 0x1003: 0x501, 0x1401: 0 }, classicChrome: { 0x1003: 0, 0x1401: 0x600 }, proNegHi: { 0x1401: 0x501, 0x1424: 0x1300 },
      eterna: { 0x1401: 0x700 }, unknownOnX100: { 0x1401: 0, 0x1424: 0x1300 },
    };
    const out = {};
    for (const [k, tags] of Object.entries(cases)) {
      const s = fujiSim(raf(tags));
      out[k] = s && { look: s.film.replace('gmic-fujixtransiii-fuji-xtrans-iii-', ''), name: s.name, inApp: films.has(s.film) };
    }
    out.notRaf = fujiSim(new Uint8Array(400).buffer);
    return out;
  });
  const look = (k) => got[k]?.look ?? null;
  expect([look('x100Provia'), look('x100Velvia'), look('x100Astia'), look('x100Yellow'), look('x100Sepia')]).toEqual(['provia', 'velvia', 'astia', 'mono-ye', 'sepia']);
  expect([look('acrosRed'), look('classicChrome'), look('proNegHi')]).toEqual(['acros-r', 'classic-chrome', 'pro-neg-hi']);
  expect([look('eterna'), look('unknownOnX100'), got.notRaf]).toEqual([null, null, null]);
  for (const v of Object.values(got)) if (v) expect(v.inApp).toBe(true);
  expect(got.x100Provia.name).toBe('Provia (Standard)');
});
