// Small UI toolkit: API calls, SQL console, toasts, modals, forms, typeahead,
// formatting and icons. No framework: plain DOM so every line is explainable.

// ---- Who is signed in (filled by account.js) ------------------------------
export const session = { user: null };
export const isAdmin = () => session.user?.role === 'admin';
export const loggedIn = () => !!session.user;

// ---- API ------------------------------------------------------------------
export async function api(method, url, body) {
  const opts = { method, headers: {} };
  if (body !== undefined) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  let res, json;
  try {
    res = await fetch(url, opts);
    json = await res.json();
  } catch (e) {
    const err = new Error('Cannot reach the Travel Pal server. Is `npm start` still running?');
    throw err;
  }
  if (json.sql) sqlConsole.add(method, url, json.sql, json.ok ? null : json.error);
  if (!json.ok) {
    if (json.code === 'LOGIN_REQUIRED') window.dispatchEvent(new CustomEvent('tp:login-required'));
    const err = new Error(json.error || 'Request failed');
    Object.assign(err, json, { status: res.status });
    throw err;
  }
  return json.data;
}
export const get = (url) => api('GET', url);
export const post = (url, b) => api('POST', url, b);
export const put = (url, b) => api('PUT', url, b);
export const patch = (url, b) => api('PATCH', url, b);
export const del = (url) => api('DELETE', url);

// ---- SQL console -------------------------------------------------------------
const KW = /\b(SELECT|FROM|WHERE|JOIN|LEFT|INNER|ON|AND|OR|NOT|EXISTS|IN|GROUP BY|ORDER BY|HAVING|LIMIT|INSERT INTO|VALUES|UPDATE|SET|DELETE|AS|CASE|WHEN|THEN|ELSE|END|COUNT|SUM|AVG|MIN|MAX|ROUND|COALESCE|CAST|DISTINCT|WITH ROLLUP|START TRANSACTION|COMMIT|ROLLBACK|INTERVAL|DAY|LIKE|IS|NULL|DESC|ASC|FOR UPDATE|GROUP_CONCAT|DATEDIFF|GREATEST|LEAST|CURDATE|SEPARATOR|BETWEEN|OFFSET)\b/g;

function highlight(sql) {
  // Escape only &, < and > so quotes survive for the string highlighting.
  return String(sql).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]))
    .replace(/'([^']*)'/g, '<span class="str">\'$1\'</span>')
    .replace(KW, '<span class="kw">$1</span>')
    .replace(/(?<![\w.])(\d+(\.\d+)?)(?![\w])/g, '<span class="numv">$1</span>');
}

/** Break long statements before their main clauses so they read like hand-written SQL.
 *  Only splits outside quotes and at the top level of brackets (subqueries stay on one line). */
export function prettySql(sql) {
  sql = String(sql);
  if (sql.length < 90) return sql;
  const CLAUSE = /^(FROM|WHERE|LEFT JOIN|JOIN|INNER JOIN|GROUP BY|ORDER BY|HAVING|LIMIT|SET|VALUES|ON DUPLICATE)\b/i;
  let out = '';
  let depth = 0;
  let quote = false;
  for (let i = 0; i < sql.length; i++) {
    const c = sql[i];
    if (c === "'") quote = !quote;
    if (!quote) {
      if (c === '(') depth++;
      else if (c === ')') depth--;
      else if (c === ' ' && depth === 0 && !/(LEFT|INNER)$/i.test(out) && CLAUSE.test(sql.slice(i + 1, i + 20))) {
        const extra = /^(JOIN|LEFT JOIN|INNER JOIN)\b/i.test(sql.slice(i + 1, i + 12)) ? '  ' : '';
        out += '\n' + extra;
        continue;
      }
    }
    out += c;
  }
  return out;
}

