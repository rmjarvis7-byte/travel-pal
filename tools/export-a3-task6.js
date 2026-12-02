#!/usr/bin/env node
/*
 * npm run export-a3 [-- --out <file>]
 *
 * Writes the Assignment 3 "Task 3: substantial data loading" script (task6.sql)
 * from the live travel_pal database behind the web app, in exactly the format
 * of the original: the ten A3 tables only, their original columns only,
 * UPPERCASE table names, 400 rows per INSERT, the same verification queries.
 *   - Users 1-5 are left out: Task 2 (task4.sql) inserts them first.
 *   - Accounts that can log in (password set) and their trips are left out:
 *     they are real people, not sample data.
 *   - The first five rows of every table (as sorted by the sample SELECTs at
 *     the end) are kept exactly as in the original script, and checked.
 *   - Columns the A3 schema does not have (place coordinates, OSM ids,
 *     websites, photos, logins, trip privacy) are not exported.
 */
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');

const HEADER = "-- TRAVEL_PAL | Task 6: realistic synthetic data\n-- Run once in MySQL Workbench after creating the ten tables in Task 1.\n-- Compatible with the updated DECIMAL definitions: coordinates (9,6),\n-- hotel/activity prices (8,2), and activity duration (4,1).\n-- The five Task 5 users are preserved if present, inserted if absent.\n-- All other tables must be empty and APP_USER must have no IDs above 5.\n-- No tables are altered or deleted. Foreign key checks remain enabled.\n-- Listings, prices and ratings are synthetic, not verified actual businesses.\n-- Prices are CAD: hotel nightly rate per room, activity fee per person.\n-- ACTIVITY.duration is hours. TRIP_ATTRACTION.no_people is travelling party size.\n-- Addresses are locality descriptors rather than invented street numbers.\nUSE TRAVEL_PAL;\nSET FOREIGN_KEY_CHECKS = 1;\nSTART TRANSACTION;";
const TRAILER = "COMMIT;\n\n-- Verify total tuples per relation.\n\nSELECT 'APP_USER' AS relation_name, COUNT(*) AS tuple_count FROM `APP_USER`\nUNION ALL\nSELECT 'DESTINATION' AS relation_name, COUNT(*) AS tuple_count FROM `DESTINATION`\nUNION ALL\nSELECT 'ATTRACTION' AS relation_name, COUNT(*) AS tuple_count FROM `ATTRACTION`\nUNION ALL\nSELECT 'HOTEL' AS relation_name, COUNT(*) AS tuple_count FROM `HOTEL`\nUNION ALL\nSELECT 'RESTAURANT' AS relation_name, COUNT(*) AS tuple_count FROM `RESTAURANT`\nUNION ALL\nSELECT 'ACTIVITY' AS relation_name, COUNT(*) AS tuple_count FROM `ACTIVITY`\nUNION ALL\nSELECT 'DESTINATION_ATTRACTION' AS relation_name, COUNT(*) AS tuple_count FROM `DESTINATION_ATTRACTION`\nUNION ALL\nSELECT 'TRIP' AS relation_name, COUNT(*) AS tuple_count FROM `TRIP`\nUNION ALL\nSELECT 'TRIP_DESTINATION' AS relation_name, COUNT(*) AS tuple_count FROM `TRIP_DESTINATION`\nUNION ALL\nSELECT 'TRIP_ATTRACTION' AS relation_name, COUNT(*) AS tuple_count FROM `TRIP_ATTRACTION`;\n\n\n-- Integrity checks: all three counts should be zero.\nSELECT COUNT(*) AS invalid_booking_destination_or_time\nFROM `TRIP_ATTRACTION` ta\nWHERE NOT EXISTS (\n    SELECT 1 FROM `TRIP_DESTINATION` td\n    JOIN `DESTINATION_ATTRACTION` da ON da.destination_id = td.destination_id\n    WHERE td.trip_id = ta.trip_id AND da.attraction_id = ta.attraction_id\n      AND ta.`start` >= td.arrival_date AND ta.`end` <= td.departure_date\n      AND ta.`start` < ta.`end`\n);\nSELECT COUNT(*) AS invalid_activity_duration\nFROM `TRIP_ATTRACTION` ta JOIN `ACTIVITY` a ON a.attraction_id = ta.attraction_id\nWHERE TIMESTAMPDIFF(MINUTE, ta.`start`, ta.`end`) <> a.duration * 60;\nSELECT COUNT(*) AS invalid_attraction_category\nFROM `ATTRACTION` a\nLEFT JOIN `HOTEL` h ON a.attraction_id = h.attraction_id\nLEFT JOIN `RESTAURANT` r ON a.attraction_id = r.attraction_id\nLEFT JOIN `ACTIVITY` v ON a.attraction_id = v.attraction_id\nWHERE ((h.attraction_id IS NOT NULL) + (r.attraction_id IS NOT NULL) + (v.attraction_id IS NOT NULL)) <> 1;\n\n-- Five sample tuples from each relation for the report.\n\nSELECT * FROM `APP_USER` ORDER BY `user_id` LIMIT 5;\n\nSELECT * FROM `DESTINATION` ORDER BY `destination_id` LIMIT 5;\n\nSELECT * FROM `ATTRACTION` ORDER BY `attraction_id` LIMIT 5;\n\nSELECT * FROM `HOTEL` ORDER BY `attraction_id` LIMIT 5;\n\nSELECT * FROM `RESTAURANT` ORDER BY `attraction_id` LIMIT 5;\n\nSELECT * FROM `ACTIVITY` ORDER BY `attraction_id` LIMIT 5;\n\nSELECT * FROM `DESTINATION_ATTRACTION` ORDER BY `destination_id`, `attraction_id` LIMIT 5;\n\nSELECT * FROM `TRIP` ORDER BY `trip_id` LIMIT 5;\n\nSELECT * FROM `TRIP_DESTINATION` ORDER BY `trip_id`, `destination_id` LIMIT 5;\n\nSELECT * FROM `TRIP_ATTRACTION` ORDER BY `trip_id`, `attraction_id` LIMIT 5;\n";

