// Entry point: hash router + header status + SQL console wiring.
import { get, sqlConsole } from './ui.js';
import { mountExplore, showExplore } from './explore.js';
import { mountTrips, showTrips } from './trips.js';
import { mountInsights, showInsights } from './insights.js';
import { mountTravellers, showTravellers } from './travellers.js';
import { mountGuide, showGuide } from './guide.js';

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
  const view = views[name] ? name : 'explore';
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

fetch('/api/health').then((r) => r.json()).then((h) => {
  document.getElementById('db-dot').className = `dot ${h.ok ? 'ok' : 'bad'}`;
  document.getElementById('db-label').textContent = h.ok ? `MySQL ${h.data.version.split('-')[0]} · ${h.data.db}` : 'Database offline';
}).catch(() => {
  document.getElementById('db-dot').className = 'dot bad';
  document.getElementById('db-label').textContent = 'Server offline';
});

route();
