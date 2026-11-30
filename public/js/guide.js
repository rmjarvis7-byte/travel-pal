// Guide page: problem statement and a map of every feature to its SQL,
// so a demo can walk through them in order.
let root;

const FEATURES = [
  { n: 1, name: 'Find places on the map', kind: 'Query', go: '#/explore', sql: 'attraction ⨝ destination_attraction ⨝ destination, LEFT JOIN hotel/restaurant/activity, dynamic WHERE on type, rating, price and text, correlated COUNT subquery for bookings',
    how: 'Search “London”, pick London, Ontario, toggle Hotels off, set Max $ to 20. The pins and list change together.' },
  { n: 2, name: 'Add, edit, move and remove places', kind: 'INSERT · UPDATE · DELETE', go: '#/explore', sql: 'One transaction writes attraction + its subtype row + destination_attraction. Delete is RESTRICTed while booked; “remove anyway” cancels bookings first. Subtype and link rows go by ON DELETE CASCADE.',
    how: 'In a city press “Add a place”, click the map, fill the form. Then open its pin: Edit, Move pin (drag), Remove.' },
  { n: 3, name: 'Plan a trip with several stops', kind: 'INSERT (transaction)', go: '#/trips', sql: 'INSERT trip, then one INSERT trip_destination per stop, all or nothing. Triggers check every stop is inside the trip dates.',
    how: 'Trips → New trip: pick a traveller, dates, add London then Toronto.' },
  { n: 4, name: 'Book places and see the itinerary and cost', kind: 'INSERT · UPDATE · DELETE + Query', go: '#/trips', sql: 'Picker = places in the trip’s cities NOT EXISTS in trip_attraction. Trigger rejects bookings outside the stay. Cost = GROUP BY city, type WITH ROLLUP.',
    how: 'Open a trip, press Book on a stop, pick a place. Try a time outside the stay to see the database refuse it.' },
  { n: 5, name: 'Reschedule or cancel a trip', kind: 'UPDATE · DELETE', go: '#/trips', sql: 'Shift moves trip, stops and bookings in 4 ordered UPDATEs inside one transaction. A new trigger blocks dates that strand a stop. DELETE trip cascades to stops and bookings.',
    how: 'Reschedule a trip a week later with “move stops and bookings” ticked. Then Cancel trip and read the row counts.' },
  { n: 6, name: 'Insights and seasonal pricing', kind: 'Query + bulk UPDATE', go: '#/insights', sql: 'destination_traffic view + GROUP BY; NOT EXISTS hidden gems; GROUP BY country HAVING with a scalar subquery; bulk UPDATE hotel … WHERE attraction_id IN (subquery).',
    how: 'Insights: change the country filter, then raise hotel prices in one country by 10% and see the average move.' },
  { n: 7, name: 'Manage travellers', kind: 'INSERT · UPDATE · DELETE', go: '#/travellers', sql: 'UNIQUE email (friendly duplicate message), CHECK on email shape, DELETE cascades to the traveller’s trips.',
    how: 'Add a traveller, then try the same email again.' },
  { n: 8, name: 'What’s nearby', kind: 'Query', go: '#/explore/91', sql: 'Haversine distance computed in SQL from attraction.latitude/longitude, limited to the same city, ORDER BY distance LIMIT 5.',
    how: 'Open any pin in London, Ontario: the popup lists the 5 closest places with walking times and draws lines to them.' },
  { n: 9, name: 'Day-by-day plan with routes', kind: 'Query + INSERT', go: '#/trips/3002', sql: 'Bookings grouped by calendar day; every day of each stop is listed. “Plan this day” inserts into trip_attraction with that date filled in, still checked by the stay trigger.',
    how: 'Open the Southwestern Ontario Loop, click a day to draw its route, then press Plan this day on a free day in Toronto.' },
];

