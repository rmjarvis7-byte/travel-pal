// Insights: read-only analytical queries (GROUP BY, views, NOT EXISTS, subqueries).
const router = require('express').Router();
const { query } = require('../db');
const { wrap, send } = require('../lib/http');
const v = require('../lib/validate');
const { visibleTrips } = require('../lib/auth');

// GET /api/insights/overview -> row count of the 10 A3 tables plus attraction_photo
router.get('/overview', wrap(async (req, res) => {
  const [row] = await query(res.locals.sql, `
    SELECT (SELECT COUNT(*) FROM app_user)               AS app_user,
           (SELECT COUNT(*) FROM trip)                   AS trip,
           (SELECT COUNT(*) FROM destination)            AS destination,
           (SELECT COUNT(*) FROM attraction)             AS attraction,
           (SELECT COUNT(*) FROM hotel)                  AS hotel,
           (SELECT COUNT(*) FROM restaurant)             AS restaurant,
           (SELECT COUNT(*) FROM activity)               AS activity,
           (SELECT COUNT(*) FROM trip_destination)       AS trip_destination,
           (SELECT COUNT(*) FROM trip_attraction)        AS trip_attraction,
           (SELECT COUNT(*) FROM destination_attraction) AS destination_attraction,
           (SELECT COUNT(*) FROM attraction_photo)       AS attraction_photo`);
  send(res, row);
}));

// GET /api/insights/leaderboard?country=&limit=
// Most-visited cities, from the destination_traffic view (A3 task8) joined
// with bookings and average rating per city.
router.get('/leaderboard', wrap(async (req, res) => {
  const limit = v.int(req.query.limit || 15, 'Limit', { min: 1, max: 100 });
  const params = [];
  let where = '';
  if (req.query.country) { where = 'WHERE dt.country = ?'; params.push(String(req.query.country)); }
  const rows = await query(res.locals.sql, `
    SELECT dt.destination_id, dt.city, dt.country, dt.num_trips,
           COUNT(ta.trip_id) AS bookings,
           (SELECT ROUND(AVG(CAST(a.rating AS UNSIGNED)), 2)
              FROM destination_attraction da2
              JOIN attraction a ON a.attraction_id = da2.attraction_id
             WHERE da2.destination_id = dt.destination_id) AS avg_rating
    FROM destination_traffic dt
    LEFT JOIN destination_attraction da ON da.destination_id = dt.destination_id
    LEFT JOIN trip_attraction ta ON ta.attraction_id = da.attraction_id
    ${where}
    GROUP BY dt.destination_id, dt.city, dt.country, dt.num_trips
    ORDER BY dt.num_trips DESC, bookings DESC
    LIMIT ?`, [...params, limit]);
  send(res, rows);
}));

// GET /api/insights/hidden-gems?min_rating=5&destination_id=
// Highly rated places that no trip has ever booked (NOT EXISTS).
router.get('/hidden-gems', wrap(async (req, res) => {
  const min = v.int(req.query.min_rating || 5, 'Minimum rating', { min: 1, max: 5 });
  const params = [min];
  let extra = '';
  if (req.query.destination_id) { extra = 'AND d.destination_id = ?'; params.push(v.int(req.query.destination_id, 'City')); }
  const rows = await query(res.locals.sql, `
    SELECT a.attraction_id, a.name, a.rating, d.destination_id, d.city, d.country,
           CASE WHEN h.attraction_id IS NOT NULL THEN 'hotel'
                WHEN r.attraction_id IS NOT NULL THEN 'restaurant'
                ELSE 'activity' END AS type,
           COALESCE(h.price, x.price) AS price
    FROM attraction a
    JOIN destination_attraction da ON da.attraction_id = a.attraction_id
    JOIN destination d ON d.destination_id = da.destination_id
    LEFT JOIN hotel h      ON h.attraction_id = a.attraction_id
    LEFT JOIN restaurant r ON r.attraction_id = a.attraction_id
    LEFT JOIN activity x   ON x.attraction_id = a.attraction_id
    WHERE CAST(a.rating AS UNSIGNED) >= ?
      AND NOT EXISTS (SELECT 1 FROM trip_attraction ta WHERE ta.attraction_id = a.attraction_id)
      ${extra}
    ORDER BY d.country, d.city, a.name
    LIMIT 100`, params);
  send(res, rows);
}));

// GET /api/insights/countries
// Average hotel and activity prices per country, only for countries with at
// least 3 hotels (GROUP BY ... HAVING), compared with the global average
// (scalar subquery).
router.get('/countries', wrap(async (req, res) => {
  const rows = await query(res.locals.sql, `
    SELECT d.country,
           COUNT(DISTINCT d.destination_id) AS cities,
           COUNT(h.attraction_id)           AS hotels,
           ROUND(AVG(h.price), 2)           AS avg_hotel,
           ROUND(AVG(x.price), 2)           AS avg_activity,
           ROUND(AVG(h.price) - (SELECT AVG(price) FROM hotel), 2) AS vs_global
    FROM destination d
    JOIN destination_attraction da ON da.destination_id = d.destination_id
    LEFT JOIN hotel h    ON h.attraction_id = da.attraction_id
    LEFT JOIN activity x ON x.attraction_id = da.attraction_id
    GROUP BY d.country
    HAVING COUNT(h.attraction_id) >= 3
    ORDER BY avg_hotel DESC`);
  send(res, rows);
}));

// GET /api/insights/top-travellers -> most trips, with countries visited
router.get('/top-travellers', wrap(async (req, res) => {
  // Counts only trips this viewer may see, so private trips stay private.
  const vis = visibleTrips(req);
  const rows = await query(res.locals.sql, `
    SELECT u.user_id, u.name,
           COUNT(DISTINCT t.trip_id)  AS trips,
           COUNT(DISTINCT d.country)  AS countries,
           COUNT(DISTINCT d.destination_id) AS cities
    FROM app_user u
    JOIN trip t ON t.user_id = u.user_id
    JOIN trip_destination td ON td.trip_id = t.trip_id
    JOIN destination d ON d.destination_id = td.destination_id
    WHERE ${vis.sql}
    GROUP BY u.user_id, u.name
    ORDER BY countries DESC, trips DESC
    LIMIT 10`, vis.params);
  send(res, rows);
}));

module.exports = router;
