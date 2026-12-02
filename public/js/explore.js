// Explore page: world map of cities -> pick a city -> its hotels, restaurants
// and activities as pins + a filterable list. Add, edit, move and remove
// places; book any place onto a trip.
import {
  get, del, patch, esc, toast, ICON, TYPE_LABEL, TYPE_PLURAL, money, stars, placeIcon, priceLabel, subLabel,
  confirmBox, plural, typeahead, fmtRange, skeleton, emptyState, placeThumb, kindLine, citySlug, placeSeg, idFrom, slug,
} from './ui.js';
import { createMap, pinIcon, cityIcon, countryIcon } from './map.js';
import { placeForm, addToTrip, newTripForm, cityForm } from './dialogs.js';
import { createOsmLayer } from './osmlayer.js';

const isShowcase = (d) => d && d.city === 'London' && d.country === 'Canada';
const isPlaced = (d) => d && d.map_detail === 'placed';

const state = {
  map: null,
  cities: [],
  cityLayer: null,
  placeLayer: null,
  areaLayer: null,
  city: null,             // selected destination (with stats)
  places: [],
  markers: new Map(),     // attraction_id -> marker
  filters: { types: new Set(['hotel', 'restaurant', 'activity']), min_rating: '', max_price: '', q: '', sort: 'rating' },
  mode: null,             // null | 'add-place' | 'add-city' | 'move'
  moving: null,
};

let root;

export function mountExplore(el) {
  root = el;
  root.innerHTML = `
    <div class="sidebar">
      <div class="pad" style="border-bottom:1px solid var(--line)">
        <div class="search">${ICON.search}<input class="input" id="city-search" placeholder="Search a city or country… try “London”" autocomplete="off"><span class="kbd-hint">/</span></div>
      </div>
      <div class="scroll" id="side"></div>
    </div>
    <div class="mapwrap">
      <div id="map"></div>
      <div class="map-banner hidden" id="banner"></div>
      <div class="map-legend hidden" id="legend">
        <span><i style="background:var(--hotel)"></i>Hotel</span>
        <span><i style="background:var(--restaurant)"></i>Restaurant</span>
        <span><i style="background:var(--activity)"></i>Activity</span>
      </div>
      <div class="map-note hidden" id="map-note"></div>
    </div>`;

  state.map = createMap(root.querySelector('#map'));
  state.cityLayer = L.layerGroup().addTo(state.map);
  // Nearby pins merge into a bubble showing the mix of types; they split
  // apart as you zoom in (and never cluster at street level).
  state.placeLayer = L.markerClusterGroup({
    maxClusterRadius: 32,
    disableClusteringAtZoom: 16,
    showCoverageOnHover: false,
    spiderfyOnMaxZoom: true,
    iconCreateFunction: clusterIcon,
  }).addTo(state.map);
  state.nearbyLayer = L.layerGroup().addTo(state.map);
  state.areaLayer = L.layerGroup().addTo(state.map);
  state.map.on('click', onMapClick);
  // Zoomed far out the map shows one bubble per country; zoom in for every city.
  let wasCountryView = null;
  state.map.on('zoomend', () => {
    const now = countryView();
    if (now !== wasCountryView) { wasCountryView = now; drawCities(); }
  });
  state.osm = createOsmLayer(state.map, { getCity: () => state.city, onImported: (row) => reloadCity(row.attraction_id) });

  typeahead(root.querySelector('#city-search'), {
    fetcher: async (q) => {
      const ql = q.toLowerCase();
      const qs = slug(q);
      // Whole countries first ("All of Canada"), then the matching cities.
      const counts = new Map();
      for (const c of state.cities) counts.set(c.country, (counts.get(c.country) || 0) + 1);
      const countries = [...counts].filter(([name, n]) => n > 1 && qs && slug(name).includes(qs))
        .sort((a, b) => (slug(b[0]).startsWith(qs) - slug(a[0]).startsWith(qs)) || b[1] - a[1])
        .slice(0, 3).map(([country, n]) => ({ kind: 'country', country, n }));
      const cities = state.cities.filter((c) => c.city.toLowerCase().includes(ql) || c.country.toLowerCase().includes(ql))
        .sort((a, b) => (isShowcase(b) - isShowcase(a)) || (a.city.toLowerCase().startsWith(ql) ? -1 : 1))
        .slice(0, 12);
      return [...countries, ...cities];
    },
    render: (d) => d.kind === 'country'
      ? `${ICON.search}<div class="grow"><b>All of ${esc(d.country)}</b></div><span class="sub">${d.n} ${d.n === 1 ? 'city' : 'cities'}</span>`
      : `${ICON.pin}<div class="grow"><b>${esc(d.city)}</b> <span class="sub">${esc(d.country)}</span></div>
      ${isShowcase(d) ? '<span class="showcase-badge">SHOWCASE</span>' : isPlaced(d) ? '<span class="tag teal">PLACED</span>' : `<span class="sub">${d.attractions} places</span>`}`,
    onSelect: (d) => {
      root.querySelector('#city-search').value = '';
      location.hash = d.kind === 'country' ? `#/explore/country/${slug(d.country)}` : `#/explore/${citySlug(d)}`;
    },
    emptyText: 'No city matches. You can add one from the world view.',
  });

  state.citiesLoaded = loadCities();
}