export function mountGuide(el) {
  root = el;
  root.innerHTML = `<div class="page"><div class="page-inner">
    <div class="guide-hero card">
      <img src="/brand/logo-mark.svg" alt="" class="guide-mark">
      <div>
        <span class="tag coral">AISE 3309 · Assignment 4 · Group 1</span>
        <h1 style="font-size:34px;margin-top:10px">Plan the whole trip on one map.</h1>
        <p class="lead">Planning a multi-city trip means juggling hotels, restaurants and activities across places and dates.
        <b>Travel Pal</b> keeps every traveller’s trips, stops and bookings in one MySQL database and puts them on a map,
        so you can find a place, book it into the right stop, and see what the trip will cost.</p>
        <div class="row wrap" style="margin-top:14px">
          <a class="btn primary" href="#/explore">Start exploring</a>
          <a class="btn" href="#/trips">Open the demo trips</a>
          <span class="muted small">Every action shows its SQL: press <b class="mono">SQL</b> in the top bar.</span>
        </div>
      </div>
    </div>
    <h2 style="margin:26px 0 12px">Features and the SQL behind them</h2>
    <div class="feat-grid">
      ${FEATURES.map((f) => `
        <a class="card feat" href="${f.go}">
          <div class="row"><span class="feat-n">${f.n}</span><h3 class="grow">${f.name}</h3></div>
          <span class="tag ${f.kind.startsWith('Query') ? 'teal' : 'coral'}" style="margin:8px 0 6px">${f.kind}</span>
          <p class="small" style="margin:6px 0">${f.how}</p>
          <p class="small muted" style="margin:0"><b>SQL:</b> ${f.sql}</p>
        </a>`).join('')}
    </div>
    <h2 style="margin:26px 0 12px">Data</h2>
    <div class="card"><div class="card-b" style="padding-top:16px;line-height:1.6">
      All 10 tables of the A3 schema: <code>app_user</code>, <code>trip</code>, <code>destination</code>, <code>attraction</code> with its
      <code>hotel</code> / <code>restaurant</code> / <code>activity</code> subtypes, and the <code>trip_destination</code>, <code>trip_attraction</code>
      and <code>destination_attraction</code> junctions. About 45,000 rows across 90 cities, plus the A4 upgrade: map coordinates for every
      attraction and a <b>showcase city, London, Ontario</b>, with 41 hand-placed places and demo trips for <b>Alex Rivera</b>.
      Nine more cities (Toronto, New York, Paris, London UK, Rome, Barcelona, Lisbon, Porto and Tokyo) have pins in their real
      neighbourhoods. Pins in the other cities are placed approximately around the city centre.
    </div></div>
    <h2 style="margin:26px 0 12px">Real places, photos and credits</h2>
    <div class="card"><div class="card-b" style="padding-top:16px;line-height:1.6">
      <code>npm run enrich</code> fills all 91 cities with real hotels, restaurants, cafés, bars and sights from
      <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> (© OpenStreetMap contributors, ODbL),
      and records photo links from <a href="https://commons.wikimedia.org" target="_blank" rel="noopener">Wikimedia Commons</a>.
      A photo is downloaded only the first time someone opens its place.
      Every photo shows its author and licence in the place's popup, with a link to its Commons page; photos marked
      <b>Taken nearby</b> were taken within 40 m of the place rather than of the place itself. Generated places that
      already had bookings keep their bookings and take the identity of a real place of the same kind.
      Places without a photo show a coloured placeholder. Photo links, credits and licences are in the
      <code>attraction_photo</code> table; downloaded copies are kept in <code>public/photos</code>.
      <p style="margin:10px 0 0">In any city, the <b>Real places</b> button on the map shows every named place OpenStreetMap
      has in view once you zoom in to street level. Click a dot and <b>Add to Travel Pal</b> to insert it
      (one transaction over <code>attraction</code>, its subtype table and <code>destination_attraction</code>;
      the unique <code>osm_ref</code> stops duplicates).</p>
    </div></div>
    <h2 style="margin:26px 0 12px">Keyboard shortcuts</h2>
    <div class="card"><div class="card-b shortcuts" style="padding-top:16px">
      <div><kbd>/</kbd> Search the current page</div>
      <div><kbd>S</kbd> Show or hide the SQL console</div>
      <div><kbd>1</kbd>–<kbd>5</kbd> Explore, Trips, Insights, Travellers, Guide</div>
      <div><kbd>Esc</kbd> Close a dialog or the SQL console</div>
      <div><kbd>?</kbd> button in the header: replay the welcome tour</div>
    </div></div>
  </div></div>`;
}
export function showGuide() {}
