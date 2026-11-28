// One-command database setup, so nobody has to fight PowerShell redirection.
//   npm run setup-db                      -> loads DUMP/travel_pal_a4_dump.sql
//   npm run setup-db -- path/to/file.sql  -> runs any .sql script
// Uses the DB_HOST / DB_USER / DB_PASSWORD from .env. The dump starts with
// DROP DATABASE travel_pal, so this REPLACES your local travel_pal database.
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');

const file = process.argv[2] || path.join(__dirname, '..', 'DUMP', 'travel_pal_a4_dump.sql');

// Split a script into statements, honouring DELIMITER lines (used for triggers)
// and skipping delimiters inside quotes and comments.
function split(sql) {
  const out = [];
  let delim = ';';
  let buf = '';
  for (const line of sql.split(/\r?\n/)) {
    const m = line.match(/^\s*DELIMITER\s+(\S+)\s*$/i);
    if (m) { delim = m[1]; continue; }
    buf += line + '\n';
    const bare = line.replace(/\s--\s.*$/, '').trimEnd(); // ignore a trailing -- comment
    if (bare.endsWith(delim) && balanced(buf)) {
      const stmt = buf.slice(0, buf.lastIndexOf(delim)).trim();
      const code = stmt.split('\n').filter((l) => !/^\s*(--|#)/.test(l)).join('\n').trim();
      if (code) out.push(stmt);
      buf = '';
    }
  }
  if (buf.trim()) out.push(buf.trim());
  return out;
}
function balanced(s) {
  // true when we are not inside a '...' string (handles '' and \' escapes)
  let inS = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (inS) {
      if (c === '\\') i++;
      else if (c === "'") { if (s[i + 1] === "'") i++; else inS = false; }
    } else if (c === "'") inS = true;
    else if (c === '-' && s[i + 1] === '-' ) { const nl = s.indexOf('\n', i); i = nl < 0 ? s.length : nl; }
    else if (c === '#') { const nl = s.indexOf('\n', i); i = nl < 0 ? s.length : nl; }
  }
  return !inS;
}

(async () => {
  if (!fs.existsSync(file)) { console.error('Not found:', file); process.exit(1); }
  const conn = await mysql.createConnection({
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
  });
  const stmts = split(fs.readFileSync(file, 'utf8'));
  console.log(`Running ${stmts.length} statements from ${path.basename(file)}…`);
  let n = 0;
  for (const s of stmts) {
    try {
      const [res] = await conn.query(s);
      if (/^\s*SELECT/i.test(s) && Array.isArray(res) && res.length && !/^\s*SELECT\s+@/i.test(s)) console.table(res.slice(0, 10));
    } catch (e) {
      console.error(`\nStatement ${n + 1} failed: ${e.message}\n${s.slice(0, 300)}…`);
      process.exit(1);
    }
    if (++n % 50 === 0) process.stdout.write('.');
  }
  const [[c]] = await conn.query('SELECT (SELECT COUNT(*) FROM travel_pal.attraction) AS attractions, (SELECT COUNT(*) FROM travel_pal.trip) AS trips');
  console.log(`\nDone. travel_pal has ${c.attractions} attractions and ${c.trips} trips.`);
  await conn.end();
})().catch((e) => {
  console.error('Could not connect to MySQL:', e.message);
  console.error('Check that MySQL is running and that .env has your DB_USER and DB_PASSWORD.');
  process.exit(1);
});
