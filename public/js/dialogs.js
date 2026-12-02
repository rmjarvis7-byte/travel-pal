// Forms shared by several pages: place (attraction) editor, booking,
// new trip, reschedule trip, traveller, city.
import {
  get, post, put, modal, field, formData, typeahead, esc, toast, ICON, TYPE_LABEL,
  placeIcon, fmtRange, fmtDate, toLocalInput, addDays, today, stars, plural, isAdmin, loggedIn, session,
} from './ui.js';
import { openLogin } from './account.js';

const RATING_OPTS = (sel) => ['5', '4', '3', '2', '1']
  .map((r) => `<option value="${r}" ${String(sel) === r ? 'selected' : ''}>${'★'.repeat(r)} ${r}</option>`).join('');

// ---- Place (attraction) ------------------------------------------------------
/**
 * Add or edit a hotel / restaurant / activity.
 * opts: { place (existing row) | destination + lat/lng for a new one, type }
 */
export function placeForm({ place, destination, latitude, longitude, type = 'hotel', onSaved }) {
  const editing = !!place;
  const p = place || { type, latitude, longitude, rating: '4' };
  const typeSel = editing
    ? `<input type="hidden" name="type" value="${p.type}"><div class="row">${placeIcon(p.type, 28)}<b>${TYPE_LABEL[p.type]}</b><span class="muted small">(type cannot change after creation)</span></div>`
    : `<div class="chips" data-types>${['hotel', 'restaurant', 'activity'].map((t) =>
      `<span class="chip ${t} ${t === p.type ? 'on' : ''}" data-t="${t}"><span class="sw" style="background:var(--${t})"></span>${TYPE_LABEL[t]}</span>`).join('')}
      </div><input type="hidden" name="type" value="${p.type}">`;

  const body = `
    ${field('Type', typeSel)}
    ${field('Name', `<input class="input" name="name" required maxlength="100" value="${esc(p.name || '')}" placeholder="e.g. Riverside Inn">`, { req: true })}
    <div class="grid2">
      ${field('Rating', `<select class="input" name="rating" required>${RATING_OPTS(p.rating)}</select>`, { req: true })}
      ${field('Neighbourhood / address', `<input class="input" name="address" maxlength="100" value="${esc(p.address || (destination ? `Downtown, ${destination.city}, ${destination.country}` : ''))}">`)}
    </div>
    <div data-sub="hotel" class="grid2">
      ${field('Room type', `<input class="input" name="room_type" maxlength="100" value="${esc(p.room_type || 'Standard Queen')}">`, { req: true })}
      ${field('Nightly price (CAD)', `<input class="input" type="number" name="price_hotel" min="0" data-gt="0" step="0.01" value="${p.hotel_price ?? ''}" placeholder="180">`, { req: true, hint: 'Must be more than $0 (database CHECK).' })}
    </div>
    <div data-sub="restaurant" class="grid2">
      ${field('Cuisine', `<input class="input" name="cuisine" maxlength="100" value="${esc(p.cuisine || '')}" placeholder="Italian">`, { req: true })}
      ${field('Style', `<select class="input" name="restaurant_type">${['Casual Dining', 'Fine Dining', 'Bistro', 'Cafe', 'Bakery', 'Pub']
        .map((s) => `<option ${p.restaurant_type === s ? 'selected' : ''}>${s}</option>`).join('')}</select>`, { req: true })}
    </div>
    <div data-sub="activity" class="grid2">
      ${field('Price per person (CAD)', `<input class="input" type="number" name="price_activity" min="0" step="0.01" value="${p.activity_price ?? ''}" placeholder="0 = free">`, { req: true })}
      ${field('Duration (hours)', `<input class="input" type="number" name="duration" min="0" data-gt="0" max="999" step="0.5" value="${p.duration ?? '2'}">`, { req: true })}
    </div>
    ${field('Description', `<textarea class="input" name="description" maxlength="1000" placeholder="What makes it worth a visit?">${esc(p.description || '')}</textarea>`)}
    <div class="grid2">
      ${field('Latitude', `<input class="input" type="number" name="latitude" step="0.000001" min="-90" max="90" required value="${Number(p.latitude).toFixed(6)}">`, { req: true })}
      ${field('Longitude', `<input class="input" type="number" name="longitude" step="0.000001" min="-180" max="180" required value="${Number(p.longitude).toFixed(6)}">`, { req: true })}
    </div>
    <p class="muted small" style="margin-top:-4px">${editing ? 'Tip: use “Move pin” on the map to drag it instead.' : `Placed where you clicked in ${esc(destination?.city || '')}.`}</p>`;

  const m = modal({
    title: editing ? `Edit ${p.name}` : `Add a place in ${destination.city}`,
    icon: editing ? placeIcon(p.type, 32) : `<div class="ico bg-hotel" style="width:32px;height:32px;border-radius:10px;display:grid;place-items:center;color:#fff">${ICON.plus}</div>`,
    body,
    submitLabel: editing ? 'Save changes' : 'Add place',
    onOpen(h) {
      const sync = () => {
        const t = h.form.type.value;
        h.form.querySelectorAll('[data-sub]').forEach((el) => {
          const on = el.dataset.sub === t;
          el.classList.toggle('hidden', !on);
          el.querySelectorAll('input,select').forEach((i) => { i.required = on; i.disabled = !on; });
        });
      };
      h.form.querySelectorAll('[data-types] .chip').forEach((c) => c.addEventListener('click', () => {
        h.form.querySelectorAll('[data-types] .chip').forEach((x) => x.classList.remove('on'));
        c.classList.add('on');
        h.form.type.value = c.dataset.t;
        sync();
      }));
      sync();
    },
    async onSubmit(form, h) {
      const d = formData(form);
      const body = {
        type: d.type, name: d.name, address: d.address, description: d.description, rating: d.rating,
        latitude: d.latitude, longitude: d.longitude,
        room_type: d.room_type, cuisine: d.cuisine, restaurant_type: d.restaurant_type, duration: d.duration,
        price: d.type === 'hotel' ? d.price_hotel : d.price_activity,
      };
      const saved = editing
        ? await put(`/api/attractions/${p.attraction_id}`, body)
        : await post('/api/attractions', { ...body, destination_id: destination.destination_id });
      h.close();
      toast(editing ? `Saved ${saved.name}.` : `Added ${saved.name} to ${saved.city}.`);
      onSaved?.(saved);
    },
  });
  return m;
}