// First five rows of each relation in the original script (the report samples).
const ORIGINAL = {
  DESTINATION: [
    [1, 'Toronto', 'Canada', '43.653200', '-79.383200'],
    [2, 'Vancouver', 'Canada', '49.282700', '-123.120700'],
    [3, 'Montreal', 'Canada', '45.501700', '-73.567300'],
    [4, 'Calgary', 'Canada', '51.044700', '-114.071900'],
    [5, 'Ottawa', 'Canada', '45.421500', '-75.697200'],
  ],
  ATTRACTION: [
    [1, 'Grand Central Suites - Toronto', 'Museum District, Toronto, Canada', 'A full-service property in Toronto with Wi-Fi, front desk service and on-site dining. Listed rate is for a standard queen per night.', '4'],
    [2, 'The Daily Table', 'City Centre, Vancouver, Canada', 'A casual dining venue in Vancouver serving seasonal Canadian dishes.', '5'],
    [3, 'The Workshop Kitchen', 'Residential District, Montreal, Canada', 'A casual dining venue in Montreal serving regional French Canadian dishes.', '4'],
    [4, 'Bow River Pathway Cycling Tour - Calgary', 'City area, Calgary, Canada', 'Guided cycling along the Bow River pathway.', '4'],
    [5, 'The Open Table Dining Room', 'Historic District, Ottawa, Canada', 'A fine dining venue in Ottawa serving a seasonal Canadian menu.', '5'],
  ],
  HOTEL: [['Standard Queen', '179.00', 1], ['Standard Twin', '165.00', 7], ['Standard Twin', '177.00', 8], ['Standard King', '257.00', 10], ['Standard Double', '103.00', 20]],
  RESTAURANT: [['Canadian', 'Casual Dining', 2], ['French Canadian', 'Casual Dining', 3], ['Canadian', 'Fine Dining', 5], ['French Canadian', 'Fine Dining', 6], ['American', 'Casual Dining', 9]],
  ACTIVITY: [['70.00', '2.5', 4], ['70.00', '2.0', 11], ['115.00', '2.0', 19], ['30.00', '2.0', 23], ['60.00', '3.0', 24]],
  DESTINATION_ATTRACTION: [[1, 1], [1, 91], [1, 181], [1, 271], [1, 361]],
  TRIP: [
    [1, 'Halifax Sightseeing Trip', '2025-10-29', '2025-11-03', 1],
    [2, 'Halifax Vacation', '2026-02-22', '2026-02-27', 2],
    [3, 'Tel Aviv Travel Itinerary', '2027-08-30', '2027-09-01', 3],
    [4, 'Paris & Nice & Lyon City Break', '2027-11-14', '2027-11-26', 4],
    [5, 'Osaka & Tokyo & Kyoto City Break', '2026-03-25', '2026-04-10', 5],
  ],
  TRIP_DESTINATION: [
    ['2025-10-29 13:00:00', '2025-11-03 10:00:00', 1, 7],
    ['2026-02-22 13:00:00', '2026-02-27 10:00:00', 2, 7],
    ['2027-08-30 13:00:00', '2027-09-01 10:00:00', 3, 70],
    ['2027-11-14 13:00:00', '2027-11-17 10:00:00', 4, 35],
    ['2027-11-18 13:00:00', '2027-11-20 10:00:00', 4, 36],
  ],
  TRIP_ATTRACTION: [
    ['2025-10-29 19:00:00', '2025-10-29 21:00:00', 6, 97, 1],
    ['2025-10-29 15:00:00', '2025-11-03 09:00:00', 6, 367, 1],
    ['2025-11-01 13:00:00', '2025-11-01 14:00:00', 6, 457, 1],
    ['2025-10-30 19:00:00', '2025-10-30 21:00:00', 6, 547, 1],
    ['2025-10-30 09:00:00', '2025-10-30 10:30:00', 6, 637, 1],
  ],
};

