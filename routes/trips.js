// Trips: list/search, itinerary, cost estimate, create (with stops),
// rename/reschedule, cancel; stops and bookings inside a trip.
const router = require('express').Router();
const { query, transaction } = require('../db');
const { wrap, send, HttpError } = require('../lib/http');
const { ATTRACTION_SELECT } = require('../lib/sql');
const v = require('../lib/validate');
const { isAdmin, requireLogin, visibleTrips } = require('../lib/auth');

// Who may do what with one trip (checked before every /:id route):
//   view: public trips, your own, trips shared with you; admins see all
//   edit: the owner or an admin
// A private trip someone may not see answers 404, as if it did not exist.
router.use('/:id', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id < 1) return next();
    const [t] = await query(null, 'SELECT user_id, visibility FROM trip WHERE trip_id = ?', [id]);
    if (!t) return next(); // the route itself answers 404
    const owner = !!req.user && req.user.user_id === t.user_id;
    const shared = !!req.user && !owner
      && (await query(null, 'SELECT 1 FROM trip_share WHERE trip_id = ? AND user_id = ?', [id, req.user.user_id])).length > 0;
    const canEdit = isAdmin(req) || owner;
    if (!canEdit && !shared && t.visibility !== 'public') throw new HttpError(404, 'Trip not found.');
    // Copying only needs to see the trip; the copy belongs to you.
    const copying = req.method === 'POST' && req.path === '/copy';
    if (req.method !== 'GET' && !canEdit && !copying) {
      requireLogin(req);
      throw new HttpError(403, "Only the trip's owner can change it.");
    }
    req.trip = { ...t, owner, shared, canEdit };
    next();
  } catch (e) { next(e); }
});

// GET /api/trips?q=&user_id=&when=all|past|current|upcoming&mine=1|others=1&destination_id=
router.get('/', wrap(async (req, res) => {
  const where = [];
  const params = [];
  const f = req.query;
  const vis = visibleTrips(req);
  where.push(vis.sql);
  params.push(...vis.params);
  if (f.mine === '1') {
    const me = requireLogin(req);
    where.push('(t.user_id = ? OR EXISTS (SELECT 1 FROM trip_share s2 WHERE s2.trip_id = t.trip_id AND s2.user_id = ?))');
    params.push(me.user_id, me.user_id);
  }
  if (f.others === '1' && req.user) {
    // Not yours and not shared with you.
    where.push('(t.user_id <> ? AND NOT EXISTS (SELECT 1 FROM trip_share s3 WHERE s3.trip_id = t.trip_id AND s3.user_id = ?))');
    params.push(req.user.user_id, req.user.user_id);
  }
  if (f.user_id) { where.push('t.user_id = ?'); params.push(v.int(f.user_id, 'Traveller')); }
  if (f.q) {
    // Trip name, traveller, city or country of a stop, or a booked place.
    where.push(`(t.trip_name LIKE ? OR u.name LIKE ?
      OR EXISTS (SELECT 1 FROM trip_destination td2 JOIN destination d2 ON d2.destination_id = td2.destination_id
                 WHERE td2.trip_id = t.trip_id AND (d2.city LIKE ? OR d2.country LIKE ?))
      OR EXISTS (SELECT 1 FROM trip_attraction ta2 JOIN attraction a2 ON a2.attraction_id = ta2.attraction_id
                 WHERE ta2.trip_id = t.trip_id AND a2.name LIKE ?))`);
    const like = `%${String(f.q).trim()}%`;
    params.push(like, like, like, like, like);
  }
  if (f.destination_id) {
    where.push('EXISTS (SELECT 1 FROM trip_destination td3 WHERE td3.trip_id = t.trip_id AND td3.destination_id = ?)');
    params.push(v.int(f.destination_id, 'City'));
  }
  if (f.when === 'upcoming') where.push('t.start_date > CURDATE()');
  if (f.when === 'not-over') where.push('t.end_date >= CURDATE()'); // current + upcoming (adding to a trip)
  if (f.when === 'current') where.push('t.start_date <= CURDATE() AND t.end_date >= CURDATE()');
  if (f.when === 'past') where.push('t.end_date < CURDATE()');
  const rows = await query(res.locals.sql, `
    SELECT t.trip_id, t.trip_name, t.start_date, t.end_date, t.user_id, u.name AS traveller, u.email, t.visibility,
           DATEDIFF(t.end_date, t.start_date) AS nights,
           GROUP_CONCAT(DISTINCT d.city ORDER BY td.arrival_date SEPARATOR ' → ') AS route,
           COUNT(DISTINCT td.destination_id) AS stops,
           (SELECT COUNT(*) FROM trip_attraction ta WHERE ta.trip_id = t.trip_id) AS bookings
    FROM trip t
    JOIN app_user u ON u.user_id = t.user_id
    LEFT JOIN trip_destination td ON td.trip_id = t.trip_id
    LEFT JOIN destination d ON d.destination_id = td.destination_id
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
    GROUP BY t.trip_id, t.trip_name, t.start_date, t.end_date, t.user_id, u.name, u.email, t.visibility
    ORDER BY (t.end_date < CURDATE()), CASE WHEN t.end_date >= CURDATE() THEN t.start_date END ASC, t.start_date DESC
    LIMIT 100`, params);
  // Emails are for admins only (and your own).
  if (!isAdmin(req)) for (const r of rows) if (r.user_id !== req.user?.user_id) delete r.email;
  send(res, rows);
}));