// ---- Booking ---------------------------------------------------------------------
function defaultTimes(place, stop, onDay = null) {
  const arr = stop.arrival_date;
  const dep = stop.departure_date;
  if (place.type === 'hotel') return { start: arr, end: dep };
  const day = onDay || (arr.slice(11, 13) >= '18' ? addDays(arr, 1) : arr.slice(0, 10));
  if (place.type === 'restaurant') return { start: `${day} 19:00:00`, end: `${day} 21:00:00` };
  const startHour = 10;
  const dur = Math.max(1, Math.ceil(Number(place.duration) || 2));
  return { start: `${day} ${String(startHour).padStart(2, '0')}:00:00`, end: `${day} ${String(Math.min(23, startHour + dur)).padStart(2, '0')}:00:00` };
}

/** Book (or edit the booking of) a place on a given trip. */
export function bookingForm({ trip, place, booking, day = null, onSaved }) {
  const stop = trip.stops.find((s) => s.destination_id === place.destination_id);
  if (!stop) { toast(`${trip.trip_name} has no stop in ${place.city}.`, 'err', { sql: false }); return; }
  const t = booking || defaultTimes(place, stop, day);
  const people = booking?.no_people || 2;
  modal({
    title: booking ? 'Change booking' : 'Book on trip',
    icon: placeIcon(place.type, 32),
    body: `
      <div class="alert info"><b>${esc(place.name)}</b> on <b>${esc(trip.trip_name)}</b><br>
        Stay in ${esc(stop.city)}: ${fmtDate(stop.arrival_date, { weekday: true })} to ${fmtDate(stop.departure_date, { weekday: true })}. The booking must fit inside it.</div>
      <div class="grid2">
        ${field(place.type === 'hotel' ? 'Check-in' : 'Starts', `<input class="input" type="datetime-local" name="start" required value="${toLocalInput(t.start)}" min="${toLocalInput(stop.arrival_date)}" max="${toLocalInput(stop.departure_date)}">`, { req: true })}
        ${field(place.type === 'hotel' ? 'Check-out' : 'Ends', `<input class="input" type="datetime-local" name="end" required data-after="start" data-after-msg="Must end after it starts." value="${toLocalInput(t.end)}" min="${toLocalInput(stop.arrival_date)}" max="${toLocalInput(stop.departure_date)}">`, { req: true })}
      </div>
      ${field('Party size', `<input class="input" type="number" name="no_people" min="1" max="50" required value="${people}">`, { req: true, hint: place.type === 'activity' ? 'Activity cost = price per person × party size.' : '' })}`,
    submitLabel: booking ? 'Save booking' : 'Book it',
    async onSubmit(form, h) {
      const d = formData(form);
      // Client-side copy of the database trigger rule, for a faster message.
      const s = d.start.replace('T', ' ');
      const e = d.end.replace('T', ' ');
      if (s < stop.arrival_date.slice(0, 16) || e > stop.departure_date.slice(0, 16)) {
        throw new Error(`The booking must be within the ${stop.city} stay.`);
      }
      const url = booking ? `/api/trips/${trip.trip_id}/bookings/${place.attraction_id}` : `/api/trips/${trip.trip_id}/bookings`;
      const saved = booking
        ? await put(url, { start: d.start, end: d.end, no_people: d.no_people })
        : await post(url, { attraction_id: place.attraction_id, start: d.start, end: d.end, no_people: d.no_people });
      h.close();
      toast(booking ? 'Booking updated.' : `Booked ${place.name}.`);
      onSaved?.(saved);
    },
  });
}

