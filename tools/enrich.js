#!/usr/bin/env node
/*
 * npm run enrich [-- --city Paris] [-- --only-placed] [-- --no-photos]
 *                [-- --nearby-photos] [-- --download-photos] [-- --dry-run]
 *
 * Fills Travel Pal's cities with real places from OpenStreetMap:
 *   1. Pulls real hotels, guest houses, restaurants, cafes, bars, pubs, bakeries,
 *      museums, galleries, theatres, landmarks, parks, castles and more from
 *      OpenStreetMap (Overpass API) for every city (all 91 by default).
 *   2. Gives every generated place the identity of a real place of the same kind
 *      (name, street address, exact position, cuisine, hours, website), so every
 *      trip and booking stays valid, then adds more real places up to the targets
 *      below. A city whose generated places are all matched becomes a
 *      "real neighbourhoods" city on the map. The showcase city (London, Ontario)
 *      keeps its hand-made places and only gains real ones.
 *   3. Records photo links from Wikimedia Commons (the OSM wikidata,
 *      wikimedia_commons and image tags) with credit and licence in
 *      attraction_photo. Nothing is downloaded: the app fetches each photo the
 *      first time it is viewed, and looks for Commons photos taken within 40 m
 *      of a place the first time its popup opens.
 *
 * No API keys. Safe to run again or to stop half-way: places already matched
 * (osm_ref) are refreshed, not duplicated. Needs internet; uses .env for MySQL.
 */
require('dotenv').config();
const mysql = require('mysql2/promise');
const { ensurePhotoSchema } = require('../lib/schema');
const osm = require('../lib/osm');
const { commonsFileFromTag, commonsInfo, commonsNear, savePhotoLink, cachePhoto } = require('../lib/photos');

const { http, overpass, spotQuery, normalise, details, insertPlace, dist, clip, sleep } = osm;

const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(`--${name}`); return i >= 0 ? (args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : true) : null; };
const ONLY_CITY = opt('city');
const ONLY_PLACED = !!opt('only-placed');
const NO_PHOTOS = !!opt('no-photos');
const NEARBY_NOW = !!opt('nearby-photos');
const DOWNLOAD = !!opt('download-photos');
const DRY = !!opt('dry-run');

const WIKIDATA = process.env.WIKIDATA_API || 'https://www.wikidata.org/w/api.php';

// How many places each city should end up with.
const TARGET_PLACED = { hotel: 30, restaurant: 80, activity: 50 }; // the cities with real neighbourhoods
const TARGET_OTHER = { hotel: 15, restaurant: 35, activity: 25 }; // every other city
// Per-spot caps in the Overpass query (each kind separately, so busy streets cannot crowd out the rest).
const PER_AREA = { hotel: 20, restaurant: 60, activity: 35 };
const PER_SPOT = { hotel: 12, restaurant: 30, activity: 20 };
const MAX_PHOTOS = 3;
const MAX_PHOTOS_OTHER = 2;

const log = (...a) => console.log(...a);
// The original data set's attractions are 1 to 1541 (A3 load_data plus the A4 showcase); anything
// newer without an OpenStreetMap id was added by a person in the app and is never overwritten.
const GENERATED_MAX_ID = Number(process.env.GENERATED_MAX_ID || 1541);

// The ten cities whose places were hand-placed in real neighbourhoods (sql/a4_upgrade.sql).
// They get the bigger targets and "taken nearby" photos; every other city is sampled
// around its centre, before and after it gains real neighbourhoods, so re-runs match.
const BIG = new Set(['London|Canada', 'Toronto|Canada', 'New York|United States', 'Paris|France', 'London|United Kingdom',
  'Rome|Italy', 'Barcelona|Spain', 'Lisbon|Portugal', 'Porto|Portugal', 'Tokyo|Japan']);