/** Called by the router: #/explore or #/explore/<city>[/<place>], where <city> is
 *  "london-canada" (or an old numeric id) and <place> is "royal-ontario-museum-181" (or "181"). */
export async function showExplore(params = [], query = {}) {
  setTimeout(() => state.map.invalidateSize(), 0);
  if (params[0] === 'country' && params[1]) { await state.citiesLoaded; showCountry(params[1]); return; }
  let cityId = /^\d+$/.test(params[0] || '') ? Number(params[0]) : null;
  if (params[0] && !cityId) {
    await state.citiesLoaded;
    cityId = state.cities.find((d) => citySlug(d) === params[0])?.destination_id ?? -1; // -1: unknown name, shows "not found"
  }
  const placeId = idFrom(params[1]);
  if (cityId && (!state.city || state.city.destination_id !== cityId)) openCity(cityId, placeId);
  else if (cityId && placeId) focusPlace(placeId);
  else if (!cityId && query.country) { history.replaceState(null, '', `#/explore/country/${slug(query.country)}`); await state.citiesLoaded; showCountry(query.country); }
  else if (!cityId && state.city) closeCity();
  else if (!cityId && state.country) { state.country = null; renderWorldSidebar(); drawCities(); state.map.flyTo([30, 0], 2, { duration: 0.8 }); }
}

async function loadCities() {
  try {
    state.cities = await get('/api/destinations');
  } catch (e) {
    root.querySelector('#side').innerHTML = emptyState({ title: 'No cities to show', text: esc(e.message), action: 'Try again', actionId: 'cities-retry', pad: 60 });
    root.querySelector('#cities-retry').addEventListener('click', loadCities);
    return;
  }
  drawCities();
  if (!state.city) renderWorldSidebar();
}

// Below this zoom the world map groups cities into one bubble per country.
const COUNTRY_ZOOM = 4;
const countryView = () => state.map.getZoom() < COUNTRY_ZOOM;

function drawCities() {
  state.cityLayer.clearLayers();
  if (state.city) return; // inside a city the bubbles would cover its pins
  let cities = state.cities;
  if (countryView()) {
    const groups = new Map();
    for (const d of state.cities) {
      if (!groups.has(d.country)) groups.set(d.country, []);
      groups.get(d.country).push(d);
    }
    cities = [];
    for (const [country, list] of groups) {
      // The country being looked at keeps its city pins.
      if (country === state.country) { cities.push(...list); continue; }
      const lat = list.reduce((s, c) => s + Number(c.latitude), 0) / list.length;
      const lng = list.reduce((s, c) => s + Number(c.longitude), 0) / list.length;
      const places = list.reduce((s, c) => s + c.attractions, 0);
      state.cityLayer.addLayer(L.marker([lat, lng], { icon: countryIcon(list.length), riseOnHover: true })
        .bindTooltip(`<b>${esc(country)}</b><br>${list.length} ${list.length === 1 ? 'city' : 'cities'} · ${places} places<br><span class="muted">Click to see ${list.length === 1 ? 'it' : 'them'}</span>`, { direction: 'top', offset: [0, -12] })
        .on('click', () => (location.hash = `#/explore/country/${slug(country)}`)));
    }
  }
  for (const d of cities) {
    const m = L.marker([d.latitude, d.longitude], { icon: cityIcon(d, isShowcase(d)), riseOnHover: true, zIndexOffset: isShowcase(d) ? 1000 : 0 })
      .bindTooltip(`<b>${esc(d.city)}</b>, ${esc(d.country)}<br>${d.hotels} hotels · ${d.restaurants} restaurants · ${d.activities} activities`, { direction: 'top', offset: [0, -10] })
      .on('click', () => (location.hash = `#/explore/${citySlug(d)}`));
    state.cityLayer.addLayer(m);
  }
}