// Non-admins can only book onto their own trips, so only list those.
const mineQs = () => (isAdmin() ? '' : `&user_id=${session.user.user_id}`);

/** From the map: choose one of the trips that stops in this city, then book. */
export async function addToTrip(place, { onSaved } = {}) {
  if (!loggedIn()) { openLogin('Log in or create an account to add places to your trips.'); return; }
  // The showcase traveller's trips come first so the demo flow is one click away.
  const demoFirst = (items) => [...items].sort((a, b) => (b.user_id === 2001) - (a.user_id === 2001));
  const trips = demoFirst(await get(`/api/trips?destination_id=${place.destination_id}&when=not-over${mineQs()}`));
  let q = '';
  const list = (items) => items.length
    ? items.map((t) => `<div class="trip-item" data-id="${t.trip_id}" style="border:1px solid var(--line);border-radius:10px;margin-bottom:6px">
        <div class="row"><div class="grow"><div class="t">${esc(t.trip_name)}</div>
        <div class="r">${esc(t.route || '')}</div><div class="m">${esc(t.traveller)} · ${fmtRange(t.start_date, t.end_date)}</div></div>
        <span class="tag">${plural(t.bookings, 'booking')}</span></div></div>`).join('')
    : `<div class="empty">${q ? `No upcoming trips in ${esc(place.city)} match “${esc(q)}”.` : `No upcoming trips stop in ${esc(place.city)} yet.`}
        <div class="muted small" style="margin-top:6px">Use <b>New trip to ${esc(place.city)}</b> to start one.</div></div>`;
  const m = modal({
    title: `Add ${place.name} to a trip`,
    icon: placeIcon(place.type, 32),
    wide: true,
    body: `
      <div class="row" style="margin-bottom:10px"><div class="grow"><input class="input" data-q placeholder="Filter by trip or traveller name"></div>
        <button type="button" class="btn teal" data-new>${ICON.plus} New trip to ${esc(place.city)}</button></div>
      <p class="muted small">Upcoming trips with a stop in ${esc(place.city)}, ${esc(place.country)} (${trips.length}${trips.length === 100 ? '+' : ''}).</p>
      <div data-list style="max-height:46vh;overflow:auto">${list(trips)}</div>`,
  });
  const box = m.root.querySelector('[data-list]');
  m.root.querySelector('[data-q]').addEventListener('input', async (e) => {
    q = e.target.value.trim();
    const res = await get(`/api/trips?destination_id=${place.destination_id}&when=not-over${mineQs()}${q ? `&q=${encodeURIComponent(q)}` : ''}`);
    box.innerHTML = list(demoFirst(res));
  });
  box.addEventListener('click', async (e) => {
    const el = e.target.closest('[data-id]');
    if (!el) return;
    const trip = await get(`/api/trips/${el.dataset.id}`);
    m.close();
    bookingForm({ trip, place, onSaved });
  });
  m.root.querySelector('[data-new]').addEventListener('click', () => {
    m.close();
    newTripForm({
      destination: { destination_id: place.destination_id, city: place.city, country: place.country },
      onSaved: (trip) => bookingForm({ trip, place, onSaved }),
    });
  });
}

