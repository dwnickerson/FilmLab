// v1.14: where exports are saved. A folder picked once and remembered, or the Save dialog each time
// (File System Access, Chrome/Edge on a computer). The pickers are stood in for by folders in the
// browser's private file system (OPFS), which has the same handles.
const { test, expect } = require('@playwright/test');
const path = require('path');
const { fresh } = require('./helpers');

const pickers = () => {
  const root = () => navigator.storage.getDirectory();
  window.__picks = [];
  window.showDirectoryPicker = async (o) => { window.__picks.push(['dir', o?.mode]); return (await root()).getDirectoryHandle(window.__dirName || 'Exports', { create: true }); };
  window.showSaveFilePicker = async (o) => { window.__picks.push(['file', o?.suggestedName]); return (await (await root()).getDirectoryHandle('Asked', { create: true })).getFileHandle('chosen.jpg', { create: true }); };
};
const list = (page, dir) => page.evaluate(async (dir) => {
  const d = await (await navigator.storage.getDirectory()).getDirectoryHandle(dir, { create: true }), out = [];
  for await (const [n, h] of d.entries()) out.push([n, (await h.getFile()).size]);
  return out.sort();
}, dir);

test('save to a folder: chosen once, remembered, separate files, never over one already there', async ({ page }) => {
  await page.addInitScript(pickers);
  const errors = await fresh(page);
  await page.evaluate(async () => { const r = await navigator.storage.getDirectory(); for await (const n of r.keys()) await r.removeEntry(n, { recursive: true }); });
  await page.setInputFiles('#openfolder', path.join(__dirname, 'fixtures', 'folder'));
  await expect(page.locator('#strip .thumb')).toHaveCount(3, { timeout: 60_000 });
  await page.waitForTimeout(800);

  await page.click('#export');
  await expect(page.locator('#exdestrow')).toBeVisible();
  await expect(page.locator('#exdestlabel')).toHaveText('Save to');
  const opts = await page.locator('#exdest option').allTextContents();
  expect(opts).toEqual(['Downloads folder', 'Choose a folder…', 'Ask where, each time']);
  await page.selectOption('#exsize', '2048');
  await page.selectOption('#exdest', 'choose');
  await expect(page.locator('#exdest')).toHaveValue('folder');
  await expect(page.locator('#exdest option:checked')).toHaveText('Folder: Exports');
  await expect(page.locator('#exdestnote')).toContainText('Into Exports, as separate files (no zip)');
  await page.click('#exgo');
  await expect(page.locator('#exportdlg')).toBeHidden({ timeout: 120_000 });
  const one = await list(page, 'Exports');
  expect(one).toHaveLength(1);
  expect(one[0][0]).toMatch(/\.jpg$/);
  expect(one[0][1]).toBeGreaterThan(5000);

  // after a reload the folder is still there and still chosen; again: a second file beside the first
  await page.reload();
  await page.setInputFiles('#openfolder', path.join(__dirname, 'fixtures', 'folder'));
  await expect(page.locator('#strip .thumb')).toHaveCount(3, { timeout: 60_000 });
  await page.waitForTimeout(800);
  await page.click('#export');
  await expect(page.locator('#exdest')).toHaveValue('folder');
  await page.selectOption('#exsize', '2048');
  await page.click('#exgo');
  await expect(page.locator('#exportdlg')).toBeHidden({ timeout: 120_000 });
  const two = await list(page, 'Exports');
  expect(two).toHaveLength(2);
  expect(two.map(([n]) => n).join(' ')).toMatch(/-2\.jpg/);

  // several photos: separate files, no zip
  await page.click('#selall');
  await page.click('#exportsel');
  await page.selectOption('#exsize', '2048');
  await page.selectOption('#exlayout', 'single');
  await page.click('#exgo');
  await expect(page.locator('#exportdlg')).toBeHidden({ timeout: 240_000 });
  const all = await list(page, 'Exports');
  expect(all).toHaveLength(5);
  expect(all.some(([n]) => n.endsWith('.zip'))).toBe(false);
  expect(errors).toEqual([]);
});

test('ask where, each time: the Save dialog for one photo, cancelled means nothing is saved', async ({ page }) => {
  await page.addInitScript(pickers);
  const errors = await fresh(page);
  await page.evaluate(async () => { const r = await navigator.storage.getDirectory(); for await (const n of r.keys()) await r.removeEntry(n, { recursive: true }); });
  await page.setInputFiles('#open', path.join(__dirname, 'fixtures', 'sample.jpg'));
  await page.waitForFunction(() => !document.querySelector('#panel').classList.contains('disabled'), null, { timeout: 60_000 });
  await page.waitForTimeout(800);

  await page.click('#export');
  await page.selectOption('#exsize', '2048');
  await page.selectOption('#exdest', 'ask');
  await expect(page.locator('#exdestnote')).toContainText('Save dialog opens when you export');
  // cancelled: the dialog stays, nothing is written
  await page.evaluate(() => { window.__save = window.showSaveFilePicker; window.showSaveFilePicker = async () => { throw new DOMException('cancelled', 'AbortError'); }; });
  await page.click('#exgo');
  await page.waitForTimeout(500);
  await expect(page.locator('#exportdlg')).toBeVisible();
  await expect(page.locator('#exgo')).toBeEnabled();
  expect(await list(page, 'Asked')).toEqual([]);
  await page.evaluate(() => { window.showSaveFilePicker = window.__save; });
  await page.click('#exgo');
  await expect(page.locator('#exportdlg')).toBeHidden({ timeout: 120_000 });
  const [pick] = await page.evaluate(() => window.__picks.filter(([k]) => k === 'file'));
  expect(pick[1]).toMatch(/^sample.*\.jpg$/);           // the name it would have had
  const saved = await list(page, 'Asked');
  expect(saved).toEqual([['chosen.jpg', expect.any(Number)]]);
  expect(saved[0][1]).toBeGreaterThan(5000);
  expect(errors).toEqual([]);
});