function renderWorldSidebar() {
  const side = root.querySelector('#side');
  const showcase = state.cities.find(isShowcase);
  const popular = [...state.cities].sort((a, b) => b.trips - a.trips).slice(0, 6);
  const placed = state.cities.filter((d) => isPlaced(d) && !isShowcase(d));
  const totals = state.cities.reduce((t, c) => ({ h: t.h + c.hotels, r: t.r + c.restaurants, a: t.a + c.activities }), { h: 0, r: 0, a: 0 });
  side.innerHTML = `
    <div class="pad">
      <h1>Where to next?</h1>
      <p class="muted" style="margin:6px 0 14px">${state.cities.length} cities, ${totals.h} hotels, ${totals.r} restaurants and ${totals.a} activities. Search above or click a bubble on the map.</p>
      ${showcase ? `
      <div class="card" style="overflow:hidden;cursor:pointer" id="showcase-card">
        <div class="city-hero" style="padding:16px">
          <span class="showcase-badge">★ SHOWCASE CITY</span>
          <h2 style="color:#fff;margin-top:8px">London, Ontario</h2>
          <div class="country">Canada · home of Western University</div>
          <p style="margin:8px 0 0;color:#d7ecf0;line-height:1.45">Every hotel, restaurant and activity is hand-placed on the map, with demo trips you can edit.</p>
          <div class="stats">
            <div class="stat"><b>${showcase.hotels}</b><span>hotels</span></div>
            <div class="stat"><b>${showcase.restaurants}</b><span>restaurants</span></div>
            <div class="stat"><b>${showcase.activities}</b><span>activities</span></div>
            <div class="stat"><b>${showcase.trips}</b><span>trips</span></div>
          </div>
        </div>
      </div>` : ''}
      <h3 style="margin:20px 0 4px">Explore on real streets</h3>
      <p class="muted small" style="margin:0 0 8px">Every place in these cities sits in a real neighbourhood.</p>
      <div class="chips">${placed.map((d) => `<span class="chip" data-city="${d.destination_id}">${ICON.pin.replace('<svg', '<svg width="12" height="12"')}${esc(d.city)}</span>`).join('')}</div>
      <h3 style="margin:20px 0 8px">Most visited</h3>
    </div>
    ${popular.map((d) => `
      <div class="place" data-city="${citySlug(d)}">
        <div class="ico" style="background:var(--sand-2);color:var(--ink)">${ICON.pin}</div>
        <div class="grow"><div class="name">${esc(d.city)}</div><div class="meta">${esc(d.country)} · ${d.attractions} places</div></div>
        <div class="price">${d.trips}<small>trips</small></div>
      </div>`).join('')}
    <div class="pad">
      <button class="btn" id="add-city">${ICON.plus} Add a city to the map</button>
    </div>`;
  side.querySelector('#showcase-card')?.addEventListener('click', () => (location.hash = `#/explore/${citySlug(showcase)}`));
  side.querySelectorAll('[data-city]').forEach((el) => el.addEventListener('click', () => (location.hash = `#/explore/${el.dataset.city}`)));
  side.querySelector('#add-city').addEventListener('click', () => setMode('add-city'));
}

async function openCity(id, focusId) {
  setMode(null);
  const city = await get(`/api/destinations/${id}`).catch((e) => { toast(e.message, 'err'); return null; });
  if (!city) {
    // Unknown city in the link: fall back to the world view instead of a stale city.
    if (state.city) closeCity();
    if (location.hash !== '#/explore') history.replaceState(null, '', '#/explore');
    return;
  }
  state.city = city;
  setUrl();
  state.cityLayer.clearLayers();
  root.querySelector('#legend').classList.remove('hidden');
  const note = root.querySelector('#map-note');
  note.classList.toggle('hidden', isPlaced(city));
  note.textContent = 'Pins in this city are placed approximately near the centre (not on their real streets). Use “Move pin” to fix one, or try a city marked PLACED.';
  state.map.flyTo([city.latitude, city.longitude], 13, { duration: 0.8 });
  renderCitySidebar();
  state.osm.setVisible(true);
  await loadPlaces();
  const b = state.placeLayer.getBounds();
  if (!focusId && b.isValid()) state.map.flyToBounds(b.pad(0.12), { maxZoom: 15, duration: 0.6 });
  if (focusId) focusPlace(focusId);
  drawAreas();
}

// Neighbourhood names on the map (only meaningful where pins are hand-placed).
async function drawAreas() {
  state.areaLayer.clearLayers();
  if (!isPlaced(state.city)) return;
  const areas = await get(`/api/destinations/${state.city.destination_id}/areas`).catch(() => []);
  // Own pane under the pins so neighbourhood names never cover a marker.
  if (!state.map.getPane('areas')) {
    const pane = state.map.createPane('areas');
    pane.style.zIndex = 450;
    pane.style.pointerEvents = 'none';
  }
  for (const a of areas) {
    L.tooltip({ permanent: true, direction: 'center', className: 'area-label', interactive: false, pane: 'areas' })
      .setLatLng([a.latitude + 0.0025, a.longitude]).setContent(a.area).addTo(state.areaLayer);
  }
}