// ---------------------------------------------------------------- database
async function ensureSchema(db) {
  const [cols] = await db.query("SELECT COUNT(*) AS n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'attraction' AND COLUMN_NAME = 'latitude'");
  if (!cols[0].n) throw new Error('This database is missing the A4 upgrade. Run npm run setup-db first.');
  if (!DRY) await ensurePhotoSchema(db, { log });
}

async function cityPlaces(db, destId) {
  const [rows] = await db.query(`
    SELECT a.attraction_id, a.name, a.address, a.rating, a.latitude, a.longitude, a.osm_ref,
           CASE WHEN h.attraction_id IS NOT NULL THEN 'hotel' WHEN r.attraction_id IS NOT NULL THEN 'restaurant' ELSE 'activity' END AS type
    FROM destination_attraction da
    JOIN attraction a ON a.attraction_id = da.attraction_id
    LEFT JOIN hotel h ON h.attraction_id = a.attraction_id
    LEFT JOIN restaurant r ON r.attraction_id = a.attraction_id
    WHERE da.destination_id = ? ORDER BY a.attraction_id`, [destId]);
  return rows;
}

/** Real-neighbourhood cities: the neighbourhoods their places already sit in. */
function areasOf(places) {
  const by = new Map();
  for (const p of places) {
    if (p.latitude === null) continue;
    const area = p.address.split(',')[0].trim();
    if (!by.has(area)) by.set(area, { area, lat: 0, lng: 0, n: 0 });
    const a = by.get(area);
    a.lat += Number(p.latitude); a.lng += Number(p.longitude); a.n++;
  }
  return [...by.values()].filter((a) => a.n >= 2).map((a) => ({ area: a.area, lat: a.lat / a.n, lng: a.lng / a.n }));
}

/** Other cities: the centre plus six spots on a 1.4 km ring. Place areas come from OSM's suburb tags. */
function spotsAround(d) {
  const lat = Number(d.latitude); const lng = Number(d.longitude);
  const names = ['North', 'North-east', 'South-east', 'South', 'South-west', 'North-west'];
  const out = [{ area: 'City centre', lat, lng, generic: true }];
  names.forEach((n, i) => {
    const ang = (i * 60) * Math.PI / 180;
    out.push({ area: `${n} ${d.city}`, lat: lat + (1400 / 111320) * Math.cos(ang), lng: lng + (1400 / (111320 * Math.cos(lat * Math.PI / 180))) * Math.sin(ang), generic: true });
  });
  return out;
}

async function fetchOsm(spots, radius, per) {
  const q = `[out:json][timeout:180];${spots.map((s) => spotQuery(s.lat, s.lng, radius, per)).join('')}`;
  return overpass(q);
}

/** Best candidates of one kind, spread across the city's spots. */
function pick(cands, spots, n, maxDist) {
  for (const c of cands) {
    let best = null;
    for (const a of spots) { const dd = dist(c, { lat: a.lat, lon: a.lng }); if (!best || dd < best.d) best = { a, d: dd }; }
    c.spot = best.a.area; c.areaDist = best.d;
    // Named neighbourhoods keep their name; ring spots defer to the place's own suburb tag.
    c.area = best.a.generic ? (c.tags['addr:suburb'] || c.tags['addr:quarter'] || c.tags['addr:neighbourhood'] || best.a.area) : best.a.area;
    c.area = clip(c.area, 50);
  }
  const near = cands.filter((c) => c.areaDist < maxDist);
  const bySpot = new Map();
  for (const c of near.sort((x, y) => y.score - x.score || x.areaDist - y.areaDist)) {
    if (!bySpot.has(c.spot)) bySpot.set(c.spot, []);
    bySpot.get(c.spot).push(c);
  }
  const out = [];
  const queues = [...bySpot.values()];
  while (out.length < n && queues.some((q) => q.length)) for (const q of queues) if (q.length && out.length < n) out.push(q.shift());
  return out;
}

