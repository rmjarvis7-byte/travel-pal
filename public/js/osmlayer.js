// "Real places" map layer: everything OpenStreetMap has in view (hotels,
// restaurants, cafes, bars, museums, parks…) as small dots, with a button to
// add any of them to Travel Pal. Places already in Travel Pal are left out,
// because they are on the map as normal pins.
import { get, post, esc, toast, TYPE_COLOR, TYPE_LABEL } from './ui.js';

const MIN_ZOOM = 15;
const KEY = 'tp-osm-layer';
const saved = () => { try { return localStorage.getItem(KEY) === 'on'; } catch { return false; } };
const save = (on) => { try { localStorage.setItem(KEY, on ? 'on' : 'off'); } catch { /* private mode */ } };

export function createOsmLayer(map, { getCity, onImported }) {
  const layer = L.layerGroup();
  let on = saved();
  let visible = false;
  let timer = null;
  let seq = 0;

  const Control = L.Control.extend({
    options: { position: 'topright' },
    onAdd() {
      const box = L.DomUtil.create('div', 'osm-ctl leaflet-bar');
      box.innerHTML = `<button type="button" class="osm-btn" title="Show every real place OpenStreetMap has in view">
          <span class="dot3"><i></i><i></i><i></i></span><span>Real places</span></button>
        <div class="osm-status hidden"></div>`;
      L.DomEvent.disableClickPropagation(box);
      L.DomEvent.disableScrollPropagation(box);
      box.querySelector('.osm-btn').addEventListener('click', () => { on = !on; save(on); sync(); });
      return box;
    },
  });
  const ctl = new Control();

  const el = () => ctl.getContainer();
  function status(html) {
    const s = el()?.querySelector('.osm-status');
    if (!s) return;
    s.classList.toggle('hidden', !html);
    s.innerHTML = html || '';
    s.querySelector('[data-zoom]')?.addEventListener('click', () => map.setZoom(MIN_ZOOM));
  }

  function sync() {
    if (!visible) return;
    el().querySelector('.osm-btn').classList.toggle('on', on);
    if (on) { layer.addTo(map); refresh(); } else { layer.remove(); layer.clearLayers(); status(''); }
  }

  function refresh() {
    clearTimeout(timer);
    timer = setTimeout(load, 350);
  }

  async function load() {
    if (!visible || !on) return;
    if (map.getZoom() < MIN_ZOOM) {
      layer.clearLayers();
      status(`Zoom in to see real places. <button class="linkish" data-zoom>Zoom in</button>`);
      return;
    }
    const b = map.getBounds();
    const qs = new URLSearchParams({ s: b.getSouth().toFixed(5), w: b.getWest().toFixed(5), n: b.getNorth().toFixed(5), e: b.getEast().toFixed(5) });
    const my = ++seq;
    status('<span class="spinner" style="width:12px;height:12px"></span> Asking OpenStreetMap… (the free servers can take up to a minute)');
    let data;
    try {
      data = await get(`/api/osm/places?${qs}`);
    } catch (e) {
      if (my !== seq) return;
      status(esc(e.code === 'ZOOM_IN' ? 'Zoom in a little more to see real places.' : e.message));
      return;
    }
    if (my !== seq || !on) return;
    draw(data);
  }

  function draw(data) {
    layer.clearLayers();
    const fresh = data.places.filter((p) => !p.attraction_id);
    for (const p of fresh) {
      const m = L.circleMarker([p.lat, p.lon], {
        radius: 6, weight: 2, color: '#fff', fillColor: TYPE_COLOR[p.kind], fillOpacity: 0.85, className: 'osm-dot',
      });
      m.bindTooltip(`${esc(p.name)} · ${esc(p.category)}`, { direction: 'top', offset: [0, -6] });
      m.bindPopup(() => popupHtml(p), { maxWidth: 280, minWidth: 240 });
      m.on('popupopen', (e) => wire(e.popup, p, m));
      layer.addLayer(m);
    }
    const inDb = data.places.length - fresh.length;
    status(data.places.length
      ? `<b>${fresh.length}</b> real places to add${inDb ? ` · ${inDb} already in Travel Pal` : ''}${data.truncated ? ' · zoom in for more' : ''}`
      : 'OpenStreetMap has no named places here.');
  }

  function popupHtml(p) {
    const facts = [['What', esc(p.category) + (p.cuisine && p.cuisine !== p.category ? ` · ${esc(p.cuisine)}` : '')]];
    if (p.stars) facts.push(['Stars', `${p.stars}★`]);
    if (p.street) facts.push(['Address', esc(p.street)]);
    if (p.hours) facts.push(['Hours', esc(p.hours)]);
    if (p.website && /^https?:\/\//.test(p.website)) facts.push(['Website', `<a href="${esc(p.website)}" target="_blank" rel="noopener">${esc(p.website.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '').slice(0, 30))}</a>`]);
    const city = getCity();
    return `<div class="pop osm-pop">
      <div class="row"><span class="badge bg-${p.kind}">${TYPE_LABEL[p.kind]}</span><span class="spacer"></span>
        <a class="muted small" href="https://www.openstreetmap.org/${esc(p.ref)}" target="_blank" rel="noopener">OpenStreetMap ↗</a></div>
      <h3>${esc(p.name)}</h3>
      <dl class="facts">${facts.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>
      <div class="muted small">Not in Travel Pal yet. Adding it writes the <code>attraction</code>, <code>${p.kind}</code> and <code>destination_attraction</code> rows${city ? ` for ${esc(city.city)}` : ''}.</div>
      <div class="actions"><button class="btn primary sm" data-act="import">+ Add to Travel Pal</button></div>
    </div>`;
  }

  function wire(popup, p, marker) {
    const btn = popup.getElement().querySelector('[data-act=import]');
    btn.onclick = async () => {
      const city = getCity();
      if (!city) return;
      btn.disabled = true;
      btn.textContent = 'Adding…';
      try {
        const row = await post('/api/osm/import', { destination_id: city.destination_id, ref: p.ref });
        popup.close();
        layer.removeLayer(marker);
        toast(`Added ${row.name} to ${city.city}.`);
        onImported(row);
      } catch (e) {
        btn.disabled = false;
        btn.textContent = '+ Add to Travel Pal';
        toast(e.message, 'err');
      }
    };
  }

  map.on('moveend', () => { if (visible && on) refresh(); });

  return {
    /** Show the control (city view) or hide it and its dots (world view). */
    setVisible(v) {
      if (v === visible) { if (v) sync(); return; }
      visible = v;
      if (v) { ctl.addTo(map); sync(); } else { ctl.remove(); layer.remove(); layer.clearLayers(); seq++; }
    },
  };
}