/** #/explore/country/canada: fit the map to that country's cities and list them. */
function showCountry(key) {
  const list = state.cities.filter((c) => slug(c.country) === slug(key)).sort((a, b) => a.city.localeCompare(b.city));
  if (!list.length) { history.replaceState(null, '', '#/explore'); toast(`No cities found for “${key}”.`, 'err'); return; }
  if (state.city) closeCity({ fly: false });
  state.country = list[0].country;
  drawCities(); // its own cities show as pins even while zoomed out
  state.map.flyToBounds(L.latLngBounds(list.map((c) => [c.latitude, c.longitude])).pad(0.15), { maxZoom: 10, duration: 0.8 });
  const t = list.reduce((s, c) => ({ h: s.h + c.hotels, r: s.r + c.restaurants, a: s.a + c.activities }), { h: 0, r: 0, a: 0 });
  const side = root.querySelector('#side');
  side.innerHTML = `
    <div class="pad">
      <button class="btn sm" id="back-world">← All cities</button>
      <h1 style="margin-top:12px">${esc(state.country)}</h1>
      <p class="muted" style="margin:6px 0 10px">${list.length} ${list.length === 1 ? 'city' : 'cities'}, ${t.h} hotels, ${t.r} restaurants and ${t.a} activities. Click a city to explore it.</p>
    </div>
    ${list.map((d) => `
      <div class="place" data-city="${citySlug(d)}">
        <div class="ico" style="background:var(--sand-2);color:var(--ink)">${ICON.pin}</div>
        <div class="grow"><div class="name">${esc(d.city)}</div><div class="meta">${d.hotels} hotels · ${d.restaurants} restaurants · ${d.activities} activities</div></div>
        ${isShowcase(d) ? '<span class="showcase-badge">SHOWCASE</span>' : isPlaced(d) ? '<span class="tag teal">PLACED</span>' : ''}
      </div>`).join('')}`;
  side.querySelector('#back-world').addEventListener('click', () => (location.hash = '#/explore'));
  side.querySelectorAll('[data-city]').forEach((el) => el.addEventListener('click', () => (location.hash = `#/explore/${el.dataset.city}`)));
}

function closeCity({ fly = true } = {}) {
  setMode(null);
  state.city = null;
  state.places = [];
  state.placeLayer.clearLayers();
  state.nearbyLayer.clearLayers();
  state.areaLayer.clearLayers();
  state.markers.clear();
  root.querySelector('#legend').classList.add('hidden');
  root.querySelector('#map-note').classList.add('hidden');
  state.osm.setVisible(false);
  drawCities();
  state.country = null;
  if (fly) state.map.flyTo([30, 0], 2, { duration: 0.8 });
  renderWorldSidebar();
}

function renderCitySidebar() {
  const c = state.city;
  const f = state.filters;
  const side = root.querySelector('#side');
  side.innerHTML = `
    <div class="city-hero">
      <div class="row"><button class="back" id="back">← All cities</button><div class="spacer"></div>${isShowcase(c) ? '<span class="showcase-badge">★ SHOWCASE</span>' : isPlaced(c) ? '<span class="showcase-badge" style="background:var(--teal);color:var(--ink)">REAL NEIGHBOURHOODS</span>' : '<span class="tag" style="background:rgba(255,255,255,.12);color:#cfe3ea">approximate pins</span>'}</div>
      <h1 style="margin-top:10px">${esc(c.city)}</h1>
      <div class="country">${esc(c.country)}</div>
      <div class="stats">
        <div class="stat"><b>${c.hotels}</b><span>hotels</span></div>
        <div class="stat"><b>${c.restaurants}</b><span>restaurants</span></div>
        <div class="stat"><b>${c.activities}</b><span>activities</span></div>
        <div class="stat"><b>${c.trips}</b><span>trips</span></div>
      </div>
      <div class="row" style="margin-top:12px;color:#cfe3ea;font-size:12px">
        <span>Avg rating <b style="color:#fff">${c.avg_rating ?? '–'}</b></span>
        ${c.min_hotel ? `<span>· Hotels <b style="color:#fff">${money(c.min_hotel)}–${money(c.max_hotel)}</b>/night</span>` : ''}
      </div>
      <div class="row" style="margin-top:14px">
        <button class="btn primary sm" id="add-place">${ICON.plus} Add a place</button>
        <button class="btn sm" id="plan-here" style="background:rgba(255,255,255,.12);color:#fff;border-color:transparent">${ICON.trip} Plan a trip here</button>
        <a class="btn sm" href="#/trips?city=${c.destination_id}" style="background:rgba(255,255,255,.12);color:#fff;border-color:transparent;text-decoration:none" title="Trips that stop in ${esc(c.city)}">Trips here</a>
        ${c.trips === 0 ? `<button class="btn sm" id="rm-city" title="Remove this city" style="background:rgba(255,255,255,.12);color:#ffb4a6;border-color:transparent">${ICON.trash}</button>` : ''}
      </div>
    </div>
    <div class="filters">
      <div class="chips" id="type-chips">
        ${['hotel', 'restaurant', 'activity'].map((t) => `<span class="chip ${t} ${f.types.has(t) ? 'on' : ''}" data-t="${t}"><span class="sw" style="background:var(--${t})"></span>${TYPE_PLURAL[t]}</span>`).join('')}
      </div>
      <div class="row">
        <div class="grow"><input class="input" id="f-q" placeholder="Filter: name, cuisine, room…" value="${esc(f.q)}"></div>
      </div>
      <div class="row">
        <select class="input" id="f-rating" title="Minimum rating" style="width:auto">
          <option value="">Any rating</option>${[5, 4, 3, 2].map((r) => `<option value="${r}" ${String(f.min_rating) === String(r) ? 'selected' : ''}>${r}★ & up</option>`).join('')}
        </select>
        <input class="input" id="f-price" type="number" min="0" step="10" placeholder="Max $" value="${esc(f.max_price)}" title="Maximum price (hotel per night, activity per person)" style="width:90px">
        <select class="input" id="f-sort" style="width:auto" title="Sort">
          ${[['rating', 'Top rated'], ['popular', 'Most booked'], ['price_asc', 'Price ↑'], ['price_desc', 'Price ↓'], ['name', 'A–Z']]
            .map(([k, l]) => `<option value="${k}" ${f.sort === k ? 'selected' : ''}>${l}</option>`).join('')}
        </select>
      </div>
    </div>
    <div class="results-head"><b id="count">…</b><span class="muted small" id="count-sub"></span></div>
    <div id="list">${skeleton(7)}</div>`;

  side.querySelector('#back').addEventListener('click', () => (location.hash = '#/explore'));
  side.querySelector('#add-place').addEventListener('click', () => setMode('add-place'));
  side.querySelector('#rm-city')?.addEventListener('click', async () => {
    const ok = await confirmBox({ title: `Remove ${c.city}?`, message: `No trip stops in ${esc(c.city)}, so it can go. Its <b>${plural(c.attractions, 'place')}</b> will be deleted too.`, confirmLabel: 'Remove city' });
    if (!ok) return;
    try {
      const r = await del(`/api/destinations/${c.destination_id}`);
      toast(`Removed ${r.city} and ${plural(r.places_removed, 'place')}.`);
      await loadCities();
      location.hash = '#/explore';
    } catch (e) { toast(e.message, 'err'); }
  });
  side.querySelector('#plan-here').addEventListener('click', () => newTripForm({
    destination: c,
    onSaved: (trip) => (location.hash = `#/trips/${trip.trip_id}`),
  }));
  side.querySelectorAll('#type-chips .chip').forEach((ch) => ch.addEventListener('click', () => {
    const t = ch.dataset.t;
    if (f.types.has(t) && f.types.size === 1) { f.types = new Set(['hotel', 'restaurant', 'activity']); }
    else if (f.types.size === 3) { f.types = new Set([t]); }
    else if (f.types.has(t)) f.types.delete(t); else f.types.add(t);
    side.querySelectorAll('#type-chips .chip').forEach((x) => x.classList.toggle('on', f.types.has(x.dataset.t)));
    loadPlaces();
  }));
  let timer;
  const onInput = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      f.q = side.querySelector('#f-q').value.trim();
      f.min_rating = side.querySelector('#f-rating').value;
      f.max_price = side.querySelector('#f-price').value;
      f.sort = side.querySelector('#f-sort').value;
      if (f.max_price !== '' && Number(f.max_price) < 0) { side.querySelector('#f-price').value = ''; f.max_price = ''; }
      loadPlaces();
    }, 220);
  };
  ['#f-q', '#f-price'].forEach((s) => side.querySelector(s).addEventListener('input', onInput));
  ['#f-rating', '#f-sort'].forEach((s) => side.querySelector(s).addEventListener('change', onInput));
}