// ---- Trips ---------------------------------------------------------------------
function stopRow(i, s = {}) {
  return `<div class="stop-row" data-stop="${i}">
    <div><input class="input" data-city placeholder="City" value="${esc(s.label || '')}" autocomplete="off">
      <input type="hidden" name="dest_${i}" value="${s.destination_id || ''}" required></div>
    <input class="input" type="datetime-local" name="arr_${i}" required value="${toLocalInput(s.arrival_date)}">
    <input class="input" type="datetime-local" name="dep_${i}" required data-after="arr_${i}" data-after-msg="Must leave after arriving." value="${toLocalInput(s.departure_date)}">
    <button type="button" class="btn ghost sm" data-rm title="Remove stop">${ICON.x}</button>
  </div>`;
}

/** Plan a new trip: traveller, name, dates and one or more stops. */
export function newTripForm({ destination, user, onSaved } = {}) {
  if (!loggedIn()) { openLogin('Log in or create an account to plan a trip.'); return null; }
  const admin = isAdmin();
  const start = addDays(today(), 30);
  const end = addDays(start, 3);
  let n = 0;
  const first = destination ? { label: `${destination.city}, ${destination.country}`, destination_id: destination.destination_id,
    arrival_date: `${start} 15:00`, departure_date: `${end} 11:00` } : { arrival_date: `${start} 15:00`, departure_date: `${end} 11:00` };
  const m = modal({
    title: 'Plan a new trip',
    icon: `<div class="ico bg-activity" style="width:32px;height:32px;border-radius:10px;display:grid;place-items:center;color:#fff;background:var(--teal)">${ICON.trip}</div>`,
    wide: true,
    body: `
      ${admin ? field('Traveller', `<div><input class="input" data-user placeholder="Search by name, username or email" value="${esc(user ? `${user.name} (${user.email || '@' + user.username})` : '')}" autocomplete="off">
        <input type="hidden" name="user_id" required value="${user?.user_id || ''}"></div>`, { req: true, hint: 'Admin: you can plan a trip for any traveller.' }) : ''}
      ${field('Trip name', `<input class="input" name="trip_name" required maxlength="100" placeholder="e.g. Reading Week in ${esc(destination?.city || 'Lisbon')}">`, { req: true })}
      ${field('Who can see it', `<select class="input" name="visibility"><option value="private" selected>🔒 Private: only me and people I share it with</option><option value="public">🌍 Public: anyone</option></select>`)}
      <div class="grid2">
        ${field('Start date', `<input class="input" type="date" name="start_date" required value="${start}">`, { req: true })}
        ${field('End date', `<input class="input" type="date" name="end_date" required data-after="start_date" data-allow-equal="1" data-after-msg="Must be on or after the start date." value="${end}">`, { req: true })}
      </div>
      <label class="field"><span>Stops <span class="req">*</span></span>
        <div class="stop-row muted small" style="margin-bottom:4px"><div>City</div><div>Arrive</div><div>Leave</div><div></div></div>
        <div data-stops></div>
        <button type="button" class="btn sm" data-add>${ICON.plus} Add another stop</button>
      </label>`,
    submitLabel: 'Create trip',
    onOpen(h) {
      const stops = h.form.querySelector('[data-stops]');
      const wire = (row) => {
        const inp = row.querySelector('[data-city]');
        const hid = row.querySelector('input[type=hidden]');
        typeahead(inp, {
          fetcher: (q) => get(`/api/destinations?q=${encodeURIComponent(q)}`),
          render: (d) => `${ICON.pin}<div><b>${esc(d.city)}</b> <span class="sub">${esc(d.country)} · ${d.attractions} places</span></div>`,
          onSelect: (d) => { inp.value = `${d.city}, ${d.country}`; hid.value = d.destination_id; },
        });
        inp.addEventListener('input', () => { hid.value = ''; });
        row.querySelector('[data-rm]').addEventListener('click', () => {
          if (stops.children.length > 1) row.remove();
        });
      };
      const add = (s) => {
        stops.insertAdjacentHTML('beforeend', stopRow(n++, s));
        wire(stops.lastElementChild);
      };
      add(first);
      h.form.querySelector('[data-add]').addEventListener('click', () => {
        const rows = [...stops.children];
        const lastDep = rows.length ? rows[rows.length - 1].querySelector('[name^=dep_]').value : '';
        const endDate = h.form.end_date.value;
        add({ arrival_date: lastDep ? lastDep.replace('T', ' ').slice(0, 10) + ' 14:00' : '', departure_date: endDate ? `${endDate} 11:00` : '' });
      });
      const uin = h.form.querySelector('[data-user]');
      if (uin) typeahead(uin, {
        fetcher: (q) => get(`/api/users?q=${encodeURIComponent(q)}&limit=12`),
        render: (u) => `<div><b>${esc(u.name)}</b> <span class="sub">${u.username ? `@${esc(u.username)} · ` : ''}${esc(u.email || '')} · ${plural(u.trips, 'trip')}</span></div>`,
        onSelect: (u) => { uin.value = `${u.name} (${u.email})`; h.form.user_id.value = u.user_id; },
      });
      uin?.addEventListener('input', () => { h.form.user_id.value = ''; });
    },
    async onSubmit(form, h) {
      const d = formData(form);
      const rows = [...form.querySelectorAll('[data-stop]')];
      const stops = rows.map((r) => {
        const i = r.dataset.stop;
        return { destination_id: d[`dest_${i}`], arrival_date: d[`arr_${i}`], departure_date: d[`dep_${i}`] };
      });
      for (const [i, s] of stops.entries()) {
        if (s.arrival_date.slice(0, 10) < d.start_date || s.departure_date.slice(0, 10) > d.end_date) {
          throw new Error(`Stop ${i + 1} must fall within the trip dates (${d.start_date} to ${d.end_date}).`);
        }
      }
      const trip = await post('/api/trips', { user_id: d.user_id, visibility: d.visibility, trip_name: d.trip_name, start_date: d.start_date, end_date: d.end_date, stops });
      h.close();
      toast(`Created ${trip.trip_name} with ${plural(trip.stops.length, 'stop')}.`);
      onSaved?.(trip);
    },
  });
  return m;
}

