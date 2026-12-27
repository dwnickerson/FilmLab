// v1.24.0: on a tablet held upright (600–820 px wide) the panel sits beside the photo, as on a computer (the owner, on
// an iPad: "the work area is to small"; picked mockup A). Phones keep the panel under the photo.
const { test, expect } = require('@playwright/test');
const { fresh, openPhoto } = require('./helpers');

const boxes = (page) => page.evaluate(() => {
  const g = (s) => document.querySelector(s).getBoundingClientRect();
  const t = document.querySelector('#panel > .tabs'), b = [...t.querySelectorAll('button')].map((x) => x.getBoundingClientRect());
  return { viewer: g('#viewer'), panel: g('#panel'), rows: new Set(b.map((r) => Math.round(r.top))).size, tabsFit: t.scrollWidth <= t.clientWidth, h: innerHeight };
});

for (const [width, height, name] of [[820, 1180, 'iPad'], [744, 1133, 'iPad mini']]) {
  test(`${name} upright (${width} px): the panel beside the photo, the tabs in two rows`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const errors = await fresh(page);
    await openPhoto(page);
    const b = await boxes(page);
    expect(b.panel.left).toBeGreaterThanOrEqual(b.viewer.right - 1);   // beside, not under
    expect(b.panel.width).toBeCloseTo(340, 0);
    expect(b.viewer.height).toBeGreaterThan(b.h * 0.7);
    expect(b.rows).toBe(2);
    expect(b.tabsFit).toBe(true);
    const over = await page.evaluate(() => [...document.querySelectorAll('.bar')].map((x) => x.scrollWidth - x.clientWidth).filter((d) => d > 1));
    expect(over).toEqual([]);
    expect(errors).toEqual([]);
  });
}

test('a phone (440 px) keeps the panel under the photo, the tabs in one row', async ({ page }) => {
  await page.setViewportSize({ width: 440, height: 956 });
  const errors = await fresh(page);
  await openPhoto(page);
  const b = await boxes(page);
  expect(b.panel.top).toBeGreaterThanOrEqual(b.viewer.bottom - 1);
  expect(b.rows).toBe(1);
  expect(errors).toEqual([]);
});