export const sqlConsole = {
  entries: [],
  add(method, url, statements, error) {
    if (!statements.length) return;
    this.entries.unshift({ method, url, statements, error, at: new Date() });
    this.entries = this.entries.slice(0, 40);
    this.render();
  },
  render() {
    const total = this.entries.reduce((n, e) => n + e.statements.length, 0);
    document.getElementById('sql-count').textContent = total;
    document.getElementById('sql-list').innerHTML = this.entries.map((e) => `
      <div class="sql-entry">
        <div class="hd"><b>${e.method} ${esc(decodeURIComponent(e.url))}</b>
          <span>${e.at.toLocaleTimeString()}</span>
          ${e.error ? `<span class="err">✖ ${esc(e.error)}</span>` : ''}</div>
        ${e.statements.map((s, k) => `<div class="sql-st"><pre>${highlight(prettySql(s.sql))};</pre><button class="sql-copy" data-copy="${this.entries.indexOf(e)}:${k}" title="Copy this statement">Copy</button></div>
          <div class="hd">${s.kind ? `${s.rows} ${s.kind} · ${s.ms} ms` : ''}</div>`).join('')}
      </div>`).join('') || '<p class="muted">Click around the app: the SQL for each action appears here.</p>';
    document.querySelectorAll('#sql-list [data-copy]').forEach((b) => b.addEventListener('click', async () => {
      const [i, k] = b.dataset.copy.split(':').map(Number);
      const text = `${this.entries[i].statements[k].sql};`;
      try { await navigator.clipboard.writeText(text); b.textContent = 'Copied'; } catch { b.textContent = 'Select and copy'; }
      setTimeout(() => { b.textContent = 'Copy'; }, 1500);
    }));
  },
  open() { document.getElementById('sql-drawer').classList.add('open'); },
  toggle() { document.getElementById('sql-drawer').classList.toggle('open'); },
};

// ---- Toasts -------------------------------------------------------------------
export function toast(message, kind = 'ok', { sql = true } = {}) {
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.innerHTML = `<div>${kind === 'ok' ? '✓' : '!'}</div><div>${esc(message)}${sql && isAdmin() ? '<span class="t-sql">Show the SQL</span>' : ''}</div>`;
  el.querySelector('.t-sql')?.addEventListener('click', () => sqlConsole.open());
  document.getElementById('toasts').appendChild(el);
  setTimeout(() => el.remove(), kind === 'ok' ? 4200 : 7000);
}

// ---- Escaping & formatting -----------------------------------------------------
export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
export const money = (n) => (n === null || n === undefined ? '' :
  Number(n) === 0 ? 'Free' : '$' + Number(n).toLocaleString('en-CA', { minimumFractionDigits: 0, maximumFractionDigits: 2 }));
export const stars = (r) => {
  const n = Number(r) || 0;
  return `<span class="stars" title="${n} out of 5">${'★'.repeat(n)}<span class="off">${'★'.repeat(5 - n)}</span></span>`;
};
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export function fmtDate(s, { weekday = false, year = true } = {}) {
  if (!s) return '';
  const [y, m, d] = s.slice(0, 10).split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return `${weekday ? DAYS[dt.getDay()] + ' ' : ''}${MONTHS[m - 1]} ${d}${year ? ', ' + y : ''}`;
}
export function fmtTime(s) {
  if (!s || s.length < 16) return '';
  let [h, mi] = s.slice(11, 16).split(':').map(Number);
  const ap = h >= 12 ? 'pm' : 'am';
  h = h % 12 || 12;
  return `${h}${mi ? ':' + String(mi).padStart(2, '0') : ''} ${ap}`;
}
export function fmtRange(a, b) {
  if (!a) return '';
  const sameYear = a.slice(0, 4) === b.slice(0, 4);
  return `${fmtDate(a, { year: !sameYear })} – ${fmtDate(b)}`;
}
export const nightsBetween = (a, b) => Math.max(0, Math.round((Date.parse(b.slice(0, 10)) - Date.parse(a.slice(0, 10))) / 86400000));
export const toLocalInput = (s) => (s ? s.slice(0, 16).replace(' ', 'T') : '');
export const plural = (n, w) => `${n} ${w}${Number(n) === 1 ? '' : 's'}`;
export function addDays(dateStr, n) {
  const [y, m, d] = dateStr.slice(0, 10).split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + n));
  return dt.toISOString().slice(0, 10);
}
export const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