async function loadPlaces() {
  const c = state.city;
  const f = state.filters;
  const qs = new URLSearchParams({ destination_id: c.destination_id, type: [...f.types].join(','), sort: f.sort });
  if (f.min_rating) qs.set('min_rating', f.min_rating);
  if (f.max_price) qs.set('max_price', f.max_price);
  if (f.q) qs.set('q', f.q);
  try {
    state.places = await get(`/api/attractions?${qs}`);
  } catch (e) { toast(e.message, 'err'); return; }
  drawPlaces();
  renderList();
}

function drawPlaces() {
  // Small cities read better with every pin visible; only busy ones cluster.
  const cluster = state.places.length > 25;
  const want = cluster ? 16 : 1;
  if (state.placeLayer.options.disableClusteringAtZoom !== want) {
    state.map.removeLayer(state.placeLayer);
    state.placeLayer.clearLayers();
    state.placeLayer.options.disableClusteringAtZoom = want;
    state.placeLayer.addTo(state.map);
  }
  state.placeLayer.clearLayers();
  state.markers.clear();
  for (const p of state.places) {
    if (p.latitude === null) continue;
    const m = L.marker([p.latitude, p.longitude], { icon: pinIcon(p.type), riseOnHover: true, title: p.name, ptype: p.type });
    m.bindPopup(() => popupHtml(p), { maxWidth: 320, minWidth: 300, autoPanPaddingTopLeft: [20, 60] });
    m.on('popupopen', (e) => { wirePopup(e.popup, p); loadNearby(e.popup, p); loadPhotos(e.popup, p); setUrl(p); });
    m.on('popupclose', () => { state.nearbyLayer.clearLayers(); setUrl(); });
    m.on('mouseover', () => hl(p.attraction_id, true));
    m.on('mouseout', () => hl(p.attraction_id, false));
    state.placeLayer.addLayer(m);
    state.markers.set(p.attraction_id, m);
  }
}

