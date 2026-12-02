// Attractions: search (the map + list), detail, add, edit, move, remove.
// An attraction is stored in up to three tables: attraction (common fields),
// one subtype table (hotel / restaurant / activity), and destination_attraction
// (which city it is in). Writes touch all of them inside one transaction.
const router = require('express').Router();
const { query, transaction } = require('../db');
const { wrap, send, HttpError } = require('../lib/http');
const { ATTRACTION_SELECT } = require('../lib/sql');
const v = require('../lib/validate');
const { visibleTrips } = require('../lib/auth');
const { lookupNearby } = require('../lib/photos');

const TYPES = ['hotel', 'restaurant', 'activity'];

// GET /api/attractions?destination_id=&type=&min_rating=&max_price=&q=&sort=
// The "find things to do" search: 6 tables joined, dynamic WHERE built only
// from ? placeholders, plus a correlated subquery counting bookings.
router.get('/', wrap(async (req, res) => {
  const where = [];
  const params = [];
  const f = req.query;
  if (f.destination_id) { where.push('d.destination_id = ?'); params.push(v.int(f.destination_id, 'City')); }
  if (f.type) {
    const types = String(f.type).split(',').filter((t) => TYPES.includes(t));
    if (types.length) {
      where.push('(' + types.map((t) => `${{ hotel: 'h', restaurant: 'r', activity: 'x' }[t]}.attraction_id IS NOT NULL`).join(' OR ') + ')');
    }
  }
  if (f.min_rating) { where.push('CAST(a.rating AS UNSIGNED) >= ?'); params.push(v.int(f.min_rating, 'Minimum rating', { min: 1, max: 5 })); }
  if (f.max_price) {
    // Restaurants have no price in the schema, so they are never filtered out by price.
    where.push('(COALESCE(h.price, x.price) IS NULL OR COALESCE(h.price, x.price) <= ?)');
    params.push(v.num(f.max_price, 'Maximum price', { min: 0 }));
  }
  if (f.free === '1') where.push('x.price = 0');
  if (f.q) {
    where.push('(a.name LIKE ? OR a.description LIKE ? OR r.cuisine LIKE ? OR h.room_type LIKE ?)');
    const like = `%${String(f.q).trim()}%`;
    params.push(like, like, like, like);
  }
  const sorts = {
    rating: 'CAST(a.rating AS UNSIGNED) DESC, bookings DESC',
    price_asc: 'COALESCE(h.price, x.price) IS NULL, COALESCE(h.price, x.price) ASC',
    price_desc: 'COALESCE(h.price, x.price) DESC',
    popular: 'bookings DESC',
    name: 'a.name',
  };
  const order = sorts[f.sort] || sorts.rating;
  const limit = v.int(f.limit || 300, 'Limit', { min: 1, max: 2000 });

  const rows = await query(res.locals.sql, `
    ${ATTRACTION_SELECT.replace('d.destination_id, d.city, d.country',
      `d.destination_id, d.city, d.country,
       (SELECT COUNT(*) FROM trip_attraction ta WHERE ta.attraction_id = a.attraction_id) AS bookings`)}
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
    ORDER BY ${order}, a.name
    LIMIT ?`, [...params, limit]);
  send(res, rows);
}));

// ---- Seasonal hotel pricing (bulk UPDATE with a subquery, from A3 task 7) ----
const PRICE_SCOPE = `
  SELECT a.attraction_id
  FROM attraction a
  JOIN destination_attraction da ON da.attraction_id = a.attraction_id
  JOIN destination d ON d.destination_id = da.destination_id
  WHERE d.country = ? AND CAST(a.rating AS UNSIGNED) >= ?`;

// GET /api/attractions/hotel-prices/preview?country=&min_rating=
router.get('/hotel-prices/preview', wrap(async (req, res) => {
  const country = v.str(req.query.country, 'Country');
  const min = v.int(req.query.min_rating || 1, 'Minimum rating', { min: 1, max: 5 });
  const [r] = await query(res.locals.sql, `
    SELECT COUNT(*) AS hotels, ROUND(AVG(h.price), 2) AS avg_price, MIN(h.price) AS min_price, MAX(h.price) AS max_price
    FROM hotel h
    WHERE h.attraction_id IN (${PRICE_SCOPE})`, [country, min]);
  send(res, r);
}));

