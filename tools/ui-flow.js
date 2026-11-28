// Dev helper: drives the real UI through the main write flows with Playwright
// and saves screenshots. node tools/ui-flow.js <outdir>
const { chromium } = require('playwright');
const out = process.argv[2] || 'screenshots';
const BASE = process.env.BASE || 'http://localhost:3000';
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: Number(process.argv[3] || 1) });
  // Skip the first-visit tour so it does not cover the screens under test.
  await page.addInitScript(() => { try { localStorage.setItem('tp-tour-done', '1'); } catch {} });
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/tile|ERR_TUNNEL|net::|fonts|status of 4/.test(m.text())) errors.push('console: ' + m.text()); });
  const shot = async (name, wait = 600) => { await page.waitForTimeout(wait); await page.screenshot({ path: `${out}/${name}.png` }); console.log('shot', name); };
  const lon = await (await page.request.get(BASE + '/api/destinations?q=London')).json();
  const cityId = lon.data.find((d) => d.country === 'Canada').destination_id;

  // 1. Add a place by clicking the map
  await page.goto(`${BASE}/#/explore/${cityId}`);
  await page.waitForTimeout(2200);
  await page.click('#add-place');
  await shot('10-add-mode', 300);
  await page.mouse.click(1000, 420);
  await page.waitForTimeout(400);
  await page.click('.modal [data-t=activity]');
  await page.fill('.modal [name=name]', 'Thames River Sunset Cruise');
  await page.fill('.modal [name=price_activity]', '-5');
  await page.click('.modal [data-submit]');
  await shot('11-validation', 300);
  await page.fill('.modal [name=price_activity]', '29');
  await page.fill('.modal [name=duration]', '1.5');
  await page.fill('.modal [name=description]', 'A one-hour cruise on the Thames from the Forks at golden hour.');
  await shot('12-add-form', 200);
  await page.click('.modal [data-submit]');
  await page.waitForTimeout(1800);
  await shot('13-added');

  // 2. Book it onto Alex's homecoming trip from the popup
  await page.click('.leaflet-popup [data-act=book]');
  await page.waitForTimeout(800);
  await shot('14-add-to-trip');
  await page.fill('.modal [data-q]', 'Homecoming');
  await page.waitForTimeout(800);
  await page.click('.modal [data-list] [data-id]');
  await page.waitForTimeout(800);
  await page.fill('.modal [name=start]', '2027-10-20T10:00');
  await page.fill('.modal [name=end]', '2027-10-20T11:30');
  await page.click('.modal [data-submit]');
  await shot('15-booking-outside-stay', 500);
  await page.fill('.modal [name=start]', '2027-10-17T18:00');
  await page.fill('.modal [name=end]', '2027-10-17T19:30');
  await page.click('.modal [data-submit]');
  await page.waitForTimeout(1200);

  // 3. Trip view, reschedule with shift
  const trips = await (await page.request.get(BASE + '/api/trips?q=Homecoming')).json();
  const tid = trips.data[0].trip_id;
  await page.goto(`${BASE}/#/trips/${tid}`);
  await page.waitForTimeout(2200);
  await shot('16-trip');
  await page.click('#edit-trip');
  await page.fill('.modal [name=start_date]', '2027-10-22');
  await page.fill('.modal [name=end_date]', '2027-10-25');
  await shot('17-reschedule', 300);
  await page.click('.modal [data-submit]');
  await page.waitForTimeout(1500);
  await shot('18-rescheduled');
  // move it back
  await page.click('#edit-trip');
  await page.fill('.modal [name=start_date]', '2027-10-15');
  await page.fill('.modal [name=end_date]', '2027-10-18');
  await page.click('.modal [data-submit]');
  await page.waitForTimeout(1200);

  // 4. Remove the new place (booked -> RESTRICT -> force)
  const found = await (await page.request.get(`${BASE}/api/attractions?destination_id=${cityId}&q=Sunset%20Cruise`)).json();
  const aid = found.data[0].attraction_id;
  await page.goto(`${BASE}/#/explore/${cityId}/${aid}`);
  await page.waitForTimeout(2500);
  await page.click('.leaflet-popup [data-act=delete]');
  await page.click('.modal [data-submit]');
  await page.waitForTimeout(800);
  await shot('19-restrict');
  await page.click('.modal [data-submit]');
  await page.waitForTimeout(1500);
  await shot('20-removed');

  // 5. Pages
  await page.goto(`${BASE}/#/guide`); await shot('21-guide', 1200);
  await page.goto(`${BASE}/#/insights`); await page.waitForTimeout(2000);
  await page.evaluate(() => document.querySelector('#price-form').scrollIntoView());
  await shot('22-pricing', 800);
  await page.goto(`${BASE}/#/trips`); await page.waitForTimeout(1500);
  await page.click('#new-trip'); await page.waitForTimeout(300);
  await page.fill('.modal [data-user]', 'alex'); await page.waitForTimeout(700);
  await page.keyboard.press('Enter');
  await page.fill('.modal [name=trip_name]', 'Reading Week');
  await page.fill('.modal [data-city]', 'Lond'); await page.waitForTimeout(700);
  await shot('23-new-trip', 200);
  console.log(errors.length ? errors.join('\n') : 'no console errors');
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