// ---- Icons ---------------------------------------------------------------------
export const ICON = {
  hotel: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 18V6"/><path d="M3 14h18v4"/><path d="M21 14v-2a3 3 0 0 0-3-3h-7v5"/><circle cx="7" cy="11" r="2"/></svg>',
  restaurant: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 3v8"/><path d="M4 3v5a3 3 0 0 0 6 0V3"/><path d="M7 11v10"/><path d="M17 21V3c-2.2 1.2-3 3.6-3 6.5V13h3"/></svg>',
  activity: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 21V4"/><path d="M5 4h11l-2 4 2 4H5"/></svg>',
  search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>',
  plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
  edit: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>',
  trash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6"/></svg>',
  move: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 9l-3 3 3 3M9 5l3-3 3 3M15 19l-3 3-3-3M19 9l3 3-3 3M2 12h20M12 2v20"/></svg>',
  trip: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="18" r="2"/><circle cx="18" cy="6" r="2"/><path d="M8 18h6a4 4 0 0 0 0-8h-4a4 4 0 0 1 0-8h6"/></svg>',
  calendar: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 11h18"/></svg>',
  x: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>',
  print: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9V3h12v6"/><rect x="3" y="9" width="18" height="8" rx="2"/><path d="M6 14h12v7H6z"/></svg>',
  pin: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21s-7-6.1-7-11.5a7 7 0 0 1 14 0C19 14.9 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/></svg>',
};
export const TYPE_LABEL = { hotel: 'Hotel', restaurant: 'Restaurant', activity: 'Activity' };
export const TYPE_PLURAL = { hotel: 'Hotels', restaurant: 'Restaurants', activity: 'Activities' };
export const TYPE_COLOR = { hotel: '#5b5bd6', restaurant: '#e8590c', activity: '#2b9348' };

// ---- Modal ---------------------------------------------------------------------
/**
 * Open a modal. `body` is HTML; `onSubmit(form, modal)` runs when the
 * primary button is pressed and may throw to show an error. Returns
 * a handle with close() and the root element.
 */
export function modal({ title, icon = '', body, submitLabel = 'Save', submitClass = 'primary', wide = false, onSubmit, onOpen, extraFooter = '' }) {
  const back = document.createElement('div');
  back.className = 'modal-back';
  back.innerHTML = `
    <form class="modal ${wide ? 'wide' : ''}" novalidate>
      <div class="modal-h">${icon}<h2>${esc(title)}</h2>
        <button type="button" class="btn ghost sm x" data-close aria-label="Close">${ICON.x}</button></div>
      <div class="modal-b"><div class="alert err hidden" data-err></div>${body}</div>
      <div class="modal-f">${extraFooter}<div class="spacer"></div>
        <button type="button" class="btn" data-close>Cancel</button>
        ${onSubmit ? `<button type="submit" class="btn ${submitClass}" data-submit>${esc(submitLabel)}</button>` : ''}
      </div>
    </form>`;
  const form = back.querySelector('form');
  const errBox = back.querySelector('[data-err]');
  const handle = {
    root: back,
    form,
    close() { back.remove(); document.removeEventListener('keydown', onKey); },
    error(msg) { errBox.textContent = msg; errBox.classList.remove('hidden'); errBox.scrollIntoView({ block: 'nearest' }); },
    clearError() { errBox.classList.add('hidden'); },
  };
  const onKey = (e) => { if (e.key === 'Escape') handle.close(); };
  document.addEventListener('keydown', onKey);
  back.addEventListener('mousedown', (e) => { if (e.target === back) handle.close(); });
  back.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => handle.close()));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!onSubmit) return;
    handle.clearError();
    if (!validateForm(form)) { handle.error('Please fix the highlighted fields.'); return; }
    const btn = back.querySelector('[data-submit]');
    btn.disabled = true;
    try {
      await onSubmit(form, handle);
    } catch (err) {
      handle.error(err.message);
    } finally {
      btn.disabled = false;
    }
  });
  document.body.appendChild(back);
  onOpen?.(handle);
  setTimeout(() => form.querySelector('input:not([type=hidden]),select,textarea')?.focus(), 30);
  return handle;
}

/** Confirm dialog that resolves true/false. */
export function confirmBox({ title, message, confirmLabel = 'Delete', danger = true }) {
  return new Promise((resolve) => {
    let done = false;
    const m = modal({
      title,
      body: `<p style="margin:4px 0 8px;line-height:1.5">${message}</p>`,
      submitLabel: confirmLabel,
      submitClass: danger ? 'primary' : 'teal',
      onSubmit: async () => { done = true; m.close(); resolve(true); },
    });
    const origClose = m.close;
    m.close = () => { origClose(); if (!done) resolve(false); };
    m.root.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => resolve(false)));
  });
}

// ---- Forms & client-side validation ------------------------------------------
export function field(label, inner, { req = false, hint = '' } = {}) {
  return `<label class="field"><span>${esc(label)}${req ? ' <span class="req">*</span>' : ''}</span>${inner}${hint ? `<div class="muted small" style="margin-top:4px">${hint}</div>` : ''}</label>`;
}

/**
 * Checks required fields, numeric ranges and data-after="otherName" date order.
 * Marks invalid inputs and shows an inline message under each.
 */
