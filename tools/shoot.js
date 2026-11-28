// Dev helper: screenshots of the main screens + console errors.
// node tools/shoot.js <outdir> [scale]
const { chromium } = require('playwright');
const out = process.argv[2] || 'screenshots';
const scale = Number(process.argv[3] || 1);
const BASE = process.env.BASE || 'http://localhost:3000';
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: scale });
  // Skip the first-visit tour so it does not cover the screens under test.
  await page.addInitScript(() => { try { localStorage.setItem('tp-tour-done', '1'); } catch {} });
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/tile|ERR_TUNNEL|net::|fonts/.test(m.text())) errors.push('console: ' + m.text()); });
  const shot = async (name, wait = 1500) => { await page.waitForTimeout(wait); await page.screenshot({ path: `${out}/${name}.png` }); console.log('shot', name); };
  await page.goto(BASE + '/#/explore'); await shot('01-world', 2500);
  const london = await page.evaluate(() => fetch('/api/destinations?q=London').then(r => r.json()).then(j => j.data.find(d => d.country === 'Canada').destination_id));
  await page.goto(BASE + `/#/explore/${london}`); await shot('02-city', 2500);
  await page.locator('.place').first().click(); await shot('03-popup', 1500);
  await page.goto(BASE + '/#/trips?user=2001'); await shot('04-trips', 2500);
  await page.goto(BASE + '/#/insights'); await shot('05-insights', 2500);
  await page.goto(BASE + '/#/travellers'); await shot('06-travellers', 1500);
  await page.click('#sql-toggle'); await shot('07-sql', 800);
  console.log(errors.length ? errors.join('\n') : 'no console errors');
  await browser.close();
})();
