// Travellers (app_user): search, profile, add, edit, remove.
// The traveller list (names, emails, trip stats) is admin only. A logged-in
// user may look up one person by their exact email, to share a trip with them.
const router = require('express').Router();
const { query, transaction } = require('../db');
const { wrap, send, HttpError } = require('../lib/http');
const v = require('../lib/validate');
const { isAdmin, requireLogin, requireAdmin, visibleTrips } = require('../lib/auth');

const canEdit = (req, id) => isAdmin(req) || req.user?.user_id === id;

// GET /api/users?q=  -> up to 50 travellers with (visible) trip statistics
router.get('/', wrap(async (req, res) => {
  const q = (req.query.q || '').trim().replace(/^@/, '');
  if (!isAdmin(req)) {
    requireLogin(req);
    // Exact email only: no browsing, no partial matches, no statistics.
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(q)) return send(res, []);
    const rows = await query(res.locals.sql, 'SELECT user_id, name, email FROM app_user WHERE LOWER(email) = ? LIMIT 1', [q.toLowerCase()]);
    return send(res, rows);
  }
  const limit = v.int(req.query.limit || 50, 'Limit', { min: 1, max: 200 });
  const admin = isAdmin(req);
  const vis = visibleTrips(req);
  const params = [...vis.params];
  let where = '';
  if (q) {
    // Admins can also search by email or id.
    where = 'WHERE u.email LIKE ? OR u.name LIKE ? OR u.username LIKE ?' + (admin && /^\d+$/.test(q) ? ' OR u.user_id = ?' : '');
    params.push(`%${q}%`, `%${q}%`, `%${q}%`);
    if (admin && /^\d+$/.test(q)) params.push(Number(q));
  }
  const rows = await query(res.locals.sql, `
    SELECT u.user_id, u.username, u.name, u.email, u.role, u.password_hash IS NOT NULL AS has_login,
           COUNT(t.trip_id) AS trips,
           MAX(t.end_date)  AS last_trip_end,
           SUM(t.end_date >= CURDATE()) AS upcoming
    FROM app_user u
    LEFT JOIN trip t ON t.user_id = u.user_id AND ${vis.sql}
    ${where}
    GROUP BY u.user_id, u.username, u.name, u.email, u.role, u.password_hash
    ORDER BY ${q ? '(LOWER(u.email) = ?) DESC, u.password_hash IS NULL, u.name' : 'u.user_id DESC'}
    LIMIT ?`, [...params, ...(q ? [q.toLowerCase()] : []), limit]);
  send(res, rows.map((r) => ({ ...r, upcoming: Number(r.upcoming || 0) })));
}));

// GET /api/users/:id -> traveller with countries visited (visible trips only)
router.get('/:id', wrap(async (req, res) => {
  const id = v.int(req.params.id, 'Traveller id');
  requireLogin(req);
  if (!canEdit(req, id)) throw new HttpError(403, 'Only an admin can see other travellers.', { code: 'ADMIN_ONLY' });
  const vis = visibleTrips(req);
  const [u] = await query(res.locals.sql, `
    SELECT u.user_id, u.username, u.name, u.email, u.role,
           (SELECT COUNT(*) FROM trip t WHERE t.user_id = u.user_id AND ${vis.sql}) AS trips,
           (SELECT COUNT(DISTINCT d.country)
              FROM trip t
              JOIN trip_destination td ON td.trip_id = t.trip_id
              JOIN destination d ON d.destination_id = td.destination_id
             WHERE t.user_id = u.user_id AND ${vis.sql}) AS countries,
           (SELECT COUNT(*) FROM trip t JOIN trip_attraction ta ON ta.trip_id = t.trip_id
             WHERE t.user_id = u.user_id AND ${vis.sql}) AS bookings
    FROM app_user u WHERE u.user_id = ?`, [...vis.params, ...vis.params, ...vis.params, id]);
  if (!u) throw new HttpError(404, 'Traveller not found.');
  send(res, u);
}));

// POST /api/users {name, email}  (admin: adds a traveller without a login)
router.post('/', wrap(async (req, res) => {
  requireAdmin(req);
  const name = v.str(req.body.name, 'Name');
  const email = v.email(req.body.email);
  const r = await query(res.locals.sql, 'INSERT INTO app_user (name, email) VALUES (?, ?)', [name, email]);
  send(res, { user_id: r.insertId, name, email, trips: 0 }, 201);
}));

// PUT /api/users/:id {name, email}  (yourself, or any traveller as admin)
router.put('/:id', wrap(async (req, res) => {
  const id = v.int(req.params.id, 'Traveller id');
  requireLogin(req);
  if (!canEdit(req, id)) throw new HttpError(403, 'You can only edit your own profile.');
  const name = v.str(req.body.name, 'Name');
  const email = v.email(req.body.email);
  const r = await query(res.locals.sql, 'UPDATE app_user SET name = ?, email = ? WHERE user_id = ?', [name, email, id]);
  if (!r.affectedRows) throw new HttpError(404, 'Traveller not found.');
  send(res, { user_id: id, name, email });
}));

// DELETE /api/users/:id -> cascades to the traveller's trips, stops and bookings
router.delete('/:id', wrap(async (req, res) => {
  const id = v.int(req.params.id, 'Traveller id');
  requireLogin(req);
  if (!canEdit(req, id)) throw new HttpError(403, 'You can only delete your own account.');
  const out = await transaction(res.locals.sql, async (tx) => {
    const [u] = await tx(`SELECT u.name, u.role, COUNT(t.trip_id) AS trips FROM app_user u
                          LEFT JOIN trip t ON t.user_id = u.user_id WHERE u.user_id = ? GROUP BY u.user_id`, [id]);
    if (!u) throw new HttpError(404, 'Traveller not found.');
    if (u.role === 'admin') throw new HttpError(409, 'The admin account cannot be deleted.');
    await tx('DELETE FROM app_user WHERE user_id = ?', [id]);
    return { name: u.name, trips: u.trips };
  });
  send(res, { user_id: id, ...out });
}));

module.exports = router;
