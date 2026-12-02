// End-to-end API test: exercises every feature, including the error paths,
// against a running server (npm start), then cleans up after itself.
//   npm test            (server on http://localhost:3000)
//   BASE=http://localhost:4000 npm test
// Most checks run as a temporary admin that the test creates in MySQL (using
// the .env settings) and deletes at the end, so no password is stored here.
require('dotenv').config();
const crypto = require('crypto');
const mysql = require('mysql2/promise');
const { hashPassword } = require('../lib/auth');

const BASE = process.env.BASE || 'http://localhost:3000';
let passed = 0;
let failed = 0;
const jar = {}; // who -> session cookie
let as = 'admin';

async function call(method, path, body, who = as) {
  const headers = body ? { 'Content-Type': 'application/json' } : {};
  if (jar[who]) headers.Cookie = jar[who];
  const res = await fetch(BASE + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const set = res.headers.get('set-cookie');
  if (set && who !== 'guest') jar[who] = set.split(';')[0];
  const json = await res.json();
  return { status: res.status, ...json };
}
function check(name, cond, extra = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed++; console.log(`  ✗ ${name} ${extra}`); }
}
const expectError = async (name, p, status, re) => {
  const r = await p;
  check(name, !r.ok && r.status === status && (!re || re.test(r.error)), `-> ${r.status} ${r.error}`);
  return r;
};

