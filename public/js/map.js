// Leaflet helpers: street maps (OpenStreetMap, satellite), an offline fallback
// (country outlines drawn from world-atlas when tiles cannot load, e.g. in a
// lab with no internet), and coloured pins for each attraction type.
import { ICON, TYPE_COLOR } from './ui.js';

// Free street-map styles. All need internet; the app falls back to an offline
// outline map when none can load. Attribution is required by each provider.
const OSM_ATTR = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';
// "Streets" is a vector map (OpenFreeMap, no key needed) whose labels are drawn
// in the browser, so city and street names can follow the viewer's language.
export const BASEMAPS = {
  'Streets': { vector: true, style: 'https://tiles.openfreemap.org/styles/liberty', attribution: `<a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a> &copy; <a href="https://www.openmaptiles.org/" target="_blank" rel="noopener">OpenMapTiles</a> ${OSM_ATTR}`, maxZoom: 19 },
  'OpenStreetMap (local names)': { url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', attribution: OSM_ATTR, maxZoom: 19 },
  'Satellite': { url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', attribution: 'Imagery &copy; Esri, Maxar, Earthstar Geographics', maxZoom: 19 },
};
const hasWebGL = (() => { try { return !!document.createElement('canvas').getContext('webgl'); } catch { return false; } })();
const vectorOk = () => hasWebGL && !!window.maplibregl && !!L.maplibreGL;
const DEFAULT_BASEMAP = () => (vectorOk() ? 'Streets' : 'OpenStreetMap (local names)');
function savedBasemap() {
  try {
    const v = localStorage.getItem('tp-basemap');
    return BASEMAPS[v] && (!BASEMAPS[v].vector || vectorOk()) ? v : DEFAULT_BASEMAP();
  } catch { return DEFAULT_BASEMAP(); }
}

// Map label language. "auto" follows the browser; "local" shows names as
// written locally (e.g. Japanese in Tokyo).
export const MAP_LANGS = [
  ['auto', 'Browser language'], ['en', 'English'], ['fr', 'Français'], ['es', 'Español'], ['de', 'Deutsch'],
  ['it', 'Italiano'], ['pt', 'Português'], ['zh', '中文'], ['ja', '日本語'], ['ko', '한국어'], ['ar', 'العربية'], ['hi', 'हिन्दी'], ['local', 'Local names'],
];
const NON_LATIN = new Set(['zh', 'ja', 'ko', 'ar', 'hi', 'ru', 'el', 'he', 'th', 'fa', 'uk']);
function savedLang() { try { return localStorage.getItem('tp-map-lang') || 'auto'; } catch { return 'auto'; } }
function resolveLang(v) {
  if (v !== 'auto') return v;
  return (navigator.language || 'en').slice(0, 2).toLowerCase();
}
/** MapLibre label expression: the chosen language, else a Latin spelling, else the local name. */
function labelExpr(lang) {
  if (lang === 'local') return ['get', 'name'];
  const e = ['coalesce', ['get', `name:${lang}`]];
  if (lang === 'en') e.push(['get', 'name_en']);
  if (!NON_LATIN.has(lang)) e.push(['get', 'name:latin']);
  e.push(['get', 'name']);
  return e;
}
function applyLang(gl, lang) {
  const style = gl.getStyle?.();
  if (!style) return;
  for (const layer of style.layers) {
    const f = layer.layout?.['text-field'];
    // Only name labels; house numbers and road shields stay as they are.
    if (layer.type === 'symbol' && f && JSON.stringify(f).includes('name')) gl.setLayoutProperty(layer.id, 'text-field', labelExpr(lang));
  }
}

let worldCache = null;
async function worldLayers() {
  if (!worldCache) {
    worldCache = Promise.all([
      fetch('/vendor/world/countries-50m.json').then((r) => r.json()),
      fetch('/vendor/world/land-10m.json').then((r) => r.json()),
    ]).then(([countries, land]) => ({
      countries: topojson.feature(countries, countries.objects.countries),
      borders: topojson.mesh(countries, countries.objects.countries, (a, b) => a !== b),
      land: topojson.feature(land, land.objects.land),
    }));
  }
  return worldCache;
}

export function createMap(el, { center = [30, 0], zoom = 2, minZoom = 2 } = {}) {
  const map = L.map(el, { zoomControl: false, worldCopyJump: true, minZoom }).setView(center, zoom);
  L.control.zoom({ position: 'topright' }).addTo(map);
  L.control.scale({ position: 'bottomright', imperial: false }).addTo(map);

  // One tile layer per style, with a switcher (top right). The choice is remembered.
  // If no street tiles load at all (no internet, blocked network), switch to
  // the offline outline map so the app still works.
  let loaded = 0;
  let failed = 0;
  let offline = false;
  const tileFailed = (n = 1) => { failed += n; if (!offline && loaded === 0 && failed >= 4) goOffline(); };

  const layers = {};
  let lang = savedLang();
  for (const [name, b] of Object.entries(BASEMAPS)) {
    if (b.vector) {
      if (!vectorOk()) continue;
      const v = L.maplibreGL({ style: b.style, attribution: b.attribution, interactive: false });
      // The MapLibre map exists once the layer is on the map.
      v.on('add', () => {
        const gl = v.getMaplibreMap();
        if (!gl || gl._tpWired) return;
        gl._tpWired = true;
        let ready = false;
        // Give the Streets map 15 s to load its style; if it cannot, use the raster map.
        const timer = setTimeout(() => { if (!ready) vectorFailed(); }, 15000);
        // 'styledata' fires once the style itself has arrived; 'load' waits for every
        // first tile, font and icon, so one slow or missing tile must not count.
        gl.on('styledata', () => {
          if (!ready) { ready = true; loaded++; clearTimeout(timer); }
          applyLang(gl, resolveLang(lang));
        });
        gl.on('data', (e) => { if (e.dataType === 'source' && e.tile) loaded++; });
        // Only a style that never loads counts as a failure. A missing tile, font
        // or icon afterwards is normal on the free server and must not switch the
        // whole map off (that used to send the map offline and hide the Aa picker).
        gl.on('error', () => { if (!ready) { clearTimeout(timer); vectorFailed(); } });
      });
      layers[name] = v;
    } else {
      const t = L.tileLayer(b.url, { attribution: b.attribution, subdomains: b.subdomains || 'abc', maxZoom: b.maxZoom, detectRetina: false });
      t.on('tileload', () => { loaded++; });
      t.on('tileerror', () => tileFailed());
      layers[name] = t;
    }
  }
  const start = savedBasemap();
  let current = start;
  layers[start].addTo(map);
  map.setMaxZoom(BASEMAPS[start].maxZoom);
  const switcher = L.control.layers(layers, null, { position: 'topright', collapsed: true }).addTo(map);
  const RASTER = 'OpenStreetMap (local names)';
  function showBase(name) {
    if (name === current || !layers[name]) return;
    map.removeLayer(layers[current]);
    layers[name].addTo(map);
    current = name;
    map.setMaxZoom(BASEMAPS[name].maxZoom);
    try { localStorage.setItem('tp-basemap', name); } catch { /* private mode */ }
  }
  // The Streets map could not load (blocked or down): carry on with the raster map.
  let vectorDead = false;
  function vectorFailed() {
    if (vectorDead || offline) return;
    vectorDead = true;
    const v = layers.Streets;
    if (current === 'Streets') showBase(RASTER);
    switcher.removeLayer(v);
    delete layers.Streets;
    langControl.remove();
  }

  // Label language picker, shown while the Streets map is on.
  const LangControl = L.Control.extend({
    onAdd() {
      const box = L.DomUtil.create('div', 'leaflet-bar map-lang');
      box.innerHTML = `<label title="Language of place names on the map"><span>Aa</span><select aria-label="Map language">${MAP_LANGS.map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select></label>`;
      const sel = box.querySelector('select');
      sel.value = MAP_LANGS.some(([k]) => k === lang) ? lang : 'auto';
      L.DomEvent.disableClickPropagation(box);
      sel.addEventListener('change', () => {
        lang = sel.value;
        try { localStorage.setItem('tp-map-lang', lang); } catch { /* private mode */ }
        // Only the Streets map can redraw its labels, so picking a language switches to it.
        if (current !== 'Streets') showBase('Streets');
        const gl = layers.Streets?.getMaplibreMap?.();
        if (gl) applyLang(gl, resolveLang(lang));
      });
      return box;
    },
  });
  // Always shown while the Streets map is available, whichever map is on.
  const langControl = new LangControl({ position: 'topright' });
  if (layers.Streets) langControl.addTo(map);
  map.on('baselayerchange', (e) => {
    current = e.name;
    try { localStorage.setItem('tp-basemap', e.name); } catch { /* private mode */ }
    map.setMaxZoom(BASEMAPS[e.name].maxZoom);
  });
  async function goOffline() {
    offline = true;
    Object.values(layers).forEach((t) => map.removeLayer(t));
    map.removeControl(switcher);
    langControl.remove();
    // No internet: draw land and borders ourselves so the map still makes sense.
    el.classList.add('offline-map');
    el.style.background = '#cfe6ee';
    const w = await worldLayers();
    const pane = map.createPane('basemap');
    pane.style.zIndex = 150;
    // Vector outlines are only drawn when zoomed out: at street level their
    // coordinates get huge and some browsers mis-paint them, so a plain land
    // colour with a faint grid is used instead.
    const outline = L.layerGroup([
      L.geoJSON(w.land, { pane: 'basemap', interactive: false, style: { color: '#b9ccc9', weight: 1, fillColor: '#f6f1e7', fillOpacity: 1 } }),
      L.geoJSON(w.borders, { pane: 'basemap', interactive: false, style: { color: '#c9b9a3', weight: 1, dashArray: '3 3' } }),
    ]);
    const syncOutline = () => {
      const near = map.getZoom() >= 8;
      el.style.background = near ? '#f6f1e7' : '#cfe6ee';
      if (near) map.removeLayer(outline); else if (!map.hasLayer(outline)) outline.addTo(map);
    };
    map.on('zoomend', syncOutline);
    syncOutline();
    // Faint graph-paper grid so a zoomed-in city view is not a blank page.
    const Grid = L.GridLayer.extend({
      createTile() {
        const c = document.createElement('canvas');
        c.width = c.height = 256;
        const g = c.getContext('2d');
        g.strokeStyle = 'rgba(11,59,79,.07)';
        for (let i = 0; i <= 256; i += 64) {
          g.beginPath(); g.moveTo(i, 0); g.lineTo(i, 256); g.stroke();
          g.beginPath(); g.moveTo(0, i); g.lineTo(256, i); g.stroke();
        }
        return c;
      },
    });
    new Grid({ pane: 'basemap', minZoom: 8 }).addTo(map);
    map.attributionControl.addAttribution('Offline outline: Natural Earth via world-atlas');
    map.fire('offlinebasemap');
  }
  map.isOffline = () => offline;
  return map;
}

/** SVG map pin for an attraction type. */
export function pinIcon(type, { hl = false, ghost = false, size = 34 } = {}) {
  const color = TYPE_COLOR[type] || '#0b3b4f';
  const glyph = (ICON[type] || ICON.pin).replace('<svg ', `<svg x="8" y="7" width="18" height="18" color="#fff" `);
  const h = Math.round(size * 1.25);
  return L.divIcon({
    className: `pin ${hl ? 'hl' : ''} ${ghost ? 'ghost' : ''}`,
    iconSize: [size, h],
    iconAnchor: [size / 2, h],
    popupAnchor: [0, -h + 6],
    html: `<svg width="${size}" height="${h}" viewBox="0 0 34 42">
      <path d="M17 1C8.2 1 1 8 1 16.6 1 28.3 17 41 17 41s16-12.7 16-24.4C33 8 25.8 1 17 1z" fill="${color}" stroke="#fff" stroke-width="2"/>
      ${glyph}</svg>`,
  });
}

/** Round numbered marker for a trip stop. */
export function stopIcon(n) {
  return L.divIcon({
    className: '',
    iconSize: [30, 30],
    iconAnchor: [15, 15],
    html: `<div class="city-dot showcase" style="width:30px;height:30px;font-size:13px">${n}</div>`,
  });
}

/** Bubble for a country on the zoomed-out world map, showing how many cities it has. */
export function countryIcon(n) {
  const s = Math.round(26 + Math.min(1, n / 30) * 18);
  return L.divIcon({
    className: '',
    iconSize: [s, s],
    iconAnchor: [s / 2, s / 2],
    html: `<div class="city-dot country" style="width:${s}px;height:${s}px">${n}</div>`,
  });
}

/** Bubble for a city on the world map, sized by how many places it has. */
export function cityIcon(d, showcase) {
  const s = Math.round(18 + Math.min(1, d.attractions / 40) * 18);
  return L.divIcon({
    className: '',
    iconSize: [s, s],
    iconAnchor: [s / 2, s / 2],
    html: `<div class="city-dot ${showcase ? 'showcase' : d.map_detail === 'placed' ? 'placed' : ''}" style="width:${s}px;height:${s}px">${d.attractions}</div>`,
  });
}
