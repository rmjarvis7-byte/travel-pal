// Trips page: searchable trip list + one trip's itinerary, map, cost estimate,
// and every edit (reschedule, stops, bookings, cancel).
import {
  get, del, esc, toast, ICON, TYPE_LABEL, TYPE_PLURAL, money, stars, placeIcon, subLabel, confirmBox, plural,
  fmtDate, fmtTime, fmtRange, nightsBetween, skeleton, addDays, emptyState, placeThumb, idFrom, tripSeg, citySlug, placeSeg,
  post, put, loggedIn, typeahead, session,
} from './ui.js';
import { openLogin } from './account.js';
import { createMap, pinIcon, stopIcon } from './map.js';
import { newTripForm, editTripForm, copyTripForm, addStopForm, bookingForm } from './dialogs.js';

let root;
const state = { days: null, tripBounds: null, q: '', when: 'all', city: null, userId: null, who: '', trips: [], trip: null, map: null, layer: null };

export function mountTrips(el) {
  root = el;
  root.innerHTML = `
    <div class="sidebar">
      <div class="pad" style="border-bottom:1px solid var(--line);display:grid;gap:10px">
        <div class="row"><h2 class="grow">Trips</h2><button class="btn primary sm" id="new-trip">${ICON.plus} New trip</button></div>
        <div class="search">${ICON.search}<input class="input" id="trip-q" placeholder="Trip, traveller, city or place…"><span class="kbd-hint">/</span></div>
        <div class="row">
          <div class="chips" id="who">
            <span class="chip" data-who="mine" title="Your trips and trips shared with you">Mine</span>
            <span class="chip" data-who="others" title="Everyone else's public trips">Others</span>
          </div>
          <label class="when-pick" title="Filter by date">When?
            <select class="input" id="when">${[['all', 'All'], ['past', 'Past'], ['current', 'Current'], ['upcoming', 'Upcoming']].map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select>
          </label>
          <div class="spacer"></div><span class="muted small" id="trip-count"></span>
        </div>
        <div id="trip-filter-note" class="hidden"></div>
      </div>
      <div class="scroll" id="trip-list"></div>
    </div>
    <div class="detail" id="trip-detail"></div>`;
  // Mine / Others: click one to filter, click it again to see everyone's.
  root.querySelectorAll('#who .chip').forEach((c) => c.addEventListener('click', () => {
    const w = c.dataset.who;
    if (!loggedIn()) { openLogin(w === 'mine' ? 'Log in to see your own trips.' : 'Log in so we know which trips are yours.'); return; }
    location.hash = state.who === w ? '#/trips' : `#/trips?${w}=1`;
  }));
  root.querySelector('#new-trip').addEventListener('click', () => !loggedIn() ? openLogin('Log in or create an account to plan a trip.') : newTripForm({ onSaved: (t) => { location.hash = `#/trips/${t.trip_id}`; loadList(); } }));
  let timer;
  root.querySelector('#trip-q').addEventListener('input', (e) => {
    clearTimeout(timer);
    timer = setTimeout(() => { state.q = e.target.value.trim(); loadList(); }, 220);
  });
  root.querySelector('#when').addEventListener('change', (e) => {
    state.when = e.target.value;
    loadList();
  });
}

/** Router: #/trips, #/trips/<id>, #/trips?city=<id>, #/trips?user=<id> */
export async function showTrips(params = [], query = {}) {
  const city = query.city ? Number(query.city) : null;
  const user = query.user ? Number(query.user) : null;
  const who = !loggedIn() ? '' : query.mine === '1' ? 'mine' : query.others === '1' ? 'others' : '';
  if (city !== state.city || user !== state.userId || who !== state.who || !state.trips.length) {
    state.city = city;
    state.userId = user;
    state.who = who;
    root.querySelectorAll('#who .chip').forEach((c) => { c.classList.toggle('on', c.dataset.who === who); c.classList.toggle('hotel', c.dataset.who === who); });
    syncWhen();
    await loadList();
  }
  const id = idFrom(params[0]); // "homecoming-weekend-3001" or an old "3001"
  if (id) openTrip(id, { link: true });
  else if (!state.trip) {
    const first = (!state.q && !state.city && !state.userId && !state.who && demoTrips?.[0]) || state.trips[0];
    if (first) openTrip(first.trip_id); else renderEmptyDetail();
  }
}

