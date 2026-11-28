// Insights page: analytical queries over the whole database.
import { get, post, esc, money, stars, TYPE_LABEL, placeIcon, toast, confirmBox, plural, avatar } from './ui.js';

let root;
const TABLE_INFO = {
  app_user: 'Travellers', trip: 'Trips', attraction_photo: 'Place photos', trip_destination: 'Trip stops', trip_attraction: 'Bookings',
  destination: 'Cities', destination_attraction: 'City ↔ place links', attraction: 'All places',
  hotel: 'Hotels', restaurant: 'Restaurants', activity: 'Activities',
};

export function mountInsights(el) {
  root = el;
  root.innerHTML = `<div class="page"><div class="page-inner">
    <div class="page-title"><div class="grow"><h1>Insights</h1><p>Questions the database can answer. Each card is one SQL query; open the SQL console to see it.</p></div>
      <button class="btn" id="ins-refresh">Refresh</button></div>
    <div class="ins-grid">
      <div class="card span-12"><div class="card-h"><h3>The database at a glance</h3><span class="muted small">all 11 tables</span></div>
        <div class="card-b"><div class="tables" id="ins-tables"></div></div></div>
      <div class="card span-7"><div class="card-h"><h3 class="grow">Most visited cities</h3>
        <select class="input" id="lb-country" style="width:auto"><option value="">All countries</option></select></div>
        <div class="card-b" id="ins-leader"></div>
        <div class="qnote">Uses the <code>destination_traffic</code> view (trips per city) joined to bookings and ratings, <code>GROUP BY</code> city.</div></div>
      <div class="card span-5"><div class="card-h"><h3>Globetrotters</h3></div>
        <div class="card-b" id="ins-top"></div>
        <div class="qnote">Four-table join, <code>COUNT(DISTINCT country)</code> per traveller.</div></div>
      <div class="card span-6"><div class="card-h"><h3 class="grow">Hidden gems</h3>
        <select class="input" id="gem-rating" style="width:auto"><option value="5">5★ only</option><option value="4">4★ and up</option></select></div>
        <div class="card-b" id="ins-gems" style="max-height:420px;overflow:auto"></div>
        <div class="qnote">Highly rated places that no trip has booked: <code>NOT EXISTS (SELECT 1 FROM trip_attraction …)</code>.</div></div>
      <div class="card span-6"><div class="card-h"><h3>Prices by country</h3></div>
        <div class="card-b" id="ins-countries" style="max-height:420px;overflow:auto"></div>
        <div class="qnote"><code>GROUP BY country HAVING COUNT(hotels) ≥ 3</code>, compared with a scalar subquery for the global average hotel price.</div></div>
      <div class="card span-12"><div class="card-h"><h3 class="grow">Seasonal hotel pricing</h3><span class="tag coral">bulk UPDATE</span></div>
        <div class="card-b">
          <form class="row wrap" id="price-form" novalidate style="align-items:flex-end;gap:12px">
            <label class="field" style="margin:0;min-width:200px"><span>Country</span><select class="input" name="country" required></select></label>
            <label class="field" style="margin:0"><span>Hotels rated</span><select class="input" name="min_rating"><option value="1">Any rating</option><option value="3">3★ and up</option><option value="4" selected>4★ and up</option><option value="5">5★ only</option></select></label>
            <label class="field" style="margin:0;width:140px"><span>Change (%)</span><input class="input" type="number" name="percent" min="-50" max="100" step="0.5" value="10" required></label>
            <button class="btn primary" type="submit">Apply to hotels</button>
            <div class="grow muted" id="price-preview" style="min-width:240px"></div>
          </form>
        </div>
        <div class="qnote"><code>UPDATE hotel SET price = ROUND(price * (1 + ?/100), 2) WHERE attraction_id IN (SELECT … country = ? AND rating ≥ ?)</code>, inside a transaction that reads the average before and after. The CHECK <code>price &gt; 0</code> still applies.</div></div>
    </div></div></div>`;
  const pf = root.querySelector('#price-form');
  const preview = async () => {
    const d = Object.fromEntries(new FormData(pf));
    if (!d.country) return;
    const r = await get(`/api/attractions/hotel-prices/preview?country=${encodeURIComponent(d.country)}&min_rating=${d.min_rating}`);
    const pct = Number(d.percent) || 0;
    root.querySelector('#price-preview').innerHTML = r.hotels
      ? `${plural(r.hotels, 'hotel')} match, averaging <b>${money(r.avg_price)}</b>/night → about <b>${money(Math.round(r.avg_price * (1 + pct / 100) * 100) / 100)}</b>.`
      : 'No hotels match.';
  };
  pf.addEventListener('change', preview);
  pf.addEventListener('submit', async (e) => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(pf));
    const pct = Number(d.percent);
    if (!Number.isFinite(pct) || pct < -50 || pct > 100 || pct === 0) { toast('Change must be between -50% and 100%, and not 0.', 'err', { sql: false }); return; }
    const ok = await confirmBox({ title: 'Change hotel prices?', message: `${pct > 0 ? 'Raise' : 'Lower'} the nightly price of matching hotels in <b>${esc(d.country)}</b> by <b>${Math.abs(pct)}%</b>.`, confirmLabel: 'Apply', danger: false });
    if (!ok) return;
    try {
      const r = await post('/api/attractions/hotel-prices', d);
      toast(`Updated ${plural(r.updated, 'hotel')} in ${r.country}: average ${money(r.avg_before)} → ${money(r.avg_after)}.`);
      load();
    } catch (err) { toast(err.message, 'err'); }
  });
  root.querySelector('#ins-refresh').addEventListener('click', load);
  root.querySelector('#lb-country').addEventListener('change', loadLeader);
  root.querySelector('#gem-rating').addEventListener('change', loadGems);
}

