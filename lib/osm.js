// OpenStreetMap helpers shared by `npm run enrich` (bulk import) and the live
// "Real places" map layer (/api/osm). Turns Overpass results into Travel Pal
// hotels, restaurants and activities. OSM has no prices or ratings, so those
// are generated from the place's tags (stars, fee) and its id, consistently.

// Free public Overpass servers; any of them can be down or slow for days, so several are tried.
const OVERPASS = (process.env.OVERPASS_URL || [
  'https://overpass-api.de/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
].join(',')).split(',');
const UA = 'TravelPal-student-project/1.0 (database course assignment; https://www.openstreetmap.org/copyright)';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clip = (s, n) => (s && s.length > n ? `${s.slice(0, n - 1)}…` : s || null);
const title = (s) => s.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

async function http(url, { method = 'GET', body = null, type = 'json', tries = 3, timeout = 120000 } = {}) {
  for (let k = 1; k <= tries; k++) {
    try {
      const res = await fetch(url, {
        method,
        body,
        headers: { 'User-Agent': UA, Accept: type === 'json' ? 'application/json' : '*/*', ...(body ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}) },
        signal: AbortSignal.timeout(timeout),
      });
      if (res.status === 429 || res.status === 504 || res.status >= 500) throw new Error(`HTTP ${res.status}`);
      if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status} for ${url.slice(0, 80)}`), { fatal: true });
      return type === 'json' ? await res.json() : Buffer.from(await res.arrayBuffer());
    } catch (e) {
      if (e.fatal || k === tries) throw e;
      await sleep(3000 * k);
    }
  }
}

// ---------------------------------------------------------------- what counts as what
const FOOD = 'restaurant|cafe|bar|pub|biergarten|fast_food|ice_cream';
const SIGHTS_TOURISM = 'museum|attraction|viewpoint|gallery|zoo|aquarium|theme_park';
const SIGHTS_AMENITY = 'theatre|arts_centre';
// Things to do that OSM files under leisure (no Wikidata needed: most are local businesses).
const FUN_LEISURE = 'bowling_alley|amusement_arcade|escape_game|water_park|trampoline_park|miniature_golf|ice_rink';

/** Overpass statements for one spot. `per` caps each kind so busy areas cannot crowd out quiet ones. */
function spotQuery(lat, lon, radius, per) {
  const at = `(around:${radius},${lat.toFixed(5)},${lon.toFixed(5)})`;
  return `
nwr["tourism"~"^(hotel|guest_house|apartment)$"]["name"]${at}; out center tags ${per.hotel};
(
  nwr["amenity"~"^(${FOOD})$"]["name"]${at};
  nwr["shop"~"^(bakery|pastry)$"]["name"]${at};
); out center tags ${per.restaurant};
(
  nwr["tourism"~"^(${SIGHTS_TOURISM})$"]["name"]${at};
  nwr["amenity"~"^(${SIGHTS_AMENITY})$"]["name"]${at};
  nwr["historic"~"^(castle|monument|memorial|ruins|fort|palace)$"]["name"]["wikidata"]${at};
  nwr["leisure"~"^(park|garden|stadium)$"]["name"]["wikidata"]${at};
  nwr["amenity"="place_of_worship"]["name"]["wikidata"]${at};
  nwr["leisure"~"^(${FUN_LEISURE})$"]["name"]${at};
  nwr["leisure"~"^(sports_centre|fitness_centre)$"]["sport"~"^(skydiving|indoor_skydiving|climbing)$"]["name"]${at};
); out center tags ${per.activity};`;
}

function bboxQuery(b, limit = 400) {
  const bb = `(${b.s},${b.w},${b.n},${b.e})`;
  return `[out:json][timeout:60];
(
  nwr["tourism"~"^(hotel|guest_house|apartment)$"]["name"]${bb};
  nwr["amenity"~"^(${FOOD}|${SIGHTS_AMENITY})$"]["name"]${bb};
  nwr["shop"~"^(bakery|pastry)$"]["name"]${bb};
  nwr["tourism"~"^(${SIGHTS_TOURISM})$"]["name"]${bb};
  nwr["historic"~"^(castle|monument|memorial|ruins|fort|palace)$"]["name"]${bb};
  nwr["leisure"~"^(park|garden|stadium)$"]["name"]["wikidata"]${bb};
  nwr["amenity"="place_of_worship"]["name"]["wikidata"]${bb};
  nwr["leisure"~"^(${FUN_LEISURE})$"]["name"]${bb};
  nwr["leisure"~"^(sports_centre|fitness_centre)$"]["sport"~"^(skydiving|indoor_skydiving|climbing)$"]["name"]${bb};
);
out center tags ${limit};`;
}

async function overpass(query, { tries = 3, timeout = 200000 } = {}) {
  let lastErr;
  for (const url of OVERPASS) {
    try {
      const data = await http(url, { method: 'POST', body: `data=${encodeURIComponent(query)}`, tries, timeout });
      return data.elements || [];
    } catch (e) { lastErr = e; }
  }
  throw lastErr;
}

function kindOf(t) {
  if (/^(hotel|guest_house|apartment|hostel)$/.test(t.tourism || '')) return 'hotel';
  if (new RegExp(`^(${FOOD})$`).test(t.amenity || '') || /^(bakery|pastry)$/.test(t.shop || '')) return 'restaurant';
  return 'activity';
}

const ACT = {
  museum: { label: 'Museum', price: 22, dur: 2.5 }, gallery: { label: 'Gallery', price: 12, dur: 1.5 },
  zoo: { label: 'Zoo', price: 35, dur: 3 }, aquarium: { label: 'Aquarium', price: 32, dur: 2 },
  theme_park: { label: 'Theme park', price: 60, dur: 5 }, viewpoint: { label: 'Viewpoint', price: 0, dur: 0.5 },
  attraction: { label: 'Landmark', price: 0, dur: 1 }, castle: { label: 'Castle', price: 18, dur: 2 },
  palace: { label: 'Palace', price: 20, dur: 2 }, fort: { label: 'Fort', price: 12, dur: 1.5 },
  monument: { label: 'Monument', price: 0, dur: 0.5 }, memorial: { label: 'Memorial', price: 0, dur: 0.5 },
  ruins: { label: 'Historic ruins', price: 12, dur: 1.5 }, park: { label: 'Park', price: 0, dur: 1.5 },
  garden: { label: 'Garden', price: 0, dur: 1 }, stadium: { label: 'Stadium', price: 30, dur: 2.5 },
  theatre: { label: 'Theatre', price: 55, dur: 2.5 }, arts_centre: { label: 'Arts centre', price: 15, dur: 2 },
  place_of_worship: { label: 'Historic place of worship', price: 0, dur: 0.5 },
  bowling_alley: { label: 'Bowling alley', price: 25, dur: 2 }, amusement_arcade: { label: 'Arcade', price: 20, dur: 1.5 },
  escape_game: { label: 'Escape room', price: 35, dur: 1 }, water_park: { label: 'Water park', price: 45, dur: 4 },
  trampoline_park: { label: 'Trampoline park', price: 25, dur: 1.5 }, miniature_golf: { label: 'Mini golf', price: 15, dur: 1 },
  ice_rink: { label: 'Ice rink', price: 12, dur: 1.5 }, skydiving: { label: 'Indoor skydiving', price: 95, dur: 1.5 },
  climbing: { label: 'Climbing gym', price: 25, dur: 2 },
};
function actKind(t) {
  if (/skydiving$/.test(t.sport || '')) return 'skydiving';
  if (t.sport === 'climbing') return 'climbing';
  for (const k of [t.tourism, t.historic, t.leisure, t.amenity]) if (k && ACT[k]) return k;
  return 'attraction';
}

/** What the place is, in a few words (for the live layer and descriptions). */
function category(t) {
  const kind = kindOf(t);
  if (kind === 'hotel') return t.tourism === 'guest_house' ? 'Guest house' : t.tourism === 'apartment' ? 'Apartment hotel' : t.tourism === 'hostel' ? 'Hostel' : 'Hotel';
  if (kind === 'restaurant') {
    if (t.shop) return 'Bakery';
    return { cafe: 'Cafe', bar: 'Bar', pub: 'Pub', biergarten: 'Beer garden', fast_food: 'Fast food', ice_cream: 'Ice cream' }[t.amenity] || 'Restaurant';
  }
  return ACT[actKind(t)].label;
}

function normalise(el, city = '') {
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
  if (kind === 'restaurant' && /^(fast_food|ice_cream)$/.test(t.amenity || '')) score -= 1;
  if (kind === 'hotel' && t.stars) score += 1;
  return { ref: `${el.type}/${el.id}`, name, lat: Number(lat.toFixed(6)), lon: Number(lon.toFixed(6)), tags: t, kind, category: category(t), score };
}

const dist = (a, b) => {
  const R = 6371000; const toR = Math.PI / 180;
  const dLat = (b.lat - a.lat) * toR; const dLon = (b.lon - a.lon) * toR;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * toR) * Math.cos(b.lat * toR) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
};

const PRICEY = /^(New York|London|Paris|Tokyo|Zurich|Geneva|Singapore|Hong Kong|Sydney|San Francisco|Reykjavik|Oslo|Copenhagen)$/;

const streetOf = (t) => [t['addr:housenumber'], t['addr:street']].filter(Boolean).join(' ') || null;

/** Area label for a place: the neighbourhood it was matched to, or its OSM suburb tag. */
const areaOf = (c) => c.area || c.tags['addr:suburb'] || c.tags['addr:quarter'] || c.tags['addr:neighbourhood'] || c.tags['addr:district'] || 'City centre';

/** Travel Pal fields for an OSM place. wd = { description } from Wikidata, if known. */
function details(c, city, country, wd = null) {
  const t = c.tags;
  const street = streetOf(t);
  const where = areaOf(c);
  const wdDesc = wd?.description ? wd.description.charAt(0).toUpperCase() + wd.description.slice(1) : null;
  const hours = t.opening_hours ? ` Open ${t.opening_hours}.` : '';
  const idNum = Number(c.ref.split('/')[1]) || 0;
  let desc;
  const sub = {};
  if (c.kind === 'hotel') {
    const stars = Number(String(t.stars || '').replace(/[^\d.]/g, '')) || null;
    const base = { 1: 70, 2: 105, 3: 150, 4: 230, 5: 420 }[Math.round(stars)] || (t.tourism === 'guest_house' ? 95 : 140);
    sub.price = Math.round(base * (PRICEY.test(city) ? 1.25 : 1) + (idNum % 40));
    sub.stars = stars;
    sub.room_type = ['Standard Queen', 'Standard King', 'Deluxe Queen', 'Two Queen Beds', 'Standard Double', 'Junior Suite'][idNum % 6];
    desc = `${stars ? `${Math.round(stars)}-star ` : ''}${c.category.toLowerCase()} in ${where}${street ? `, ${street}` : ''}.${wdDesc ? ` ${wdDesc}.` : ''}`;
  } else if (c.kind === 'restaurant') {
    const raw = t.cuisine ? t.cuisine.split(/[;,]/)[0].trim() : '';
    let cuisine = raw ? title(raw) : { Cafe: 'Coffee', Bar: 'Drinks', Pub: 'Pub food', 'Beer garden': 'Beer and snacks', 'Fast food': 'Fast food', 'Ice cream': 'Ice cream', Bakery: 'Bakery' }[c.category] || 'International';
    if (cuisine === 'Regional') cuisine = `${country} regional`;
    sub.cuisine = clip(cuisine, 100);
    sub.type = { Cafe: 'Cafe', Bar: 'Pub', Pub: 'Pub', 'Beer garden': 'Pub', 'Fast food': 'Quick Bites', 'Ice cream': 'Dessert', Bakery: 'Bakery' }[c.category]
      || (t.stars || /fine/i.test(t.cuisine || '') ? 'Fine Dining' : /french/i.test(raw) ? 'Bistro' : 'Casual Dining');
    desc = `${sub.cuisine === c.category ? c.category : `${sub.cuisine} ${c.category.toLowerCase()}`} in ${where}${street ? ` on ${street}` : ''}.${hours}${wdDesc ? ` ${wdDesc}.` : ''}`;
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
  if (c.kind === 'hotel' && c.tags.stars) return String(Math.max(2, Math.min(5, Math.round(Number(String(c.tags.stars).replace(/[^\d.]/g, '')) || 3))));
  const h = (Number(c.ref.split('/')[1]) || 0) % 10;
  return String(h < 1 ? 3 : h < 6 ? 4 : 5);
}

/** Insert one OSM place as a new attraction in a city, inside the caller's transaction. */
async function insertPlace(conn, c, d, wd = null, run = (sql, params) => conn.query(sql, params)) {
  const info = details(c, d.city, d.country, wd);
  const [r] = await run(`INSERT INTO attraction (name, address, description, rating, latitude, longitude, osm_ref, street_address, website, opening_hours)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  [info.name, info.address, info.description, ratingFor(c), c.lat, c.lon, c.ref, info.street, info.website, info.hours]);
  const id = r.insertId;
  if (c.kind === 'hotel') await run('INSERT INTO hotel (room_type, price, attraction_id) VALUES (?, ?, ?)', [info.sub.room_type, info.sub.price, id]);
  if (c.kind === 'restaurant') await run('INSERT INTO restaurant (cuisine, type, attraction_id) VALUES (?, ?, ?)', [info.sub.cuisine, info.sub.type, id]);
  if (c.kind === 'activity') await run('INSERT INTO activity (price, duration, attraction_id) VALUES (?, ?, ?)', [info.sub.price, info.sub.duration, id]);
  await run('INSERT INTO destination_attraction (destination_id, attraction_id) VALUES (?, ?)', [d.destination_id, id]);
  return { id, info };
}

/** Ask every server at once and use the first good answer (for the live map layer). */
async function overpassFastest(query, { timeout = 75000 } = {}) {
  const ctl = new AbortController();
  try {
    return await Promise.any(OVERPASS.map(async (url) => {
      const res = await fetch(url, {
        method: 'POST', body: `data=${encodeURIComponent(query)}`, signal: AbortSignal.any([ctl.signal, AbortSignal.timeout(timeout)]),
        headers: { 'User-Agent': UA, Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      return data.elements || [];
    }));
  } catch (e) {
    throw new Error(`No Overpass server answered (${(e.errors || [e]).map((x) => x.message).join('; ')})`);
  } finally { ctl.abort(); }
}

module.exports = { http, overpass, overpassFastest, spotQuery, bboxQuery, normalise, details, ratingFor, insertPlace, dist, clip, sleep, UA };