// POST /api/attractions/hotel-prices {country, min_rating, percent}
router.post('/hotel-prices', wrap(async (req, res) => {
  const country = v.str(req.body.country, 'Country');
  const min = v.int(req.body.min_rating || 1, 'Minimum rating', { min: 1, max: 5 });
  const pct = v.num(req.body.percent, 'Percent change', { min: -50, max: 100 });
  if (pct === 0) v.bad('Percent change cannot be 0.');
  const out = await transaction(res.locals.sql, async (tx) => {
    const [before] = await tx(`SELECT ROUND(AVG(price), 2) AS avg FROM hotel WHERE attraction_id IN (${PRICE_SCOPE})`, [country, min]);
    const r = await tx(`UPDATE hotel
                        SET price = ROUND(price * (1 + ? / 100), 2)
                        WHERE attraction_id IN (${PRICE_SCOPE})`, [pct, country, min]);
    const [after] = await tx(`SELECT ROUND(AVG(price), 2) AS avg FROM hotel WHERE attraction_id IN (${PRICE_SCOPE})`, [country, min]);
    return { updated: r.affectedRows, avg_before: before.avg, avg_after: after.avg };
  });
  send(res, { country, min_rating: min, percent: pct, ...out });
}));

// GET /api/attractions/:id/nearby?limit=6
// The closest other places in the same city, by great-circle distance
// (haversine formula on the latitude/longitude columns, in metres).
router.get('/:id/nearby', wrap(async (req, res) => {
  const id = v.int(req.params.id, 'Attraction id');
  const limit = v.int(req.query.limit || 6, 'Limit', { min: 1, max: 30 });
  const rows = await query(res.locals.sql, `
    ${ATTRACTION_SELECT.replace('d.destination_id, d.city, d.country',
      `d.destination_id, d.city, d.country,
       ROUND(6371000 * 2 * ASIN(SQRT(
         POWER(SIN(RADIANS(a.latitude - o.latitude) / 2), 2) +
         COS(RADIANS(o.latitude)) * COS(RADIANS(a.latitude)) *
         POWER(SIN(RADIANS(a.longitude - o.longitude) / 2), 2)))) AS metres`)}
    JOIN attraction o ON o.attraction_id = ?
    JOIN destination_attraction oda ON oda.attraction_id = o.attraction_id
    WHERE da.destination_id = oda.destination_id
      AND a.attraction_id <> o.attraction_id
      AND a.latitude IS NOT NULL AND o.latitude IS NOT NULL
    ORDER BY metres
    LIMIT ?`, [id, limit]);
  send(res, rows);
}));

// GET /api/attractions/:id -> one attraction, its bookings count and the
// next trips that include it.
router.get('/:id', wrap(async (req, res) => {
  const id = v.int(req.params.id, 'Attraction id');
  const [a] = await query(res.locals.sql, `${ATTRACTION_SELECT} WHERE a.attraction_id = ?`, [id]);
  if (!a) throw new HttpError(404, 'Place not found.');
  const vis = visibleTrips(req); // private trips stay private
  const trips = await query(res.locals.sql, `
    SELECT t.trip_id, t.trip_name, u.name AS traveller, ta.start, ta.end, ta.no_people
    FROM trip_attraction ta
    JOIN trip t     ON t.trip_id = ta.trip_id
    JOIN app_user u ON u.user_id = t.user_id
    WHERE ta.attraction_id = ? AND ${vis.sql}
    ORDER BY ta.start DESC
    LIMIT 8`, [id, ...vis.params]);
  const [{ n }] = await query(res.locals.sql,
    'SELECT COUNT(*) AS n FROM trip_attraction WHERE attraction_id = ?', [id]);
  const photos = await query(res.locals.sql, `
    SELECT photo_id, file_path, credit, license, source_page, nearby
    FROM attraction_photo WHERE attraction_id = ?
    ORDER BY nearby, sort_order`, [id]);
  send(res, { ...a, bookings: n, recent_bookings: trips, photos });
}));

