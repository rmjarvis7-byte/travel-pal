// Shared helpers for routes: async error forwarding, HTTP errors, and
// turning MySQL errors into messages a traveller can understand.

class HttpError extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

/** Wrap an async route so thrown errors reach the error middleware. */
const wrap = (fn) => (req, res, next) => {
  res.locals.sql = [];
  Promise.resolve(fn(req, res, next)).catch(next);
};

/** Send JSON plus the SQL statements this request ran. */
// The SQL console is an admin tool: everyone else gets an empty list.
const sqlFor = (res) => (res.locals.isAdmin ? res.locals.sql || [] : []);

function send(res, data, status = 200) {
  res.status(status).json({ ok: true, data, sql: sqlFor(res) });
}

// MySQL error numbers we translate (see MySQL 8.0 error reference).
const MYSQL_MESSAGES = {
  1062: 'That already exists (duplicate value).',                     // ER_DUP_ENTRY
  1451: 'This row is still used elsewhere, so it cannot be removed.', // ER_ROW_IS_REFERENCED_2
  1452: 'A referenced row does not exist.',                           // ER_NO_REFERENCED_ROW_2
  3819: 'A value breaks a database rule.',                            // ER_CHECK_CONSTRAINT_VIOLATED
  1048: 'A required value is missing.',                               // ER_BAD_NULL_ERROR
  1406: 'A value is too long.',                                       // ER_DATA_TOO_LONG
};

// Friendlier wording for our named CHECK constraints.
const CHECK_MESSAGES = {
  chk_app_user_email: 'Email must look like name@example.com.',
  chk_trip_dates: 'The trip must end on or after its start date.',
  chk_td_dates: 'A stop must depart after it arrives.',
  chk_ta_times: 'A booking must end after it starts.',
  chk_ta_people: 'Party size must be at least 1.',
  chk_attraction_rating: 'Rating must be 1 to 5.',
  chk_hotel_price: 'Hotel price must be more than $0.',
  chk_activity_price: 'Activity price cannot be negative.',
  chk_activity_duration: 'Duration must be more than 0 hours.',
  chk_attraction_latitude: 'Latitude must be between -90 and 90.',
  chk_attraction_longitude: 'Longitude must be between -180 and 180.',
};

function errorMiddleware(err, req, res, _next) {
  let status = err.status || 500;
  let message = err.message || 'Something went wrong.';
  let code = err.code;

  if (err.errno && !err.status) {
    status = 400;
    if (err.errno === 1644) {
      // SIGNAL from one of our triggers: its MESSAGE_TEXT is already readable.
      message = err.sqlMessage;
      status = 409;
    } else if (err.errno === 3819) {
      const name = (err.sqlMessage.match(/'([^']+)'/) || [])[1];
      message = CHECK_MESSAGES[name] || MYSQL_MESSAGES[3819];
    } else if (err.errno === 1062 && /username/.test(err.sqlMessage)) {
      message = 'That username is taken. Try another one.';
      status = 409;
    } else if (err.errno === 1062 && /email/.test(err.sqlMessage)) {
      message = 'A traveller with that email already exists.';
      status = 409;
    } else if (err.errno === 1062 && /PRIMARY/.test(err.sqlMessage) && /trip_attraction/.test(err.sql || '')) {
      message = 'That place is already booked on this trip.';
      status = 409;
    } else if (MYSQL_MESSAGES[err.errno]) {
      message = MYSQL_MESSAGES[err.errno];
      if (err.errno === 1451 || err.errno === 1062) status = 409;
    } else if (err.errno === 1054 && /latitude|longitude/.test(err.sqlMessage)) {
      status = 503;
      message = 'The database is missing the Assignment 4 upgrade. Run npm run setup-db (see README).';
    } else if (err.errno === 1146) {
      status = 503;
      message = 'A table is missing: is DB_NAME in .env set to travel_pal, and has the database been loaded?';
    } else if (err.code === 'ECONNREFUSED' || err.code === 'ER_ACCESS_DENIED_ERROR' || err.code === 'ER_BAD_DB_ERROR') {
      status = 503;
      message = 'Cannot reach the database. Check MySQL is running and the values in .env.';
    } else {
      status = 500;
    }
  }
  if (status >= 500 && !(err instanceof HttpError)) console.error(err);
  res.status(status).json({
    ok: false,
    error: message,
    code,
    detail: res.locals.isAdmin ? err.sqlMessage : undefined,
    ...(err.extra || {}),
    sql: sqlFor(res),
  });
}

module.exports = { HttpError, wrap, send, errorMiddleware };
