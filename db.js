// MySQL connection pool + a small query helper that records every statement
// it runs, so the UI's "SQL console" can show exactly what each click did.
const mysql = require('mysql2/promise');

const pool = mysql.createPool({
  host: process.env.DB_HOST || 'localhost',
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'travel_pal',
  waitForConnections: true,
  connectionLimit: 10,
  dateStrings: true,      // return DATE/DATETIME as 'YYYY-MM-DD[ hh:mm:ss]' (no time-zone shifts)
  decimalNumbers: true,   // DECIMAL columns come back as JS numbers
});

/**
 * Run one parameterised statement. `log` is the per-request array from
 * res.locals.sql (may be omitted). Values are always passed separately
 * from the SQL text (? placeholders), never concatenated.
 */
async function run(conn, log, sql, params = []) {
  const t0 = Date.now();
  const [result] = await conn.query(sql, params);
  if (log) {
    log.push({
      sql: mysql.format(sql.replace(/\s+/g, ' ').trim(), params),
      ms: Date.now() - t0,
      rows: Array.isArray(result) ? result.length : result.affectedRows,
      kind: Array.isArray(result) ? 'rows returned' : 'rows affected',
    });
  }
  return result;
}

/** Run a statement on the pool. */
const query = (log, sql, params) => run(pool, log, sql, params);

/**
 * Run fn(tx) inside a transaction. tx(sql, params) runs on the same
 * connection; any thrown error rolls everything back.
 */
async function transaction(log, fn) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    if (log) log.push({ sql: 'START TRANSACTION', ms: 0, rows: 0, kind: '' });
    const result = await fn((sql, params) => run(conn, log, sql, params));
    await conn.commit();
    if (log) log.push({ sql: 'COMMIT', ms: 0, rows: 0, kind: '' });
    return result;
  } catch (err) {
    await conn.rollback();
    if (log) log.push({ sql: 'ROLLBACK', ms: 0, rows: 0, kind: '' });
    throw err;
  } finally {
    conn.release();
  }
}

module.exports = { pool, query, transaction };
