// Travellers (app_user): search, profile, add, edit, remove.
const router = require('express').Router();
const { query, transaction } = require('../db');
const { wrap, send, HttpError } = require('../lib/http');
const v = require('../lib/validate');

// GET /api/users?q=  -> up to 50 travellers with trip statistics
router.get('/', wrap(async (req, res) => {
  const q = (req.query.q || '').trim();
  const limit = v.int(req.query.limit || 50, 'Limit', { min: 1, max: 200 });
  const params = [];
  let where = '';
  if (q) {
    where = 'WHERE u.name LIKE ? OR u.email LIKE ?' + (/^\d+$/.test(q) ? ' OR u.user_id = ?' : '');
    params.push(`%${q}%`, `%${q}%`);
    if (/^\d+$/.test(q)) params.push(Number(q));
  }
  const rows = await query(res.locals.sql, `
    SELECT u.user_id, u.name, u.email,
           COUNT(t.trip_id) AS trips,
           MAX(t.end_date)  AS last_trip_end,
           SUM(t.end_date >= CURDATE()) AS upcoming
    FROM app_user u
    LEFT JOIN trip t ON t.user_id = u.user_id
    ${where}
    GROUP BY u.user_id, u.name, u.email
    ORDER BY ${q ? 'u.name' : 'u.user_id DESC'}
    LIMIT ?`, [...params, limit]);
  send(res, rows.map((r) => ({ ...r, upcoming: Number(r.upcoming || 0) })));
}));

// GET /api/users/:id -> traveller with countries visited and favourite type
router.get('/:id', wrap(async (req, res) => {
  const id = v.int(req.params.id, 'Traveller id');
  const [u] = await query(res.locals.sql, `
    SELECT u.user_id, u.name, u.email,
           (SELECT COUNT(*) FROM trip t WHERE t.user_id = u.user_id) AS trips,
           (SELECT COUNT(DISTINCT d.country)
              FROM trip t
              JOIN trip_destination td ON td.trip_id = t.trip_id
              JOIN destination d ON d.destination_id = td.destination_id
             WHERE t.user_id = u.user_id) AS countries,
           (SELECT COUNT(*) FROM trip t JOIN trip_attraction ta ON ta.trip_id = t.trip_id
             WHERE t.user_id = u.user_id) AS bookings
    FROM app_user u WHERE u.user_id = ?`, [id]);
  if (!u) throw new HttpError(404, 'Traveller not found.');
  send(res, u);
}));

// POST /api/users {name, email}
router.post('/', wrap(async (req, res) => {
  const name = v.str(req.body.name, 'Name');
  const email = v.email(req.body.email);
  const r = await query(res.locals.sql, 'INSERT INTO app_user (name, email) VALUES (?, ?)', [name, email]);
  send(res, { user_id: r.insertId, name, email, trips: 0 }, 201);
}));

// PUT /api/users/:id {name, email}
router.put('/:id', wrap(async (req, res) => {
  const id = v.int(req.params.id, 'Traveller id');
  const name = v.str(req.body.name, 'Name');
  const email = v.email(req.body.email);
  const r = await query(res.locals.sql, 'UPDATE app_user SET name = ?, email = ? WHERE user_id = ?', [name, email, id]);
  if (!r.affectedRows) throw new HttpError(404, 'Traveller not found.');
  send(res, { user_id: id, name, email });
}));

// DELETE /api/users/:id -> cascades to the traveller's trips, stops and bookings
router.delete('/:id', wrap(async (req, res) => {
  const id = v.int(req.params.id, 'Traveller id');
  const out = await transaction(res.locals.sql, async (tx) => {
    const [u] = await tx(`SELECT u.name, COUNT(t.trip_id) AS trips FROM app_user u
                          LEFT JOIN trip t ON t.user_id = u.user_id WHERE u.user_id = ? GROUP BY u.user_id`, [id]);
    if (!u) throw new HttpError(404, 'Traveller not found.');
    await tx('DELETE FROM app_user WHERE user_id = ?', [id]);
    return u;
  });
  send(res, { user_id: id, ...out });
}));

module.exports = router;