function syncWhen() { root.querySelector('#when').value = state.when; }

async function loadList() {
  if (!state.trips.length) root.querySelector('#trip-list').innerHTML = skeleton(8);
  const qs = new URLSearchParams({ when: state.when });
  if (state.q) qs.set('q', state.q);
  if (state.city) qs.set('destination_id', state.city);
  if (state.userId) qs.set('user_id', state.userId);
  if (state.who) qs.set(state.who, '1');
  const note = root.querySelector('#trip-filter-note');
  if (state.city || state.userId) {
    note.className = 'alert info';
    note.style.margin = '0';
    note.innerHTML = `Showing trips ${state.city ? 'that stop in the selected city' : 'for one traveller'}. <a href="#/trips">Show all</a>`;
  } else note.className = 'hidden';
  [state.trips] = await Promise.all([
    get(`/api/trips?${qs}`).catch((e) => { toast(e.message, 'err'); return []; }),
    loadDemo(),
  ]);
  root.querySelector('#trip-count').textContent = state.trips.length === 100 ? 'first 100' : plural(state.trips.length, 'trip');
  renderList();
}

const isMine = (t) => !!session.user && session.user.user_id === t.user_id;
const tripItem = (t, cls = '') => `
    <div class="trip-item ${cls} ${isMine(t) ? 'mine' : ''} ${state.trip?.trip_id === t.trip_id ? 'active' : ''}" data-id="${t.trip_id}">
      <div class="row"><div class="t grow">${t.visibility === 'private' ? '🔒 ' : ''}${esc(t.trip_name)}</div>${isMine(t) ? '<span class="tag teal">Yours</span>' : ''}<span class="muted small">#${t.trip_id}</span></div>
      <div class="r">${esc(t.route || 'No stops yet')}</div>
      <div class="m">${isMine(t) ? 'You' : esc(t.traveller)} · ${fmtRange(t.start_date, t.end_date)} · ${plural(t.bookings, 'booking')}</div>
    </div>`;

// The showcase traveller's trips are pinned above the list so first-time
// users can find the hand-made London, Ontario demo without searching.
const DEMO_USER = 2001;
let demoTrips = null;
async function loadDemo() {
  demoTrips = await get(`/api/trips?user_id=${DEMO_USER}&when=all`).catch(() => []);
  return demoTrips;
}

function renderList() {
  const box = root.querySelector('#trip-list');
  const showDemo = state.when === 'all' && !state.q && !state.city && !state.userId && !state.who && demoTrips?.length;
  const demoIds = new Set(showDemo ? demoTrips.map((t) => t.trip_id) : []);
  const rest = state.trips.filter((t) => !demoIds.has(t.trip_id));
  box.innerHTML = (showDemo ? `
      <div class="list-label"><span>★ Demo trips</span><a href="#/trips?user=${DEMO_USER}">all of Alex's trips</a></div>
      ${demoTrips.map((t) => tripItem(t, 'demo')).join('')}
      <div class="list-label"><span>${{ all: 'All trips', past: 'Past trips', current: 'Trips happening now', upcoming: 'Upcoming trips' }[state.when]}</span></div>` : '')
    + (rest.length ? rest.map((t) => tripItem(t)).join('') : emptyState({
      title: state.q ? `No trips match “${state.q}”` : 'No trips here',
      text: state.q ? 'Search by trip name, traveller, city, country or a booked place.' : state.when !== 'all' ? 'Try When? All.' : '',
      action: state.q ? 'Clear search' : '', actionId: 'trip-clear', pad: 30 }));
  box.querySelector('#trip-clear')?.addEventListener('click', () => { state.q = ''; root.querySelector('#trip-q').value = ''; loadList(); });
  box.querySelectorAll('[data-id]').forEach((el) => el.addEventListener('click', () => (location.hash = `#/trips/${el.dataset.id}`)));
}

function renderEmptyDetail() {
  root.querySelector('#trip-detail').innerHTML = `<div class="empty" style="padding-top:120px"><img src="/brand/logo-mark.svg" alt=""><h2>No trip selected</h2><p>Pick a trip on the left or plan a new one.</p></div>`;
}