// GET /api/attractions/:id/photos  -> the place's photos. The first time a place
// with a real position is opened, Commons is asked once for photos taken within
// 40 m of it (the answer, even "none", is remembered in photos_checked_at).
router.get('/:id/photos', wrap(async (req, res) => {
  const id = v.int(req.params.id, 'Attraction id');
  const [a] = await query(res.locals.sql, `SELECT a.attraction_id, a.latitude, a.longitude, a.osm_ref, a.photos_checked_at, d.map_detail
    FROM attraction a
    JOIN destination_attraction da ON da.attraction_id = a.attraction_id
    JOIN destination d ON d.destination_id = da.destination_id
    WHERE a.attraction_id = ?`, [id]);
  if (!a) throw new HttpError(404, 'Place not found.');
  const list = () => query(res.locals.sql, `SELECT photo_id, file_path, credit, license, source_page, nearby
    FROM attraction_photo WHERE attraction_id = ? ORDER BY nearby, sort_order`, [id]);
  let photos = await list();
  // Approximate pins are not real positions, so photos "nearby" would be of somewhere else.
  const real = a.latitude !== null && (a.osm_ref || a.map_detail === 'placed');
  if (!photos.length && !a.photos_checked_at && real) {
    try {
      await lookupNearby((sql, params) => query(res.locals.sql, sql, params), a);
      await query(res.locals.sql, 'UPDATE attraction SET photos_checked_at = NOW() WHERE attraction_id = ?', [id]);
      photos = await list();
    } catch { /* Commons unreachable: try again next time */ }
  }
  send(res, photos);
}));

function readCommon(b) {
  return {
    name: v.str(b.name, 'Name'),
    address: v.str(b.address, 'Address', { required: false }),
    description: v.str(b.description, 'Description', { max: 1000, required: false }),
    rating: v.rating(b.rating),
    latitude: v.num(b.latitude, 'Latitude', { min: -90, max: 90 }),
    longitude: v.num(b.longitude, 'Longitude', { min: -180, max: 180 }),
  };
}

function readSubtype(type, b) {
  if (type === 'hotel') {
    return { room_type: v.str(b.room_type, 'Room type'), price: v.num(b.price, 'Nightly price', { gt: 0, max: 999999 }) };
  }
  if (type === 'restaurant') {
    return { cuisine: v.str(b.cuisine, 'Cuisine'), type: v.str(b.restaurant_type, 'Restaurant style') };
  }
  return {
    price: v.num(b.price, 'Price per person', { min: 0, max: 999999 }),
    duration: v.num(b.duration, 'Duration', { gt: 0, max: 999 }),
  };
}

