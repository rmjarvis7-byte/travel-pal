// Travel Pal web server: Express + MySQL (travel_pal schema).
require('dotenv').config();
const path = require('path');
const express = require('express');
const { pool } = require('./db');
const { errorMiddleware } = require('./lib/http');
const { cachePhoto } = require('./lib/photos');
const { loadUser, adminOnly } = require('./lib/auth');

const app = express();
app.use(express.json({ limit: '100kb' }));

// Front end, plus Leaflet and the offline world outline from node_modules
// (so the demo does not depend on a CDN).
app.use(express.static(path.join(__dirname, 'public')));
app.use('/vendor/leaflet', express.static(path.join(__dirname, 'node_modules/leaflet/dist')));
app.use('/vendor/markercluster', express.static(path.join(__dirname, 'node_modules/leaflet.markercluster/dist')));
app.use('/vendor/maplibre', express.static(path.join(__dirname, 'node_modules/maplibre-gl/dist')));
app.use('/vendor/maplibre-leaflet', express.static(path.join(__dirname, 'node_modules/@maplibre/maplibre-gl-leaflet')));
app.use('/vendor/topojson', express.static(path.join(__dirname, 'node_modules/topojson-client/dist')));
app.get('/vendor/world/countries-50m.json', (req, res) =>
  res.sendFile(path.join(__dirname, 'node_modules/world-atlas/countries-50m.json')));
app.get('/vendor/world/land-10m.json', (req, res) =>
  res.sendFile(path.join(__dirname, 'node_modules/world-atlas/land-10m.json')));

app.get('/api/health', async (req, res) => {
  try {
    const [[r]] = await pool.query('SELECT VERSION() AS version, DATABASE() AS db');
    res.json({ ok: true, data: r });
  } catch (e) {
    res.status(503).json({ ok: false, error: 'Database not reachable: ' + e.message });
  }
});

// Place photos already downloaded (public/photos); fine if the folder is empty.
app.use('/photos', express.static(path.join(__dirname, 'public', 'photos'), { maxAge: '7d' }));
// A photo not downloaded yet: fetch it from Wikimedia Commons now, keep the copy, serve it.
app.get('/photos/:file', async (req, res) => {
  if (!/^\d+-\d+\.jpg$/.test(req.params.file)) return res.status(404).end();
  try {
    const [rows] = await pool.query('SELECT image_url FROM attraction_photo WHERE file_path = ?', [`/photos/${req.params.file}`]);
    if (!rows[0]?.image_url) return res.status(404).end();
    const file = await cachePhoto(req.params.file, rows[0].image_url);
    res.set('Cache-Control', 'public, max-age=604800').type('jpg').sendFile(file);
  } catch {
    res.status(502).end();
  }
});
app.use('/api', loadUser);
app.use('/api/auth', require('./routes/auth'));
// Places, cities, pins and OpenStreetMap imports are admin tools: anyone can
// look, only an admin can change them.
const ADMIN_PATHS = /^\/(attractions|destinations|osm)(\/|$)/;
app.use('/api', (req, res, next) => (req.method !== 'GET' && ADMIN_PATHS.test(req.path) ? adminOnly(req, res, next) : next()));
app.use('/api/destinations', require('./routes/destinations'));
app.use('/api/attractions', require('./routes/attractions'));
app.use('/api/trips', require('./routes/trips'));
app.use('/api/users', require('./routes/users'));
app.use('/api/insights', adminOnly, require('./routes/insights')); // admin only
app.use('/api/osm', require('./routes/osm'));

app.use('/api', (req, res) => res.status(404).json({ ok: false, error: 'No such API route.' }));
app.use(errorMiddleware);

const PORT = Number(process.env.PORT || 3000);
const { ensurePhotoSchema, ensureAuthSchema } = require('./lib/schema');
app.listen(PORT, async () => {
  console.log(`Travel Pal running at http://localhost:${PORT}`);
  try {
    const [[r]] = await pool.query('SELECT VERSION() AS v, DATABASE() AS db');
    console.log(`Connected to MySQL ${r.v}, database "${r.db}"`);
    const [cols] = await pool.query(
      "SELECT COUNT(*) AS n FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'attraction' AND column_name = 'latitude'");
    if (!cols[0].n) console.warn('WARNING: attraction.latitude is missing. Run sql/a4_upgrade.sql (see README).');
    else {
      await ensurePhotoSchema(pool, { log: console.log });
      await ensureAuthSchema(pool, { log: console.log });
    }
  } catch (e) {
    console.error('Could not connect to MySQL:', e.message);
    if (!require('fs').existsSync(path.join(__dirname, '.env'))) console.error('No .env file yet: run  npm run setup-db  first (it asks for your MySQL password and loads the database).');
    else console.error('Check that MySQL is running and that .env has the right DB_USER / DB_PASSWORD.');
  }
});