async function openTrip(id, { link = false } = {}) {
  const detail = root.querySelector('#trip-detail');
  if (!state.trip || state.trip.trip_id !== id) detail.innerHTML = skeleton(0, 'detail');
  try {
    const [trip, cost] = await Promise.all([get(`/api/trips/${id}`), get(`/api/trips/${id}/cost`)]);
    state.trip = trip;
    trip.cost = cost;
    renderTrip();
    renderList();
    if (link && location.hash.startsWith('#/trips/')) {
      const q = location.hash.split('?')[1];
      const h = `#/trips/${tripSeg(trip)}${q ? `?${q}` : ''}`;
      if (location.hash !== h) history.replaceState(null, '', h);
    }
  } catch (e) {
    detail.innerHTML = emptyState({ title: 'Trip not found', text: `Trip #${id} may have been cancelled. Pick another trip on the left.`, pad: 120 });
    state.trip = null;
  }
}

function bookingCost(b) {
  if (b.type === 'hotel') {
    const n = Math.max(1, nightsBetween(b.start, b.end));
    return { value: n * b.hotel_price, note: `${plural(n, 'night')} × ${money(b.hotel_price)}` };
  }
  if (b.type === 'activity') {
    return { value: b.activity_price * b.no_people, note: Number(b.activity_price) ? `${b.no_people} × ${money(b.activity_price)}` : '' };
  }
  return { value: null, note: 'pay at venue' };
}

// One colour per trip day, used in the itinerary and for that day's route on the map.
const DAY_COLORS = ['#f2644c', '#14b8a6', '#5b5bd6', '#d97706', '#2b9348', '#c026d3', '#0284c7', '#be123c'];
const dayIndex = (t, date) => nightsBetween(t.start_date, date);
const dayColor = (t, date) => DAY_COLORS[dayIndex(t, date) % DAY_COLORS.length];

function bkRow(b) {
  const c = bookingCost(b);
  return `<div class="bk">
    <div class="time"><b>${b.type === 'hotel' ? 'Stay' : fmtTime(b.start)}</b>${b.type === 'hotel'
      ? `${fmtDate(b.start, { year: false })} – ${fmtDate(b.end, { year: false })}`
      : `until ${b.start.slice(0, 10) === b.end.slice(0, 10) ? fmtTime(b.end) : fmtDate(b.end, { year: false })}`}</div>
    ${placeThumb(b, 30)}
    <div><a href="#/explore/${b.destination_id}/${b.attraction_id}" style="color:var(--ink);font-weight:600;text-decoration:none">${esc(b.name)}</a>
      <div class="muted small">${stars(b.rating)} ${subLabel(b)} · party of ${b.no_people}</div></div>
    <div class="cost">${c.value === null ? '<small>pay at venue</small>' : money(c.value)}<small>${c.value === null ? '' : c.note}</small></div>
    <div class="acts">
      <button class="btn ghost sm" data-editbk="${b.attraction_id}" title="Change time or party size">${ICON.edit}</button>
      <button class="btn ghost sm danger" data-rmbk="${b.attraction_id}" title="Remove booking">${ICON.trash}</button>
    </div></div>`;
}

/** Every calendar day of a stop, from arrival to departure. */
function stopDays(s) {
  const out = [];
  for (let d = s.arrival_date.slice(0, 10); d <= s.departure_date.slice(0, 10); d = addDays(d, 1)) out.push(d);
  return out;
}

/** A stop's bookings: hotel stays first, then one block per day in time order.
 *  Days with nothing booked show as "free" with a shortcut to plan them. */
