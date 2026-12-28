// Retakes the two landing page pictures, public/landing/web-light.jpg and web-dark.jpg, from the live site.
// No login: the page is told it has a sample Pro user, so no real account is shown. Prices and the map are live.
// Usage: node scripts/landing-shots.mjs   (needs `npx playwright install chromium` once)
import { chromium } from 'playwright';
import { writeFileSync } from 'node:fs';

const BASE = 'https://epiphany.jaybulb.com';
const USER = { email: 'demo@example.com', name: 'Demo', tier: 'pro' };

const browser = await chromium.launch();
const shots = {};
try {
  for (const colorScheme of ['light', 'dark']) {
    const context = await browser.newContext({
      viewport: { width: 1600, height: 1000 },
      colorScheme,
      geolocation: { latitude: 49.2193, longitude: -122.5984 }, // Maple Ridge, as the picture's alt text says
      permissions: ['geolocation'],
      serviceWorkers: 'block', // a service worker would answer before the sample user below
    });
    const page = await context.newPage();
    await page.route(/\/api\/auth\?action=me/, (route) => route.fulfill({ json: { authenticated: true, user: USER } }));
    await page.goto(BASE, { waitUntil: 'domcontentloaded' });
    await page.locator('nav[aria-label="Sections"]').getByText('Markets', { exact: true }).click();

    // Both show only once real prices arrive.
    const panel = page.locator('.epiphany-panel');
    await panel.getByText('Dow', { exact: true }).waitFor({ timeout: 60000 });
    await panel.getByLabel('Remove JPM from watchlist').waitFor({ timeout: 60000 });
    await page.waitForTimeout(20000); // map tiles, pins and the small charts
    if (await page.getByText('Map failed to load').isVisible()) throw new Error('the map did not load');

    shots[colorScheme] = await page.screenshot({ type: 'jpeg', quality: 85 });
    await context.close();
  }
} finally {
  await browser.close();
}

// Written together, so a failed run never leaves one new picture beside one old one.
for (const [name, image] of Object.entries(shots)) {
  writeFileSync(new URL(`../public/landing/web-${name}.jpg`, import.meta.url), image);
  console.log(`saved public/landing/web-${name}.jpg`);
}
