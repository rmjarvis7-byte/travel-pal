#!/usr/bin/env node
/*
 * npm run enrich [-- --city Paris] [-- --no-photos] [-- --dry-run]
 *
 * Makes the cities with real neighbourhoods look like the real thing:
 *   1. Pulls real hotels, restaurants and sights from OpenStreetMap (Overpass API).
 *   2. Gives the existing generated places in those cities the identity of a real
 *      place of the same kind (name, street address, position, cuisine, hours,
 *      website), so every trip and booking stays valid, then adds more real places.
 *      The showcase city (London, Ontario) keeps its hand-made places and only
 *      gains extra real ones.
 *   3. Downloads photos from Wikimedia Commons (via the OSM wikidata,
 *      wikimedia_commons and image tags, then Commons photos taken within 40 m,
 *      marked "nearby") into public/photos/ and records credit and licence in
 *      attraction_photo.
 *
 * No API keys. Safe to run again: places already matched (osm_ref) are updated,
 * not duplicated. Needs internet; uses the MySQL settings in .env.
 */
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
const { ensurePhotoSchema } = require('../lib/schema');

const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(`--${name}`); return i >= 0 ? (args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : true) : null; };
const ONLY_CITY = opt('city');
const NO_PHOTOS = !!opt('no-photos');
const DRY = !!opt('dry-run');

const OVERPASS = (process.env.OVERPASS_URL || 'https://overpass-api.de/api/interpreter,https://overpass.kumi.systems/api/interpreter').split(',');
const WIKIDATA = process.env.WIKIDATA_API || 'https://www.wikidata.org/w/api.php';
const COMMONS = process.env.COMMONS_API || 'https://commons.wikimedia.org/w/api.php';
const UA = 'TravelPal-student-project/1.0 (database course assignment; https://www.openstreetmap.org/copyright)';
const PHOTO_DIR = path.join(__dirname, '..', 'public', 'photos');

// How many places each real-street city should end up with.
const TARGET = { hotel: 12, restaurant: 24, activity: 16 };
const TARGET_SHOWCASE = { hotel: 18, restaurant: 30, activity: 24 };
const MAX_PHOTOS = 3;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(...a);
const clip = (s, n) => (s && s.length > n ? `${s.slice(0, n - 1)}…` : s || null);
const title = (s) => s.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