// ---------------------------------------------------------------- Wikidata / Commons
async function wikidata(ids) {
  const out = new Map();
  for (let i = 0; i < ids.length; i += 50) {
    const chunk = ids.slice(i, i + 50);
    const q = new URLSearchParams({ action: 'wbgetentities', ids: chunk.join('|'), props: 'claims|descriptions', languages: 'en', format: 'json' });
    const data = await http(`${WIKIDATA}?${q}`).catch(() => ({ entities: {} }));
    for (const [id, e] of Object.entries(data.entities || {})) {
      const p18 = e.claims?.P18?.[0]?.mainsnak?.datavalue?.value || null;
      out.set(id, { description: e.descriptions?.en?.value || null, image: p18 });
    }
    await sleep(300);
  }
  return out;
}

// ---------------------------------------------------------------- one city
async function enrichCity(db, d, stats) {
  const showcase = d.city === 'London' && d.country === 'Canada';
  const placed = BIG.has(`${d.city}|${d.country}`);
  const target = placed ? TARGET_PLACED : TARGET_OTHER;
  log(` ${d.city}, ${d.country}${showcase ? ' (showcase: keeps its own places, gains real ones)' : d.map_detail === 'placed' ? '' : ' (approximate pins until matched)'}`);
  const places = await cityPlaces(db, d.destination_id);
  const spots = placed ? areasOf(places) : spotsAround(d);
  if (!spots.length) { log('  no neighbourhoods found, skipped'); return; }
  const els = await fetchOsm(spots, placed ? 800 : 1200, placed ? PER_AREA : PER_SPOT);
  const [used] = await db.query('SELECT osm_ref FROM attraction WHERE osm_ref IS NOT NULL');
  const taken = new Set(used.map((r) => r.osm_ref)); // already used, in this or another city
  const names = new Set(places.map((p) => p.name.toLowerCase()));
  const seen = new Set();
  const cands = els.map((e) => normalise(e, d.city)).filter((c) => {
    if (!c || seen.has(c.name.toLowerCase()) || seen.has(c.ref)) return false;
    seen.add(c.name.toLowerCase()); seen.add(c.ref);
    return true;
  });
  const count = (k) => cands.filter((c) => c.kind === k).length;
  log(`  OpenStreetMap: ${cands.length} named places (${count('hotel')} to stay, ${count('restaurant')} to eat and drink, ${count('activity')} to see)`);

  const chosen = [];
  let leftover = 0;
  for (const kind of ['hotel', 'restaurant', 'activity']) {
    const mine = places.filter((p) => p.type === kind);
    const matched = mine.filter((p) => p.osm_ref);
    // Only the generated sample places (ids up to GENERATED_MAX_ID) are re-skinned; places someone added by hand stay as they are.
    const generated = showcase ? [] : mine.filter((p) => !p.osm_ref && p.attraction_id <= GENERATED_MAX_ID);
    const want = showcase ? Math.max(0, target[kind] - mine.length) : Math.max(0, Math.max(target[kind], mine.length) - matched.length);
    const pool = cands.filter((c) => c.kind === kind && !taken.has(c.ref) && !names.has(c.name.toLowerCase()));
    const picks = pick(pool, spots, want, placed ? 1500 : 2600);
    picks.forEach((c, i) => chosen.push({ c, reuse: generated[i] || null }));
    leftover += Math.max(0, generated.length - picks.length);
    // Places matched on an earlier run get their details refreshed too, keeping their area.
    for (const p of matched) {
      const c = cands.find((x) => x.ref === p.osm_ref);
      if (c) { pick([c], spots, 1, Infinity); c.area = p.address.split(',')[0].trim(); chosen.push({ c, reuse: p, refresh: true }); }
    }
  }

  const wdIds = [...new Set(chosen.map(({ c }) => c.tags.wikidata).filter((x) => /^Q\d+$/.test(x || '')))];
  const wd = wdIds.length && !DRY ? await wikidata(wdIds) : new Map();

  for (const item of chosen) {
    const { c, reuse } = item;
    if (DRY) { log(`  ${reuse ? (item.refresh ? 'refresh' : 'reuse  ') : 'add    '} ${c.kind.padEnd(10)} ${c.name} (${c.category}, ${c.area})`); continue; }
    const conn = await db.getConnection();
    try {
      await conn.beginTransaction();
      if (reuse) {
        const info = details(c, d.city, d.country, wd.get(c.tags.wikidata));
        item.id = reuse.attraction_id;
        await conn.query(`UPDATE attraction SET name = ?, address = ?, description = ?, latitude = ?, longitude = ?,
          osm_ref = ?, street_address = ?, website = ?, opening_hours = ? WHERE attraction_id = ?`,
        [info.name, info.address, info.description, c.lat, c.lon, c.ref, info.street, info.website, info.hours, item.id]);
        if (c.kind === 'hotel' && info.sub.stars) await conn.query('UPDATE hotel SET price = ? WHERE attraction_id = ?', [info.sub.price, item.id]);
        if (c.kind === 'restaurant') await conn.query('UPDATE restaurant SET cuisine = ?, type = ? WHERE attraction_id = ?', [info.sub.cuisine, info.sub.type, item.id]);
        if (c.kind === 'activity') await conn.query('UPDATE activity SET price = ?, duration = ? WHERE attraction_id = ?', [info.sub.price, info.sub.duration, item.id]);
        stats[item.refresh ? 'refreshed' : 'renamed']++;
      } else {
        item.id = (await insertPlace(conn, c, d, wd.get(c.tags.wikidata))).id;
        stats.added++;
      }
      await conn.commit();
    } catch (e) {
      await conn.rollback();
      item.id = null;
      log(`  skipped ${c.name}: ${e.message}`);
    } finally { conn.release(); }
  }
  const fresh = chosen.filter((x) => !x.refresh);
  log(`  ${fresh.filter((x) => x.reuse).length} generated places now real, ${fresh.filter((x) => !x.reuse).length} added${leftover ? `, ${leftover} generated places kept (not enough real ones nearby)` : ''}`);
  if (DRY) return;

  // Every generated place now shows a real one: the city gets real neighbourhoods on the map.
  if (d.map_detail !== 'placed' && !leftover && places.length + fresh.length > 0) {
    await db.query("UPDATE destination SET map_detail = 'placed' WHERE destination_id = ?", [d.destination_id]);
    stats.upgraded++;
    log('  now a real-neighbourhoods city');
  }
  if (NO_PHOTOS) return;

  // Photos: links only (credit, licence, Commons thumbnail URL). The app downloads each
  // photo the first time someone views it, and looks for photos taken within 40 m of a
  // place the first time its popup opens. --nearby-photos does that lookup now instead,
  // and --download-photos downloads every photo now (for an offline copy).
  const max = placed ? MAX_PHOTOS : MAX_PHOTOS_OTHER;
  const all = await cityPlaces(db, d.destination_id);
  const tagged = new Map(chosen.filter((x) => x.id).map((x) => [x.id, x.c]));
  const [have] = await db.query('SELECT attraction_id, COUNT(*) AS n FROM attraction_photo WHERE attraction_id IN (?) GROUP BY attraction_id', [all.map((p) => p.attraction_id).concat(0)]);
  const done = new Map(have.map((h) => [h.attraction_id, h.n]));
  const wanted = new Map();
  for (const p of all) {
    const c = tagged.get(p.attraction_id);
    const files = [];
    if (c) {
      const f = commonsFileFromTag(c.tags); if (f) files.push(f);
      const w = wd.get(c.tags.wikidata); if (w?.image && !files.includes(w.image)) files.push(w.image);
    }
    if (files.length || (NEARBY_NOW && !done.get(p.attraction_id) && p.latitude !== null)) wanted.set(p.attraction_id, { p, files, nearby: [] });
  }
  if (NEARBY_NOW) {
    for (const v of wanted.values()) {
      if (v.files.length) continue;
      v.nearby = await commonsNear(v.p.latitude, v.p.longitude).catch(() => []);
      await sleep(200);
    }
  }
  const info = await commonsInfo([...new Set([...wanted.values()].flatMap((v) => [...v.files, ...v.nearby]))]).catch((e) => { log(`  Commons not reachable (${e.message}), photo links skipped`); return new Map(); });
  let got = 0;
  for (const [id, v] of wanted) {
    let n = 0; // tagged photos take the first slots; re-runs update them in place
    for (const [list, nearby] of [[v.files, false], [v.nearby, true]]) {
      for (const f of list) {
        const meta = info.get(f.replace(/_/g, ' ')) || info.get(f);
        if (!meta || n >= max) continue;
        try { await savePhotoLink((sql, params) => db.query(sql, params), id, n, meta, nearby); } catch (e) { log(`  photo link for #${id} skipped: ${e.message}`); continue; }
        if (DOWNLOAD) { try { await cachePhoto(`${id}-${n}.jpg`, meta.url); await sleep(250); } catch (e) { log(`  photo for #${id} failed: ${e.message}`); } }
        n++; got++; stats.photos++; if (nearby) stats.nearby++;
      }
    }
    if (NEARBY_NOW && v.nearby !== undefined) await db.query('UPDATE attraction SET photos_checked_at = NOW() WHERE attraction_id = ?', [id]);
  }
  log(`  ${got} photo links saved${DOWNLOAD ? ' and downloaded' : ''}`);
}

