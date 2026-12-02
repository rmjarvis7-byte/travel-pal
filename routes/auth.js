// Sign up, log in, log out, and "who am I".
const router = require('express').Router();
const { query } = require('../db');
const { wrap, send, HttpError } = require('../lib/http');
const v = require('../lib/validate');
const auth = require('../lib/auth');

const USERNAME_RE = /^[a-z0-9_.]{3,30}$/;

function username(raw) {
  const u = v.str(raw, 'Username', { max: 30 }).toLowerCase();
  if (!USERNAME_RE.test(u)) throw new HttpError(400, 'Username must be 3 to 30 characters: letters, numbers, _ or .');
  return u;
}

function password(raw) {
  const p = String(raw ?? '');
  if (p.length < 8) throw new HttpError(400, 'Password must be at least 8 characters.');
  if (p.length > 200) throw new HttpError(400, 'Password is too long.');
  return p;
}

const me = (u) => (u ? { user_id: u.user_id, username: u.username, name: u.name, email: u.email, role: u.role } : null);

// GET /api/auth/me -> the logged-in user, or null for a guest
router.get('/me', wrap(async (req, res) => send(res, me(req.user))));

// POST /api/auth/signup {name, email, password}  (username optional)
router.post('/signup', wrap(async (req, res) => {
  const b = req.body || {};
  const user = { username: b.username ? username(b.username) : null, name: v.str(b.name, 'Name'), email: v.email(b.email).toLowerCase() };
  const hash = auth.hashPassword(password(b.password));
  const r = await query(res.locals.sql, 'INSERT INTO app_user (name, email, username, password_hash, role) VALUES (?, ?, ?, ?, \'user\')',
    [user.name, user.email, user.username, hash]);
  await auth.startSession(req, res, r.insertId);
  send(res, { user_id: r.insertId, ...user, role: 'user' }, 201);
}));

// POST /api/auth/login {email, password}  (the admin may also use its username)
router.post('/login', wrap(async (req, res) => {
  const b = req.body || {};
  const rate = auth.checkLoginRate(req);
  const login = String(b.email ?? b.username ?? '').trim().toLowerCase();
  const [u] = await query(null, `SELECT user_id, username, name, email, role, password_hash FROM app_user
    WHERE password_hash IS NOT NULL AND (LOWER(email) = ? OR username = ?) LIMIT 1`, [login, login]);
  if (!u || !auth.verifyPassword(b.password, u.password_hash)) {
    rate.fail();
    throw new HttpError(401, 'Wrong email or password.');
  }
  rate.ok();
  await auth.startSession(req, res, u.user_id);
  send(res, me(u));
}));

// POST /api/auth/logout
router.post('/logout', wrap(async (req, res) => {
  await auth.endSession(req, res);
  send(res, null);
}));

module.exports = router;
