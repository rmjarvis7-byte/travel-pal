// Wikimedia Commons photos, fetched only when they are needed.
//   - `npm run enrich` stores each photo's Commons thumbnail URL, credit and
//     licence in attraction_photo (no download).
//   - The first time a browser asks for /photos/<id>-<n>.jpg, the server
//     downloads it from Commons into public/photos and serves the local copy
//     from then on (cachePhoto).
//   - The first time a place's popup opens, the server asks Commons for photos
//     taken within 40 m of it (lookupNearby) and remembers that it asked.
const fs = require('fs');
const path = require('path');
const { http, clip } = require('./osm');

const COMMONS = process.env.COMMONS_API || 'https://commons.wikimedia.org/w/api.php';
const PHOTO_DIR = path.join(__dirname, '..', 'public', 'photos');
// Only ever download from Wikimedia's image servers (plus a test stand-in when COMMONS_API is overridden).
const ALLOWED = [/^https:\/\/(upload|thumb)\.wikimedia\.org\//];
if (process.env.COMMONS_API) ALLOWED.push(new RegExp(`^${new URL(process.env.COMMONS_API).origin.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/`));

const strip = (html) => (html || '').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();

function commonsFileFromTag(t) {
  const w = t.wikimedia_commons || '';
  if (/^File:/i.test(w)) return w.replace(/^File:/i, '');
  const img = t.image || '';
  const m = img.match(/commons\.wikimedia\.org\/wiki\/File:(.+)$/i) || img.match(/^File:(.+)$/i);
  return m ? decodeURIComponent(m[1]) : null;
}

/** Thumbnail URL, page, credit and licence for Commons files (batched 40 at a time). */
async function commonsInfo(files, opts = {}) {
  const out = new Map();
  for (let i = 0; i < files.length; i += 40) {
    const chunk = files.slice(i, i + 40);
    const q = new URLSearchParams({ action: 'query', titles: chunk.map((f) => `File:${f}`).join('|'), prop: 'imageinfo', iiprop: 'url|extmetadata|mime', iiurlwidth: '640', format: 'json' });
    const data = await http(`${COMMONS}?${q}`, opts);
    const norm = new Map((data.query?.normalized || []).map((n) => [n.to, n.from]));
    for (const p of Object.values(data.query?.pages || {})) {
      const ii = p.imageinfo?.[0];
      if (!ii || !/jpeg|png/.test(ii.mime || 'image/jpeg')) continue;
      const m = ii.extmetadata || {};
      const key = (norm.get(p.title) || p.title).replace(/^File:/, '');
      out.set(key, {
        url: ii.thumburl || ii.url,
        page: ii.descriptionurl,
        credit: clip(strip(m.Artist?.value) || 'Unknown author', 200),
        license: clip(strip(m.LicenseShortName?.value) || 'see source', 100),
      });
    }
  }
  return out;
}

/** Commons photos taken within 40 m of a point (file names). */
async function commonsNear(lat, lon, opts = {}) {
  const q = new URLSearchParams({ action: 'query', list: 'geosearch', gscoord: `${lat}|${lon}`, gsradius: '40', gsnamespace: '6', gslimit: '3', format: 'json' });
  const data = await http(`${COMMONS}?${q}`, opts);
  return (data.query?.geosearch || []).map((g) => g.title.replace(/^File:/, '')).filter((f) => /\.(jpe?g|png)$/i.test(f));
}

/** Record a photo link (no download). run(sql, params) runs one statement. */
async function savePhotoLink(run, attractionId, n, meta, nearby) {
  await run(`INSERT INTO attraction_photo (attraction_id, file_path, image_url, credit, license, source_page, nearby, sort_order)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON DUPLICATE KEY UPDATE image_url = VALUES(image_url), credit = VALUES(credit), license = VALUES(license),
      source_page = VALUES(source_page), nearby = VALUES(nearby)`,
  [attractionId, `/photos/${attractionId}-${n}.jpg`, meta.url, meta.credit, meta.license, meta.page, nearby, n]);
}

/**
 * Ask Commons once for photos taken near a place that has none, and record
 * them. Returns how many were found. Throws if Commons cannot be reached (so
 * the caller does not mark the place as checked).
 */
async function lookupNearby(run, place, { max = 3 } = {}) {
  const opts = { tries: 1, timeout: 8000 };
  const files = await commonsNear(place.latitude, place.longitude, opts);
  const info = files.length ? await commonsInfo(files, opts) : new Map();
  let n = 0;
  for (const f of files) {
    const meta = info.get(f.replace(/_/g, ' ')) || info.get(f);
    if (!meta || n >= max || meta.url.length > 2048 || meta.page.length > 2048) continue;
    await savePhotoLink(run, place.attraction_id, n, meta, true);
    n++;
  }
  return n;
}

const inflight = new Map();
/** Local copy of a photo, downloading it from its image_url the first time. Resolves to the file path. */
function cachePhoto(file, url) {
  const dest = path.join(PHOTO_DIR, file);
  if (fs.existsSync(dest)) return Promise.resolve(dest);
  if (!ALLOWED.some((re) => re.test(url))) return Promise.reject(new Error('Not a Wikimedia Commons image.'));
  if (!inflight.has(file)) {
    inflight.set(file, (async () => {
      const buf = await http(url, { type: 'buffer', tries: 2, timeout: 20000 });
      if (buf.length > 5 * 1024 * 1024) throw new Error('Image too large.');
      fs.mkdirSync(PHOTO_DIR, { recursive: true });
      const tmp = `${dest}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, buf);
      fs.renameSync(tmp, dest);
      return dest;
    })().finally(() => inflight.delete(file)));
  }
  return inflight.get(file);
}

module.exports = { commonsFileFromTag, commonsInfo, commonsNear, savePhotoLink, lookupNearby, cachePhoto, PHOTO_DIR };
