// Entry point: hash router + header status + SQL console wiring.
import { get, sqlConsole, esc } from './ui.js';
import { mountExplore, showExplore } from './explore.js';
import { mountTrips, showTrips } from './trips.js';
import { mountInsights, showInsights } from './insights.js';
import { mountTravellers, showTravellers } from './travellers.js';
import { mountGuide, showGuide } from './guide.js';
import { startTour } from './tour.js';
import { loadSession } from './account.js';
import { isAdmin } from './ui.js';

const views = {
  explore: { mount: mountExplore, show: showExplore },
  trips: { mount: mountTrips, show: showTrips },
  insights: { mount: mountInsights, show: showInsights },
  travellers: { mount: mountTravellers, show: showTravellers },
  guide: { mount: mountGuide, show: showGuide },
};
const mounted = new Set();

function route() {
  const hash = location.hash.replace(/^#\/?/, '') || 'explore';
  const [path, qs] = hash.split('?');
  const [name, ...params] = path.split('/');
  let view = views[name] ? name : 'explore';
  // Travellers and Insights are admin only (the server refuses them too).
  if ((view === 'travellers' || view === 'insights') && !isAdmin()) { history.replaceState(null, '', '#/explore'); view = 'explore'; }
  const query = Object.fromEntries(new URLSearchParams(qs || ''));
  document.querySelectorAll('.view').forEach((v) => v.classList.toggle('active', v.id === `view-${view}`));
  document.querySelectorAll('#nav a').forEach((a) => a.classList.toggle('active', a.dataset.view === view));
  const el = document.getElementById(`view-${view}`);
  if (!mounted.has(view)) { views[view].mount(el); mounted.add(view); }
  views[view].show(params, query);
}

window.addEventListener('hashchange', route);
document.getElementById('sql-toggle').addEventListener('click', () => sqlConsole.toggle());
document.getElementById('sql-close').addEventListener('click', () => sqlConsole.toggle());
document.getElementById('sql-clear').addEventListener('click', () => { sqlConsole.entries = []; sqlConsole.render(); });
sqlConsole.render();

// Header status, plus a banner with setup help when the database is unreachable.
async function checkHealth(retry = false) {
  let h;
  try { h = await (await fetch('/api/health')).json(); } catch { h = { ok: false, error: 'The Travel Pal server is not running. Start it with npm start.' }; }
  document.getElementById('db-dot').className = `dot ${h.ok ? 'ok' : 'bad'}`;
  document.getElementById('db-label').textContent = h.ok ? `MySQL ${h.data.version.split('-')[0]} · ${h.data.db}` : 'Database offline';
  let bar = document.getElementById('offline-bar');
  if (h.ok) {
    document.body.classList.remove('offline');
    if (bar) { bar.remove(); if (retry) location.reload(); }
    return;
  }
  if (!bar) {
    bar = document.createElement('div');
    bar.id = 'offline-bar';
    bar.className = 'offline-bar';
    document.querySelector('.topbar').after(bar);
  }
  document.body.classList.add('offline');
  bar.innerHTML = `<b>Can't reach the database.</b>
    <span>${offlineHint(h.error || '')}</span>
    <button class="btn sm" id="offline-retry">Try again</button>`;
  bar.querySelector('#offline-retry').addEventListener('click', () => checkHealth(true));
}
checkHealth();

function offlineHint(err) {
  if (/server is not running/.test(err)) return esc(err);
  if (/Access denied/i.test(err)) return 'MySQL refused the login. Check <code>DB_USER</code> and <code>DB_PASSWORD</code> in <code>.env</code>, then restart with <code>npm start</code>.';
  if (/Unknown database/i.test(err)) return 'MySQL is running but has no <code>travel_pal</code> database yet. Run <code>npm run setup-db</code>.';
  if (/ECONNREFUSED|connect/i.test(err)) return 'MySQL is not answering. Start the MySQL80 service (Windows: Services app), then try again.';
  return `Check that MySQL 8.0 is running and the values in <code>.env</code> are right. (${esc(err)})`;
}

// Who is signed in decides which buttons show, so find out before the first view.
loadSession().finally(route);

// "?" replays the tour for the current page: Trips has its own, anything else goes to Explore's.
document.getElementById('tour-help').addEventListener('click', () => {
  if (location.hash.startsWith('#/trips')) {
    // Open the first trip if none is open, so the tour can show a trip's plan too.
    const first = !/^#\/trips\/\d/.test(location.hash) && document.querySelector('#trip-list .trip-item');
    if (first) first.click();
    setTimeout(() => startTour(true, 'trips'), first ? 700 : 100);
    return;
  }
  if (!location.hash.startsWith('#/explore') && location.hash) location.hash = '#/explore';
  setTimeout(() => startTour(true), 400);
});
if (!location.hash || location.hash.startsWith('#/explore')) setTimeout(() => startTour(), 900);

// Keyboard shortcuts: / search the current view, S toggles the SQL drawer,
// 1-5 jump between views, Esc closes the SQL drawer.
const typing = (el) => el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
document.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (document.querySelector('.modal-back, .tour')) return;
  if (e.key === 'Escape' && document.getElementById('sql-drawer').classList.contains('open')) { sqlConsole.toggle(); return; }
  if (typing(document.activeElement)) return;
  if (e.key === '/') {
    const input = document.querySelector('.view.active .search input, .view.active input.input');
    if (input) { e.preventDefault(); input.focus(); input.select(); }
  } else if ((e.key === 's' || e.key === 'S') && isAdmin()) sqlConsole.toggle();
  else if (/^[1-5]$/.test(e.key)) location.hash = `#/${Object.keys(views)[Number(e.key) - 1]}`;
});


// Keyboard access for clickable cards and rows: make them focusable and let
// Enter or Space click them, like real buttons.
const CLICKABLE = '.place, .trip-item, tr.click, .nb, .chip, .day-h[data-day], #showcase-card';
const makeFocusable = () => document.querySelectorAll(CLICKABLE).forEach((el) => {
  if (!el.hasAttribute('tabindex')) { el.setAttribute('tabindex', '0'); el.setAttribute('role', 'button'); }
});
let focusQueued = false;
new MutationObserver(() => {
  if (focusQueued) return;
  focusQueued = true;
  requestAnimationFrame(() => { focusQueued = false; makeFocusable(); });
}).observe(document.body, { childList: true, subtree: true });
document.addEventListener('keydown', (e) => {
  if ((e.key === 'Enter' || e.key === ' ') && e.target.matches?.(CLICKABLE)) { e.preventDefault(); e.target.click(); }
});