async function loadTrip(log, id, req) {
  const [trip] = await query(log, `
    SELECT t.trip_id, t.trip_name, t.start_date, t.end_date, t.user_id, u.name AS traveller, u.username, u.email, t.visibility,
           DATEDIFF(t.end_date, t.start_date) AS nights
    FROM trip t JOIN app_user u ON u.user_id = t.user_id
    WHERE t.trip_id = ?`, [id]);
  if (!trip) throw new HttpError(404, 'Trip not found.');
  trip.stops = await query(log, `
    SELECT td.destination_id, d.city, d.country, d.latitude, d.longitude,
           td.arrival_date, td.departure_date
    FROM trip_destination td
    JOIN destination d ON d.destination_id = td.destination_id
    WHERE td.trip_id = ?
    ORDER BY td.arrival_date`, [id]);
  trip.bookings = await query(log, `
    ${ATTRACTION_SELECT.replace('SELECT', 'SELECT ta.start, ta.end, ta.no_people,')}
    JOIN trip_attraction ta ON ta.attraction_id = a.attraction_id
    WHERE ta.trip_id = ?
    ORDER BY ta.start`, [id]);
  // What this viewer may do; the owner's email and the share list only for owner/admin.
  const owner = !!req?.user && req.user.user_id === trip.user_id;
  trip.can_edit = owner || isAdmin(req);
  trip.is_owner = owner;
  if (!trip.can_edit) { delete trip.email; delete trip.username; }
  if (trip.can_edit) {
    trip.shares = await query(log, `SELECT u.user_id, u.username, u.name, u.email FROM trip_share s
      JOIN app_user u ON u.user_id = s.user_id WHERE s.trip_id = ? ORDER BY u.email`, [id]);
  }
  return trip;
}

// GET /api/trips/:id -> trip, its stops (in order) and every booking
router.get('/:id', wrap(async (req, res) => {
  send(res, await loadTrip(res.locals.sql, v.int(req.params.id, 'Trip id'), req));
}));

// GET /api/trips/:id/cost -> estimated cost per city and type, with subtotals
// and a grand total (GROUP BY ... WITH ROLLUP).
//   hotel:      nights booked x nightly rate (rate is per room)
//   activity:   price per person x party size
//   restaurant: no price in the schema, so counted but not priced
router.get('/:id/cost', wrap(async (req, res) => {
  const id = v.int(req.params.id, 'Trip id');
  const rows = await query(res.locals.sql, `
    SELECT d.city,
           CASE WHEN h.attraction_id IS NOT NULL THEN 'hotel'
                WHEN x.attraction_id IS NOT NULL THEN 'activity'
                ELSE 'restaurant' END AS type,
           COUNT(*) AS items,
           SUM(CASE WHEN h.attraction_id IS NOT NULL
                    THEN GREATEST(DATEDIFF(ta.end, ta.start), 1) * h.price
                    WHEN x.attraction_id IS NOT NULL
                    THEN x.price * ta.no_people
                    ELSE 0 END) AS cost
    FROM trip_attraction ta
    JOIN destination_attraction da ON da.attraction_id = ta.attraction_id
    JOIN destination d ON d.destination_id = da.destination_id
    LEFT JOIN hotel h    ON h.attraction_id = ta.attraction_id
    LEFT JOIN activity x ON x.attraction_id = ta.attraction_id
    WHERE ta.trip_id = ?
    GROUP BY d.city, type WITH ROLLUP`, [id]);
  send(res, rows);
}));

