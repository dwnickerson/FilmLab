// Peak memory of a full-size export, as the operating system sees it: the page's process (the
// "renderer", workers included) and the GPU process (software WebGL here), sampled every 25 ms.
//   python3 -m http.server 4173 &        (in the repository; PORT=… for another)
//   node tools/memory.js <photo> [jpeg|tiff16|avif|webp|hdr] [label] [sharpening 0|1|2]
// ZOOM=1 zooms to 100% first (the full size is then open); SAVE=<file> keeps the export.
// Timings say nothing about a phone (software WebGL); memory, roughly, does.
const { chromium } = require('playwright');
const fs = require('fs');
const [,, raw, format = 'jpeg', label = '', sharp = '0'] = process.argv;
function procs() {
  const out = [];
  for (const pid of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(pid)) continue;
    try {
      const cmd = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8');
      if (!/chrom/i.test(cmd)) continue;
      const type = (cmd.match(/--type=([a-z-]+)/) || [, 'browser'])[1];
      const ext = cmd.includes('--extension-process');
      const sm = fs.readFileSync(`/proc/${pid}/smaps_rollup`, 'utf8');
      const pss = +(sm.match(/^Pss:\s+(\d+)/m) || [, 0])[1] / 1024;
      out.push({ pid, type: ext ? 'ext' : type, pss });
    } catch {}
  }
  return out;
}
const sum = (t) => procs().filter((p) => p.type === t).reduce((s, p) => s + p.pss, 0);
(async () => {
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--js-flags=--expose-gc'] });
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
  const errors = []; page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`http://localhost:${process.env.PORT || 4173}/index.html`);
  await page.evaluate(async () => { localStorage.clear(); await new Promise((ok) => { const r = indexedDB.deleteDatabase('filmlab'); r.onsuccess = r.onerror = r.onblocked = ok; }); });
  await page.reload();
  let phase = 'open', peaks = {};
  const tick = setInterval(() => {
    const r = sum('renderer'), g = sum('gpu-process');
    peaks[phase] = peaks[phase] || { renderer: 0, gpu: 0, total: 0 };
    const P = peaks[phase]; P.renderer = Math.max(P.renderer, r); P.gpu = Math.max(P.gpu, g); P.total = Math.max(P.total, r + g);
  }, 25);
  const t0 = Date.now();
  await page.setInputFiles('#open', raw);
  await page.waitForFunction(() => !document.querySelector('#panel').classList.contains('disabled'), null, { timeout: 120_000 });
  await page.waitForTimeout(2000);
  const tOpen = Date.now() - t0;
  if (process.env.ZOOM) { await page.click('#zoom100'); await page.waitForTimeout(15000); }
  phase = 'idle';
  await page.evaluate(() => window.gc && gc());
  await page.waitForTimeout(1500);
  await page.click('#export');
  await page.selectOption('#exformat', format);
  await page.selectOption('#exsize', '0'); await page.selectOption('#exsharp', sharp);
  await expectSize(page);
  await page.waitForTimeout(1500);
  phase = 'export';
  const t1 = Date.now();
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 300_000 }), page.click('#exgo')]);
  const tExp = Date.now() - t1;
  const file = await dl.path(); const bytes = fs.statSync(file).size; if (process.env.SAVE) fs.copyFileSync(file, process.env.SAVE);
  await page.waitForTimeout(1500);
  clearInterval(tick);
  const r = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, Math.round(v)]));
  console.log(JSON.stringify({ label, sharp, raw: raw.split('/').pop(), format, openMs: tOpen, exportMs: tExp, fileMB: +(bytes / 1e6).toFixed(1),
    idle: r(peaks.idle), open: r(peaks.open), export: r(peaks.export), errors }));
  await browser.close();
})();
async function expectSize(page) { await page.waitForFunction(() => /px/.test(document.querySelector('#expvsize').textContent), null, { timeout: 120_000 }); }