export function validateForm(form) {
  let ok = true;
  form.querySelectorAll('.field-error').forEach((e) => e.remove());
  form.querySelectorAll('.invalid').forEach((e) => e.classList.remove('invalid'));
  const fail = (el, msg) => {
    ok = false;
    el.classList.add('invalid');
    const m = document.createElement('div');
    m.className = 'field-error';
    m.textContent = msg;
    el.insertAdjacentElement('afterend', m);
  };
  form.querySelectorAll('input, select, textarea').forEach((el) => {
    if (el.disabled || (el.type === 'hidden' && !el.required)) return;
    const v = el.value.trim();
    if (el.required && !v) return fail(el.type === 'hidden' ? el.previousElementSibling || el : el, 'Required.');
    if (!v) return;
    if (el.type === 'number') {
      const n = Number(v);
      if (!Number.isFinite(n)) return fail(el, 'Must be a number.');
      if (el.min !== '' && n < Number(el.min)) return fail(el, `Must be at least ${el.min}.`);
      if (el.max !== '' && n > Number(el.max)) return fail(el, `Must be at most ${el.max}.`);
      if (el.dataset.gt !== undefined && !(n > Number(el.dataset.gt))) return fail(el, `Must be more than ${el.dataset.gt}.`);
    }
    if (el.type === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return fail(el, 'Enter an email like name@example.com.');
    if (el.maxLength > 0 && v.length > el.maxLength) return fail(el, `At most ${el.maxLength} characters.`);
    if (el.dataset.after) {
      const other = form.querySelector(`[name="${el.dataset.after}"]`);
      if (other && other.value && v <= other.value && !(el.dataset.allowEqual && v === other.value)) {
        return fail(el, el.dataset.afterMsg || 'Must be after the start.');
      }
    }
  });
  return ok;
}

export const formData = (form) => Object.fromEntries(new FormData(form).entries());

// ---- Typeahead --------------------------------------------------------------------
/**
 * Attach a typeahead to an <input>. fetcher(q) -> Promise<items>;
 * render(item) -> HTML; onSelect(item).
 */
export function typeahead(input, { fetcher, render, onSelect, minChars = 1, emptyText = 'No matches' }) {
  // The list is fixed-positioned on <body> so a scrolling modal cannot clip it.
  const list = document.createElement('div');
  list.className = 'ta-list hidden';
  document.body.appendChild(list);
  const place = () => {
    const r = input.getBoundingClientRect();
    Object.assign(list.style, { position: 'fixed', left: `${r.left}px`, top: `${r.bottom + 4}px`, width: `${Math.max(r.width, 260)}px`, right: 'auto' });
  };
  let items = [];
  let hl = -1;
  let seq = 0;
  let timer;
  const close = () => { list.classList.add('hidden'); hl = -1; };
  const draw = () => {
    list.innerHTML = items.length
      ? items.map((it, i) => `<div class="ta-item ${i === hl ? 'hl' : ''}" data-i="${i}">${render(it)}</div>`).join('')
      : `<div class="ta-empty">${esc(emptyText)}</div>`;
    if (!input.isConnected) { list.remove(); return; }
    place();
    list.classList.remove('hidden');
  };
  const choose = (i) => { const it = items[i]; if (!it) return; close(); onSelect(it); };
  list.addEventListener('mousedown', (e) => {
    const el = e.target.closest('.ta-item');
    if (el) { e.preventDefault(); choose(Number(el.dataset.i)); }
  });
  input.addEventListener('input', () => {
    clearTimeout(timer);
    const q = input.value.trim();
    if (q.length < minChars) { close(); return; }
    timer = setTimeout(async () => {
      const my = ++seq;
      const res = await fetcher(q).catch(() => []);
      if (my !== seq) return;
      items = res;
      hl = items.length ? 0 : -1;
      draw();
    }, 160);
  });
  input.addEventListener('focus', () => { if (input.value.trim().length >= minChars && items.length) draw(); });
  input.addEventListener('blur', () => setTimeout(close, 120));
  input.addEventListener('keydown', (e) => {
    if (list.classList.contains('hidden')) return;
    if (e.key === 'ArrowDown') { hl = Math.min(items.length - 1, hl + 1); draw(); e.preventDefault(); }
    if (e.key === 'ArrowUp') { hl = Math.max(0, hl - 1); draw(); e.preventDefault(); }
    if (e.key === 'Enter' && hl >= 0) { choose(hl); e.preventDefault(); }
    if (e.key === 'Escape') close();
  });
  return { close };
}

export function placeIcon(type, size = 36) {
  return `<div class="ico bg-${type}" style="width:${size}px;height:${size}px">${ICON[type] || ICON.pin}</div>`;
}

/** Photo thumbnail when the place has one (npm run enrich), else the type icon. */
export function placeThumb(a, size = 36) {
  if (!a.photo) return placeIcon(a.type, size);
  return `<div class="ico thumb" style="width:${size}px;height:${size}px"><img src="${esc(a.photo)}" alt="" loading="lazy" onerror="this.parentNode.outerHTML='${placeIcon(a.type, size).replace(/"/g, '&quot;').replace(/'/g, '&#39;')}'"><i class="bg-${a.type}"></i></div>`;
}

/** What a place is, in a few words, for photo placeholders. */
export function kindLine(a) {
  if (a.type === 'restaurant') return [a.cuisine, a.restaurant_type].filter(Boolean).join(' · ');
  if (a.type === 'hotel') return a.room_type ? `Hotel · ${a.room_type}` : 'Hotel';
  return 'Activity';
}

export function priceLabel(a) {
  if (a.type === 'hotel') return `${money(a.hotel_price)}<small>per night</small>`;
  if (a.type === 'activity') return `${money(a.activity_price)}<small>${Number(a.activity_price) ? 'per person' : ''}</small>`;
  return `<small>${esc(a.restaurant_type || '')}</small>`;
}
export function subLabel(a) {
  if (a.type === 'hotel') return esc(a.room_type);
  if (a.type === 'restaurant') return `${esc(a.cuisine)} · ${esc(a.restaurant_type)}`;
  if (a.type === 'activity') return `${Number(a.duration)} h`;
  return '';
}

/** Shimmering placeholder rows while data loads. kind: 'list' | 'detail' */
export function skeleton(n = 6, kind = 'list') {
  if (kind === 'detail') {
    return `<div class="detail-inner skel-wrap" aria-busy="true" aria-label="Loading">
      <div class="sk" style="width:90px;height:20px"></div><div class="sk" style="width:55%;height:34px;margin:10px 0"></div>
      <div class="sk" style="width:40%;height:14px;margin-bottom:24px"></div>
      <div class="trip-grid"><div style="display:grid;gap:12px">${'<div class="sk" style="height:74px"></div>'.repeat(4)}</div>
      <div style="display:grid;gap:12px"><div class="sk" style="height:300px"></div><div class="sk" style="height:180px"></div></div></div></div>`;
  }
  return `<div class="skel-wrap" aria-busy="true" aria-label="Loading">${Array.from({ length: n }, (_, i) => `
    <div class="sk-row"><div class="sk sk-ic"></div><div style="flex:1;display:grid;gap:7px">
      <div class="sk" style="width:${55 + ((i * 17) % 35)}%;height:13px"></div><div class="sk" style="width:${35 + ((i * 23) % 30)}%;height:10px"></div></div></div>`).join('')}</div>`;
}

/** Round initials badge with a stable colour per name. */
export function avatar(name = '') {
  const ini = name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const hues = ['#14b8a6', '#f2644c', '#5b5bd6', '#d97706', '#2b9348', '#0284c7', '#c026d3', '#0b3b4f'];
  return `<span class="avatar" style="background:${hues[h % hues.length]}">${esc(ini)}</span>`;
}

/** Friendly empty or error panel: logo mark, title, line of help, optional action button. */
export function emptyState({ title, text = '', action = '', actionId = '', pad = 40 }) {
  return `<div class="empty-state" style="padding:${pad}px 20px">
    <img src="/brand/logo-mark.svg" alt="">
    <h3>${esc(title)}</h3>${text ? `<p>${text}</p>` : ''}
    ${action ? `<button class="btn sm" id="${actionId}">${action}</button>` : ''}</div>`;
}

// Readable links: #/explore/london-canada/royal-ontario-museum-181, #/trips/homecoming-weekend-3001.
// Places and trips keep their id at the end (names repeat); old number-only links still work.
export const slug = (s = '') => String(s).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
export const citySlug = (d) => slug(`${d.city} ${d.country}`);
export const placeSeg = (p) => `${slug(p.name)}-${p.attraction_id}`.replace(/^-/, '');
export const tripSeg = (t) => `${slug(t.trip_name)}-${t.trip_id}`.replace(/^-/, '');
/** The id at the end of a link segment ("royal-ontario-museum-181" or "181"). */
export const idFrom = (seg) => { const m = /(?:^|-)(\d+)$/.exec(seg || ''); return m ? Number(m[1]) : null; };