async function http(url, { method = 'GET', body = null, type = 'json', tries = 3 } = {}) {
  for (let k = 1; k <= tries; k++) {
    try {
      const res = await fetch(url, {
        method,
        body,
        headers: { 'User-Agent': UA, ...(body ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}) },
        signal: AbortSignal.timeout(90000),
      });
      if (res.status === 429 || res.status >= 500) throw new Error(`HTTP ${res.status}`);
      if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status} for ${url.slice(0, 80)}`), { fatal: true });
      return type === 'json' ? await res.json() : Buffer.from(await res.arrayBuffer());
    } catch (e) {
      if (e.fatal || k === tries) throw e;
      await sleep(2000 * k);
    }
  }
}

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

// ---------------------------------------------------------------- OpenStreetMap
// One request per city, but separate capped results per neighbourhood and kind,
// so a dense area (central Paris has thousands of restaurants) cannot crowd out
// the others.
function overpassQuery(areas) {
  const parts = areas.map((a) => {
    const at = `(around:700,${a.lat.toFixed(5)},${a.lng.toFixed(5)})`;
    return `
nwr["tourism"~"^(hotel|guest_house)$"]["name"]${at}; out center tags 15;
nwr["amenity"~"^(restaurant|cafe)$"]["name"]${at}; out center tags 40;
(
  nwr["tourism"~"^(museum|attraction|viewpoint|gallery|zoo|aquarium|theme_park)$"]["name"]${at};
  nwr["historic"~"^(castle|monument|memorial|ruins)$"]["name"]["wikidata"]${at};
  nwr["leisure"~"^(park|garden)$"]["name"]["wikidata"]${at};
); out center tags 25;`;
  });
  return `[out:json][timeout:180];${parts.join('')}`;
}

async function fetchOsm(areas) {
  let lastErr;
  for (const url of OVERPASS) {
    try {
      const data = await http(url, { method: 'POST', body: `data=${encodeURIComponent(overpassQuery(areas))}` });
      return data.elements || [];
    } catch (e) { lastErr = e; log(`  Overpass at ${new URL(url).host} failed (${e.message}), trying the next mirror…`); }
  }
  throw lastErr;
}

function kindOf(t) {
  if (/^(hotel|guest_house|hostel)$/.test(t.tourism || '')) return 'hotel';
  if (/^(restaurant|cafe)$/.test(t.amenity || '')) return 'restaurant';
  return 'activity';
}

function normalise(el, city) {
  const t = el.tags || {};
  const name = (t['name:en'] && /[^\x00-\x7F]/.test(t.name || '') ? t['name:en'] : t.name || '').trim();
  const lat = el.lat ?? el.center?.lat;
  const lon = el.lon ?? el.center?.lon;
  if (!name || name.length > 100 || lat === undefined) return null;
  if (/^\d+$/.test(name) || name.toLowerCase() === city.toLowerCase()) return null;
  const kind = kindOf(t);
  let score = 0;
  if (t.wikidata) score += 4;
  if (t.wikimedia_commons || t.image) score += 3;
  if (t.website || t['contact:website']) score += 1;
  if (t.opening_hours) score += 1;
  if (t['addr:street']) score += 1;
  if (kind === 'restaurant' && t.cuisine) score += 1;
  if (kind === 'hotel' && t.stars) score += 1;
  if (t.tourism === 'hostel') score -= 2;
  return { ref: `${el.type}/${el.id}`, name, lat: Number(lat.toFixed(6)), lon: Number(lon.toFixed(6)), tags: t, kind, score };
}

const dist = (a, b) => {
  const R = 6371000; const toR = Math.PI / 180;
  const dLat = (b.lat - a.lat) * toR; const dLon = (b.lon - a.lon) * toR;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * toR) * Math.cos(b.lat * toR) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
};

/** Best candidates of one kind, spread across the city's neighbourhoods. */
function pick(cands, areas, n) {
  for (const c of cands) {
    let best = null;
    for (const a of areas) { const d = dist(c, { lat: a.lat, lon: a.lng }); if (!best || d < best.d) best = { a, d }; }
    c.area = best.a.area; c.areaDist = best.d;
  }
  const near = cands.filter((c) => c.areaDist < 1500);
  const byArea = new Map();
  for (const c of near.sort((x, y) => y.score - x.score || x.areaDist - y.areaDist)) {
    if (!byArea.has(c.area)) byArea.set(c.area, []);
    byArea.get(c.area).push(c);
  }
  const out = [];
  const queues = [...byArea.values()];
  while (out.length < n && queues.some((q) => q.length)) for (const q of queues) if (q.length && out.length < n) out.push(q.shift());
  return out;
}

// ---------------------------------------------------------------- place details
const ACT = {
  museum: { label: 'Museum', price: 22, dur: 2.5 }, gallery: { label: 'Gallery', price: 12, dur: 1.5 },
  zoo: { label: 'Zoo', price: 35, dur: 3 }, aquarium: { label: 'Aquarium', price: 32, dur: 2 },
  theme_park: { label: 'Theme park', price: 60, dur: 5 }, viewpoint: { label: 'Viewpoint', price: 0, dur: 0.5 },
  attraction: { label: 'Landmark', price: 0, dur: 1 }, castle: { label: 'Castle', price: 18, dur: 2 },
  monument: { label: 'Monument', price: 0, dur: 0.5 }, memorial: { label: 'Memorial', price: 0, dur: 0.5 },
  ruins: { label: 'Historic ruins', price: 12, dur: 1.5 }, park: { label: 'Park', price: 0, dur: 1.5 }, garden: { label: 'Garden', price: 0, dur: 1 },
};
const PRICEY = /^(New York|London|Paris|Tokyo)$/;

function actKind(t) { return t.tourism && ACT[t.tourism] ? t.tourism : t.historic && ACT[t.historic] ? t.historic : t.leisure && ACT[t.leisure] ? t.leisure : 'attraction'; }

function details(c, city, country, wd) {
  const t = c.tags;
  const street = [t['addr:housenumber'], t['addr:street']].filter(Boolean).join(' ') || null;
  const where = c.area;
  const wdDesc = wd?.description ? wd.description.charAt(0).toUpperCase() + wd.description.slice(1) : null;
  const hours = t.opening_hours ? ` Open ${t.opening_hours}.` : '';
  let desc;
  const sub = {};
  if (c.kind === 'hotel') {
    const stars = Number(String(t.stars || '').replace(/[^\d.]/g, '')) || null;
    const base = { 1: 70, 2: 105, 3: 150, 4: 230, 5: 420 }[Math.round(stars)] || 140;
    sub.price = Math.round(base * (PRICEY.test(city) ? 1.25 : 1) + (Number(c.ref.split('/')[1]) % 40));
    sub.stars = stars;
    desc = `${stars ? `${Math.round(stars)}-star ` : ''}${t.tourism === 'guest_house' ? 'guest house' : t.tourism === 'hostel' ? 'hostel' : 'hotel'} in ${where}${street ? `, ${street}` : ''}.${wdDesc ? ` ${wdDesc}.` : ''}`;
  } else if (c.kind === 'restaurant') {
    const cuisine = t.cuisine ? title(t.cuisine.split(/[;,]/)[0].trim()) : t.amenity === 'cafe' ? 'Cafe' : 'International';
    sub.cuisine = clip(cuisine === 'Regional' ? `${country} regional` : cuisine, 100);
    sub.type = t.amenity === 'cafe' ? 'Cafe' : /wine|pub/.test(t.cuisine || '') ? 'Pub' : /^(french)$/i.test(cuisine) && !t.website ? 'Bistro' : 'Casual Dining';
    desc = `${sub.cuisine} ${t.amenity === 'cafe' ? 'cafe' : 'restaurant'} in ${where}${street ? ` on ${street}` : ''}.${hours}${wdDesc ? ` ${wdDesc}.` : ''}`;
  } else {
    const k = ACT[actKind(t)];
    sub.price = t.fee === 'no' ? 0 : Math.round(k.price * (PRICEY.test(city) ? 1.2 : 1));
    sub.duration = k.dur;
    desc = `${wdDesc || k.label} in ${where}.${t.fee === 'no' ? ' Free to visit.' : ''}${hours}`;
  }
  return {
    name: c.name,
    address: clip(`${where}, ${city}, ${country}`, 100),
    street: clip(street, 150),
    website: clip(t.website || t['contact:website'] || null, 255),
    hours: clip(t.opening_hours || null, 255),
    description: clip(desc, 1000),
    sub,
  };
}

function ratingFor(c) {
  if (c.kind === 'hotel' && c.tags.stars) return String(Math.max(2, Math.min(5, Math.round(Number(c.tags.stars) || 3))));
  const h = Number(c.ref.split('/')[1]) % 10;
  return String(h < 1 ? 3 : h < 6 ? 4 : 5);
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

function commonsFileFromTag(t) {
  const w = t.wikimedia_commons || '';
  if (/^File:/i.test(w)) return w.replace(/^File:/i, '');
  const img = t.image || '';
  const m = img.match(/commons\.wikimedia\.org\/wiki\/File:(.+)$/i) || img.match(/^File:(.+)$/i);
  return m ? decodeURIComponent(m[1]) : null;
}

const strip = (html) => (html || '').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();

async function commonsInfo(files) {
  const out = new Map();
  for (let i = 0; i < files.length; i += 40) {
    const chunk = files.slice(i, i + 40);
    const q = new URLSearchParams({ action: 'query', titles: chunk.map((f) => `File:${f}`).join('|'), prop: 'imageinfo', iiprop: 'url|extmetadata|mime', iiurlwidth: '800', format: 'json' });
    const data = await http(`${COMMONS}?${q}`).catch(() => ({}));
    const norm = new Map((data.query?.normalized || []).map((n) => [n.to, n.from]));
    for (const p of Object.values(data.query?.pages || {})) {
      const ii = p.imageinfo?.[0];
      if (!ii || !/jpeg|png/.test(ii.mime || 'image/jpeg')) continue;
      const m = ii.extmetadata || {};
      const key = (norm.get(p.title) || p.title).replace(/^File:/, '');
      out.set(key, {
        url: ii.thumburl || ii.url,
        page: ii.descriptionurl,
        credit: clip(strip(m.Artist?.value) || 'Unknown author', 200),
        license: clip(strip(m.LicenseShortName?.value) || 'see source', 100),
      });
    }
    await sleep(300);
  }
  return out;
}

async function commonsNear(lat, lon) {
  const q = new URLSearchParams({ action: 'query', list: 'geosearch', gscoord: `${lat}|${lon}`, gsradius: '40', gsnamespace: '6', gslimit: '3', format: 'json' });
  const data = await http(`${COMMONS}?${q}`).catch(() => ({}));
  return (data.query?.geosearch || []).map((g) => g.title.replace(/^File:/, '')).filter((f) => /\.(jpe?g|png)$/i.test(f));
}

async function savePhoto(db, attractionId, n, info, nearby) {
  const file = `${attractionId}-${n}.jpg`;
  const rel = `/photos/${file}`;
  if (!DRY) {
    const dest = path.join(PHOTO_DIR, file);
    if (!fs.existsSync(dest)) fs.writeFileSync(dest, await http(info.url, { type: 'buffer' }));
    await db.query(`INSERT INTO attraction_photo (attraction_id, file_path, credit, license, source_page, nearby, sort_order)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON DUPLICATE KEY UPDATE credit = VALUES(credit), license = VALUES(license), source_page = VALUES(source_page), nearby = VALUES(nearby)`,
    [attractionId, rel, info.credit, info.license, info.page, nearby, n]);
  }
}

// ---------------------------------------------------------------- main
async function enrichCity(db, d, stats) {
  const showcase = d.city === 'London' && d.country === 'Canada';
  const target = showcase ? TARGET_SHOWCASE : TARGET;
  log(`\n${d.city}, ${d.country}${showcase ? ' (showcase: keeps its own places, gains real ones)' : ''}`);
  const places = await cityPlaces(db, d.destination_id);
  const areas = areasOf(places);
  if (!areas.length) { log('  no neighbourhoods found, skipped'); return; }
  const els = await fetchOsm(areas);
  const known = new Set(places.map((p) => p.osm_ref).filter(Boolean));
  const names = new Set(places.map((p) => p.name.toLowerCase()));
  const seen = new Set();
  const cands = els.map((e) => normalise(e, d.city)).filter((c) => {
    if (!c || seen.has(c.name.toLowerCase())) return false;
    seen.add(c.name.toLowerCase());
    return true;
  });
  log(`  OpenStreetMap: ${cands.length} named places in the area`);

  const chosen = [];
  for (const kind of ['hotel', 'restaurant', 'activity']) {
    const mine = places.filter((p) => p.type === kind);
    const matched = mine.filter((p) => p.osm_ref);
    const generated = showcase ? [] : mine.filter((p) => !p.osm_ref);
    const want = showcase ? Math.max(0, target[kind] - mine.length) : Math.max(0, Math.max(target[kind], mine.length) - matched.length);
    const pool = cands.filter((c) => c.kind === kind && !known.has(c.ref) && (known.has(c.ref) || !names.has(c.name.toLowerCase())));
    const picks = pick(pool, areas, want);
    picks.forEach((c, i) => chosen.push({ c, reuse: generated[i] || null }));
    // Places matched on an earlier run get their details refreshed too.
    for (const p of matched) { const c = cands.find((x) => x.ref === p.osm_ref); if (c) { pick([c], areas, 1); chosen.push({ c, reuse: p, refresh: true }); } }
  }

  const wdIds = [...new Set(chosen.map(({ c }) => c.tags.wikidata).filter((x) => /^Q\d+$/.test(x || '')))];
  const wd = wdIds.length ? await wikidata(wdIds) : new Map();

  for (const item of chosen) {
    const { c, reuse } = item;
    const info = details(c, d.city, d.country, wd.get(c.tags.wikidata));
    let id;
    if (DRY) { log(`  ${reuse ? (item.refresh ? 'refresh' : 'reuse ') : 'add   '} ${c.kind.padEnd(10)} ${info.name}`); continue; }
    const conn = await db.getConnection();
    try {
      await conn.beginTransaction();
      if (reuse) {
        id = reuse.attraction_id;
        await conn.query(`UPDATE attraction SET name = ?, address = ?, description = ?, latitude = ?, longitude = ?,
          osm_ref = ?, street_address = ?, website = ?, opening_hours = ? WHERE attraction_id = ?`,
        [info.name, info.address, info.description, c.lat, c.lon, c.ref, info.street, info.website, info.hours, id]);
        if (c.kind === 'hotel' && info.sub.stars) await conn.query('UPDATE hotel SET price = ? WHERE attraction_id = ?', [info.sub.price, id]);
        if (c.kind === 'restaurant') await conn.query('UPDATE restaurant SET cuisine = ?, type = ? WHERE attraction_id = ?', [info.sub.cuisine, info.sub.type, id]);
        if (c.kind === 'activity') await conn.query('UPDATE activity SET price = ?, duration = ? WHERE attraction_id = ?', [info.sub.price, info.sub.duration, id]);
        stats[item.refresh ? 'refreshed' : 'renamed']++;
      } else {
        const [r] = await conn.query(`INSERT INTO attraction (name, address, description, rating, latitude, longitude, osm_ref, street_address, website, opening_hours)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [info.name, info.address, info.description, ratingFor(c), c.lat, c.lon, c.ref, info.street, info.website, info.hours]);
        id = r.insertId;
        if (c.kind === 'hotel') await conn.query('INSERT INTO hotel (room_type, price, attraction_id) VALUES (?, ?, ?)', [['Standard Queen', 'Standard King', 'Deluxe Queen', 'Two Queen Beds'][id % 4], info.sub.price, id]);
        if (c.kind === 'restaurant') await conn.query('INSERT INTO restaurant (cuisine, type, attraction_id) VALUES (?, ?, ?)', [info.sub.cuisine, info.sub.type, id]);
        if (c.kind === 'activity') await conn.query('INSERT INTO activity (price, duration, attraction_id) VALUES (?, ?, ?)', [info.sub.price, info.sub.duration, id]);
        await conn.query('INSERT INTO destination_attraction (destination_id, attraction_id) VALUES (?, ?)', [d.destination_id, id]);
        stats.added++;
      }
      await conn.commit();
    } catch (e) {
      await conn.rollback();
      log(`  skipped ${info.name}: ${e.message}`);
      continue;
    } finally { conn.release(); }
    item.id = id;
  }
  if (DRY || NO_PHOTOS) return;

  // Photos: tagged Commons files and Wikidata images first, then Commons photos taken within 40 m.
  const all = await cityPlaces(db, d.destination_id);
  const tagged = new Map(chosen.filter((x) => x.id).map((x) => [x.id, x.c]));
  const [have] = await db.query('SELECT attraction_id, COUNT(*) AS n FROM attraction_photo WHERE attraction_id IN (?) GROUP BY attraction_id', [all.map((p) => p.attraction_id).concat(0)]);
  const done = new Map(have.map((h) => [h.attraction_id, h.n]));
  const wanted = new Map();
  for (const p of all) {
    if (done.get(p.attraction_id) >= MAX_PHOTOS || p.latitude === null) continue;
    const c = tagged.get(p.attraction_id);
    const files = [];
    if (c) {
      const f = commonsFileFromTag(c.tags); if (f) files.push(f);
      const w = wd.get(c.tags.wikidata); if (w?.image && !files.includes(w.image)) files.push(w.image);
    }
    wanted.set(p.attraction_id, { p, files, nearby: [] });
  }
  for (const v of wanted.values()) {
    if (v.files.length >= 2) continue;
    v.nearby = (await commonsNear(v.p.latitude, v.p.longitude)).filter((f) => !v.files.includes(f)).slice(0, MAX_PHOTOS - v.files.length);
    await sleep(150);
  }
  const info = await commonsInfo([...new Set([...wanted.values()].flatMap((v) => [...v.files, ...v.nearby]))]);
  fs.mkdirSync(PHOTO_DIR, { recursive: true });
  for (const [id, v] of wanted) {
    let n = done.get(id) || 0;
    for (const [list, nearby] of [[v.files, false], [v.nearby, true]]) {
      for (const f of list) {
        const meta = info.get(f.replace(/_/g, ' ')) || info.get(f);
        if (!meta || n >= MAX_PHOTOS) continue;
        try { await savePhoto(db, id, n, meta, nearby); n++; stats.photos++; if (nearby) stats.nearby++; } catch (e) { log(`  photo for #${id} failed: ${e.message}`); }
        await sleep(100);
      }
    }
  }
}