// Column lists, key columns and the sample-SELECT sort order, per relation.
const T = {
  APP_USER: { cols: ['user_id', 'name', 'email'], key: [0], sort: [0] },
  DESTINATION: { cols: ['destination_id', 'city', 'country', 'latitude', 'longitude'], key: [0], sort: [0] },
  ATTRACTION: { cols: ['attraction_id', 'name', 'address', 'description', 'rating'], key: [0], sort: [0] },
  HOTEL: { cols: ['room_type', 'price', 'attraction_id'], key: [2], sort: [2] },
  RESTAURANT: { cols: ['cuisine', 'type', 'attraction_id'], key: [2], sort: [2] },
  ACTIVITY: { cols: ['price', 'duration', 'attraction_id'], key: [2], sort: [2] },
  DESTINATION_ATTRACTION: { cols: ['destination_id', 'attraction_id'], key: [0, 1], sort: [0, 1], order: [1, 0] },
  TRIP: { cols: ['trip_id', 'trip_name', 'start_date', 'end_date', 'user_id'], key: [0], sort: [0] },
  TRIP_DESTINATION: { cols: ['arrival_date', 'departure_date', 'trip_id', 'destination_id'], key: [2, 3], sort: [2, 3], order: [2, 0] },
  TRIP_ATTRACTION: { cols: ['start', 'end', 'no_people', 'attraction_id', 'trip_id'], key: [3, 4], sort: [4, 3], order: [4, 0] },
};

const clip = (s, n) => (s == null ? s : [...String(s)].slice(0, n).join(''));
const q = (v) => (v === null || v === undefined ? 'NULL'
  : typeof v === 'number' ? String(v)
    : /^-?\d+\.\d+$/.test(v) && v.__num ? v
      : `'${String(v).replace(/\\/g, '\\\\').replace(/'/g, "''")}'`);
const num = (v, dp) => { const o = new String(Number(v).toFixed(dp)); o.__num = true; return o; };
const fmt = (v) => (v instanceof String && v.__num ? String(v) : q(v));
const cmp = (idx) => (a, b) => {
  for (const i of idx) {
    const x = a[i] instanceof String ? Number(a[i]) : a[i];
    const y = b[i] instanceof String ? Number(b[i]) : b[i];
    if (x < y) return -1; if (x > y) return 1;
  }
  return 0;
};
const keyOf = (t, r) => T[t].key.map((i) => String(r[i])).join('|');

