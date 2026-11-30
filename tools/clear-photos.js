#!/usr/bin/env node
/*
 * npm run clear-photos
 *
 * Frees the disk space used by downloaded place photos. Every photo that has a
 * Commons link (image_url) is simply downloaded again the next time someone
 * views it. Photos saved by the older import without a link are removed from
 * attraction_photo too, and their places are marked "not checked" so the app
 * looks for photos again the first time each one is opened.
 */
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
const { ensurePhotoSchema } = require('../lib/schema');
const { PHOTO_DIR } = require('../lib/photos');

(async () => {
  const db = await mysql.createConnection({
    host: process.env.DB_HOST || 'localhost', port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME || 'travel_pal',
  });
  try {
    await ensurePhotoSchema(db, { log: console.log });
    const [old] = await db.query('SELECT DISTINCT attraction_id FROM attraction_photo WHERE image_url IS NULL');
    if (old.length) {
      await db.query('UPDATE attraction SET photos_checked_at = NULL WHERE attraction_id IN (?)', [old.map((r) => r.attraction_id)]);
      const [r] = await db.query('DELETE FROM attraction_photo WHERE image_url IS NULL');
      console.log(`Removed ${r.affectedRows} photos that had no Commons link (their places will look for photos again when opened).`);
    }
    let files = 0;
    let bytes = 0;
    if (fs.existsSync(PHOTO_DIR)) {
      for (const f of fs.readdirSync(PHOTO_DIR)) {
        if (!/^\d+-\d+\.jpg$/.test(f)) continue;
        const p = path.join(PHOTO_DIR, f);
        bytes += fs.statSync(p).size;
        fs.unlinkSync(p);
        files++;
      }
    }
    const [[{ n }]] = await db.query('SELECT COUNT(*) AS n FROM attraction_photo');
    console.log(`Deleted ${files} downloaded photos (${(bytes / 1048576).toFixed(1)} MB freed). ${n} photo links kept; each downloads again the first time it is viewed.`);
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  } finally { await db.end(); }
})();
