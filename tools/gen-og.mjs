// The link preview banner, public/og.png: the icon, the landing headline and three app screenshots.
// Run after new screenshots or a new headline: node tools/gen-og.mjs (needs `npx playwright install chromium` once)
import { chromium } from 'playwright';
import { readFileSync, writeFileSync } from 'node:fs';

const file = path => new URL(`../${path}`, import.meta.url);
const dataUrl = (path, type) => `data:${type};base64,${readFileSync(file(path)).toString('base64')}`;
const phones = ['situation', 'markets', 'stocks']
  .map(name => `<img class="phone" src="${dataUrl(`public/screenshots/screenshot-${name}-new.png`, 'image/png')}">`)
  .join('');

const html = `<!doctype html><style>
  * { box-sizing: border-box; margin: 0; }
  body { width: 1200px; height: 630px; padding: 0 60px; display: flex; align-items: center; justify-content: space-between;
    background: #fff; color: #111; font-family: -apple-system, system-ui, sans-serif; }
  .icon { display: block; width: 100px; height: 100px; }
  h1 { margin: 28px 0 12px; font-size: 68px; line-height: 1.1; letter-spacing: -2px; }
  p { font-size: 30px; line-height: 1.3; color: #5b6470; }
  .phones { display: flex; gap: 16px; }
  .phone { display: block; width: 226px; border: 5px solid #111; border-radius: 34px; }
</style>
<div><img class="icon" src="${dataUrl('icon.svg', 'image/svg+xml')}"><h1>Epiphany</h1><p>Your world,<br>on one screen.</p></div>
<div class="phones">${phones}</div>`;

const browser = await chromium.launch();
let png;
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
  await page.setContent(html, { waitUntil: 'load' });
  png = await page.screenshot();
} finally {
  await browser.close();
}

if (png.equals(readFileSync(file('public/og.png')))) {
  console.log('public/og.png is already up to date');
} else {
  writeFileSync(file('public/og.png'), png);
  // Sites keep the old picture until its address changes.
  const page = readFileSync(file('index.html'), 'utf8');
  writeFileSync(file('index.html'), page.replace(/og\.png\?v=(\d+)/g, (_, v) => `og.png?v=${Number(v) + 1}`));
  console.log('wrote public/og.png and its new address in index.html');
}
