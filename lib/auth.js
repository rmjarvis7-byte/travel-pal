// Logins, sessions and permissions.
//   - Passwords are stored as scrypt hashes with a random salt per user.
//   - A login creates a random session token. The browser keeps it in an
//     HttpOnly cookie; the database keeps only its SHA-256 (user_session).
//   - Roles: guest (not logged in), user, admin. Every rule is checked on the
//     server; the front end only hides buttons that would be refused anyway.
const crypto = require('crypto');
const { pool } = require('../db');
const { HttpError } = require('./http');

const COOKIE = 'tp_session';
const SESSION_DAYS = 14;

function hashPassword(pw) {
  const salt = crypto.randomBytes(16).toString('hex');
  return ['scrypt', salt, crypto.scryptSync(String(pw), salt, 64).toString('hex')].join('$');
}

function verifyPassword(pw, stored) {
  const [alg, salt, hex] = String(stored || '').split('$');
  if (alg !== 'scrypt' || !salt || !hex) return false;
  const want = Buffer.from(hex, 'hex');
  const got = crypto.scryptSync(String(pw), salt, want.length);
  return crypto.timingSafeEqual(want, got);
}

const sha = (t) => crypto.createHash('sha256').update(t).digest('hex');

function readCookie(req, name) {
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}

const secure = (req) => req.secure || req.headers['x-forwarded-proto'] === 'https';

async function startSession(req, res, userId) {
  const token = crypto.randomBytes(32).toString('hex');
  await pool.query('INSERT INTO user_session (token_hash, user_id, expires_at) VALUES (?, ?, NOW() + INTERVAL ? DAY)',
    [sha(token), userId, SESSION_DAYS]);
  await pool.query('DELETE FROM user_session WHERE expires_at < NOW()');
  res.setHeader('Set-Cookie', `${COOKIE}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_DAYS * 86400}${secure(req) ? '; Secure' : ''}`);
}

async function endSession(req, res) {
  const token = readCookie(req, COOKIE);
  if (token) await pool.query('DELETE FROM user_session WHERE token_hash = ?', [sha(token)]);
  res.setHeader('Set-Cookie', `${COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`);
}

/** Middleware: sets req.user ({user_id, username, name, email, role}) or null. */
async function loadUser(req, res, next) {
  req.user = null;
  try {
    const token = readCookie(req, COOKIE);
    if (token && /^[0-9a-f]{64}$/.test(token)) {
      const [rows] = await pool.query(`SELECT u.user_id, u.username, u.name, u.email, u.role
        FROM user_session s JOIN app_user u ON u.user_id = s.user_id
        WHERE s.token_hash = ? AND s.expires_at > NOW()`, [sha(token)]);
      req.user = rows[0] || null;
    }
  } catch { /* tables missing on a very old database: everyone is a guest */ }
  res.locals.isAdmin = req.user?.role === 'admin';
  next();
}

const isAdmin = (req) => req.user?.role === 'admin';

function requireLogin(req) {
  if (!req.user) throw new HttpError(401, 'Please log in first.', { code: 'LOGIN_REQUIRED' });
  return req.user;
}

function requireAdmin(req) {
  requireLogin(req);
  if (!isAdmin(req)) throw new HttpError(403, 'Only an admin can do that.', { code: 'ADMIN_ONLY' });
}

/** Express middleware form of requireAdmin, for whole groups of routes. */
const adminOnly = (req, res, next) => {
  try { requireAdmin(req); next(); } catch (e) { next(e); }
};

/**
 * SQL condition for "trips this person may see", on a trip aliased `t`.
 * Admin: all. Logged in: public, their own, or shared with them. Guest: public.
 */
function visibleTrips(req, alias = 't') {
  if (isAdmin(req)) return { sql: '1 = 1', params: [] };
  if (!req.user) return { sql: `${alias}.visibility = 'public'`, params: [] };
  return {
    sql: `(${alias}.visibility = 'public' OR ${alias}.user_id = ? OR EXISTS (SELECT 1 FROM trip_share sh WHERE sh.trip_id = ${alias}.trip_id AND sh.user_id = ?))`,
    params: [req.user.user_id, req.user.user_id],
  };
}

// Simple brute-force guard: 10 failed logins per address per 15 minutes.
const WINDOW = 15 * 60 * 1000;
const fails = new Map();
function checkLoginRate(req) {
  const ip = req.headers['cf-connecting-ip'] || req.ip;
  const f = fails.get(ip);
  if (f && f.n >= 10 && Date.now() - f.at < WINDOW) throw new HttpError(429, 'Too many failed logins. Try again in 15 minutes.');
  return {
    fail() {
      const cur = fails.get(ip);
      fails.set(ip, { n: (cur && Date.now() - cur.at < WINDOW ? cur.n : 0) + 1, at: Date.now() });
      if (fails.size > 5000) fails.delete(fails.keys().next().value);
    },
    ok() { fails.delete(ip); },
  };
}

module.exports = {
  hashPassword, verifyPassword, startSession, endSession, loadUser,
  isAdmin, requireLogin, requireAdmin, adminOnly, visibleTrips, checkLoginRate,
};