function stopBody(s, t) {
  const stays = s.bookings.filter((b) => b.type === 'hotel');
  const days = new Map();
  s.bookings.filter((b) => b.type !== 'hotel').forEach((b) => {
    const d = b.start.slice(0, 10);
    if (!days.has(d)) days.set(d, []);
    days.get(d).push(b);
  });
  const all = stopDays(s);
  const arrDay = all[0];
  const depDay = all[all.length - 1];
  const rows = all.map((d) => {
    const list = days.get(d) || [];
    // An empty travel day (late arrival or morning departure) is not worth a row.
    if (!list.length && ((d === arrDay && s.arrival_date.slice(11, 13) >= '18') || (d === depDay && s.departure_date.slice(11, 13) <= '12'))) return '';
    const label = `<b>Day ${dayIndex(t, d) + 1}</b><span class="muted">${fmtDate(d, { weekday: true, year: false })}${d === arrDay ? ' · arrive' : d === depDay ? ' · leave' : ''}`;
    if (!list.length) {
      return `<div class="day-h free"><span class="day-dot"></span>${label} · free day</span>
        <span class="spacer"></span><button class="day-add" data-bookday="${d}" data-dest="${s.destination_id}">${ICON.plus} Plan this day</button></div>`;
    }
    return `<div class="day-h" data-day="${d}">
      <span class="day-dot" style="background:${dayColor(t, d)}"></span>${label} · ${plural(list.length, 'plan')}</span>
      <span class="spacer"></span><button class="day-add" data-bookday="${d}" data-dest="${s.destination_id}" title="Add to this day">${ICON.plus}</button><span class="day-link">Show route</span>
    </div>
    ${list.map(bkRow).join('')}`;
  }).join('');
  const noStay = !stays.length ? `<div class="nostay">No hotel booked in ${esc(s.city)} yet. <button class="day-add" data-bookday="" data-dest="${s.destination_id}" data-type="hotel">${ICON.plus} Find a hotel</button></div>` : '';
  return noStay + stays.map(bkRow).join('') + rows;
}