(async () => {
  const db = mysql.createPool({
    host: process.env.DB_HOST || 'localhost', port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME || 'travel_pal',
    connectionLimit: 4, decimalNumbers: true,
  });
  const stats = { renamed: 0, refreshed: 0, added: 0, photos: 0, nearby: 0 };
  try {
    await ensureSchema(db);
    const [cities] = await db.query("SELECT destination_id, city, country FROM destination WHERE map_detail = 'placed' ORDER BY destination_id");
    const list = cities.filter((c) => !ONLY_CITY || c.city.toLowerCase() === String(ONLY_CITY).toLowerCase());
    if (!list.length) throw new Error(ONLY_CITY ? `No real-street city called ${ONLY_CITY}.` : 'No real-street cities found.');
    log(`Enriching ${list.length} ${list.length === 1 ? 'city' : 'cities'}${DRY ? ' (dry run, nothing is written)' : ''}.`);
    for (const d of list) {
      try { await enrichCity(db, d, stats); } catch (e) { log(`  ${d.city} failed: ${e.message}`); stats.failed = (stats.failed || 0) + 1; }
      await sleep(1500); // be polite to the free Overpass servers
    }
    log(`\nDone. ${stats.renamed} generated places now show real places, ${stats.added} real places added, ${stats.refreshed} refreshed,`);
    log(`${stats.photos} photos saved to public/photos (${stats.nearby} taken nearby).${stats.failed ? ` ${stats.failed} cities failed; run again to retry.` : ''}`);
    log('Place data © OpenStreetMap contributors (ODbL). Photos: Wikimedia Commons, credits in the app.');
  } catch (e) {
    console.error(`\n${e.message}`);
    process.exitCode = 1;
  } finally { await db.end(); }
})();
