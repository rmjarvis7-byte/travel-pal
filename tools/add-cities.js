#!/usr/bin/env node
/*
 * npm run add-cities [-- --no-enrich]
 *
 * Adds the upstate New York, New England, Quebec and British Columbia cities below to the
 * destination table (skipping any that already exist), then runs
 * `npm run enrich -- --city <name>` for each new one so it fills with real
 * hotels, restaurants and sights from OpenStreetMap. Safe to run again.
 */
require('dotenv').config();
const path = require('path');
const { spawnSync } = require('child_process');
const mysql = require('mysql2/promise');

const CITIES = [
  ['Syracuse', 'United States', 43.048100, -76.147400],
  ['Albany', 'United States', 42.652600, -73.756200],
  ['Buffalo', 'United States', 42.886400, -78.878400],
  ['Rochester', 'United States', 43.156600, -77.608800],
  ['Lake Placid', 'United States', 44.279500, -73.979900],
  ['Burlington', 'United States', 44.475900, -73.212100], // Vermont
  ['Portland', 'United States', 43.659100, -70.256800], // Maine
  ['Trois-Rivières', 'Canada', 46.343200, -72.547700],
  ['Kamloops', 'Canada', 50.674500, -120.327300],
  ['Vernon', 'Canada', 50.267000, -119.272000],
  ['Kelowna', 'Canada', 49.888000, -119.496000],
  ['Squamish', 'Canada', 49.701600, -123.155800],
  ['Chilliwack', 'Canada', 49.157900, -121.951500],
  ['Penticton', 'Canada', 49.499100, -119.593700],
  ['Simcoe', 'Canada', 42.837000, -80.304000], // Ontario (Norfolk County)
  ['Oakville', 'Canada', 43.467500, -79.687700],
  ['Milton', 'Canada', 43.518300, -79.877400], // Ontario
  ['Ottawa', 'Canada', 45.421500, -75.697200], // already in the original data; listed so it is never added twice
];

(async () => {
  const db = await mysql.createConnection({
    host: process.env.DB_HOST || 'localhost', port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME || 'travel_pal',
  });
  const added = [];
  try {
    for (const [city, country, lat, lng] of CITIES) {
      const [r] = await db.query(
        `INSERT INTO destination (city, country, latitude, longitude, map_detail)
         SELECT ?, ?, ?, ?, 'approximate' FROM DUAL
         WHERE NOT EXISTS (SELECT 1 FROM destination WHERE city = ? AND country = ?)`,
        [city, country, lat, lng, city, country]);
      if (r.affectedRows) added.push(city);
      console.log(`${r.affectedRows ? 'Added  ' : 'Already'} ${city}, ${country}`);
    }
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
    return;
  } finally { await db.end(); }

  if (process.argv.includes('--no-enrich') || !added.length) return;
  for (const city of added) {
    console.log(`\nFilling ${city} with real places…`);
    spawnSync(process.execPath, [path.join(__dirname, 'enrich.js'), '--city', city], { stdio: 'inherit' });
  }
})();