function renderTrip() {
  const t = state.trip;
  const detail = root.querySelector('#trip-detail');
  const upcoming = t.end_date >= new Date().toISOString().slice(0, 10);
  const byStop = t.stops.map((s) => ({ ...s, bookings: t.bookings.filter((b) => b.destination_id === s.destination_id) }));
  const total = t.cost.find((r) => r.city === null && r.type === null);
  detail.innerHTML = `
    <div class="detail-inner">
      <div class="trip-head">
        <div class="grow">
          <div class="row"><span class="tag ${upcoming ? 'teal' : ''}">${upcoming ? 'Upcoming' : 'Past'}</span>
            <span class="tag vis-tag ${t.visibility === 'private' ? 'coral' : ''}">${t.visibility === 'private' ? '🔒 Private' : '🌍 Public'}</span>
            ${t.is_owner ? '<span class="tag owner-tag mine">★ Your trip</span>'
              : `<span class="tag owner-tag">${!t.can_edit && t.visibility === 'private' ? 'Shared with you by' : 'By'} ${esc(t.traveller)}</span>`}
            <span class="muted small">Trip #${t.trip_id}</span></div>
          <h1 style="margin-top:6px">${esc(t.trip_name)}</h1>
          <div class="meta">${ICON.calendar.replace('<svg', '<svg width="14" height="14" style="vertical-align:-2px"')} ${fmtDate(t.start_date, { weekday: true })} – ${fmtDate(t.end_date, { weekday: true })} · ${plural(t.nights, 'night')}
            · <a href="#/trips?user=${t.user_id}">${esc(t.traveller)}</a>${t.email ? ` <span class="muted">(${esc(t.email)})</span>` : ''}</div>
        </div>
        <div class="row">
          ${t.is_owner ? '' : `<button class="btn teal" id="copy-trip" title="Make your own editable copy of this trip">${ICON.plus} Copy trip</button>`}
          <button class="btn" id="print-trip" title="Print or save this plan as PDF">${ICON.print} Print</button>
          <button class="btn" id="edit-trip">${ICON.calendar} Reschedule</button>
          <button class="btn danger" id="del-trip">${ICON.trash} Cancel trip</button>
        </div>
      </div>
      <div class="trip-grid">
        <div>
          ${byStop.map((s, i) => `
            <div class="stop">
              <div class="stop-h"><span class="n">${i + 1}</span>
                <div class="grow"><h3>${esc(s.city)}, ${esc(s.country)}</h3>
                <div class="when">${fmtDate(s.arrival_date, { weekday: true })} ${fmtTime(s.arrival_date)} → ${fmtDate(s.departure_date, { weekday: true })} ${fmtTime(s.departure_date)} · ${plural(nightsBetween(s.arrival_date, s.departure_date), 'night')}</div></div>
                <button class="btn sm teal" data-book="${s.destination_id}">${ICON.plus} Book</button>
                <a class="btn sm" style="background:rgba(255,255,255,.1);color:#fff;border-color:transparent;text-decoration:none" href="#/explore/${s.destination_id}" title="Browse ${esc(s.city)} on the map">Map</a>
                <button class="btn sm ghost" style="color:#fff" data-rmstop="${s.destination_id}" title="Remove this stop">${ICON.trash}</button>
              </div>
              <div class="stop-b">${stopBody(s, t)}</div>
            </div>`).join('') || '<div class="empty">This trip has no stops.</div>'}
          <button class="btn" id="add-stop">${ICON.plus} Add a stop</button>
        </div>
        <div style="display:grid;gap:18px;align-content:start">
          ${t.can_edit ? shareCard(t) : ''}
          <div class="trip-map"><div class="map" id="trip-map"></div></div>
          <div class="card">
            <div class="card-h"><h3 class="grow">Cost estimate</h3><span class="muted small">CAD</span></div>
            <div class="card-b">${costTable(t.cost)}</div>
            <div class="qnote">Computed in SQL with <code>GROUP BY city, type WITH ROLLUP</code>: hotels are nights × nightly rate, activities are price × party size. Restaurants have no price in the schema.</div>
          </div>
          ${total ? '' : ''}
        </div>
      </div>
    </div>`;

  detail.classList.toggle('readonly', !t.can_edit);
  if (t.can_edit) wireShare(detail, t);
  detail.querySelector('#edit-trip').addEventListener('click', () => editTripForm(t, { onSaved: () => { openTrip(t.trip_id); loadList(); } }));
  detail.querySelector('#print-trip').addEventListener('click', () => window.print());
  detail.querySelector('#copy-trip')?.addEventListener('click', () => (!loggedIn()
    ? openLogin('Log in or create an account to copy this trip and make it your own.')
    : copyTripForm(t, { onSaved: (c) => { location.hash = `#/trips/${tripSeg(c)}`; loadList(); } })));
  detail.querySelector('#del-trip').addEventListener('click', () => cancelTrip(t));
  detail.querySelector('#add-stop').addEventListener('click', () => addStopForm(t, { onSaved: () => { openTrip(t.trip_id); loadList(); } }));
  detail.querySelectorAll('[data-book]').forEach((b) => b.addEventListener('click', () => pickPlace(t, Number(b.dataset.book))));
  detail.querySelectorAll('[data-rmstop]').forEach((b) => b.addEventListener('click', () => removeStop(t, Number(b.dataset.rmstop))));
  detail.querySelectorAll('[data-rmbk]').forEach((b) => b.addEventListener('click', () => removeBooking(t, Number(b.dataset.rmbk))));
  detail.querySelectorAll('[data-editbk]').forEach((b) => b.addEventListener('click', () => {
    const bk = t.bookings.find((x) => x.attraction_id === Number(b.dataset.editbk));
    bookingForm({ trip: t, place: bk, booking: bk, onSaved: () => openTrip(t.trip_id) });
  }));
  detail.querySelectorAll('[data-bookday]').forEach((b) => b.addEventListener('click', (e) => {
    e.stopPropagation();
    pickPlace(t, Number(b.dataset.dest), { day: b.dataset.bookday || null, type: b.dataset.type || '' });
  }));
  detail.querySelectorAll('.day-h[data-day]').forEach((h) => {
    h.addEventListener('click', () => focusDay(h.dataset.day));
    h.addEventListener('mouseenter', () => focusDay(h.dataset.day, false));
    h.addEventListener('mouseleave', () => focusDay(null, false));
  });
  drawTripMap(t);
}