function renderList() {
  const list = root.querySelector('#list');
  if (!list) return;
  const n = state.places.length;
  const counts = state.places.reduce((o, p) => ((o[p.type] = (o[p.type] || 0) + 1), o), {});
  root.querySelector('#count').textContent = plural(n, 'place');
  root.querySelector('#count-sub').textContent = Object.entries(counts).map(([t, k]) => `${k} ${(k === 1 ? TYPE_LABEL[t] : TYPE_PLURAL[t]).toLowerCase()}`).join(' · ');
  list.innerHTML = n ? state.places.map((p) => `
    <div class="place" data-id="${p.attraction_id}">
      ${placeThumb(p)}
      <div class="grow">
        <div class="name">${esc(p.name)}</div>
        <div class="meta">${stars(p.rating)} · ${subLabel(p)}</div>
        <div class="meta">${esc((p.address || '').split(',')[0])}${p.bookings ? ` · <span class="tag teal">${plural(p.bookings, 'booking')}</span>` : ' · <span class="tag coral">never booked</span>'}</div>
      </div>
      <div class="price">${priceLabel(p)}</div>
    </div>`).join('')
    : `<div class="empty"><img src="/brand/logo-mark.svg" alt=""><div>No places match these filters.</div>
       <button class="btn sm" style="margin-top:10px" id="clear-f">Clear filters</button></div>`;
  list.querySelectorAll('.place').forEach((el) => {
    const id = Number(el.dataset.id);
    el.addEventListener('click', () => focusPlace(id));
    el.addEventListener('mouseenter', () => hl(id, true));
    el.addEventListener('mouseleave', () => hl(id, false));
  });
  list.querySelector('#clear-f')?.addEventListener('click', () => {
    state.filters = { types: new Set(['hotel', 'restaurant', 'activity']), min_rating: '', max_price: '', q: '', sort: 'rating' };
    renderCitySidebar();
    loadPlaces();
  });
}

function hl(id, on) {
  const m = state.markers.get(id);
  const p = state.places.find((x) => x.attraction_id === id);
  if (m && p) { m.setIcon(pinIcon(p.type, { hl: on })); m.setZIndexOffset(on ? 2000 : 0); }
  root.querySelector(`.place[data-id="${id}"]`)?.classList.toggle('hl', on);
}

function clusterIcon(cluster) {
  const kids = cluster.getAllChildMarkers();
  const n = { hotel: 0, restaurant: 0, activity: 0 };
  kids.forEach((k) => { n[k.options.ptype] = (n[k.options.ptype] || 0) + 1; });
  const total = kids.length;
  let at = 0;
  const stops = ['hotel', 'restaurant', 'activity'].map((t) => {
    const from = (at / total) * 360;
    at += n[t];
    return `var(--${t}) ${from}deg ${(at / total) * 360}deg`;
  }).join(', ');
  const s = total < 10 ? 40 : total < 25 ? 48 : 56;
  return L.divIcon({
    className: '',
    iconSize: [s, s],
    html: `<div class="cluster" style="width:${s}px;height:${s}px;background:conic-gradient(${stops})"><span>${total}</span></div>`,
  });
}

/** Show the readable link for the open city (and place) without adding a history step. */
function setUrl(place = null) {
  if (!state.city || !location.hash.startsWith('#/explore')) return;
  const h = `#/explore/${citySlug(state.city)}${place ? `/${placeSeg(place)}` : ''}`;
  if (location.hash !== h) history.replaceState(null, '', h);
}