/** Rename / reschedule a trip, optionally moving every stop and booking with it. */
export function editTripForm(trip, { onSaved } = {}) {
  modal({
    title: 'Rename or reschedule',
    icon: `<div style="width:32px;height:32px;border-radius:10px;display:grid;place-items:center;color:#fff;background:var(--ink)">${ICON.calendar}</div>`,
    body: `
      ${field('Trip name', `<input class="input" name="trip_name" required maxlength="100" value="${esc(trip.trip_name)}">`, { req: true })}
      <div class="grid2">
        ${field('Start date', `<input class="input" type="date" name="start_date" required value="${trip.start_date}">`, { req: true })}
        ${field('End date', `<input class="input" type="date" name="end_date" required data-after="start_date" data-allow-equal="1" data-after-msg="Must be on or after the start date." value="${trip.end_date}">`, { req: true })}
      </div>
      <label class="row" style="gap:10px;align-items:flex-start;background:var(--sand);padding:12px;border-radius:10px;cursor:pointer">
        <input type="checkbox" name="shift" checked style="margin-top:3px">
        <span><b>Move stops and bookings with the trip</b><br><span class="muted small">Shifts all ${plural(trip.stops.length, 'stop')} and ${plural(trip.bookings.length, 'booking')} by the same number of days as the start date. Untick to change only the trip's dates; the database then refuses dates that would leave a stop outside the trip.</span></span>
      </label>`,
    async onSubmit(form, h) {
      const d = formData(form);
      const res = await put(`/api/trips/${trip.trip_id}`, { trip_name: d.trip_name, start_date: d.start_date, end_date: d.end_date, shift: !!d.shift });
      h.close();
      toast(res.shifted_days
        ? `Moved the trip ${Math.abs(res.shifted_days)} day${Math.abs(res.shifted_days) === 1 ? '' : 's'} ${res.shifted_days > 0 ? 'later' : 'earlier'} (${plural(res.stops_moved, 'stop')}, ${plural(res.bookings_moved, 'booking')}).`
        : 'Trip updated.');
      onSaved?.(res);
    },
  });
}