// Privacy: public or private, plus the travellers it is shared with (by email).
function shareCard(t) {
  return `<div class="card">
    <div class="card-h"><h3 class="grow">Who can see this trip</h3></div>
    <div class="card-b share-box">
      <div class="chips" id="vis-chips">
        <span class="chip ${t.visibility === 'private' ? 'on hotel' : ''}" data-vis="private">🔒 Private</span>
        <span class="chip ${t.visibility === 'public' ? 'on hotel' : ''}" data-vis="public">🌍 Public</span>
      </div>
      <p class="muted small" style="margin:0">${t.visibility === 'private'
        ? 'Only you, the people below and admins can see it.'
        : 'Anyone can see it. Only you (and admins) can change it.'}</p>
      <form class="row" id="share-form" novalidate>
        <input class="input grow" id="share-user" type="email" placeholder="Share with someone's email" autocomplete="off" autocapitalize="off" spellcheck="false">
        <button class="btn sm teal" type="submit">Share</button>
      </form>
      <div class="share-list">${(t.shares || []).map((u) => `<span class="share-chip">${esc(u.email)}
        <button type="button" data-unshare="${u.user_id}" title="Stop sharing with ${esc(u.email)}">×</button></span>`).join('')
        || '<span class="muted small">Not shared with anyone yet.</span>'}</div>
    </div></div>`;
}

function wireShare(detail, t) {
  const done = (trip, msg) => { toast(msg); openTrip(trip.trip_id); loadList(); };
  detail.querySelectorAll('[data-vis]').forEach((c) => c.addEventListener('click', async () => {
    if (c.dataset.vis === t.visibility) return;
    try { done(await put(`/api/trips/${t.trip_id}/visibility`, { visibility: c.dataset.vis }), c.dataset.vis === 'private' ? 'Trip is now private.' : 'Trip is now public.'); } catch (e) { toast(e.message, 'err'); }
  }));
  const inp = detail.querySelector('#share-user');
  typeahead(inp, {
    fetcher: async (q) => (await get(`/api/users?q=${encodeURIComponent(q)}&limit=8`)).filter((u) => u.user_id !== t.user_id),
    render: (u) => `<div class="grow"><b>${esc(u.email)}</b> <span class="sub">${esc(u.name)}</span></div>`,
    onSelect: (u) => { inp.value = u.email; detail.querySelector('#share-form').requestSubmit(); },
    emptyText: 'No traveller with that email.',
  });
  detail.querySelector('#share-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = detail.querySelector('#share-user').value.trim();
    if (!email) return;
    try { done(await post(`/api/trips/${t.trip_id}/shares`, { email }), `Shared with ${email.toLowerCase()}.`); } catch (err) { toast(err.message, 'err'); }
  });
  detail.querySelectorAll('[data-unshare]').forEach((b) => b.addEventListener('click', async () => {
    try { done(await del(`/api/trips/${t.trip_id}/shares/${b.dataset.unshare}`), 'Stopped sharing.'); } catch (e) { toast(e.message, 'err'); }
  }));
}

function costTable(rows) {
  if (!rows.length) return '<p class="muted">No bookings yet, so nothing to add up.</p>';
  const out = [];
  for (const r of rows) {
    if (r.city === null) out.push(`<tr class="total"><td colspan="2">Trip total</td><td class="num">${r.items}</td><td class="num">${money(r.cost)}</td></tr>`);
    else if (r.type === null) out.push(`<tr class="sub"><td colspan="2">${esc(r.city)} subtotal</td><td class="num">${r.items}</td><td class="num">${money(r.cost)}</td></tr>`);
    else out.push(`<tr><td>${esc(r.city)}</td><td><span class="c-${r.type}" style="font-weight:600">${TYPE_PLURAL[r.type]}</span></td><td class="num">${r.items}</td><td class="num">${r.type === 'restaurant' ? '–' : money(r.cost)}</td></tr>`);
  }
  return `<table class="tbl"><thead><tr><th>City</th><th>Type</th><th class="num">Items</th><th class="num">Cost</th></tr></thead><tbody>${out.join('')}</tbody></table>`;
}

