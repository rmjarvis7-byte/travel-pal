// Destinations (cities): list/search for the map, one city's summary, add a city.
const router = require('express').Router();
const { query, transaction } = require('../db');
const { wrap, send, HttpError } = require('../lib/http');
const v = require('../lib/validate');

// GET /api/destinations?q=lis
// Every city with how many hotels / restaurants / activities it has and how
// many trips visit it (LEFT JOINs + GROUP BY, plus a correlated subquery).
router.get('/', wrap(async (req, res) => {
  const q = (req.query.q || '').trim();
  const where = q ? 'WHERE d.city LIKE ? OR d.country LIKE ?' : '';
  const params = q ? [`%${q}%`, `%${q}%`] : [];
  const rows = await query(res.locals.sql, `
    SELECT d.destination_id, d.city, d.country, d.latitude, d.longitude, d.map_detail,
           COUNT(da.attraction_id)          AS attractions,
           SUM(h.attraction_id IS NOT NULL) AS hotels,
           SUM(r.attraction_id IS NOT NULL) AS restaurants,
           SUM(x.attraction_id IS NOT NULL) AS activities,
           (SELECT COUNT(*) FROM trip_destination td
             WHERE td.destination_id = d.destination_id) AS trips
    FROM destination d
    LEFT JOIN destination_attraction da ON da.destination_id = d.destination_id
    LEFT JOIN hotel h      ON h.attraction_id = da.attraction_id
    LEFT JOIN restaurant r ON r.attraction_id = da.attraction_id
    LEFT JOIN activity x   ON x.attraction_id = da.attraction_id
    ${where}
    GROUP BY d.destination_id, d.city, d.country, d.latitude, d.longitude, d.map_detail
    ORDER BY d.country, d.city`, params);
  send(res, rows.map((r) => ({ ...r, hotels: +r.hotels, restaurants: +r.restaurants, activities: +r.activities })));
}));

// GET /api/destinations/:id  -> one city with its stats and price ranges
router.get('/:id', wrap(async (req, res) => {
  const id = v.int(req.params.id, 'Destination id');
  const [d] = await query(res.locals.sql, `
    SELECT d.destination_id, d.city, d.country, d.latitude, d.longitude, d.map_detail,
           COUNT(da.attraction_id)              AS attractions,
           SUM(h.attraction_id IS NOT NULL)     AS hotels,
           SUM(r.attraction_id IS NOT NULL)     AS restaurants,
           SUM(x.attraction_id IS NOT NULL)     AS activities,
           ROUND(AVG(CAST(a.rating AS UNSIGNED)), 2) AS avg_rating,
           MIN(h.price) AS min_hotel, MAX(h.price) AS max_hotel,
           (SELECT COUNT(*) FROM trip_destination td WHERE td.destination_id = d.destination_id) AS trips
    FROM destination d
    LEFT JOIN destination_attraction da ON da.destination_id = d.destination_id
    LEFT JOIN attraction a ON a.attraction_id = da.attraction_id
    LEFT JOIN hotel h      ON h.attraction_id = da.attraction_id
    LEFT JOIN restaurant r ON r.attraction_id = da.attraction_id
    LEFT JOIN activity x   ON x.attraction_id = da.attraction_id
    WHERE d.destination_id = ?
    GROUP BY d.destination_id`, [id]);
  if (!d) throw new HttpError(404, 'City not found.');
  send(res, { ...d, hotels: +d.hotels, restaurants: +d.restaurants, activities: +d.activities });
}));

// GET /api/destinations/:id/areas -> neighbourhoods (first part of the
// address) with the average position of their places, used as map labels.
router.get('/:id/areas', wrap(async (req, res) => {
  const id = v.int(req.params.id, 'Destination id');
  const rows = await query(res.locals.sql, `
    SELECT SUBSTRING_INDEX(a.address, ',', 1) AS area,
           AVG(a.latitude) AS latitude, AVG(a.longitude) AS longitude, COUNT(*) AS places
    FROM attraction a
    JOIN destination_attraction da ON da.attraction_id = a.attraction_id
    WHERE da.destination_id = ? AND a.latitude IS NOT NULL AND a.address IS NOT NULL
    GROUP BY area
    HAVING COUNT(*) >= 2`, [id]);
  send(res, rows);
}));

// POST /api/destinations  {city, country, latitude, longitude}
router.post('/', wrap(async (req, res) => {
  const b = req.body || {};
  const city = v.str(b.city, 'City');
  const country = v.str(b.country, 'Country');
  const lat = v.num(b.latitude, 'Latitude', { min: -90, max: 90 });
  const lng = v.num(b.longitude, 'Longitude', { min: -180, max: 180 });
  try {
    const r = await query(res.locals.sql,
      'INSERT INTO destination (city, country, latitude, longitude) VALUES (?, ?, ?, ?)',
      [city, country, lat.toFixed(6), lng.toFixed(6)]);
    send(res, { destination_id: r.insertId, city, country, latitude: lat, longitude: lng }, 201);
  } catch (e) {
    if (e.errno === 1062) throw new HttpError(409, `${city}, ${country} is already on the map.`);
    throw e;
  }
}));

// DELETE /api/destinations/:id -> remove a city and its places.
// Refused while any trip stops there (FK RESTRICT on trip_destination).
router.delete('/:id', wrap(async (req, res) => {
  const id = v.int(req.params.id, 'Destination id');
  const out = await transaction(res.locals.sql, async (tx) => {
    const [d] = await tx(`SELECT d.city, d.country,
                            (SELECT COUNT(*) FROM trip_destination td WHERE td.destination_id = d.destination_id) AS trips
                          FROM destination d WHERE d.destination_id = ? FOR UPDATE`, [id]);
    if (!d) throw new HttpError(404, 'City not found.');
    if (d.trips > 0) throw new HttpError(409, `${d.city} is a stop on ${d.trips} trip${d.trips === 1 ? '' : 's'}, so it cannot be removed.`);
    const places = await tx('SELECT attraction_id FROM destination_attraction WHERE destination_id = ?', [id]);
    let removed = 0;
    if (places.length) {
      removed = (await tx('DELETE FROM attraction WHERE attraction_id IN (?)', [places.map((p) => p.attraction_id)])).affectedRows;
    }
    await tx('DELETE FROM destination WHERE destination_id = ?', [id]);
    return { city: d.city, country: d.country, places_removed: removed };
  });
  send(res, { destination_id: id, ...out });
}));

module.exports = router;