(async () => {
  const outArg = process.argv.indexOf('--out');
  const out = outArg > 0 ? process.argv[outArg + 1] : path.join(__dirname, '..', 'sql', 'task6_live_data.sql');
  const db = await mysql.createConnection({
    host: process.env.DB_HOST || 'localhost', port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME || 'travel_pal',
    dateStrings: true,
  });
  const rows = async (sql) => (await db.query(sql))[0];
  const [ucols] = await db.query("SELECT COUNT(*) AS n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'app_user' AND COLUMN_NAME = 'password_hash'");
  const people = ucols[0].n ? 'u.password_hash IS NULL' : '1 = 1';

  const data = {};
  data.APP_USER = (await rows(`SELECT user_id, name, email FROM app_user u WHERE user_id > 5 AND ${people} ORDER BY user_id`))
    .map((r) => [r.user_id, clip(r.name, 100), clip(r.email, 100)]);
  const okUser = `(t.user_id <= 5 OR t.user_id IN (SELECT user_id FROM app_user u WHERE ${people}))`;
  data.DESTINATION = (await rows('SELECT * FROM destination ORDER BY destination_id'))
    .map((r) => [r.destination_id, clip(r.city, 100), clip(r.country, 100), num(r.latitude, 6), num(r.longitude, 6)]);
  data.ATTRACTION = (await rows('SELECT attraction_id, name, address, description, rating FROM attraction ORDER BY attraction_id'))
    .map((r) => [r.attraction_id, clip(r.name, 100), clip(r.address, 100), clip(r.description, 1000), r.rating == null ? null : String(r.rating)]);
  data.HOTEL = (await rows('SELECT room_type, price, attraction_id FROM hotel ORDER BY attraction_id'))
    .map((r) => [clip(r.room_type, 100), num(r.price, 2), r.attraction_id]);
  data.RESTAURANT = (await rows('SELECT cuisine, type, attraction_id FROM restaurant ORDER BY attraction_id'))
    .map((r) => [clip(r.cuisine, 100), clip(r.type, 100), r.attraction_id]);
  data.ACTIVITY = (await rows('SELECT price, duration, attraction_id FROM activity ORDER BY attraction_id'))
    .map((r) => [num(r.price, 2), num(r.duration, 1), r.attraction_id]);
  data.DESTINATION_ATTRACTION = (await rows('SELECT destination_id, attraction_id FROM destination_attraction ORDER BY attraction_id, destination_id'))
    .map((r) => [r.destination_id, r.attraction_id]);
  data.TRIP = (await rows(`SELECT trip_id, trip_name, start_date, end_date, user_id FROM trip t WHERE ${okUser} ORDER BY trip_id`))
    .map((r) => [r.trip_id, clip(r.trip_name, 100), r.start_date.slice(0, 10), r.end_date.slice(0, 10), r.user_id]);
  data.TRIP_DESTINATION = (await rows(`SELECT td.arrival_date, td.departure_date, td.trip_id, td.destination_id FROM trip_destination td
      JOIN trip t ON t.trip_id = td.trip_id WHERE ${okUser} ORDER BY td.trip_id, td.arrival_date`))
    .map((r) => [r.arrival_date.slice(0, 19), r.departure_date.slice(0, 19), r.trip_id, r.destination_id]);
  data.TRIP_ATTRACTION = (await rows(`SELECT ta.start, ta.end, ta.no_people, ta.attraction_id, ta.trip_id FROM trip_attraction ta
      JOIN trip t ON t.trip_id = ta.trip_id WHERE ${okUser} ORDER BY ta.trip_id, ta.start`))
    .map((r) => [r.start.slice(0, 19), r.end.slice(0, 19), r.no_people, r.attraction_id, r.trip_id]);

  // Integrity checks from the original script, run against the live data.
  const checks = {
    invalid_booking_destination_or_time: (await rows(`SELECT COUNT(*) AS n FROM trip_attraction ta JOIN trip t ON t.trip_id = ta.trip_id
      WHERE ${okUser} AND NOT EXISTS (SELECT 1 FROM trip_destination td JOIN destination_attraction da ON da.destination_id = td.destination_id
        WHERE td.trip_id = ta.trip_id AND da.attraction_id = ta.attraction_id AND ta.start >= td.arrival_date AND ta.end <= td.departure_date AND ta.start < ta.end)`))[0].n,
    invalid_activity_duration: (await rows(`SELECT COUNT(*) AS n FROM trip_attraction ta JOIN trip t ON t.trip_id = ta.trip_id
      JOIN activity a ON a.attraction_id = ta.attraction_id WHERE ${okUser} AND TIMESTAMPDIFF(MINUTE, ta.start, ta.end) <> a.duration * 60`))[0].n,
  };
  await db.end();

  // A3 rule: an activity booking lasts exactly the activity's duration. Some
  // places were replaced by real ones with other durations after they were
  // booked, so shorten or lengthen those bookings, when the new end still
  // falls inside the stay (otherwise the booking is left as it is).
  const dur = new Map(data.ACTIVITY.map((r) => [r[2], Number(r[1])]));
  const placeCity = new Map(data.DESTINATION_ATTRACTION.map((r) => [r[1], r[0]]));
  const stay = new Map(data.TRIP_DESTINATION.map((r) => [`${r[2]}|${r[3]}`, r]));
  const pad = (n) => String(n).padStart(2, '0');
  const addMin = (dt, m) => {
    const d = new Date(`${dt.replace(' ', 'T')}Z`);
    d.setUTCMinutes(d.getUTCMinutes() + m);
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
  };
  let fixed = 0;
  for (const r of data.TRIP_ATTRACTION) {
    if (!dur.has(r[3])) continue;
    const end = addMin(r[0], Math.round(dur.get(r[3]) * 60));
    if (end === r[1]) continue;
    const s = stay.get(`${r[4]}|${placeCity.get(r[3])}`);
    if (s && end <= s[1]) { r[1] = end; fixed++; }
  }
  checks.invalid_activity_duration = data.TRIP_ATTRACTION.filter((r) => dur.has(r[3]) && addMin(r[0], Math.round(dur.get(r[3]) * 60)) !== r[1]).length;
  checks.activity_bookings_resized = fixed;

  // Keep the original first five rows of every relation.
  for (const [t, orig] of Object.entries(ORIGINAL)) {
    const byKey = new Map(data[t].map((r, i) => [keyOf(t, r), i]));
    for (const o of orig) {
      const row = o.map((v) => (typeof v === 'string' && /^-?\d+\.\d+$/.test(v) ? num(v, v.split('.')[1].length) : v));
      const i = byKey.get(keyOf(t, row));
      if (i === undefined) data[t].push(row); else data[t][i] = row;
    }
    const ord = T[t].order || T[t].sort;
    data[t].sort(cmp(ord));
  }
  // Check: the sample SELECTs (ORDER BY ... LIMIT 5) return the original rows.
  const problems = [];
  for (const [t, orig] of Object.entries(ORIGINAL)) {
    const first = [...data[t]].sort(cmp(T[t].sort)).slice(0, 5).map((r) => r.map(String).join('|'));
    const want = [...orig].sort(cmp(T[t].sort)).map((r) => r.map(String).join('|'));
    if (first.join('\n') !== want.join('\n')) problems.push(`${t}: first five rows differ\n  got:  ${first.join('\n        ')}\n  want: ${want.join('\n        ')}`);
  }
  // Foreign keys: every reference must point at an exported row.
  const ids = (t, i) => new Set(data[t].map((r) => r[i]));
  const users = new Set([1, 2, 3, 4, 5, ...ids('APP_USER', 0)]);
  const dests = ids('DESTINATION', 0); const atts = ids('ATTRACTION', 0); const trips = ids('TRIP', 0);
  const fk = [
    ['TRIP.user_id', data.TRIP.filter((r) => !users.has(r[4]))],
    ['HOTEL', data.HOTEL.filter((r) => !atts.has(r[2]))], ['RESTAURANT', data.RESTAURANT.filter((r) => !atts.has(r[2]))], ['ACTIVITY', data.ACTIVITY.filter((r) => !atts.has(r[2]))],
    ['DESTINATION_ATTRACTION', data.DESTINATION_ATTRACTION.filter((r) => !dests.has(r[0]) || !atts.has(r[1]))],
    ['TRIP_DESTINATION', data.TRIP_DESTINATION.filter((r) => !trips.has(r[2]) || !dests.has(r[3]))],
    ['TRIP_ATTRACTION', data.TRIP_ATTRACTION.filter((r) => !trips.has(r[4]) || !atts.has(r[3]))],
  ];
  for (const [n, bad] of fk) if (bad.length) problems.push(`${n}: ${bad.length} rows reference missing rows`);
  if (problems.length) { console.error(problems.join('\n')); process.exit(1); }

  const comma = (n) => n.toLocaleString('en-US');
  const section = (t) => {
    const cols = T[t].cols.map((c) => `\`${c}\``).join(', ');
    const parts = [];
    for (let i = 0; i < data[t].length; i += 400) {
      const chunk = data[t].slice(i, i + 400).map((r) => `(${r.map(fmt).join(', ')})`);
      parts.push(`INSERT INTO \`${t}\` (${cols}) VALUES\n${chunk.join(',\n')};`);
    }
    return parts.join('\n\n');
  };
  let sql = `${HEADER}\n\n\n${section('APP_USER')}\n`;
  for (const t of Object.keys(T).slice(1)) sql += `\n\n-- ${t}: ${comma(data[t].length)} expected tuples\n\n${section(t)}\n`;
  sql += `\n\n${TRAILER}`;
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, sql);
  console.log(`Wrote ${out} (${(Buffer.byteLength(sql) / 1048576).toFixed(1)} MB)`);
  for (const t of Object.keys(T)) console.log(`  ${t.padEnd(24)} ${comma(data[t].length)}${t === 'APP_USER' ? ' (+ users 1-5 from Task 2)' : ''}`);
  console.log('Integrity checks on the exported data (the script prints these too; 0 is ideal):');
  for (const [k, v] of Object.entries(checks)) console.log(`  ${k}: ${v}`);
})().catch((e) => { console.error(e.message); process.exit(1); });
