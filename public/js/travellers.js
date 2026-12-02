// Travellers page: find people by username or name. Admins also see emails
// and can add, edit and remove travellers.
import { get, del, esc, toast, ICON, plural, fmtDate, confirmBox, avatar, emptyState, isAdmin } from './ui.js';
import { travellerForm, newTripForm } from './dialogs.js';

let root;
let q = '';

export function mountTravellers(el) {
  root = el;
  root.innerHTML = `<div class="page"><div class="page-inner">
    <div class="page-title"><div class="grow"><h1>Travellers</h1><p>Find people by their username to share trips with them (<code>app_user</code>).</p></div>
      <button class="btn primary" id="add-user">${ICON.plus} Add traveller</button></div>
    <div class="card">
      <div class="card-h"><div class="search grow">${ICON.search}<input class="input" id="user-q" placeholder="Search by username or name"></div></div>
      <div class="card-b"><div id="user-table"></div></div>
    </div></div></div>`;
  root.querySelector('#add-user').addEventListener('click', () => travellerForm({ onSaved: (u) => { q = u.email; root.querySelector('#user-q').value = q; load(); } }));
  let t;
  root.querySelector('#user-q').addEventListener('input', (e) => { clearTimeout(t); t = setTimeout(() => { q = e.target.value.trim(); load(); }, 220); });
}

export function showTravellers() {
  root.querySelector('#user-q').placeholder = isAdmin() ? 'Search by username, name, email or ID' : 'Search by username or name';
  load();
}

async function load() {
  const rows = await get(`/api/users?limit=50${q ? `&q=${encodeURIComponent(q)}` : ''}`).catch((e) => { toast(e.message, 'err'); return []; });
  root.querySelector('#user-table').innerHTML = `
    <p class="muted small">${q ? `${plural(rows.length, 'match')}${rows.length === 50 ? ' (first 50)' : ''}` : 'Newest 50 travellers. Search to find anyone.'}</p>
    ${!rows.length ? emptyState({ title: q ? `No travellers match “${q}”` : 'No travellers yet', text: 'Try part of a username or name.', action: 'Clear search', actionId: 'user-clear' }) : `
    <table class="tbl"><thead><tr><th>ID</th><th>Name</th><th>Username</th>${isAdmin() ? '<th>Email</th>' : ''}<th class="num">Trips</th><th class="num">Upcoming</th><th>Last trip ends</th><th></th></tr></thead><tbody>
    ${rows.map((u) => `<tr>
      <td class="muted">${u.user_id}</td><td><span class="who">${avatar(u.name)}<b>${esc(u.name)}</b>${u.role === 'admin' ? ' <span class="tag coral">admin</span>' : ''}</span></td>
      <td>${u.username ? `@${esc(u.username)}` : '<span class="muted">–</span>'}</td>${isAdmin() ? `<td>${esc(u.email || '')}</td>` : ''}
      <td class="num">${u.trips ? `<a href="#/trips?user=${u.user_id}">${u.trips}</a>` : 0}</td><td class="num">${u.upcoming}</td>
      <td>${u.last_trip_end ? fmtDate(u.last_trip_end) : '<span class="muted">–</span>'}</td>
      <td style="text-align:right;white-space:nowrap">
        <button class="btn sm teal" data-plan="${u.user_id}">${ICON.trip} Plan trip</button>
        <button class="btn sm ghost" data-edit="${u.user_id}" title="Edit">${ICON.edit}</button>
        <button class="btn sm ghost danger" data-del="${u.user_id}" title="Remove">${ICON.trash}</button></td></tr>`).join('')}
    </tbody></table>`}`;
  root.querySelector('#user-clear')?.addEventListener('click', () => { q = ''; root.querySelector('#user-q').value = ''; load(); });
  const find = (id) => rows.find((u) => u.user_id === Number(id));
  root.querySelectorAll('[data-plan]').forEach((b) => b.addEventListener('click', () =>
    newTripForm({ user: find(b.dataset.plan), onSaved: (t) => (location.hash = `#/trips/${t.trip_id}`) })));
  root.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', () => travellerForm({ user: find(b.dataset.edit), onSaved: load })));
  root.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', async () => {
    const u = find(b.dataset.del);
    const ok = await confirmBox({
      title: `Remove ${u.name}?`,
      message: u.trips ? `${esc(u.name)} has <b>${plural(u.trips, 'trip')}</b>. Deleting the traveller also deletes those trips, their stops and bookings (<code>ON DELETE CASCADE</code>).` : 'They have no trips.',
      confirmLabel: 'Remove traveller',
    });
    if (!ok) return;
    try {
      const r = await del(`/api/users/${u.user_id}`);
      toast(`Removed ${r.name}${r.trips ? ` and ${plural(r.trips, 'trip')}` : ''}.`);
      load();
    } catch (e) { toast(e.message, 'err'); }
  }));
}