// POST /api/attractions  -> add a hotel / restaurant / activity to a city
router.post('/', wrap(async (req, res) => {
  const b = req.body || {};
  const type = v.oneOf(b.type, 'Type', TYPES);
  const destinationId = v.int(b.destination_id, 'City');
  const c = readCommon(b);
  const s = readSubtype(type, b);

  const id = await transaction(res.locals.sql, async (tx) => {
    const r = await tx(
      `INSERT INTO attraction (name, address, description, rating, latitude, longitude)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [c.name, c.address, c.description, c.rating, c.latitude.toFixed(6), c.longitude.toFixed(6)]);
    const newId = r.insertId;
    if (type === 'hotel') {
      await tx('INSERT INTO hotel (room_type, price, attraction_id) VALUES (?, ?, ?)', [s.room_type, s.price, newId]);
    } else if (type === 'restaurant') {
      await tx('INSERT INTO restaurant (cuisine, type, attraction_id) VALUES (?, ?, ?)', [s.cuisine, s.type, newId]);
    } else {
      await tx('INSERT INTO activity (price, duration, attraction_id) VALUES (?, ?, ?)', [s.price, s.duration, newId]);
    }
    await tx('INSERT INTO destination_attraction (destination_id, attraction_id) VALUES (?, ?)', [destinationId, newId]);
    return newId;
  });
  const [row] = await query(res.locals.sql, `${ATTRACTION_SELECT} WHERE a.attraction_id = ?`, [id]);
  send(res, row, 201);
}));

// PUT /api/attractions/:id  -> edit details (the type itself cannot change)
router.put('/:id', wrap(async (req, res) => {
  const id = v.int(req.params.id, 'Attraction id');
  const b = req.body || {};
  const [cur] = await query(res.locals.sql, `${ATTRACTION_SELECT} WHERE a.attraction_id = ?`, [id]);
  if (!cur) throw new HttpError(404, 'Place not found.');
  const c = readCommon({ latitude: cur.latitude, longitude: cur.longitude, ...b });
  const s = readSubtype(cur.type, b);

  await transaction(res.locals.sql, async (tx) => {
    await tx(`UPDATE attraction SET name = ?, address = ?, description = ?, rating = ?, latitude = ?, longitude = ?
              WHERE attraction_id = ?`,
      [c.name, c.address, c.description, c.rating, c.latitude.toFixed(6), c.longitude.toFixed(6), id]);
    if (cur.type === 'hotel') await tx('UPDATE hotel SET room_type = ?, price = ? WHERE attraction_id = ?', [s.room_type, s.price, id]);
    if (cur.type === 'restaurant') await tx('UPDATE restaurant SET cuisine = ?, type = ? WHERE attraction_id = ?', [s.cuisine, s.type, id]);
    if (cur.type === 'activity') await tx('UPDATE activity SET price = ?, duration = ? WHERE attraction_id = ?', [s.price, s.duration, id]);
  });
  const [row] = await query(res.locals.sql, `${ATTRACTION_SELECT} WHERE a.attraction_id = ?`, [id]);
  send(res, row);
}));

// PATCH /api/attractions/:id/location  {latitude, longitude} -> drag a pin
router.patch('/:id/location', wrap(async (req, res) => {
  const id = v.int(req.params.id, 'Attraction id');
  const lat = v.num(req.body.latitude, 'Latitude', { min: -90, max: 90 });
  const lng = v.num(req.body.longitude, 'Longitude', { min: -180, max: 180 });
  const r = await query(res.locals.sql,
    'UPDATE attraction SET latitude = ?, longitude = ? WHERE attraction_id = ?',
    [lat.toFixed(6), lng.toFixed(6), id]);
  if (!r.affectedRows) throw new HttpError(404, 'Place not found.');
  send(res, { attraction_id: id, latitude: lat, longitude: lng });
}));

// DELETE /api/attractions/:id[?force=1]
// The schema RESTRICTs deleting a booked attraction (protects itineraries).
// Without force we report how many bookings block it; with force we cancel
// those bookings first, in the same transaction. The subtype row and the
// destination link go automatically (ON DELETE CASCADE).
router.delete('/:id', wrap(async (req, res) => {
  const id = v.int(req.params.id, 'Attraction id');
  const force = req.query.force === '1';
  const result = await transaction(res.locals.sql, async (tx) => {
    const [a] = await tx('SELECT name FROM attraction WHERE attraction_id = ? FOR UPDATE', [id]);
    if (!a) throw new HttpError(404, 'Place not found.');
    const [{ n }] = await tx('SELECT COUNT(*) AS n FROM trip_attraction WHERE attraction_id = ?', [id]);
    if (n > 0 && !force) {
      throw new HttpError(409, `${a.name} is booked on ${n} trip${n === 1 ? '' : 's'}.`, { bookings: n, needsForce: true });
    }
    let cancelled = 0;
    if (n > 0) cancelled = (await tx('DELETE FROM trip_attraction WHERE attraction_id = ?', [id])).affectedRows;
    await tx('DELETE FROM attraction WHERE attraction_id = ?', [id]);
    return { name: a.name, cancelled };
  });
  send(res, { attraction_id: id, ...result });
}));

module.exports = router;
