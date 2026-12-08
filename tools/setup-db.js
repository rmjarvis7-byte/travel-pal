// One-command database setup, so nobody has to fight PowerShell redirection.
//   npm run setup-db                      -> loads DUMP/travel_pal_a4_dump.sql
//   npm run setup-db -- path/to/file.sql  -> runs any .sql script
// Uses the DB_HOST / DB_USER / DB_PASSWORD from .env. The dump starts with
// DROP DATABASE travel_pal, so this REPLACES your local travel_pal database.
// No .env yet (or the password in it is wrong)? It asks for the MySQL user and
// password and writes .env itself, so nobody has to edit it by hand.
const fs = require('fs');
const path = require('path');
const readline = require('readline');
const ENV_FILE = path.join(__dirname, '..', '.env');
require('dotenv').config({ path: ENV_FILE });
const mysql = require('mysql2/promise');

function ask(question, hidden = false) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (hidden) {
      // print the question, then echo nothing while the password is typed
      rl._writeToOutput = (str) => { if (str.includes(question)) process.stdout.write(str); };
    }
    rl.question(question, (answer) => {
      rl.close();
      if (hidden) process.stdout.write('\n');
      resolve(answer.trim());
    });
  });
}

// Write DB_USER / DB_PASSWORD into .env (created from .env.example when missing).
function saveEnv(user, password) {
  const example = path.join(__dirname, '..', '.env.example');
  let text = fs.existsSync(ENV_FILE) ? fs.readFileSync(ENV_FILE, 'utf8')
    : fs.existsSync(example) ? fs.readFileSync(example, 'utf8')
    : 'DB_HOST=localhost\nDB_PORT=3306\nDB_USER=root\nDB_PASSWORD=\nDB_NAME=travel_pal\nPORT=3000\n';
  const set = (key, value) => {
    const line = `${key}=${value}`;
    text = new RegExp(`^${key}=.*$`, 'm').test(text) ? text.replace(new RegExp(`^${key}=.*$`, 'm'), () => line) : `${text.trimEnd()}\n${line}\n`;
  };
  set('DB_USER', user);
  // quote passwords with #, spaces or quotes so dotenv reads them back exactly
  set('DB_PASSWORD', /[\s#'"`\\]/.test(password) ? (password.includes("'") ? `"${password}"` : `'${password}'`) : password);
  fs.writeFileSync(ENV_FILE, text);
  process.env.DB_USER = user;
  process.env.DB_PASSWORD = password;
}

// Connect with .env; if that is missing or refused, ask (up to 3 times) and save the answer.
async function connect() {
  const opts = () => ({
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
  });
  const interactive = process.stdin.isTTY;
  let needAsk = !fs.existsSync(ENV_FILE) || process.env.DB_PASSWORD === 'your_mysql_password';
  if (needAsk && !interactive) {
    throw new Error('No .env file. Copy .env.example to .env and put your MySQL password in it.');
  }
  if (needAsk) console.log('Travel Pal needs your MySQL login (the one you chose when installing MySQL).');
  for (let attempt = 1; ; attempt++) {
    if (needAsk) {
      const user = (await ask(`MySQL user [${process.env.DB_USER && process.env.DB_USER !== '' ? process.env.DB_USER : 'root'}]: `)) || process.env.DB_USER || 'root';
      const password = await ask('MySQL password (hidden): ', true);
      saveEnv(user, password);
    }
    try {
      const conn = await mysql.createConnection(opts());
      if (needAsk) console.log('Connected. Saved your login in .env (it stays on this computer).');
      return conn;
    } catch (e) {
      if (e.code === 'ER_ACCESS_DENIED_ERROR' && interactive && attempt < 4) {
        console.log(`MySQL refused that user or password (${e.message}). Try again.`);
        needAsk = true;
        continue;
      }
      throw e;
    }
  }
}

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
  const conn = await connect();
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
  console.log('Next: npm start   then open http://localhost:3000');
  await conn.end();
})().catch((e) => {
  console.error('Could not connect to MySQL:', e.message);
  if (e.code === 'ECONNREFUSED') console.error('MySQL is not running. Start it (Windows: Services > MySQL80 > Start) and run this again.');
  else console.error('Check that MySQL is running and that .env has your DB_USER and DB_PASSWORD.');
  process.exit(1);
});