/** Copy a trip you can see into your own trip, optionally on new dates. */
export function copyTripForm(trip, { onSaved } = {}) {
  const today = new Date().toISOString().slice(0, 10);
  const start = trip.start_date >= today ? trip.start_date : today;
  modal({
    title: 'Copy this trip',
    icon: `<div style="width:32px;height:32px;border-radius:10px;display:grid;place-items:center;color:#fff;background:var(--teal)">${ICON.plus}</div>`,
    body: `
      <p class="muted small" style="margin:0 0 12px">You get your own copy of all ${plural(trip.stops.length, 'stop')} and ${plural(trip.bookings.length, 'booking')}, which you can then change however you like. The original stays as it is.</p>
      ${field('Name', `<input class="input" name="trip_name" required maxlength="100" value="${esc(`${trip.trip_name} (my copy)`.slice(0, 100))}">`, { req: true })}
      <div class="grid2">
        ${field('Start date', `<input class="input" type="date" name="start_date" required value="${start}">`, { req: true, hint: `${plural(trip.nights, 'night')}; everything moves with the start date.` })}
        ${field('Who can see it', '<select class="input" name="visibility"><option value="private" selected>🔒 Private</option><option value="public">🌍 Public</option></select>')}
      </div>`,
    submitLabel: 'Copy trip',
    async onSubmit(form, h) {
      const d = formData(form);
      const copy = await post(`/api/trips/${trip.trip_id}/copy`, d);
      h.close();
      toast(`Copied. “${copy.trip_name}” is now yours to edit.`, 'ok');
      onSaved?.(copy);
    },
  });
}