function focusPlace(id) {
  const m = state.markers.get(id);
  if (!m) return;
  root.querySelector(`.place[data-id="${id}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  // Zoom in far enough that the pin is not inside a cluster, then open it.
  state.placeLayer.zoomToShowLayer(m, () => {
    state.map.panTo(m.getLatLng(), { animate: true });
    setTimeout(() => m.openPopup(), 250);
  });
}

function relayout(popup) {
  if (!popup.isOpen()) return;
  popup._updateLayout?.();
  popup._updatePosition?.();
  popup._adjustPan?.();
}

/** Photo carousel with the credit and licence each Wikimedia photo requires. */
async function loadPhotos(popup, p) {
  const hero = popup.getElement()?.querySelector('[data-hero]');
  if (!hero) return;
  // Photos come from Wikimedia Commons the first time anyone opens this place.
  let photos = await get(`/api/attractions/${p.attraction_id}/photos`).catch(() => []);
  const placeholder = () => {
    hero.className = `pop-hero ph-${p.type}`;
    hero.innerHTML = `<div class="ph-ico">${ICON[p.type]}</div><div class="ph-txt">${esc(kindLine(p))}</div>`;
    relayout(popup);
  };
  if (!photos.length) { if (p.photo) placeholder(); return; }
  if (!p.photo) p.photo = photos[0].file_path; // list thumbnails pick it up on the next reload
  let i = 0;
  const show = () => {
    const ph = photos[i];
    hero.className = 'pop-hero';
    hero.innerHTML = `<img src="${esc(ph.file_path)}" alt="Photo of ${esc(p.name)}">
      ${photos.length > 1 ? `<button class="ph-nav prev" aria-label="Previous photo">‹</button><button class="ph-nav next" aria-label="Next photo">›</button><span class="ph-count">${i + 1}/${photos.length}</span>` : ''}
      ${ph.nearby ? '<span class="ph-near">Taken nearby</span>' : ''}
      <div class="cap"><a href="${esc(ph.source_page)}" target="_blank" rel="noopener">${esc(ph.credit)}</a> · ${esc(ph.license)} · Wikimedia Commons</div>`;
    hero.querySelector('.prev')?.addEventListener('click', (e) => { e.stopPropagation(); i = (i + photos.length - 1) % photos.length; show(); });
    hero.querySelector('.next')?.addEventListener('click', (e) => { e.stopPropagation(); i = (i + 1) % photos.length; show(); });
    // Commons unreachable or the file is gone: drop that photo.
    hero.querySelector('img').addEventListener('error', () => {
      photos = photos.filter((x) => x !== ph);
      if (!photos.length) placeholder(); else { i %= photos.length; show(); }
    });
  };
  show();
  relayout(popup);
}

async function loadNearby(popup, p) {
  const box = popup.getElement()?.querySelector('[data-nearby]');
  if (!box) return;
  try {
    const rows = await get(`/api/attractions/${p.attraction_id}/nearby?limit=5`);
    const walk = (m) => (m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1)} km`) + ` · ${Math.max(1, Math.round(m / 80))} min walk`;
    box.innerHTML = rows.length ? rows.map((r) => `
      <div class="nb" data-id="${r.attraction_id}"><i class="bg-${r.type}"></i><span class="grow">${esc(r.name)}</span><span class="muted">${walk(r.metres)}</span></div>`).join('')
      : '<div class="muted small">Nothing else here yet.</div>';
    box.querySelectorAll('[data-id]').forEach((el) => el.addEventListener('click', () => focusPlace(Number(el.dataset.id))));
    // Faint lines from this place to its neighbours.
    state.nearbyLayer.clearLayers();
    rows.forEach((r) => L.polyline([[p.latitude, p.longitude], [r.latitude, r.longitude]],
      { color: '#0b3b4f', weight: 1.5, opacity: 0.45, dashArray: '3 5', interactive: false }).addTo(state.nearbyLayer));
  } catch { box.innerHTML = ''; }
  // Content grew: re-layout and keep the whole popup on screen. (Not
  // popup.update(): that re-runs the content function and would wipe the
  // nearby list and the button handlers.)
  relayout(popup);
}

