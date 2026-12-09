// Text contrast in every theme (WCAG 2 AA), checked by axe-core.
const { test, expect } = require('@playwright/test');
const AxeBuilder = require('@axe-core/playwright').default;
const { fresh, openPhoto } = require('./helpers');

const THEMES = ['contact', 'booth', 'safelight', 'mask', 'classic'];
const TABS = ['film', 'light', 'color', 'detail', 'local', 'lens', 'crop'];

// Switched-off controls are exempt in WCAG (the panel before a photo is open,
// film sliders before a film is chosen), so they are left out.
async function contrastProblems(page, where) {
  const r = await new AxeBuilder({ page }).withRules(['color-contrast'])
    .exclude('#panel.disabled').exclude('.off').exclude('[disabled]').analyze();
  return r.violations.flatMap((v) => v.nodes.map((n) => `${where}: ${n.target.join(' ')} · ${n.any[0]?.message || ''}`));
}

for (const theme of THEMES) {
  test(`contrast: ${theme}`, async ({ page }) => {
    await fresh(page, { theme });
    let bad = await contrastProblems(page, 'start');
    await openPhoto(page);
    for (const tab of TABS) {
      await page.click(`.tabs button[data-tab=${tab}]`);
      await page.waitForTimeout(150);
      bad = bad.concat(await contrastProblems(page, tab));
    }
    await page.click('#settings');
    bad = bad.concat(await contrastProblems(page, 'settings'));
    await page.keyboard.press('Escape');
    await page.click('#help');
    bad = bad.concat(await contrastProblems(page, 'help'));
    await page.keyboard.press('Escape');
    await page.click('#export');
    bad = bad.concat(await contrastProblems(page, 'export'));
    bad = [...new Set(bad.map((b) => b.replace(/^\w+: /, '')))];   // same element on many tabs: once
    expect(bad, bad.join('\n')).toEqual([]);
  });
}