/** Add a stop to an existing trip. */
export function addStopForm(trip, { onSaved } = {}) {
  const last = trip.stops[trip.stops.length - 1];
  const arr = last ? last.departure_date.slice(0, 10) + ' 14:00' : `${trip.start_date} 15:00`;
  modal({
    title: 'Add a stop',
    icon: `<div style="width:32px;height:32px;border-radius:10px;display:grid;place-items:center;color:var(--ink);background:var(--teal)">${ICON.pin}</div>`,
    body: `
      <div class="alert info">Trip dates: ${fmtRange(trip.start_date, trip.end_date)}. Extend the trip first if the new stop falls outside.</div>
      ${field('City', `<div><input class="input" data-city placeholder="Search a city" autocomplete="off"><input type="hidden" name="destination_id" required></div>`, { req: true })}
      <div class="grid2">
        ${field('Arrive', `<input class="input" type="datetime-local" name="arrival_date" required value="${toLocalInput(arr)}">`, { req: true })}
        ${field('Leave', `<input class="input" type="datetime-local" name="departure_date" required data-after="arrival_date" data-after-msg="Must leave after arriving." value="${toLocalInput(trip.end_date + ' 11:00')}">`, { req: true })}
      </div>`,
    submitLabel: 'Add stop',
    onOpen(h) {
      const inp = h.form.querySelector('[data-city]');
      typeahead(inp, {
        fetcher: (q) => get(`/api/destinations?q=${encodeURIComponent(q)}`),
        render: (d) => `${ICON.pin}<div><b>${esc(d.city)}</b> <span class="sub">${esc(d.country)}</span></div>`,
        onSelect: (d) => { inp.value = `${d.city}, ${d.country}`; h.form.destination_id.value = d.destination_id; },
      });
    },
    async onSubmit(form, h) {
      const d = formData(form);
      const res = await post(`/api/trips/${trip.trip_id}/stops`, d);
      h.close();
      toast('Stop added.');
      onSaved?.(res);
    },
  });
}

// ---- Travellers -----------------------------------------------------------------
export function travellerForm({ user, onSaved } = {}) {
  modal({
    title: user ? 'Edit traveller' : 'Add a traveller',
    body: `
      ${field('Full name', `<input class="input" name="name" required maxlength="100" value="${esc(user?.name || '')}" placeholder="Jordan Lee">`, { req: true })}
      ${field('Email', `<input class="input" type="email" name="email" required maxlength="100" value="${esc(user?.email || '')}" placeholder="jordan@example.com">`, { req: true, hint: 'Emails are unique: the database rejects a duplicate.' })}`,
    submitLabel: user ? 'Save' : 'Add traveller',
    async onSubmit(form, h) {
      const d = formData(form);
      const saved = user ? await put(`/api/users/${user.user_id}`, d) : await post('/api/users', d);
      h.close();
      toast(user ? 'Traveller updated.' : `Added ${saved.name}.`);
      onSaved?.(saved);
    },
  });
}

// ---- City -----------------------------------------------------------------------
export function cityForm({ latitude, longitude, onSaved }) {
  modal({
    title: 'Add a city',
    icon: `<div style="width:32px;height:32px;border-radius:10px;display:grid;place-items:center;color:#fff;background:var(--coral)">${ICON.pin}</div>`,
    body: `
      <div class="grid2">
        ${field('City', '<input class="input" name="city" required maxlength="100">', { req: true })}
        ${field('Country', '<input class="input" name="country" required maxlength="100">', { req: true })}
      </div>
      <div class="grid2">
        ${field('Latitude', `<input class="input" type="number" name="latitude" step="0.000001" min="-90" max="90" required value="${latitude.toFixed(4)}">`, { req: true })}
        ${field('Longitude', `<input class="input" type="number" name="longitude" step="0.000001" min="-180" max="180" required value="${longitude.toFixed(4)}">`, { req: true })}
      </div>`,
    submitLabel: 'Add city',
    async onSubmit(form, h) {
      const saved = await post('/api/destinations', formData(form));
      h.close();
      toast(`Added ${saved.city}, ${saved.country}. Now add some places to it.`);
      onSaved?.(saved);
    },
  });
}

export { stars };