// ---------------------------------------------------------------- main
(async () => {
  const db = mysql.createPool({
    host: process.env.DB_HOST || 'localhost', port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME || 'travel_pal',
    connectionLimit: 4, decimalNumbers: true,
  });
  const stats = { renamed: 0, refreshed: 0, added: 0, upgraded: 0, photos: 0, nearby: 0, failed: 0 };
  const started = Date.now();
  try {
    await ensureSchema(db);
    // Real-neighbourhood cities first, then the rest.
    const [cities] = await db.query(`SELECT destination_id, city, country, latitude, longitude, map_detail
      FROM destination ORDER BY map_detail = 'placed' DESC, destination_id`);
    const list = cities.filter((c) => (!ONLY_CITY || c.city.toLowerCase() === String(ONLY_CITY).toLowerCase()) && (!ONLY_PLACED || c.map_detail === 'placed'));
    if (!list.length) throw new Error(ONLY_CITY ? `No city called ${ONLY_CITY}.` : 'No cities found.');
    log(`Enriching ${list.length} ${list.length === 1 ? 'city' : 'cities'}${DRY ? ' (dry run, nothing is written)' : ''}. You can stop with Ctrl+C and run it again later.`);
    for (const [i, d] of list.entries()) {
      process.stdout.write(`\n[${i + 1}/${list.length}]`);
      try { await enrichCity(db, d, stats); } catch (e) { log(`  ${d.city} failed: ${e.message}`); stats.failed++; }
      await sleep(2000); // be polite to the free Overpass servers
    }
    const mins = Math.round((Date.now() - started) / 60000);
    log(`\nDone in ${mins} min. ${stats.renamed} generated places now show real places, ${stats.added} real places added, ${stats.refreshed} refreshed.`);
    log(`${stats.upgraded} more cities now have real neighbourhoods. ${stats.photos} photo links saved (${stats.nearby} taken nearby); photos download when first viewed.`);
    if (stats.failed) log(`${stats.failed} cities failed (usually a busy Overpass server); run it again to retry them.`);
    log('Place data © OpenStreetMap contributors (ODbL). Photos: Wikimedia Commons, credits in the app.');
  } catch (e) {
    console.error(`\n${e.message}`);
    process.exitCode = 1;
  } finally { await db.end(); }
})();