function readStops(stops, start, end) {
  if (!Array.isArray(stops) || stops.length === 0) v.bad('Add at least one stop.');
  const seen = new Set();
  return stops.map((s, i) => {
    const n = i + 1;
    const destination_id = v.int(s.destination_id, `Stop ${n} city`);
    if (seen.has(destination_id)) v.bad('Each city can only be a stop once per trip.');
    seen.add(destination_id);
    const arrival = v.datetime(s.arrival_date, `Stop ${n} arrival`);
    const departure = v.datetime(s.departure_date, `Stop ${n} departure`);
    if (departure <= arrival) v.bad(`Stop ${n} must depart after it arrives.`);
    if (arrival.slice(0, 10) < start || departure.slice(0, 10) > end) v.bad(`Stop ${n} must fall within the trip dates.`);
    return { destination_id, arrival, departure };
  });
}

// POST /api/trips {user_id, trip_name, start_date, end_date, stops:[...]}
// One trip row + one trip_destination row per stop, all or nothing.
router.post('/', wrap(async (req, res) => {
  const b = req.body || {};
  const me = requireLogin(req);
  // Your own trip; an admin may plan one for any traveller.
  const userId = isAdmin(req) && b.user_id ? v.int(b.user_id, 'Traveller') : me.user_id;
  const visibility = v.oneOf(b.visibility || 'private', 'Visibility', ['public', 'private']);
  const name = v.str(b.trip_name, 'Trip name');
  const start = v.date(b.start_date, 'Start date');
  const end = v.date(b.end_date, 'End date');
  if (end < start) v.bad('The trip must end on or after its start date.');
  const stops = readStops(b.stops, start, end);

  const id = await transaction(res.locals.sql, async (tx) => {
    const r = await tx('INSERT INTO trip (trip_name, start_date, end_date, user_id, visibility) VALUES (?, ?, ?, ?, ?)',
      [name, start, end, userId, visibility]);
    for (const s of stops) {
      await tx(`INSERT INTO trip_destination (arrival_date, departure_date, trip_id, destination_id)
                VALUES (?, ?, ?, ?)`, [s.arrival, s.departure, r.insertId, s.destination_id]);
    }
    return r.insertId;
  });
  send(res, await loadTrip(res.locals.sql, id, req), 201);
}));