function drawTripMap(t) {
  const el = root.querySelector('#trip-map');
  if (state.map) { state.map.remove(); state.map = null; }
  state.map = createMap(el, { minZoom: 1 });
  const group = L.featureGroup().addTo(state.map);
  state.days = new Map();
  const pts = t.stops.map((s) => [s.latitude, s.longitude]);
  if (pts.length > 1) L.polyline(pts, { color: '#0b3b4f', weight: 2, opacity: 0.5, dashArray: '6 8' }).addTo(group);
  t.stops.forEach((s, i) => L.marker([s.latitude, s.longitude], { icon: stopIcon(i + 1), zIndexOffset: 500 })
    .bindTooltip(`<b>${esc(s.city)}</b><br>${fmtDate(s.arrival_date)} – ${fmtDate(s.departure_date)}`).addTo(group));
  const located = t.bookings.filter((b) => b.latitude !== null);
  located.filter((b) => b.type === 'hotel').forEach((b) => L.marker([b.latitude, b.longitude], { icon: pinIcon('hotel', { size: 26 }) })
    .bindTooltip(`<b>${esc(b.name)}</b><br>Stay ${fmtDate(b.start)} – ${fmtDate(b.end)}`).addTo(group));
  // Each day: numbered stops joined in time order, starting from that night's hotel.
  const byDay = new Map();
  located.filter((b) => b.type !== 'hotel').forEach((b) => {
    const d = b.start.slice(0, 10);
    if (!byDay.has(d)) byDay.set(d, []);
    byDay.get(d).push(b);
  });
  for (const [d, list] of byDay) {
    const color = dayColor(t, d);
    const layer = L.featureGroup().addTo(group);
    const hotel = located.find((h) => h.type === 'hotel' && h.destination_id === list[0].destination_id && h.start.slice(0, 10) <= d && h.end.slice(0, 10) >= d);
    const path = (hotel ? [hotel, ...list] : list).map((b) => [b.latitude, b.longitude]);
    if (path.length > 1) L.polyline(path, { color, weight: 4, opacity: 0.85 }).addTo(layer);
    list.forEach((b, i) => L.marker([b.latitude, b.longitude], {
      icon: L.divIcon({ className: '', iconSize: [24, 24], iconAnchor: [12, 12], html: `<div class="day-pin" style="background:${color}">${i + 1}</div>` }),
      zIndexOffset: 300,
    }).bindTooltip(`<b>Day ${dayIndex(t, d) + 1} · ${i + 1}. ${esc(b.name)}</b><br>${fmtTime(b.start)}–${fmtTime(b.end)}`).addTo(layer));
    state.days.set(d, layer);
  }
  state.tripBounds = null;
  setTimeout(() => {
    state.map.invalidateSize();
    if (group.getLayers().length) {
      state.tripBounds = group.getBounds().pad(0.2);
      state.map.fitBounds(state.tripBounds, { maxZoom: 14 });
    }
  }, 50);
}

