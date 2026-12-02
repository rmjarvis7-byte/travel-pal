#!/usr/bin/env node
/*
 * npm run add-cities [-- --no-enrich]
 *
 * Adds the extra cities below (upstate New York, New England, Quebec, British Columbia, Ontario
 * 25 more US cities, 25 in Latin America, 15 in Africa, 6 in New Zealand, 30 more in Asia and 5 more in Australia) to the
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
  // 25 more US cities (2026-12-02)
  ['Philadelphia', 'United States', 39.952600, -75.165200],
  ['Atlanta', 'United States', 33.749000, -84.388000],
  ['Denver', 'United States', 39.739200, -104.990300],
  ['Nashville', 'United States', 36.162700, -86.781600],
  ['San Diego', 'United States', 32.715700, -117.161100],
  ['Phoenix', 'United States', 33.448400, -112.074000],
  ['Dallas', 'United States', 32.776700, -96.797000],
  ['Houston', 'United States', 29.760400, -95.369800],
  ['San Antonio', 'United States', 29.424100, -98.493600],
  ['Minneapolis', 'United States', 44.977800, -93.265000],
  ['Detroit', 'United States', 42.331400, -83.045800],
  ['Pittsburgh', 'United States', 40.440600, -79.995900],
  ['Baltimore', 'United States', 39.290400, -76.612200],
  ['Charleston', 'United States', 32.776500, -79.931100], // South Carolina
  ['Savannah', 'United States', 32.080900, -81.091200],
  ['Salt Lake City', 'United States', 40.760800, -111.891000],
  ['Orlando', 'United States', 28.538400, -81.378900],
  ['St. Louis', 'United States', 38.627000, -90.199400],
  ['Kansas City', 'United States', 39.099700, -94.578600], // Missouri
  ['Charlotte', 'United States', 35.227100, -80.843100],
  ['Cleveland', 'United States', 41.499300, -81.694400],
  ['Santa Fe', 'United States', 35.687000, -105.937800], // New Mexico
  ['Sedona', 'United States', 34.869700, -111.761000], // Arizona
  ['Asheville', 'United States', 35.595100, -82.551500],
  ['Anchorage', 'United States', 61.218100, -149.900300],
  // 25 Latin America, 15 Africa, 6 New Zealand (2026-12-02)
  ['Guadalajara', 'Mexico', 20.659700, -103.349600],
  ['Oaxaca', 'Mexico', 17.073200, -96.726600],
  ['Puerto Vallarta', 'Mexico', 20.653400, -105.225300],
  ['Playa del Carmen', 'Mexico', 20.629600, -87.073900],
  ['Mérida', 'Mexico', 20.967400, -89.592600],
  ['San José', 'Costa Rica', 9.928100, -84.090700],
  ['Panama City', 'Panama', 8.982400, -79.519900],
  ['Antigua Guatemala', 'Guatemala', 14.558600, -90.729500],
  ['Medellín', 'Colombia', 6.244200, -75.581200],
  ['Quito', 'Ecuador', -0.180700, -78.467800],
  ['Cuenca', 'Ecuador', -2.900100, -79.005900],
  ['Arequipa', 'Peru', -16.409000, -71.537500],
  ['La Paz', 'Bolivia', -16.489700, -68.119300],
  ['Montevideo', 'Uruguay', -34.901100, -56.164500],
  ['Mendoza', 'Argentina', -32.889500, -68.845800],
  ['Córdoba', 'Argentina', -31.420100, -64.188800],
  ['Bariloche', 'Argentina', -41.133500, -71.310300],
  ['Valparaíso', 'Chile', -33.047200, -71.612700],
  ['Salvador', 'Brazil', -12.977700, -38.501600],
  ['Florianópolis', 'Brazil', -27.594900, -48.548200],
  ['Brasília', 'Brazil', -15.797500, -47.891900],
  ['Belo Horizonte', 'Brazil', -19.916700, -43.934500],
  ['San Juan', 'Puerto Rico', 18.465500, -66.105700],
  ['Santo Domingo', 'Dominican Republic', 18.486100, -69.931200],
  ['Asunción', 'Paraguay', -25.263700, -57.575900],
  ['Johannesburg', 'South Africa', -26.204100, 28.047300],
  ['Durban', 'South Africa', -29.858700, 31.021800],
  ['Accra', 'Ghana', 5.603700, -0.187000],
  ['Lagos', 'Nigeria', 6.455000, 3.394100],
  ['Dakar', 'Senegal', 14.716700, -17.467700],
  ['Addis Ababa', 'Ethiopia', 9.030000, 38.740000],
  ['Kigali', 'Rwanda', -1.944100, 30.061900],
  ['Kampala', 'Uganda', 0.347600, 32.582500],
  ['Windhoek', 'Namibia', -22.560900, 17.065800],
  ['Victoria Falls', 'Zimbabwe', -17.924300, 25.857200],
  ['Tunis', 'Tunisia', 36.806500, 10.181500],
  ['Casablanca', 'Morocco', 33.573100, -7.589800],
  ['Fes', 'Morocco', 34.018100, -5.007800],
  ['Luxor', 'Egypt', 25.687200, 32.639600],
  ['Mombasa', 'Kenya', -4.043500, 39.668200],
  ['Wellington', 'New Zealand', -41.286600, 174.775600],
  ['Christchurch', 'New Zealand', -43.532100, 172.636200],
  ['Queenstown', 'New Zealand', -45.031200, 168.662600],
  ['Rotorua', 'New Zealand', -38.136800, 176.249700],
  ['Dunedin', 'New Zealand', -45.878800, 170.502800],
  ['Napier', 'New Zealand', -39.492800, 176.912000],
  // 30 more in Asia, 5 more in Australia (2026-12-02)
  ['Sapporo', 'Japan', 43.061800, 141.354500],
  ['Hiroshima', 'Japan', 34.385300, 132.455300],
  ['Fukuoka', 'Japan', 33.590400, 130.401700],
  ['Nara', 'Japan', 34.685100, 135.804800],
  ['Busan', 'South Korea', 35.179600, 129.075600],
  ['Jeju City', 'South Korea', 33.499600, 126.531200],
  ['Taipei', 'Taiwan', 25.033000, 121.565400],
  ['Chengdu', 'China', 30.572800, 104.066800],
  ["Xi'an", 'China', 34.341600, 108.939800],
  ['Guilin', 'China', 25.273600, 110.290000],
  ['Hangzhou', 'China', 30.274100, 120.155100],
  ['Ho Chi Minh City', 'Vietnam', 10.823100, 106.629700],
  ['Da Nang', 'Vietnam', 16.054400, 108.202200],
  ['Hoi An', 'Vietnam', 15.880100, 108.338000],
  ['Chiang Mai', 'Thailand', 18.788300, 98.985300],
  ['Krabi', 'Thailand', 8.086300, 98.906300],
  ['Siem Reap', 'Cambodia', 13.367100, 103.844800],
  ['Phnom Penh', 'Cambodia', 11.556400, 104.928200],
  ['Luang Prabang', 'Laos', 19.885600, 102.134700],
  ['George Town', 'Malaysia', 5.414100, 100.328800], // Penang
  ['Jakarta', 'Indonesia', -6.208800, 106.845600],
  ['Yogyakarta', 'Indonesia', -7.795600, 110.369500],
  ['Cebu City', 'Philippines', 10.315700, 123.885400],
  ['Goa', 'India', 15.490900, 73.827800], // Panaji
  ['Agra', 'India', 27.176700, 78.008100],
  ['Varanasi', 'India', 25.317600, 82.973900],
  ['Bengaluru', 'India', 12.971600, 77.594600],
  ['Colombo', 'Sri Lanka', 6.927100, 79.861200],
  ['Kathmandu', 'Nepal', 27.717200, 85.324000],
  ['Male', 'Maldives', 4.175500, 73.509300],
  ['Brisbane', 'Australia', -27.469800, 153.025100],
  ['Perth', 'Australia', -31.950500, 115.860500],
  ['Adelaide', 'Australia', -34.928500, 138.600700],
  ['Cairns', 'Australia', -16.918600, 145.778100],
  ['Hobart', 'Australia', -42.882100, 147.327200],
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