// PUT /api/trips/:id {trip_name, start_date, end_date, shift}
// shift=true moves every stop and booking by the same number of days as the
// start date moved. The order of updates matters because of the triggers:
//   1. widen the trip to cover both old and new dates
//   2. move the stops   (each must stay inside the widened trip)
//   3. move the bookings (each must stay inside its moved stop)
//   4. narrow the trip to the new dates (every stop must be inside it)
router.put('/:id', wrap(async (req, res) => {
  const id = v.int(req.params.id, 'Trip id');
  const b = req.body || {};
  const name = v.str(b.trip_name, 'Trip name');
  const start = v.date(b.start_date, 'Start date');
  const end = v.date(b.end_date, 'End date');
  if (end < start) v.bad('The trip must end on or after its start date.');
  const shift = b.shift === true || b.shift === 'true';

  const summary = await transaction(res.locals.sql, async (tx) => {
    const [cur] = await tx('SELECT start_date, end_date FROM trip WHERE trip_id = ? FOR UPDATE', [id]);
    if (!cur) throw new HttpError(404, 'Trip not found.');
    const days = Math.round((Date.parse(start) - Date.parse(cur.start_date)) / 86400000);
    if (!shift || days === 0) {
      // The trigger trg_trip_dates_cover_stops rejects dates that would strand a stop.
      await tx('UPDATE trip SET trip_name = ?, start_date = ?, end_date = ? WHERE trip_id = ?', [name, start, end, id]);
      return { shifted_days: 0 };
    }
    await tx('UPDATE trip SET start_date = LEAST(start_date, ?), end_date = GREATEST(end_date, ?) WHERE trip_id = ?',
      [start, end, id]);
    const stops = await tx(`UPDATE trip_destination
                            SET arrival_date = arrival_date + INTERVAL ? DAY,
                                departure_date = departure_date + INTERVAL ? DAY
                            WHERE trip_id = ?`, [days, days, id]);
    const bookings = await tx(`UPDATE trip_attraction
                               SET \`start\` = \`start\` + INTERVAL ? DAY, \`end\` = \`end\` + INTERVAL ? DAY
                               WHERE trip_id = ?`, [days, days, id]);
    await tx('UPDATE trip SET trip_name = ?, start_date = ?, end_date = ? WHERE trip_id = ?', [name, start, end, id]);
    return { shifted_days: days, stops_moved: stops.affectedRows, bookings_moved: bookings.affectedRows };
  });
  send(res, { ...(await loadTrip(res.locals.sql, id, req)), ...summary });
}));

// POST /api/trips/:id/copy {trip_name, start_date, visibility}
// Copies a trip you can see into a new trip of your own, with every stop and
// booking moved by the same number of days as the new start date.
router.post('/:id/copy', wrap(async (req, res) => {
  const id = v.int(req.params.id, 'Trip id');
  const me = requireLogin(req);
  const b = req.body || {};
  const name = v.str(b.trip_name, 'Trip name');
  const start = v.date(b.start_date, 'Start date');
  const visibility = v.oneOf(b.visibility || 'private', 'Visibility', ['public', 'private']);
  const newId = await transaction(res.locals.sql, async (tx) => {
    const [src] = await tx('SELECT start_date, end_date FROM trip WHERE trip_id = ?', [id]);
    if (!src) throw new HttpError(404, 'Trip not found.');
    const days = Math.round((Date.parse(start) - Date.parse(src.start_date)) / 86400000);
    const r = await tx(`INSERT INTO trip (trip_name, start_date, end_date, user_id, visibility)
                        SELECT ?, start_date + INTERVAL ? DAY, end_date + INTERVAL ? DAY, ?, ? FROM trip WHERE trip_id = ?`,
      [name, days, days, me.user_id, visibility, id]);
    await tx(`INSERT INTO trip_destination (arrival_date, departure_date, trip_id, destination_id)
              SELECT arrival_date + INTERVAL ? DAY, departure_date + INTERVAL ? DAY, ?, destination_id
              FROM trip_destination WHERE trip_id = ?`, [days, days, r.insertId, id]);
    await tx(`INSERT INTO trip_attraction (\`start\`, \`end\`, no_people, attraction_id, trip_id)
              SELECT \`start\` + INTERVAL ? DAY, \`end\` + INTERVAL ? DAY, no_people, attraction_id, ?
              FROM trip_attraction WHERE trip_id = ?`, [days, days, r.insertId, id]);
    return r.insertId;
  });
  send(res, await loadTrip(res.locals.sql, newId, req), 201);
}));

// DELETE /api/trips/:id -> ON DELETE CASCADE removes its stops and bookings.
router.delete('/:id', wrap(async (req, res) => {
  const id = v.int(req.params.id, 'Trip id');
  const result = await transaction(res.locals.sql, async (tx) => {
    const [t] = await tx(`SELECT t.trip_name,
                            (SELECT COUNT(*) FROM trip_destination WHERE trip_id = t.trip_id) AS stops,
                            (SELECT COUNT(*) FROM trip_attraction  WHERE trip_id = t.trip_id) AS bookings
                          FROM trip t WHERE t.trip_id = ?`, [id]);
    if (!t) throw new HttpError(404, 'Trip not found.');
    await tx('DELETE FROM trip WHERE trip_id = ?', [id]);
    const [{ left }] = await tx(`SELECT (SELECT COUNT(*) FROM trip_destination WHERE trip_id = ?)
                                      + (SELECT COUNT(*) FROM trip_attraction  WHERE trip_id = ?) AS \`left\``, [id, id]);
    return { ...t, rows_left_after_cascade: left };
  });
  send(res, { trip_id: id, ...result });
}));