/** Highlight one day's route (dim the others); zoom to it when clicked. */
function focusDay(day, zoom = true) {
  if (!state.days) return;
  for (const [d, layer] of state.days) {
    const on = !day || d === day;
    layer.eachLayer((l) => {
      if (l.setStyle) l.setStyle({ opacity: on ? 0.85 : 0.12 });
      else if (l.setOpacity) l.setOpacity(on ? 1 : 0.25);
    });
  }
  root.querySelectorAll('.day-h').forEach((h) => h.classList.toggle('on', h.dataset.day === day));
  const layer = day && state.days.get(day);
  if (zoom && layer) {
    state.map.flyToBounds(layer.getBounds().pad(0.35), { maxZoom: 16, duration: 0.6 });
    root.querySelector('.trip-map').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
}

async function pickPlace(trip, destinationId, { day = null, type: startType = '' } = {}) {
  const { modal } = await import('./ui.js');
  const stop = trip.stops.find((s) => s.destination_id === destinationId);
  let type = startType;
  const m = modal({
    title: day ? `Plan ${fmtDate(day, { weekday: true, year: false })} in ${stop.city}` : `Book something in ${stop.city}`,
    wide: true,
    body: `
      <div class="row" style="margin-bottom:10px">
        <div class="chips" data-types>
          ${['', 'hotel', 'restaurant', 'activity'].map((t) => `<span class="chip ${t || 'hotel'} ${t === type ? 'on' : ''}" data-t="${t}">${t ? TYPE_PLURAL[t] : 'Everything'}</span>`).join('')}
        </div>
        <div class="grow"><input class="input" data-q placeholder="Filter by name"></div>
      </div>
      <p class="muted small">Places in ${esc(stop.city)} this trip has not booked yet (a JOIN with <code>trip_destination</code> plus <code>NOT EXISTS</code> on <code>trip_attraction</code>).</p>
      <div data-list style="max-height:50vh;overflow:auto;border:1px solid var(--line);border-radius:12px"><div class="loading"><span class="spinner"></span></div></div>`,
  });
  let items = [];
  const box = m.root.querySelector('[data-list]');
  const qIn = m.root.querySelector('[data-q]');
  const draw = () => {
    const q = qIn.value.trim().toLowerCase();
    const shown = items.filter((p) => !q || p.name.toLowerCase().includes(q));
    box.innerHTML = shown.length ? shown.map((p) => `
      <div class="place" data-id="${p.attraction_id}">${placeThumb(p)}
        <div class="grow"><div class="name">${esc(p.name)}</div><div class="meta">${stars(p.rating)} · ${subLabel(p)}</div></div>
        <div class="price">${p.type === 'hotel' ? `${money(p.hotel_price)}<small>per night</small>` : p.type === 'activity' ? `${money(p.activity_price)}<small>${Number(p.activity_price) ? 'per person' : ''}</small>` : ''}</div>
      </div>`).join('') : '<div class="empty">Everything here is already booked, or nothing matches.</div>';
  };
  const load = async () => {
    items = await get(`/api/trips/${trip.trip_id}/bookable?destination_id=${destinationId}${type ? `&type=${type}` : ''}`);
    draw();
  };
  m.root.querySelectorAll('[data-types] .chip').forEach((c) => c.addEventListener('click', () => {
    m.root.querySelectorAll('[data-types] .chip').forEach((x) => x.classList.remove('on'));
    c.classList.add('on');
    type = c.dataset.t;
    load();
  }));
  qIn.addEventListener('input', draw);
  box.addEventListener('click', (e) => {
    const el = e.target.closest('[data-id]');
    if (!el) return;
    const place = items.find((p) => p.attraction_id === Number(el.dataset.id));
    m.close();
    bookingForm({ trip, place, day, onSaved: () => { openTrip(trip.trip_id); loadList(); } });
  });
  load();
}

async function cancelTrip(t) {
  const ok = await confirmBox({
    title: `Cancel ${t.trip_name}?`,
    message: `This deletes trip #${t.trip_id}. Its <b>${plural(t.stops.length, 'stop')}</b> and <b>${plural(t.bookings.length, 'booking')}</b> are removed automatically by <code>ON DELETE CASCADE</code>.`,
    confirmLabel: 'Cancel trip',
  });
  if (!ok) return;
  try {
    const r = await del(`/api/trips/${t.trip_id}`);
    toast(`Cancelled ${r.trip_name}: removed ${plural(r.stops, 'stop')} and ${plural(r.bookings, 'booking')} (${r.rows_left_after_cascade} rows left).`);
    state.trip = null;
    await loadList();
    location.hash = '#/trips';
    const first = state.trips[0];
    if (first) openTrip(first.trip_id); else renderEmptyDetail();
  } catch (e) { toast(e.message, 'err'); }
}

async function removeStop(t, destId) {
  const s = t.stops.find((x) => x.destination_id === destId);
  const n = t.bookings.filter((b) => b.destination_id === destId).length;
  if (t.stops.length === 1) { toast('A trip needs at least one stop. Cancel the trip instead.', 'err', { sql: false }); return; }
  const ok = await confirmBox({
    title: `Remove ${s.city} from this trip?`,
    message: n ? `Its <b>${plural(n, 'booking')}</b> in ${esc(s.city)} will be cancelled too.` : 'Nothing is booked there yet.',
    confirmLabel: 'Remove stop',
  });
  if (!ok) return;
  try {
    const r = await del(`/api/trips/${t.trip_id}/stops/${destId}`);
    toast(`Removed ${s.city}${r.bookings_cancelled ? ` and ${plural(r.bookings_cancelled, 'booking')}` : ''}.`);
    openTrip(t.trip_id);
    loadList();
  } catch (e) { toast(e.message, 'err'); }
}

async function removeBooking(t, aid) {
  const b = t.bookings.find((x) => x.attraction_id === aid);
  const ok = await confirmBox({ title: 'Remove booking?', message: `Remove <b>${esc(b.name)}</b> from ${esc(t.trip_name)}?`, confirmLabel: 'Remove' });
  if (!ok) return;
  try {
    await del(`/api/trips/${t.trip_id}/bookings/${aid}`);
    toast(`Removed ${b.name}.`);
    openTrip(t.trip_id);
    loadList();
  } catch (e) { toast(e.message, 'err'); }
}
