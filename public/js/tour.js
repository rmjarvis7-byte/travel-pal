// First-visit welcome tour: three spotlight steps. Storage is optional;
// if localStorage is blocked the tour simply shows once per page load.
const KEY = 'tp-tour-done';
const STEPS = [
  { sel: '#city-search', title: 'Search any city', body: 'Type a city or country. Try “London” for the fully generated showcase city, or pick one of the real-street cities below the search.' },
  { sel: '#map', title: 'Explore the map', body: 'Click a city bubble to fly in. Pins are hotels, restaurants and activities; click one to see details, what is nearby, and to add it to a trip.' },
  { sel: '#sql-toggle', title: 'See the SQL', body: 'Every click runs real MySQL. Open this drawer to see each statement, how long it took and how many rows came back.' },
];

function done() { try { return localStorage.getItem(KEY) === '1'; } catch { return false; } }
function markDone() { try { localStorage.setItem(KEY, '1'); } catch { /* storage blocked */ } }

export function startTour(force = false) {
  if (!force && (done() || startTour.shown)) return;
  startTour.shown = true;
  // Skip steps whose target is hidden (the SQL button is admin-only).
  const steps = STEPS.filter((s) => document.querySelector(s.sel)?.getClientRects().length);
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
    const r = el.getBoundingClientRect();
    const pad = s.sel === '#map' ? -24 : 6;
    Object.assign(spot.style, { left: `${r.left - pad}px`, top: `${r.top - pad}px`, width: `${r.width + pad * 2}px`, height: `${r.height + pad * 2}px` });
    card.innerHTML = `
      <div class="tour-step">Step ${i + 1} of ${steps.length}</div>
      <h3>${s.title}</h3><p>${s.body}</p>
      <div class="tour-actions"><button class="btn sm ghost" data-a="skip">Skip tour</button><span class="spacer"></span>
      <div class="tour-dots">${steps.map((_, k) => `<i class="${k === i ? 'on' : ''}"></i>`).join('')}</div>
      <button class="btn primary sm" data-a="next">${i === steps.length - 1 ? 'Start exploring' : 'Next'}</button></div>`;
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
    else { left = r.left; top = r.top - ch - 14; }
    left = Math.max(16, Math.min(left, window.innerWidth - cw - 16));
    top = Math.max(16, Math.min(top, window.innerHeight - ch - 16));
    Object.assign(card.style, { left: `${left}px`, top: `${top}px` });
  }
  window.addEventListener('resize', place);
  document.addEventListener('keydown', onKey);
  place();
}
