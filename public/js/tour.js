// Spotlight tours. The Explore tour also runs once on a first visit; the
// "?" button replays the tour for the page you are on (Explore or Trips).
// Storage is optional: if localStorage is blocked the tour shows once per load.
const KEY = 'tp-tour-done';
const EXPLORE = [
  { sel: '#city-search', title: 'Search any city', body: 'Type a city or country. Try “London” for the fully generated showcase city, or pick one of the real-street cities below the search.' },
  { sel: '#map', title: 'Explore the map', body: 'Click a city bubble to fly in. Pins are hotels, restaurants and activities; click one to see details, what is nearby, and to add it to a trip.' },
  { sel: '#sql-toggle', title: 'See the SQL', body: 'Every click runs real MySQL. Open this drawer to see each statement, how long it took and how many rows came back.' },
];
// Steps whose target is hidden (admin-only, someone else's trip, no trip open) are skipped.
const TRIPS = [
  { sel: '#new-trip', title: 'Plan a new trip', body: 'Give it a name and dates, then choose who can see it. You need to be logged in to plan a trip.' },
  { sel: '#trip-q', title: 'Search', body: 'Find any trip you can see, yours or other people’s public ones, by trip name, traveller, city, country, or a place booked on it like a hotel or restaurant. Press / to jump here.' },
  { sel: '#who', title: 'Mine or others', body: 'Mine shows your own trips and ones shared with you; Others shows everyone else’s public trips. Click it again to see both.' },
  { sel: '.when-pick', title: 'When?', body: 'Pick All, Past, Current (happening right now) or Upcoming.' },
  { sel: '#trip-list', title: 'Pick a trip', body: 'Click any trip to open its plan. A 🔒 means it is private.', big: true },
  { sel: '.trip-head', title: 'The trip at a glance', body: 'Dates, nights and who is going. A ★ Your trip tag means it is yours; otherwise it shows whose it is. On someone else’s trip, press Copy trip to get your own editable copy on your own dates. On yours you can reschedule or cancel here.' },
  { sel: '#trip-detail .stop', title: 'Stops and bookings', body: 'Each stop is a city with its arrival and departure. Use Book to add a hotel, restaurant or activity, Map to browse the city, and the bin to remove it.' },
  { sel: '#add-stop', title: 'Add another city', body: 'Extend the trip with another stop. Dates have to fit inside the trip.' },
  { sel: '#vis-chips', title: 'Who can see it', body: 'Make the trip public or private, and share it with friends by their email so they can see it too.' },
  { sel: '#trip-map', title: 'Your route', body: 'Every stop and booking on one map, coloured by day.', big: true },
  { sel: '.trip-grid > div:last-child > .card:last-child', title: 'What it will cost', body: 'Hotels are nights × nightly rate, activities are price × party size, totalled per city.' },
];
const TOURS = { explore: EXPLORE, trips: TRIPS };

function done() { try { return localStorage.getItem(KEY) === '1'; } catch { return false; } }
function markDone() { try { localStorage.setItem(KEY, '1'); } catch { /* storage blocked */ } }

export function startTour(force = false, which = 'explore') {
  if (!force && (done() || startTour.shown)) return;
  startTour.shown = true;
  const steps = (TOURS[which] || EXPLORE).filter((s) => document.querySelector(s.sel)?.getClientRects().length);
  if (!steps.length) return;
  document.querySelector('.tour')?.remove();
  const wrap = document.createElement('div');
  wrap.className = 'tour';
  wrap.innerHTML = '<div class="tour-spot"></div><div class="tour-card" role="dialog" aria-live="polite"></div>';
  document.body.appendChild(wrap);
  const spot = wrap.querySelector('.tour-spot');
  const card = wrap.querySelector('.tour-card');
  let i = 0;
  const close = () => { markDone(); wrap.remove(); window.removeEventListener('resize', place); document.removeEventListener('keydown', onKey); };
  const onKey = (e) => { if (e.key === 'Escape') close(); else if (e.key === 'ArrowRight' || e.key === 'Enter') next(); };
  const next = () => { if (i < steps.length - 1) { i++; place(); } else close(); };
  function place() {
    const s = steps[i];
    const el = document.querySelector(s.sel);
    if (!el) { close(); return; }
    if (s.sel !== '#map') el.scrollIntoView({ block: s.big ? 'start' : 'center' });
    const r = el.getBoundingClientRect();
    const pad = s.sel === '#map' ? -24 : 6;
    Object.assign(spot.style, { left: `${r.left - pad}px`, top: `${r.top - pad}px`, width: `${r.width + pad * 2}px`, height: `${r.height + pad * 2}px` });
    card.innerHTML = `
      <div class="tour-step">Step ${i + 1} of ${steps.length}</div>
      <h3>${s.title}</h3><p>${s.body}</p>
      <div class="tour-actions"><button class="btn sm ghost" data-a="skip">Skip tour</button><span class="spacer"></span>
      <div class="tour-dots">${steps.map((_, k) => `<i class="${k === i ? 'on' : ''}"></i>`).join('')}</div>
      <button class="btn primary sm" data-a="next">${i === steps.length - 1 ? (which === 'trips' ? 'Done' : 'Start exploring') : 'Next'}</button></div>`;
    card.querySelector('[data-a=skip]').onclick = close;
    card.querySelector('[data-a=next]').onclick = next;
    card.querySelector('[data-a=next]').focus();
    // Position the card next to the highlighted element, kept on screen.
    const cw = Math.min(340, window.innerWidth - 32);
    card.style.width = `${cw}px`;
    const ch = card.offsetHeight;
    let left, top;
    if (s.sel === '#map') { left = r.left + r.width / 2 - cw / 2; top = r.top + r.height / 2 - ch / 2; }
    else if (r.bottom + 14 + ch < window.innerHeight) { left = r.left; top = r.bottom + 14; }
    else if (r.top - ch - 14 > 0) { left = r.left; top = r.top - ch - 14; }
    else if (r.right + 14 + cw < window.innerWidth) { left = r.right + 14; top = r.top; }
    else if (r.left - cw - 14 > 0) { left = r.left - cw - 14; top = r.top; }
    else { left = r.left + r.width / 2 - cw / 2; top = r.top + r.height / 2 - ch / 2; }
    left = Math.max(16, Math.min(left, window.innerWidth - cw - 16));
    top = Math.max(16, Math.min(top, window.innerHeight - ch - 16));
    Object.assign(card.style, { left: `${left}px`, top: `${top}px` });
  }
  window.addEventListener('resize', place);
  document.addEventListener('keydown', onKey);
  place();
}
