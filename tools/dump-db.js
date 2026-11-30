#!/usr/bin/env node
/*
 * npm run dump
 * Writes DUMP/travel_pal_a4_dump.sql from your local travel_pal database (for
 * example after `npm run enrich`), so the submission zip carries the same data.
 * Uses mysqldump with the settings in .env. On Windows it also looks in the
 * usual MySQL 8.0 install folder if mysqldump is not on PATH.
 */
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const candidates = ['mysqldump'];
if (process.platform === 'win32') {
  for (const base of [process.env.ProgramFiles, process.env['ProgramFiles(x86)']].filter(Boolean)) {
    candidates.push(path.join(base, 'MySQL', 'MySQL Server 8.0', 'bin', 'mysqldump.exe'));
  }
}
const out = path.join(__dirname, '..', 'DUMP', 'travel_pal_a4_dump.sql');
const tmp = `${out}.tmp`; // the real dump is only replaced once mysqldump succeeds
const args = [
  `--host=${process.env.DB_HOST || 'localhost'}`, `--port=${process.env.DB_PORT || 3306}`, `--user=${process.env.DB_USER || 'root'}`,
  '--databases', process.env.DB_NAME || 'travel_pal',
  '--add-drop-database', '--routines', '--triggers', '--no-tablespaces', '--set-gtid-purged=OFF', '--default-character-set=utf8mb4',
  `--result-file=${tmp}`,
];

function attempt(i) {
  if (i >= candidates.length) {
    console.error('Could not find mysqldump. Add MySQL\'s bin folder to PATH, or export from MySQL Workbench (Server > Data Export).');
    process.exitCode = 1;
    return;
  }
  const child = spawn(candidates[i], args, { env: { ...process.env, MYSQL_PWD: process.env.DB_PASSWORD || '' }, stdio: ['ignore', 'inherit', 'inherit'] });
  child.on('error', () => attempt(i + 1));
  child.on('exit', (code) => {
    if (code !== 0) { fs.rmSync(tmp, { force: true }); console.error('mysqldump failed; the existing dump was left unchanged.'); process.exitCode = code; return; }
    fs.renameSync(tmp, out);
    console.log(`Wrote ${path.relative(process.cwd(), out)} (${(fs.statSync(out).size / 1e6).toFixed(1)} MB).`);
  });
}
attempt(0);
