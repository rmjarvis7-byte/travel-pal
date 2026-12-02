// Additive schema pieces from section 6 of sql/a4_upgrade.sql (real-place
// details and photos). Applied at server start and by `npm run enrich`, so a
// database built from an older dump keeps working. Never drops or changes data.
async function ensurePhotoSchema(db, { log = () => {} } = {}) {
  const [cols] = await db.query(
    "SELECT COLUMN_NAME AS c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'attraction'");
  const have = new Set(cols.map((r) => r.c));
  if (!have.has('latitude')) return false; // A4 upgrade missing entirely; the server warns about that
  if (!have.has('osm_ref')) {
    log('Adding real-place columns to attraction (osm_ref, street_address, website, opening_hours)…');
    await db.query(`ALTER TABLE attraction
      ADD COLUMN osm_ref        VARCHAR(30)  NULL,
      ADD COLUMN street_address VARCHAR(150) NULL,
      ADD COLUMN website        VARCHAR(255) NULL,
      ADD COLUMN opening_hours  VARCHAR(255) NULL,
      ADD CONSTRAINT uq_attraction_osm_ref UNIQUE (osm_ref)`);
  }
  await db.query(`CREATE TABLE IF NOT EXISTS attraction_photo (
      photo_id      INT AUTO_INCREMENT PRIMARY KEY,
      attraction_id INT          NOT NULL,
      file_path     VARCHAR(255) NOT NULL,
      image_url     VARCHAR(2048) NULL,
      credit        VARCHAR(255) NOT NULL,
      license       VARCHAR(100) NOT NULL,
      source_page   VARCHAR(2048) NOT NULL,
      nearby        BOOLEAN      NOT NULL DEFAULT FALSE,
      sort_order    TINYINT      NOT NULL DEFAULT 0,
      CONSTRAINT fk_photo_attraction FOREIGN KEY (attraction_id)
          REFERENCES attraction (attraction_id) ON DELETE CASCADE,
      CONSTRAINT uq_photo_file UNIQUE (attraction_id, file_path),
      INDEX idx_photo_attraction (attraction_id, sort_order))`);
  // Photos fetched on demand (added after the first photo release).
  if (!have.has('photos_checked_at')) {
    log('Adding attraction.photos_checked_at…');
    await db.query('ALTER TABLE attraction ADD COLUMN photos_checked_at DATETIME NULL');
  }
  const [pcols] = await db.query(
    "SELECT COUNT(*) AS n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'attraction_photo' AND COLUMN_NAME = 'image_url'");
  if (!pcols[0].n) {
    log('Adding attraction_photo.image_url…');
    await db.query('ALTER TABLE attraction_photo ADD COLUMN image_url VARCHAR(2048) NULL AFTER file_path');
  }
  // Commons URLs with non-Latin file names can run past 500 characters.
  const [len] = await db.query(
    "SELECT CHARACTER_MAXIMUM_LENGTH AS n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'attraction_photo' AND COLUMN_NAME = 'image_url'");
  if (len[0].n < 2048) {
    log('Widening attraction_photo.image_url and source_page…');
    await db.query('ALTER TABLE attraction_photo MODIFY image_url VARCHAR(2048) NULL, MODIFY source_page VARCHAR(2048) NOT NULL');
  }
  return true;
}

// Logins, roles, private trips and sharing (added 2026-12-02). Also idempotent.
// The admin account is seeded with a scrypt hash, never the plain password.
const ADMIN_USERNAME = 'group1_3309';
const ADMIN_HASH = 'scrypt$30c2822dc21f5eab1d7a12ee1c7c0ef0$a66997603e138aa3430bb5baf6ac1758d7df57ab6a512ddff85819e0fc0c39ca8a170a9375df857a2444e9df7e071060f4066bb5af3dbb3139d482e71a217bd1';

async function ensureAuthSchema(db, { log = () => {} } = {}) {
  const cols = async (table) => new Set((await db.query(
    'SELECT COLUMN_NAME AS c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?', [table]))[0].map((r) => r.c));
  const user = await cols('app_user');
  if (!user.has('username')) {
    log('Adding logins to app_user (username, password_hash, role)…');
    await db.query(`ALTER TABLE app_user
      ADD COLUMN username      VARCHAR(30)  NULL,
      ADD COLUMN password_hash VARCHAR(200) NULL,
      ADD COLUMN role          ENUM('user', 'admin') NOT NULL DEFAULT 'user',
      ADD CONSTRAINT uq_app_user_username UNIQUE (username),
      ADD CONSTRAINT chk_app_user_username CHECK (username REGEXP '^[a-z0-9_.]{3,30}$')`);
  }
  const trip = await cols('trip');
  if (!trip.has('visibility')) {
    log('Adding trip.visibility (existing trips stay public)…');
    await db.query("ALTER TABLE trip ADD COLUMN visibility ENUM('public', 'private') NOT NULL DEFAULT 'public'");
  }
  await db.query(`CREATE TABLE IF NOT EXISTS trip_share (
      trip_id   INT NOT NULL,
      user_id   INT NOT NULL,
      shared_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (trip_id, user_id),
      CONSTRAINT fk_share_trip FOREIGN KEY (trip_id) REFERENCES trip (trip_id) ON DELETE CASCADE,
      CONSTRAINT fk_share_user FOREIGN KEY (user_id) REFERENCES app_user (user_id) ON DELETE CASCADE)`);
  await db.query(`CREATE TABLE IF NOT EXISTS user_session (
      token_hash CHAR(64) PRIMARY KEY,
      user_id    INT NOT NULL,
      expires_at DATETIME NOT NULL,
      CONSTRAINT fk_session_user FOREIGN KEY (user_id) REFERENCES app_user (user_id) ON DELETE CASCADE,
      INDEX idx_session_expiry (expires_at))`);
  const [[admin]] = await db.query('SELECT user_id FROM app_user WHERE username = ?', [ADMIN_USERNAME]);
  if (!admin) {
    log(`Creating the admin account ${ADMIN_USERNAME}…`);
    await db.query(`INSERT INTO app_user (name, email, username, password_hash, role)
      VALUES ('Group 1 Admin', 'group1_3309@travelpal.local', ?, ?, 'admin')`, [ADMIN_USERNAME, ADMIN_HASH]);
  }
  return true;
}

module.exports = { ensurePhotoSchema, ensureAuthSchema };
