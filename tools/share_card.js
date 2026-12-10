// Makes icons/share-card.png (the picture link previews show), with the number of film
// looks taken from data/films.json. Run from the repository: node tools/share_card.js
// (needs Playwright, as the tests do). Then bump ?v= on the share-card URLs in index.html,
// so chat apps and social sites fetch the new picture instead of their cached one.
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const n = JSON.parse(fs.readFileSync(path.join(root, 'data/films.json'), 'utf8')).films.length;
const font = (f) => `url(data:font/woff2;base64,${fs.readFileSync(path.join(root, 'fonts', f)).toString('base64')})`;
// the logo without its rounded background tile
const logo = fs.readFileSync(path.join(root, 'icons/logo.svg'), 'utf8').replace(/<rect width="1024" height="1024"[^>]*\/>/, '');

const html = `<!doctype html><style>
@font-face { font-family: Plex; font-weight: 400; src: ${font('ibm-plex-sans-400.woff2')}; }
@font-face { font-family: Plex; font-weight: 600; src: ${font('ibm-plex-sans-600.woff2')}; }
@font-face { font-family: PlexMono; font-weight: 500; src: ${font('ibm-plex-mono-500.woff2')}; }
html, body { margin: 0; }
body { width: 1200px; height: 630px; background: #f4f4f2; display: flex; align-items: center; font-family: Plex; color: #121212; }
.logo { width: 500px; height: 500px; margin-left: 40px; }
.logo svg { width: 100%; height: 100%; }
h1 { font-weight: 600; font-size: 124px; letter-spacing: -2px; margin: 0 0 10px; line-height: 1; }
p { font-size: 38px; line-height: 1.3; color: #3a3a3a; margin: 0 0 26px; }
.tag { font-family: PlexMono; font-weight: 500; font-size: 22px; color: #d0281e; }
</style>
<div class="logo">${logo}</div>
<div><h1>Filmlab</h1><p>${n} film looks for your photos,<br>right in your browser.</p><div class="tag">RAW · JPEG · TIFF · nothing is uploaded</div></div>`;

(async () => {
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1200, height: 630 } });
  await p.setContent(html);
  await p.evaluate(() => document.fonts.ready);
  await p.screenshot({ path: path.join(root, 'icons/share-card.png') });
  await b.close();
  console.log(`icons/share-card.png: ${n} film looks`);
})();