// ---- Privacy and sharing ---------------------------------------------------

// PUT /api/trips/:id/visibility {visibility: 'public' | 'private'}
router.put('/:id/visibility', wrap(async (req, res) => {
  const id = v.int(req.params.id, 'Trip id');
  const visibility = v.oneOf(req.body?.visibility, 'Visibility', ['public', 'private']);
  const r = await query(res.locals.sql, 'UPDATE trip SET visibility = ? WHERE trip_id = ?', [visibility, id]);
  if (!r.affectedRows) throw new HttpError(404, 'Trip not found.');
  send(res, await loadTrip(res.locals.sql, id, req));
}));

// POST /api/trips/:id/shares {email} -> that traveller can see the trip
router.post('/:id/shares', wrap(async (req, res) => {
  const id = v.int(req.params.id, 'Trip id');
  if (!req.trip) throw new HttpError(404, 'Trip not found.');
  const who = String(req.body?.email ?? req.body?.username ?? '').trim().replace(/^@/, '').toLowerCase();
  if (!who) v.bad('Type an email to share with.');
  const [u] = await query(res.locals.sql, 'SELECT user_id, email FROM app_user WHERE LOWER(email) = ? OR username = ? LIMIT 1', [who, who]);
  if (!u) throw new HttpError(404, `No traveller has the email ${who}.`);
  if (u.user_id === req.trip.user_id) v.bad('That is the trip owner.');
  await query(res.locals.sql, 'INSERT IGNORE INTO trip_share (trip_id, user_id) VALUES (?, ?)', [id, u.user_id]);
  send(res, await loadTrip(res.locals.sql, id, req), 201);
}));

// DELETE /api/trips/:id/shares/:userId
router.delete('/:id/shares/:userId', wrap(async (req, res) => {
  const id = v.int(req.params.id, 'Trip id');
  const uid = v.int(req.params.userId, 'Traveller');
  const r = await query(res.locals.sql, 'DELETE FROM trip_share WHERE trip_id = ? AND user_id = ?', [id, uid]);
  if (!r.affectedRows) throw new HttpError(404, 'That traveller was not on the share list.');
  send(res, await loadTrip(res.locals.sql, id, req));
}));

// ---- Stops --------------------------------------------------------------

// POST /api/trips/:id/stops {destination_id, arrival_date, departure_date}
router.post('/:id/stops', wrap(async (req, res) => {
  const id = v.int(req.params.id, 'Trip id');
  const b = req.body || {};
  const destId = v.int(b.destination_id, 'City');
  const arrival = v.datetime(b.arrival_date, 'Arrival');
  const departure = v.datetime(b.departure_date, 'Departure');
  if (departure <= arrival) v.bad('The stop must depart after it arrives.');
  try {
    // trg_td_within_trip_ins checks the stop is inside the trip's dates.
    await query(res.locals.sql, `INSERT INTO trip_destination (arrival_date, departure_date, trip_id, destination_id)
                                 VALUES (?, ?, ?, ?)`, [arrival, departure, id, destId]);
  } catch (e) {
    if (e.errno === 1062) throw new HttpError(409, 'That city is already a stop on this trip.');
    throw e;
  }
  send(res, await loadTrip(res.locals.sql, id, req), 201);
}));

// DELETE /api/trips/:id/stops/:destId -> also cancels that city's bookings.
router.delete('/:id/stops/:destId', wrap(async (req, res) => {
  const id = v.int(req.params.id, 'Trip id');
  const destId = v.int(req.params.destId, 'City');
  const out = await transaction(res.locals.sql, async (tx) => {
    const cancelled = await tx(`DELETE ta FROM trip_attraction ta
                                JOIN destination_attraction da ON da.attraction_id = ta.attraction_id
                                WHERE ta.trip_id = ? AND da.destination_id = ?`, [id, destId]);
    const r = await tx('DELETE FROM trip_destination WHERE trip_id = ? AND destination_id = ?', [id, destId]);
    if (!r.affectedRows) throw new HttpError(404, 'That stop is not on this trip.');
    return { bookings_cancelled: cancelled.affectedRows };
  });
  send(res, { ...(await loadTrip(res.locals.sql, id, req)), ...out });
}));