let db;
let adminId;
(async () => {
  const stamp = Date.now();
  console.log('Travel Pal API smoke test against', BASE);

  console.log('\nLogins and permissions');
  const health = await call('GET', '/api/health');
  check('server is up', health.ok);
  db = await mysql.createConnection({
    host: process.env.DB_HOST || 'localhost', port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME || 'travel_pal',
  });
  const lon = (await call('GET', '/api/destinations?q=London')).data.find((d) => d.country === 'Canada');
  const adminName = `smoke_admin_${stamp}`.slice(0, 30);
  const adminPw = crypto.randomBytes(12).toString('hex');
  const [ins] = await db.query("INSERT INTO app_user (name, email, username, password_hash, role) VALUES ('Smoke Admin', ?, ?, ?, 'admin')",
    [`${adminName}@example.com`, adminName, hashPassword(adminPw)]);
  adminId = ins.insertId;
  check('guest is not logged in', (await call('GET', '/api/auth/me', null, 'guest')).data === null);
  await expectError('wrong password refused', call('POST', '/api/auth/login', { email: `${adminName}@example.com`, password: 'nope' }, 'guest'), 401);
  const login = await call('POST', '/api/auth/login', { email: `${adminName}@example.com`, password: adminPw }, 'admin');
  check('admin logs in', login.ok && login.data.role === 'admin' && !!jar.admin);
  const uEmail = `u.${stamp}@example.com`;
  const signup = await call('POST', '/api/auth/signup', { name: 'Smoke User', email: uEmail, password: 'password123' }, 'user');
  check('a new user can sign up with an email and is logged in', signup.ok && signup.data.role === 'user' && !!jar.user);
  check('they can log in again with that email', (await call('POST', '/api/auth/login', { email: uEmail.toUpperCase(), password: 'password123' }, 'user2')).ok);
  await expectError('duplicate email refused', call('POST', '/api/auth/signup', { name: 'X', email: uEmail, password: 'password123' }, 'guest'), 409, /already exists/);
  await expectError('short password refused', call('POST', '/api/auth/signup', { name: 'X', email: `w.${stamp}@example.com`, password: 'short' }, 'guest'), 400);
  const userSql = await call('GET', '/api/destinations?q=Paris', null, 'user');
  check('non-admins get no SQL', userSql.ok && userSql.sql.length === 0);
  await expectError('a guest cannot plan a trip', call('POST', '/api/trips', { trip_name: 'X' }, 'guest'), 401);
  await expectError('a user cannot move a pin', call('PATCH', '/api/attractions/1/location', { latitude: 1, longitude: 1 }, 'user'), 403);
  await expectError('a user cannot add a city', call('POST', '/api/destinations', { city: 'Nope', country: 'Nowhere', latitude: 1, longitude: 1 }, 'user'), 403);
  await expectError('a guest cannot list travellers', call('GET', '/api/users', null, 'guest'), 401);
  const browse = await call('GET', '/api/users?q=example', null, 'user');
  check('a user cannot browse travellers (partial search returns nobody)', browse.ok && browse.data.length === 0);
  const found = await call('GET', `/api/users?q=${encodeURIComponent(`${adminName}@example.com`)}`, null, 'user');
  check('a user can look someone up by their exact email', found.ok && found.data.length === 1 && found.data[0].trips === undefined);
  await expectError('a user cannot open another traveller', call('GET', `/api/users/${ins.insertId}`, null, 'user'), 403);
  const tlist = await call('GET', '/api/trips?when=all', null, 'guest');
  check('trip lists show no emails to guests', tlist.ok && tlist.data.every((t) => t.email === undefined));
  check('trip details show no owner email to others', (await call('GET', '/api/trips/3001', null, 'guest')).data.email === undefined);
  const ptrip = await call('POST', '/api/trips', { trip_name: 'Private smoke', start_date: '2027-05-01', end_date: '2027-05-03', visibility: 'private',
    stops: [{ destination_id: lon.destination_id, arrival_date: '2027-05-01 15:00', departure_date: '2027-05-03 11:00' }] }, 'user');
  check('a user plans their own private trip', ptrip.ok && ptrip.data.visibility === 'private' && ptrip.data.can_edit);
  const pid = ptrip.data?.trip_id;
  await expectError('a guest cannot see a private trip', call('GET', `/api/trips/${pid}`, null, 'guest'), 404);
  const shared = await call('POST', `/api/trips/${pid}/shares`, { email: `${adminName}@example.com` }, 'user');
  check('the owner shares it by email', shared.ok && shared.data.shares.some((u) => u.email === `${adminName}@example.com`));
  await expectError('a guest cannot change a public trip', call('DELETE', '/api/trips/3001', null, 'guest'), 401);
  const pub = await call('PUT', `/api/trips/${pid}/visibility`, { visibility: 'public' }, 'user');
  check('the owner makes it public', pub.ok && pub.data.visibility === 'public');
  const asGuest = await call('GET', `/api/trips/${pid}`, null, 'guest');
  check('a public trip is visible to guests, read only', asGuest.ok && !asGuest.data.can_edit);
  await expectError('a guest cannot copy a trip', call('POST', `/api/trips/${pid}/copy`, { trip_name: 'X', start_date: '2027-06-01' }, 'guest'), 401);
  const src = (await call('GET', '/api/trips/3002', null, 'user')).data;
  const copy = await call('POST', '/api/trips/3002/copy', { trip_name: 'My copy', start_date: '2027-08-02' }, 'user');
  check('a user copies someone else\'s public trip onto new dates', copy.ok && copy.data.can_edit && copy.data.visibility === 'private'
    && copy.data.start_date === '2027-08-02' && copy.data.stops.length === src.stops.length && copy.data.bookings.length === src.bookings.length);
  check('the original is untouched', (await call('GET', '/api/trips/3002', null, 'user')).data.start_date === src.start_date);
  check('the copy can be deleted by its new owner', (await call('DELETE', `/api/trips/${copy.data?.trip_id}`, null, 'user')).ok);
  check('the owner deletes their trip', (await call('DELETE', `/api/trips/${pid}`, null, 'user')).ok);
  check('a user can delete their own account', (await call('DELETE', `/api/users/${signup.data.user_id}`, null, 'user')).ok);

  console.log('\nCities and search');
  check('London, Ontario exists with places', lon && lon.attractions >= 40);
  const toronto = (await call('GET', '/api/destinations?q=Toronto')).data[0];
  const search = await call('GET', `/api/attractions?destination_id=${lon.destination_id}&type=activity&max_price=20&min_rating=4`);
  check('search filters type, price and rating', search.ok && search.data.length > 0 &&
    search.data.every((a) => a.type === 'activity' && a.activity_price <= 20 && Number(a.rating) >= 4));
  check('every response carries its SQL', Array.isArray(search.sql) && /FROM attraction/.test(search.sql[0].sql));

  console.log('\nTravellers');
  const email = `test.${stamp}@example.com`;
  const user = await call('POST', '/api/users', { name: 'Smoke Test', email });
  check('add traveller', user.ok && user.data.user_id > 0);
  await expectError('duplicate email rejected (UNIQUE)', call('POST', '/api/users', { name: 'Again', email }), 409, /already exists/);
  await expectError('bad email rejected', call('POST', '/api/users', { name: 'X', email: 'nope' }), 400);
  await expectError('empty name rejected', call('POST', '/api/users', { name: ' ', email: `x${stamp}@e.com` }), 400, /Name is required/);

  console.log('\nPlaces (attraction + subtype + destination link)');
  const base = { destination_id: lon.destination_id, name: `Test Inn ${stamp}`, rating: '4', latitude: 42.99, longitude: -81.25 };
  const hotel = await call('POST', '/api/attractions', { ...base, type: 'hotel', room_type: 'King', price: 150 });
  check('add hotel', hotel.ok && hotel.data.type === 'hotel' && hotel.data.hotel_price === 150);
  await expectError('hotel price 0 rejected', call('POST', '/api/attractions', { ...base, type: 'hotel', room_type: 'K', price: 0 }), 400);
  await expectError('rating 6 rejected', call('POST', '/api/attractions', { ...base, type: 'activity', rating: '6', price: 1, duration: 1 }), 400);
  const act = await call('POST', '/api/attractions', { ...base, name: `Free Walk ${stamp}`, type: 'activity', price: 0, duration: 1.5 });
  check('add free activity (price 0 allowed)', act.ok && act.data.activity_price === 0);
  const rest = await call('POST', '/api/attractions', { ...base, name: `Cafe ${stamp}`, type: 'restaurant', cuisine: 'Thai', restaurant_type: 'Cafe' });
  check('add restaurant', rest.ok && rest.data.cuisine === 'Thai');
  const edited = await call('PUT', `/api/attractions/${hotel.data.attraction_id}`, { name: `Test Inn ${stamp}`, rating: '5', room_type: 'Suite', price: 199.5 });
  check('edit hotel (UPDATE attraction + hotel)', edited.ok && edited.data.rating === '5' && edited.data.hotel_price === 199.5);
  const moved = await call('PATCH', `/api/attractions/${hotel.data.attraction_id}/location`, { latitude: 42.985, longitude: -81.246 });
  check('move pin', moved.ok);
  await expectError('latitude 95 rejected', call('PATCH', `/api/attractions/${hotel.data.attraction_id}/location`, { latitude: 95, longitude: 0 }), 400);

  console.log('\nTrips, stops and bookings');
  await expectError('trip with no stops rejected', call('POST', '/api/trips', { user_id: user.data.user_id, trip_name: 'X', start_date: '2027-03-01', end_date: '2027-03-05', stops: [] }), 400);
  await expectError('end before start rejected', call('POST', '/api/trips', { user_id: user.data.user_id, trip_name: 'X', start_date: '2027-03-05', end_date: '2027-03-01',
    stops: [{ destination_id: lon.destination_id, arrival_date: '2027-03-05 10:00', departure_date: '2027-03-06 10:00' }] }), 400);
  const trip = await call('POST', '/api/trips', {
    user_id: user.data.user_id, trip_name: `Smoke trip ${stamp}`, start_date: '2027-03-01', end_date: '2027-03-06',
    stops: [{ destination_id: lon.destination_id, arrival_date: '2027-03-01T15:00', departure_date: '2027-03-04T11:00' },
            { destination_id: toronto.destination_id, arrival_date: '2027-03-04T14:00', departure_date: '2027-03-06T11:00' }],
  });
  check('create trip with 2 stops (transaction)', trip.ok && trip.data.stops.length === 2);
  const tid = trip.data.trip_id;
  const b1 = await call('POST', `/api/trips/${tid}/bookings`, { attraction_id: hotel.data.attraction_id, start: '2027-03-01 15:00', end: '2027-03-04 11:00', no_people: 2 });
  check('book hotel for the stay', b1.ok && b1.data.bookings.length === 1);
  const b2 = await call('POST', `/api/trips/${tid}/bookings`, { attraction_id: act.data.attraction_id, start: '2027-03-02 10:00', end: '2027-03-02 11:30', no_people: 2 });
  check('book activity', b2.ok);
  await expectError('booking outside the stay rejected (trigger)', call('POST', `/api/trips/${tid}/bookings`,
    { attraction_id: rest.data.attraction_id, start: '2027-03-05 19:00', end: '2027-03-05 21:00', no_people: 2 }), 409, /during that stay/);
  await expectError('double booking rejected (PK)', call('POST', `/api/trips/${tid}/bookings`,
    { attraction_id: act.data.attraction_id, start: '2027-03-02 12:00', end: '2027-03-02 13:00', no_people: 2 }), 409, /already booked/);
  const bookable = await call('GET', `/api/trips/${tid}/bookable?destination_id=${lon.destination_id}`);
  check('bookable list excludes booked places', bookable.ok && !bookable.data.some((a) => a.attraction_id === act.data.attraction_id));
  const cost = await call('GET', `/api/trips/${tid}/cost`);
  const total = cost.data.find((r) => r.city === null && r.type === null);
  check('cost estimate with ROLLUP total (3 nights x 199.50)', total && Math.abs(total.cost - 598.5) < 0.01, JSON.stringify(total));
  const upd = await call('PUT', `/api/trips/${tid}/bookings/${act.data.attraction_id}`, { start: '2027-03-03 10:00', end: '2027-03-03 12:00', no_people: 4 });
  check('edit booking', upd.ok && upd.data.bookings.find((b) => b.attraction_id === act.data.attraction_id).no_people === 4);

  console.log('\nReschedule');
  await expectError('shrinking dates past a stop rejected (new trigger)', call('PUT', `/api/trips/${tid}`,
    { trip_name: 'Smoke', start_date: '2027-03-02', end_date: '2027-03-06', shift: false }), 409, /outside the trip/);
  const shifted = await call('PUT', `/api/trips/${tid}`, { trip_name: `Smoke trip ${stamp}`, start_date: '2027-04-01', end_date: '2027-04-06', shift: true });
  check('shift whole trip 31 days (stops + bookings move)', shifted.ok && shifted.data.shifted_days === 31 &&
    shifted.data.stops[0].arrival_date.startsWith('2027-04-01') && shifted.data.bookings[0].start.startsWith('2027-04-01'));
  const back = await call('PUT', `/api/trips/${tid}`, { trip_name: `Smoke trip ${stamp}`, start_date: '2027-02-25', end_date: '2027-03-02', shift: true });
  check('shift earlier across months', back.ok && back.data.stops[0].arrival_date.startsWith('2027-02-25'));

  console.log('\nRemoving things');
  await expectError('delete booked place blocked (RESTRICT)', call('DELETE', `/api/attractions/${hotel.data.attraction_id}`), 409, /booked on 1 trip/);
  const forced = await call('DELETE', `/api/attractions/${hotel.data.attraction_id}?force=1`);
  check('force delete cancels its booking', forced.ok && forced.data.cancelled === 1);
  const rmStop = await call('DELETE', `/api/trips/${tid}/stops/${lon.destination_id}`);
  check('remove stop cancels its bookings', rmStop.ok && rmStop.data.bookings_cancelled === 1 && rmStop.data.stops.length === 1);
  const delTrip = await call('DELETE', `/api/trips/${tid}`);
  check('cancel trip cascades', delTrip.ok && delTrip.data.rows_left_after_cascade === 0);
  for (const a of [act, rest]) await call('DELETE', `/api/attractions/${a.data.attraction_id}?force=1`);
  const delUser = await call('DELETE', `/api/users/${user.data.user_id}`);
  check('remove traveller', delUser.ok);
  await expectError('unknown trip is a 404', call('GET', '/api/trips/99999999'), 404);
  await expectError('non-numeric id is a 400', call('GET', '/api/trips/abc'), 400);

  console.log('\nCities and seasonal hotel pricing');
  const land = `Testland ${stamp}`;
  const city = await call('POST', '/api/destinations', { city: 'Smokeville', country: land, latitude: 10, longitude: 10 });
  check('add city', city.ok);
  await expectError('duplicate city rejected (UNIQUE city, country)', call('POST', '/api/destinations', { city: 'Smokeville', country: land, latitude: 10, longitude: 10 }), 409);
  await call('POST', '/api/attractions', { destination_id: city.data.destination_id, name: 'Smoke Hotel', rating: '4', latitude: 10, longitude: 10, type: 'hotel', room_type: 'Twin', price: 100 });
  const pv = await call('GET', `/api/attractions/hotel-prices/preview?country=${encodeURIComponent(land)}&min_rating=1`);
  check('price preview counts hotels', pv.ok && pv.data.hotels === 1 && pv.data.avg_price === 100);
  const up = await call('POST', '/api/attractions/hotel-prices', { country: land, min_rating: 1, percent: 12.5 });
  check('raise prices 12.5% (bulk UPDATE with subquery)', up.ok && up.data.updated === 1 && up.data.avg_after === 112.5);
  await expectError('percent outside -50..100 rejected', call('POST', '/api/attractions/hotel-prices', { country: land, percent: 500 }), 400);
  const delCity = await call('DELETE', `/api/destinations/${city.data.destination_id}`);
  check('remove city and its places', delCity.ok && delCity.data.places_removed === 1);
  await expectError('city with trips cannot be removed', call('DELETE', `/api/destinations/${lon.destination_id}`), 409, /stop on/);

  console.log('\nReal places and photos');
  const anyPlace = await call('GET', `/api/attractions?destination_id=${lon.destination_id}&limit=1`);
  const one = anyPlace.data[0];
  check('search rows carry photo and street address fields', anyPlace.ok && 'photo' in one && 'street_address' in one);
  const detail = await call('GET', `/api/attractions/${one.attraction_id}`);
  check('place detail lists its photos with credit and licence',
    detail.ok && Array.isArray(detail.data.photos) && detail.data.photos.every((ph) => ph.credit && ph.license && ph.source_page));
  const onDemand = await call('GET', `/api/attractions/${one.attraction_id}/photos`);
  check('photos on demand: list with credit and licence (asks Commons once per place)', onDemand.ok && Array.isArray(onDemand.data) && onDemand.data.every((ph) => ph.credit && ph.license));
  const missing = await fetch(`${BASE}/photos/999999999-0.jpg`);
  check('a photo nobody has recorded is a 404, not a download', missing.status === 404);

  console.log('\nLive OpenStreetMap layer');
  await expectError('real places refuse a whole-country view (zoom in)', call('GET', '/api/osm/places?s=40&w=-90&n=50&e=-70'), 400, /Zoom in/);
  await expectError('real places check the map area', call('GET', '/api/osm/places?s=43&w=-81&n=42&e=-80'), 400, /not valid/);
  const c = { lat: Number(lon.latitude), lng: Number(lon.longitude) };
  const live = await call('GET', `/api/osm/places?s=${c.lat - 0.01}&w=${c.lng - 0.015}&n=${c.lat + 0.01}&e=${c.lng + 0.015}`);
  if (live.status === 503) {
    console.log('  - skipped: OpenStreetMap cannot be reached from here (the layer shows the same message)');
  } else {
    check('real places in view, marked if already in Travel Pal', live.ok && Array.isArray(live.data.places) && live.data.places.every((x) => x.ref && x.kind && 'attraction_id' in x));
    const fresh = live.data.places.find((x) => !x.attraction_id);
    if (fresh) {
      const imp = await call('POST', '/api/osm/import', { destination_id: lon.destination_id, ref: fresh.ref });
      check('add a real place to the city (4 tables, one transaction)', imp.status === 201 && imp.data.osm_ref === fresh.ref && imp.sql.some((q) => q.sql === 'COMMIT'));
      await expectError('the same real place cannot be added twice', call('POST', '/api/osm/import', { destination_id: lon.destination_id, ref: fresh.ref }), 409, /already/);
      if (imp.ok) await call('DELETE', `/api/attractions/${imp.data.attraction_id}`);
    }
  }
  await expectError('importing needs a place from the layer', call('POST', '/api/osm/import', { destination_id: lon.destination_id, ref: 'node/1' }), 409, /no longer loaded/);

  console.log('\nInsights');
  for (const p of ['overview', 'leaderboard', 'hidden-gems', 'countries', 'top-travellers']) {
    if (p === 'overview') {
      await expectError('a guest cannot see insights', call('GET', '/api/insights/overview', null, 'guest'), 401);
    }
    const r = await call('GET', `/api/insights/${p}`);
    check(`insights/${p}`, r.ok && (Array.isArray(r.data) ? r.data.length > 0 : Object.keys(r.data).length === 11));
  }

  console.log(`\n${passed} passed, ${failed} failed`);
  await cleanup();
  process.exit(failed ? 1 : 0);
})().catch(async (e) => { console.error(e); await cleanup(); process.exit(1); });

async function cleanup() {
  try { if (db && adminId) await db.query('DELETE FROM app_user WHERE user_id = ?', [adminId]); } catch { /* best effort */ }
  try { await db?.end(); } catch { /* already closed */ }
}