export function showInsights() { load(); }

async function load() {
  try {
    const [tables, top, countries] = await Promise.all([
      get('/api/insights/overview'), get('/api/insights/top-travellers'), get('/api/insights/countries'),
    ]);
    root.querySelector('#ins-tables').innerHTML = Object.entries(tables).map(([k, n]) =>
      `<div class="tcount"><b>${Number(n).toLocaleString()}</b>${TABLE_INFO[k]}<br><code>${k}</code></div>`).join('');
    root.querySelector('#ins-top').innerHTML = `<table class="tbl"><thead><tr><th>Traveller</th><th class="num">Trips</th><th class="num">Cities</th><th class="num">Countries</th></tr></thead><tbody>
      ${top.map((u) => `<tr class="click" data-user="${u.user_id}"><td><span class="who">${avatar(u.name)}<b>${esc(u.name)}</b></span></td><td class="num">${u.trips}</td><td class="num">${u.cities}</td><td class="num"><b>${u.countries}</b></td></tr>`).join('')}</tbody></table>`;
    root.querySelectorAll('[data-user]').forEach((r) => r.addEventListener('click', () => (location.hash = `#/trips?user=${r.dataset.user}`)));
    const sel = root.querySelector('#lb-country');
    if (sel.options.length === 1) {
      const all = await get('/api/destinations');
      const countriesList = [...new Set(all.map((d) => d.country))].sort();
      countriesList.forEach((c) => sel.insertAdjacentHTML('beforeend', `<option>${esc(c)}</option>`));
      const ps = root.querySelector('#price-form [name=country]');
      ps.innerHTML = countriesList.map((c) => `<option ${c === 'France' ? 'selected' : ''}>${esc(c)}</option>`).join('');
    }
    root.querySelector('#price-form').dispatchEvent(new Event('change'));
    root.querySelector('#ins-countries').innerHTML = `<table class="tbl"><thead><tr><th>Country</th><th class="num">Cities</th><th class="num">Hotels</th><th class="num">Avg hotel</th><th class="num">vs. global</th><th class="num">Avg activity</th></tr></thead><tbody>
      ${countries.map((c) => `<tr><td><b>${esc(c.country)}</b></td><td class="num">${c.cities}</td><td class="num">${c.hotels}</td><td class="num">${money(c.avg_hotel)}</td>
        <td class="num" style="color:${c.vs_global > 0 ? 'var(--coral-d)' : 'var(--ok)'};font-weight:600">${c.vs_global > 0 ? '+' : ''}${money(c.vs_global).replace('Free', '$0')}</td><td class="num">${c.avg_activity === null ? '–' : money(c.avg_activity)}</td></tr>`).join('')}</tbody></table>`;
    await Promise.all([loadLeader(), loadGems()]);
  } catch (e) { toast(e.message, 'err'); }
}

async function loadLeader() {
  const c = root.querySelector('#lb-country').value;
  const rows = await get(`/api/insights/leaderboard?limit=12${c ? `&country=${encodeURIComponent(c)}` : ''}`);
  const max = Math.max(1, ...rows.map((r) => r.num_trips));
  root.querySelector('#ins-leader').innerHTML = `<table class="tbl"><thead><tr><th>#</th><th>City</th><th style="width:38%">Trips</th><th class="num">Bookings</th><th class="num">Avg ★</th></tr></thead><tbody>
    ${rows.map((r, i) => `<tr class="click" data-city="${r.destination_id}"><td class="muted">${i + 1}</td><td><b>${esc(r.city)}</b> <span class="muted small">${esc(r.country)}</span></td>
      <td><div class="row"><div class="bar grow"><i style="width:${(r.num_trips / max) * 100}%"></i></div><b style="width:32px;text-align:right">${r.num_trips}</b></div></td>
      <td class="num">${r.bookings.toLocaleString()}</td><td class="num">${r.avg_rating === null || r.avg_rating === undefined ? '–' : Number(r.avg_rating).toFixed(2)}</td></tr>`).join('')}</tbody></table>`;
  root.querySelectorAll('#ins-leader [data-city]').forEach((r) => r.addEventListener('click', () => (location.hash = `#/explore/${r.dataset.city}`)));
}

async function loadGems() {
  const min = root.querySelector('#gem-rating').value;
  const rows = await get(`/api/insights/hidden-gems?min_rating=${min}`);
  root.querySelector('#ins-gems').innerHTML = rows.length ? rows.map((g) => `
    <div class="place" data-go="${g.destination_id}/${g.attraction_id}" style="padding:10px 0">${placeIcon(g.type, 32)}
      <div class="grow"><div class="name">${esc(g.name)}</div><div class="meta">${stars(g.rating)} · ${TYPE_LABEL[g.type]} · ${esc(g.city)}, ${esc(g.country)}</div></div>
      <div class="price">${g.price === null ? '' : money(g.price)}</div></div>`).join('') : '<div class="empty">No hidden gems: everything good has been booked.</div>';
  root.querySelectorAll('#ins-gems [data-go]').forEach((r) => r.addEventListener('click', () => (location.hash = `#/explore/${r.dataset.go}`)));
}
