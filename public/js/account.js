// Accounts: the "Log in" button in the header, the log in / sign up dialog,
// and the signed-in menu. The server decides what each role may do; this
// file only shows the right buttons (body.role-guest / role-user / role-admin).
import { get, post, esc, toast, modal, field, session } from './ui.js';

export async function loadSession() {
  try { session.user = await get('/api/auth/me'); } catch { session.user = null; }
  const role = session.user?.role || 'guest';
  document.body.classList.remove('role-guest', 'role-user', 'role-admin');
  document.body.classList.add(`role-${role}`);
  renderAccount();
  return session.user;
}

function renderAccount() {
  let box = document.getElementById('account');
  if (!box) {
    box = document.createElement('div');
    box.id = 'account';
    box.className = 'account';
    document.querySelector('.topbar .status').appendChild(box);
  }
  const u = session.user;
  box.innerHTML = u
    ? `<button class="acct-btn" id="acct-menu" title="Signed in as ${esc(u.email)}">
         <span class="acct-av">${esc((u.name || u.email)[0].toUpperCase())}</span><span class="acct-name">${esc(u.name)}</span>
         ${u.role === 'admin' ? '<span class="acct-role">ADMIN</span>' : ''}</button>`
    : '<button class="acct-btn login" id="acct-login">Log in</button>';
  box.querySelector('#acct-login')?.addEventListener('click', () => openLogin());
  box.querySelector('#acct-menu')?.addEventListener('click', openMenu);
}

function openMenu() {
  const u = session.user;
  modal({
    title: u.name,
    body: `<p style="margin:0 0 6px"><b>${esc(u.name)}</b>${u.role === 'admin' ? ' <span class="tag coral">admin</span>' : ''}</p>
      <p class="muted small" style="margin:0 0 12px">Signed in as ${esc(u.email)}${u.username ? ` (@${esc(u.username)})` : ''}</p>
      <p class="small" style="margin:0"><a href="#/trips?mine=1" data-mine>My trips and trips shared with me</a></p>`,
    submitLabel: 'Log out',
    onSubmit: async (form, h) => {
      await post('/api/auth/logout');
      h.close();
      location.reload();
    },
    onOpen: (h) => h.root.querySelector('[data-mine]').addEventListener('click', () => h.close()),
  });
}

/** The log in / sign up dialog. `reason` explains why it opened. */
export function openLogin(reason = '') {
  if (document.querySelector('.modal-back[data-login]')) return;
  let mode = 'login';
  const body = () => `
    ${reason ? `<div class="alert info" style="margin-bottom:12px">${esc(reason)}</div>` : ''}
    <div class="chips" style="margin-bottom:14px">
      <span class="chip ${mode === 'login' ? 'on hotel' : ''}" data-mode="login">Log in</span>
      <span class="chip ${mode === 'signup' ? 'on hotel' : ''}" data-mode="signup">Create an account</span>
    </div>
    ${mode === 'signup' ? field('Your name', '<input class="input" name="name" required maxlength="100" autocomplete="name">', { req: true }) : ''}
    ${field('Email', `<input class="input" ${mode === 'signup' ? 'type="email"' : ''} name="email" required maxlength="100" autocomplete="${mode === 'signup' ? 'email' : 'username'}" autocapitalize="off" spellcheck="false">`,
      { req: true, hint: mode === 'signup' ? 'Other travellers find you by your email to share trips with you.' : '' })}
    ${field('Password', `<div class="pw-wrap"><input class="input" type="password" name="password" required minlength="${mode === 'signup' ? 8 : 1}" autocomplete="${mode === 'signup' ? 'new-password' : 'current-password'}">
      <button type="button" class="pw-eye" data-eye aria-label="Show password" aria-pressed="false">Show</button></div>`,
      { req: true, hint: mode === 'signup' ? 'At least 8 characters.' : '' })}`;
  const m = modal({
    title: 'Welcome to Travel Pal',
    body: '<div data-auth></div>',
    submitLabel: 'Log in',
    onSubmit: async (form) => {
      const d = Object.fromEntries(new FormData(form));
      const user = await post(mode === 'login' ? '/api/auth/login' : '/api/auth/signup', d);
      toast(mode === 'login' ? `Welcome back, ${user.name}.` : `Account created. Welcome, ${user.name}!`, 'ok', { sql: false });
      m.close();
      setTimeout(() => location.reload(), 400);
    },
  });
  m.root.dataset.login = '1';
  const draw = () => {
    const box = m.root.querySelector('[data-auth]');
    box.innerHTML = body();
    m.root.querySelector('[data-submit]').textContent = mode === 'login' ? 'Log in' : 'Create account';
    box.querySelectorAll('[data-mode]').forEach((c) => c.addEventListener('click', () => { mode = c.dataset.mode; m.clearError(); draw(); }));
    // Our own show/hide button: the browser's built-in eye disappears once the box loses focus.
    const pw = box.querySelector('[name=password]');
    const eye = box.querySelector('[data-eye]');
    eye.addEventListener('mousedown', (e) => e.preventDefault()); // keep the cursor in the box
    eye.addEventListener('click', () => {
      const show = pw.type === 'password';
      pw.type = show ? 'text' : 'password';
      eye.textContent = show ? 'Hide' : 'Show';
      eye.setAttribute('aria-pressed', String(show));
      eye.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
    });
    setTimeout(() => box.querySelector('input')?.focus(), 20);
  };
  draw();
}

// Any request refused with "please log in" opens the dialog.
window.addEventListener('tp:login-required', (e) => openLogin(e.detail || 'Log in or create an account to do that.'));