// ---- Bookings -------------------------------------------------------------

// GET /api/trips/:id/bookable?type=&destination_id=
// Places in this trip's cities that it has not booked yet (JOIN + NOT EXISTS).
router.get('/:id/bookable', wrap(async (req, res) => {
  const id = v.int(req.params.id, 'Trip id');
  const params = [id, id];
  let extra = '';
  if (['hotel', 'restaurant', 'activity'].includes(req.query.type)) {
    extra += ` AND ${{ hotel: 'h', restaurant: 'r', activity: 'x' }[req.query.type]}.attraction_id IS NOT NULL`;
  }
  if (req.query.destination_id) { extra += ' AND d.destination_id = ?'; params.push(v.int(req.query.destination_id, 'City')); }
  const rows = await query(res.locals.sql, `
    ${ATTRACTION_SELECT.replace('SELECT', 'SELECT td.arrival_date, td.departure_date,')}
    JOIN trip_destination td ON td.destination_id = d.destination_id AND td.trip_id = ?
    WHERE NOT EXISTS (SELECT 1 FROM trip_attraction ta
                      WHERE ta.trip_id = ? AND ta.attraction_id = a.attraction_id)
    ${extra}
    ORDER BY td.arrival_date, CAST(a.rating AS UNSIGNED) DESC, a.name`, params);
  send(res, rows);
}));

function readBooking(b) {
  const start = v.datetime(b.start, 'Start');
  const end = v.datetime(b.end, 'End');
  if (end <= start) v.bad('The booking must end after it starts.');
  return { start, end, people: v.int(b.no_people, 'Party size', { min: 1, max: 50 }) };
}

// POST /api/trips/:id/bookings {attraction_id, start, end, no_people}
// trg_ta_valid_booking_ins makes sure the place is in one of the trip's
// cities and the time is inside that stay.
router.post('/:id/bookings', wrap(async (req, res) => {
  const id = v.int(req.params.id, 'Trip id');
  const attractionId = v.int(req.body.attraction_id, 'Place');
  const bk = readBooking(req.body);
  await query(res.locals.sql, `INSERT INTO trip_attraction (\`start\`, \`end\`, no_people, attraction_id, trip_id)
                               VALUES (?, ?, ?, ?, ?)`, [bk.start, bk.end, bk.people, attractionId, id]);
  send(res, await loadTrip(res.locals.sql, id, req), 201);
}));

// PUT /api/trips/:id/bookings/:aid {start, end, no_people}
router.put('/:id/bookings/:aid', wrap(async (req, res) => {
  const id = v.int(req.params.id, 'Trip id');
  const aid = v.int(req.params.aid, 'Place');
  const bk = readBooking(req.body);
  const r = await query(res.locals.sql, `UPDATE trip_attraction SET \`start\` = ?, \`end\` = ?, no_people = ?
                                         WHERE trip_id = ? AND attraction_id = ?`, [bk.start, bk.end, bk.people, id, aid]);
  if (!r.affectedRows) throw new HttpError(404, 'Booking not found.');
  send(res, await loadTrip(res.locals.sql, id, req));
}));

// DELETE /api/trips/:id/bookings/:aid
router.delete('/:id/bookings/:aid', wrap(async (req, res) => {
  const id = v.int(req.params.id, 'Trip id');
  const aid = v.int(req.params.aid, 'Place');
  const r = await query(res.locals.sql, 'DELETE FROM trip_attraction WHERE trip_id = ? AND attraction_id = ?', [id, aid]);
  if (!r.affectedRows) throw new HttpError(404, 'Booking not found.');
  send(res, await loadTrip(res.locals.sql, id, req));
}));

module.exports = router;
