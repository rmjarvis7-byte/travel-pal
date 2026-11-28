// Server-side validation. The browser checks the same things, but the
// server never trusts the browser: every route validates again here.
const { HttpError } = require('./http');

const bad = (msg) => { throw new HttpError(400, msg); };

function str(v, label, { max = 100, required = true } = {}) {
  if (v === undefined || v === null || String(v).trim() === '') {
    if (required) bad(`${label} is required.`);
    return null;
  }
  const s = String(v).trim();
  if (s.length > max) bad(`${label} must be at most ${max} characters.`);
  return s;
}

function int(v, label, { min = 1, max = 2147483647, required = true } = {}) {
  if (v === undefined || v === null || v === '') {
    if (required) bad(`${label} is required.`);
    return null;
  }
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) bad(`${label} must be a whole number from ${min} to ${max}.`);
  return n;
}

function num(v, label, { min = -Infinity, max = Infinity, required = true, gt } = {}) {
  if (v === undefined || v === null || v === '') {
    if (required) bad(`${label} is required.`);
    return null;
  }
  const n = Number(v);
  if (!Number.isFinite(n)) bad(`${label} must be a number.`);
  if (gt !== undefined && !(n > gt)) bad(`${label} must be more than ${gt}.`);
  if (n < min || n > max) bad(`${label} must be between ${min} and ${max}.`);
  return n;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DATETIME_RE = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2})?$/;

function date(v, label) {
  if (!v || !DATE_RE.test(v) || isNaN(Date.parse(v))) bad(`${label} must be a date (YYYY-MM-DD).`);
  return v;
}

function datetime(v, label) {
  if (!v || !DATETIME_RE.test(v) || isNaN(Date.parse(v.replace(' ', 'T')))) bad(`${label} must be a date and time.`);
  let s = v.replace('T', ' ');
  if (s.length === 16) s += ':00';
  return s;
}

function rating(v, { required = true } = {}) {
  if (v === undefined || v === null || v === '') {
    if (required) bad('Rating is required.');
    return null;
  }
  const s = String(v);
  if (!['1', '2', '3', '4', '5'].includes(s)) bad('Rating must be 1 to 5.');
  return s;
}

function email(v) {
  const s = str(v, 'Email');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) bad('Email must look like name@example.com.');
  return s.toLowerCase();
}

function oneOf(v, label, options, { required = true } = {}) {
  if ((v === undefined || v === '' || v === null) && !required) return null;
  if (!options.includes(v)) bad(`${label} must be one of: ${options.join(', ')}.`);
  return v;
}

module.exports = { str, int, num, date, datetime, rating, email, oneOf, bad };