function popupHtml(p) {
  const facts = [];
  if (p.type === 'hotel') facts.push(['Room', esc(p.room_type)], ['Nightly rate', money(p.hotel_price)]);
  if (p.type === 'restaurant') facts.push(['Cuisine', esc(p.cuisine)], ['Style', esc(p.restaurant_type)]);
  if (p.type === 'activity') facts.push(['Price', `${money(p.activity_price)}${Number(p.activity_price) ? ' per person' : ''}`], ['Duration', `${Number(p.duration)} hours`]);
  facts.push(['Where', esc(p.address || '')]);
  if (p.street_address) facts.push(['Address', esc(p.street_address)]);
  if (p.opening_hours) facts.push(['Hours', esc(p.opening_hours)]);
  if (p.website && /^https?:\/\//.test(p.website)) facts.push(['Website', `<a href="${esc(p.website)}" target="_blank" rel="noopener">${esc(p.website.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '').slice(0, 34))}</a>`]);
  facts.push(['Booked', plural(p.bookings ?? 0, 'time')]);
  return `<div class="pop">
    <div class="pop-hero ${p.photo ? '' : `ph-${p.type}`}" data-hero>${p.photo
    ? `<img src="${esc(p.photo)}" alt="Photo of ${esc(p.name)}"><div class="cap">Loading credit…</div>`
    : `<div class="ph-ico">${ICON[p.type]}</div><div class="ph-txt">${esc(kindLine(p))}</div>`}</div>
    <div class="row"><span class="badge bg-${p.type}">${TYPE_LABEL[p.type]}</span>${stars(p.rating)}<span class="spacer"></span><span class="muted small">#${p.attraction_id}</span></div>
    <h3>${esc(p.name)}</h3>
    ${p.description ? `<div class="desc">${esc(p.description)}</div>` : ''}
    <dl class="facts">${facts.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>
    <div class="nb-h">Nearby</div>
    <div data-nearby class="nb-list"><span class="spinner" style="width:14px;height:14px"></span></div>
    <div class="actions">
      <button class="btn teal sm" data-act="book">${ICON.trip} Add to trip</button>
      <button class="btn sm" data-act="edit">${ICON.edit} Edit</button>
      <button class="btn sm" data-act="move">${ICON.move} Move pin</button>
      <button class="btn sm danger" data-act="delete">${ICON.trash} Remove</button>
    </div></div>`;
}

function wirePopup(popup, p) {
  const el = popup.getElement();
  el.querySelector('[data-act=book]').onclick = () => { popup.close(); addToTrip(p, { onSaved: () => loadPlaces() }); };
  el.querySelector('[data-act=edit]').onclick = () => {
    popup.close();
    placeForm({ place: p, onSaved: () => reloadCity(p.attraction_id) });
  };
  el.querySelector('[data-act=move]').onclick = () => { popup.close(); startMove(p); };
  el.querySelector('[data-act=delete]').onclick = () => { popup.close(); removePlace(p); };
}

async function removePlace(p) {
  const ok = await confirmBox({
    title: `Remove ${p.name}?`,
    message: `This deletes the ${TYPE_LABEL[p.type].toLowerCase()} from <b>${esc(p.city)}</b>: its <code>attraction</code> row, its <code>${p.type}</code> row and its <code>destination_attraction</code> link (ON DELETE CASCADE).`,
    confirmLabel: 'Remove',
  });
  if (!ok) return;
  try {
    await del(`/api/attractions/${p.attraction_id}`);
    toast(`Removed ${p.name}.`);
    reloadCity();
  } catch (e) {
    if (!e.needsForce) { toast(e.message, 'err'); return; }
    // Booked: the schema RESTRICTs the delete. Offer to cancel the bookings too.
    const force = await confirmBox({
      title: 'It is booked on trips',
      message: `${esc(e.message)} The database refuses to delete a place that itineraries still use (foreign key RESTRICT).<br><br>Remove it anyway and cancel those <b>${plural(e.bookings, 'booking')}</b>?`,
      confirmLabel: `Cancel ${plural(e.bookings, 'booking')} and remove`,
    });
    if (!force) return;
    const r = await del(`/api/attractions/${p.attraction_id}?force=1`).catch((err) => toast(err.message, 'err'));
    if (r) { toast(`Removed ${r.name} and cancelled ${plural(r.cancelled, 'booking')}.`); reloadCity(); }
  }
}

async function reloadCity(focusId) {
  const fresh = await get(`/api/destinations/${state.city.destination_id}`);
  state.city = fresh;
  const keep = state.filters;
  renderCitySidebar();
  state.filters = keep;
  await loadPlaces();
  loadCities();
  if (focusId) focusPlace(focusId);
}

// ---- Map modes: add place, add city, move pin ---------------------------------
function setMode(mode, text) {
  state.mode = mode;
  const banner = root.querySelector('#banner');
  const mapEl = root.querySelector('#map');
  mapEl.classList.toggle('placing', mode === 'add-place' || mode === 'add-city');
  if (!mode) { banner.classList.add('hidden'); return; }
  const msg = text || {
    'add-place': `Click the map where the new place is in ${esc(state.city?.city || '')}.`,
    'add-city': 'Click the map where the new city is.',
  }[mode];
  banner.innerHTML = `${ICON.pin}<span>${msg}</span><button class="btn sm" id="cancel-mode">Cancel</button>`;
  banner.classList.remove('hidden');
  banner.querySelector('#cancel-mode').onclick = () => cancelMove();
}

function onMapClick(e) {
  if (state.mode === 'add-place') {
    setMode(null);
    const ghost = L.marker(e.latlng, { icon: pinIcon('hotel', { ghost: true }) }).addTo(state.map);
    const m = placeForm({
      destination: state.city,
      latitude: e.latlng.lat,
      longitude: e.latlng.lng,
      onSaved: (saved) => { ghost.remove(); reloadCity(saved.attraction_id); },
    });
    const close = m.close;
    m.close = () => { close(); ghost.remove(); };
  } else if (state.mode === 'add-city') {
    setMode(null);
    cityForm({ latitude: e.latlng.lat, longitude: e.latlng.lng, onSaved: async (d) => {
      await loadCities();
      location.hash = `#/explore/${citySlug(d)}`;
    } });
  }
}

function startMove(p) {
  const m = state.markers.get(p.attraction_id);
  if (!m) return;
  if (state.map.getZoom() < 16) { state.map.setView(m.getLatLng(), 16); setTimeout(() => startMove(p), 450); return; }
  state.moving = { p, m, from: m.getLatLng() };
  m.dragging.enable();
  m.setIcon(pinIcon(p.type, { hl: true }));
  setMode('move', `Drag <b>${esc(p.name)}</b> to its new spot, then <button class="btn teal sm" id="save-move">Save position</button>`);
  root.querySelector('#save-move').onclick = async () => {
    const ll = m.getLatLng();
    try {
      await patch(`/api/attractions/${p.attraction_id}/location`, { latitude: ll.lat, longitude: ll.lng });
      p.latitude = ll.lat; p.longitude = ll.lng;
      toast(`Moved ${p.name}.`);
    } catch (e) { toast(e.message, 'err'); m.setLatLng(state.moving.from); }
    m.dragging.disable();
    m.setIcon(pinIcon(p.type));
    state.moving = null;
    setMode(null);
  };
}

function cancelMove() {
  if (state.moving) {
    const { m, from, p } = state.moving;
    m.setLatLng(from);
    m.dragging.disable();
    m.setIcon(pinIcon(p.type));
    state.moving = null;
  }
  setMode(null);
}

export { fmtRange };
