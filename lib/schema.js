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

module.exports = { ensurePhotoSchema };
