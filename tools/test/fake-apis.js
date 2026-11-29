// Stand-in for Overpass, Wikidata and Wikimedia Commons, used to test
// `npm run enrich` where those services cannot be reached. Answers look like
// the real APIs' responses (same fields), with made-up but plausible places.
//   node tools/test/fake-apis.js 4100
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = Number(process.argv[2] || 4100);
const JPEG = fs.readFileSync(path.join(__dirname, 'sample.jpg'));
const CUISINES = ['italian', 'french', 'japanese;sushi', 'portuguese', 'spanish', 'regional', 'indian', 'burger', 'coffee_shop', 'pizza'];
const STREETS = ['Main Street', 'Rua Augusta', 'Rue de Rivoli', 'Via del Corso', 'Carrer de Mallorca', 'Queen Street West'];

function elements(s, w, n, e) {
  const out = [];
  let id = Math.round(Math.abs(s * 1000 + w * 7)) * 1000;
  const at = (i, k) => ({ lat: s + ((i * 37 + k * 11) % 100) / 100 * (n - s), lon: w + ((i * 53 + k * 29) % 100) / 100 * (e - w) });
  for (let i = 0; i < 20; i++) {
    const p = at(i, 1);
    out.push({ type: 'node', id: ++id, ...p, tags: { tourism: i % 7 === 6 ? 'hostel' : 'hotel', name: `Hotel Fixture ${i}`, stars: String(2 + (i % 4)), 'addr:street': STREETS[i % 6], 'addr:housenumber': String(10 + i), website: `https://hotel${i}.example`, ...(i % 4 === 0 ? { wikidata: `Q${9000 + i}` } : {}) } });
  }
  for (let i = 0; i < 50; i++) {
    const p = at(i, 2);
    out.push({ type: i % 3 ? 'node' : 'way', id: ++id, ...(i % 3 ? p : { center: p }), tags: { amenity: i % 5 === 4 ? 'cafe' : 'restaurant', name: `Fixture Kitchen ${i}`, cuisine: CUISINES[i % 10], opening_hours: 'Mo-Su 12:00-23:00', 'addr:street': STREETS[i % 6], 'addr:housenumber': String(i + 1), ...(i % 9 === 0 ? { wikimedia_commons: `File:Fixture restaurant ${i}.jpg` } : {}) } });
  }
  const kinds = [['tourism', 'museum'], ['tourism', 'viewpoint'], ['tourism', 'attraction'], ['historic', 'monument'], ['leisure', 'park'], ['tourism', 'gallery']];
  for (let i = 0; i < 30; i++) {
    const p = at(i, 3);
    const [k, v] = kinds[i % kinds.length];
    out.push({ type: 'way', id: ++id, center: p, tags: { [k]: v, name: `Fixture Sight ${i}`, wikidata: `Q${8000 + i}`, ...(i % 4 === 0 ? { fee: 'no' } : {}) } });
  }
  out.push({ type: 'node', id: ++id, lat: s, lon: w, tags: { amenity: 'restaurant', name: '12' } }); // junk name, filtered out
  return out;
}

const send = (res, obj) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };

http.createServer((req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  if (url.pathname.startsWith('/img/')) { res.writeHead(200, { 'Content-Type': 'image/jpeg' }); res.end(JPEG); return; }
  if (url.pathname === '/interpreter') {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const q = decodeURIComponent(body.replace(/^data=/, ''));
      const centres = [...q.matchAll(/around:\d+,([-\d.]+),([-\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])]);
      const uniq = [...new Map(centres.map((c) => [c.join(), c])).values()];
      const all = [];
      const bb = q.match(/\((-?[\d.]+),(-?[\d.]+),(-?[\d.]+),(-?[\d.]+)\)/);
      if (!uniq.length && bb) return send(res, { elements: elements(...bb.slice(1).map(Number)) }); // live layer bbox query
      uniq.forEach(([lat, lon], k) => {
        const d = 0.005;
        for (const el of elements(lat - d, lon - d, lat + d, lon + d)) if (Math.abs(el.id) % uniq.length === k % uniq.length) all.push(el);
      });
      send(res, { elements: all });
    });
    return;
  }
  if (url.pathname === '/w/api.php') {
    const p = url.searchParams;
    if (p.get('action') === 'wbgetentities') {
      const entities = {};
      for (const id of p.get('ids').split('|')) {
        const n = Number(id.slice(1));
        entities[id] = { id, descriptions: { en: { value: n >= 9000 ? 'historic hotel' : 'art museum and landmark' } }, claims: n % 2 ? {} : { P18: [{ mainsnak: { datavalue: { value: `Fixture photo ${id}.jpg` } } }] } };
      }
      return send(res, { entities });
    }
    if (p.get('list') === 'geosearch') {
      const lat = Number(p.get('gscoord').split('|')[0]);
      const hit = Math.round(lat * 10000) % 3 === 0;
      return send(res, { query: { geosearch: hit ? [{ title: `File:Street near ${lat.toFixed(4)}.jpg` }, { title: 'File:Some map.svg' }] : [] } });
    }
    if (p.get('prop') === 'imageinfo') {
      const pages = {};
      const normalized = [];
      p.get('titles').split('|').forEach((t, i) => {
        const norm = t.replace(/_/g, ' ');
        if (norm !== t) normalized.push({ from: t, to: norm });
        pages[-1 - i] = { title: norm, imageinfo: [{ mime: 'image/jpeg', url: `http://localhost:${PORT}/img/full.jpg`, thumburl: `http://localhost:${PORT}/img/${i}.jpg`, descriptionurl: `https://commons.wikimedia.org/wiki/${encodeURIComponent(norm)}`, extmetadata: { Artist: { value: '<a href="//commons.wikimedia.org/wiki/User:Fixture">Fixture Photographer</a>' }, LicenseShortName: { value: 'CC BY-SA 4.0' } } }] };
      });
      return send(res, { query: { normalized, pages } });
    }
  }
  res.writeHead(404); res.end('not found');
}).listen(PORT, () => console.log(`fake APIs on http://localhost:${PORT}`));
