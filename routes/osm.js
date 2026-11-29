// Live "Real places" layer: what OpenStreetMap has in the visible part of the
// map, marked with whether Travel Pal already has it, plus one-click import of
// a real place into a city (same four tables as adding a place by hand).
// Overpass is a free shared service, so answers are cached for 15 minutes and
// the map must be zoomed in to a few kilometres across.
const router = require('express').Router();
const { query, transaction } = require('../db');
const { wrap, send, HttpError } = require('../lib/http');
const { ATTRACTION_SELECT } = require('../lib/sql');
const v = require('../lib/validate');
const osm = require('../lib/osm');

const MAX_SPAN = 0.08; // degrees: zoom 15 on a wide screen, a few km across
const LIMIT = 600;
const TTL = 15 * 60 * 1000;
const cache = new Map(); // bbox key -> { at, places }
const byRef = new Map(); // osm ref -> normalised place, for import

function remember(key, places, truncated) {
  cache.set(key, { at: Date.now(), places, truncated });
  for (const p of places) byRef.set(p.ref, p);
  if (cache.size > 200) cache.delete(cache.keys().next().value);
  if (byRef.size > 20000) byRef.delete(byRef.keys().next().value);
}

const pub = (c) => {
  const d = osm.details(c, '', '');
  return {
    ref: c.ref, name: c.name, kind: c.kind, category: c.category, lat: c.lat, lon: c.lon,
    street: d.street, hours: d.hours, website: d.website, cuisine: c.kind === 'restaurant' ? d.sub.cuisine : null,
    stars: c.kind === 'hotel' ? d.sub.stars : null,
  };
};

// GET /api/osm/places?s=&w=&n=&e=
router.get('/places', wrap(async (req, res) => {
  const b = {
    s: v.num(req.query.s, 'South', { min: -90, max: 90 }), n: v.num(req.query.n, 'North', { min: -90, max: 90 }),
    w: v.num(req.query.w, 'West', { min: -180, max: 180 }), e: v.num(req.query.e, 'East', { min: -180, max: 180 }),
  };
  if (b.n <= b.s || b.e <= b.w) throw new HttpError(400, 'The map area is not valid.');
  if (b.n - b.s > MAX_SPAN || b.e - b.w > MAX_SPAN) throw new HttpError(400, 'Zoom in closer to see real places from OpenStreetMap.', { code: 'ZOOM_IN' });
  // Round outwards to a ~1 km grid so small pans reuse the cached answer.
  const g = 0.01;
  const r = { s: Math.floor(b.s / g) * g, w: Math.floor(b.w / g) * g, n: Math.ceil(b.n / g) * g, e: Math.ceil(b.e / g) * g };
  const key = [r.s, r.w, r.n, r.e].map((x) => x.toFixed(2)).join(',');
  let hit = cache.get(key);
  if (!hit || Date.now() - hit.at > TTL) {
    let els;
    try {
      els = await osm.overpass(osm.bboxQuery(r, LIMIT), { tries: 1, timeout: 30000 });
    } catch (e) {
      throw new HttpError(503, 'OpenStreetMap could not be reached right now (it needs internet, and the free server may be busy). Try again in a minute.');
    }
    const seen = new Set();
    const places = els.map((el) => osm.normalise(el)).filter((c) => c && !seen.has(c.ref) && seen.add(c.ref));
    remember(key, places, els.length >= LIMIT);
    hit = cache.get(key);
  }
  const inView = hit.places.filter((c) => c.lat >= b.s && c.lat <= b.n && c.lon >= b.w && c.lon <= b.e);
  const refs = inView.map((c) => c.ref);
  const rows = refs.length
    ? await query(res.locals.sql, 'SELECT attraction_id, osm_ref FROM attraction WHERE osm_ref IN (?)', [refs])
    : [];
  const have = new Map(rows.map((x) => [x.osm_ref, x.attraction_id]));
  send(res, {
    places: inView.map((c) => ({ ...pub(c), attraction_id: have.get(c.ref) || null })),
    truncated: hit.truncated,
  });
}));

// POST /api/osm/import { destination_id, ref }  -> adds the real place to the city
router.post('/import', wrap(async (req, res) => {
  const b = req.body || {};
  const destId = v.int(b.destination_id, 'City');
  const ref = v.str(b.ref, 'OpenStreetMap id', { max: 30 });
  const c = byRef.get(ref);
  if (!c) throw new HttpError(409, 'That place is no longer loaded. Turn the Real places layer off and on, then try again.');
  const [d] = await query(res.locals.sql, 'SELECT destination_id, city, country, latitude, longitude FROM destination WHERE destination_id = ?', [destId]);
  if (!d) throw new HttpError(404, 'City not found.');
  if (osm.dist(c, { lat: Number(d.latitude), lon: Number(d.longitude) }) > 60000) throw new HttpError(400, `${c.name} is too far from ${d.city} to add to it.`);
  const [dup] = await query(res.locals.sql, 'SELECT attraction_id FROM attraction WHERE osm_ref = ?', [ref]);
  if (dup) throw new HttpError(409, `${c.name} is already in Travel Pal.`, { attraction_id: dup.attraction_id });

  // Neighbourhood: the area of the closest existing place in the city (within 1.5 km), else OSM's suburb tag.
  const near = await query(res.locals.sql, `SELECT a.address, a.latitude, a.longitude FROM attraction a
    JOIN destination_attraction da ON da.attraction_id = a.attraction_id
    WHERE da.destination_id = ? AND a.latitude IS NOT NULL`, [destId]);
  let best = null;
  for (const p of near) {
    const dd = osm.dist(c, { lat: Number(p.latitude), lon: Number(p.longitude) });
    if (dd < 1500 && (!best || dd < best.d)) best = { d: dd, area: p.address.split(',')[0].trim() };
  }
  const place = { ...c, area: best ? best.area : null };
  const id = await transaction(res.locals.sql, async (tx) => (await osm.insertPlace(null, place, d, null, (sql, params) => tx(sql, params).then((r) => [r]))).id);
  const [row] = await query(res.locals.sql, `${ATTRACTION_SELECT} WHERE a.attraction_id = ?`, [id]);
  send(res, row, 201);
}));

module.exports = router;
