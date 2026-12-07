'use strict';

// ---------- small helpers --------------------------------------------------
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

const flashEl = $('#flash');
function flash(message, kind = 'ok') {
  flashEl.textContent = message || '';
  flashEl.className = 'flash ' + (message ? kind : '');
  if (message) setTimeout(() => flash(''), 3500);
}

async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(path, {
    method,
    credentials: 'same-origin',
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = null;
  try { data = await res.json(); } catch (_e) { /* ignore */ }
  if (!res.ok) {
    const msg = (data && data.error) || `Request failed (${res.status})`;
    throw new Error(msg);
  }
  return data || {};
}

function fmtDate(iso) {
  const d = new Date(iso);
  return d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
}
function fmtTime(iso) {
  const d = new Date(iso);
  return d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}
function fmtRange(a, b) { return `${fmtTime(a)} – ${fmtTime(b)}`; }

function toIsoFromLocal(value) {
  // <input type="datetime-local"> returns "YYYY-MM-DDTHH:mm" in LOCAL time.
  if (!value) return null;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString();
}

// ---------- state ----------------------------------------------------------
let currentUser = null;

// ---------- view switching -------------------------------------------------
function showView(name) {
  for (const v of ['auth', 'user', 'admin']) {
    const el = document.getElementById('view-' + v);
    if (el) el.hidden = v !== name;
  }
}

function renderNav() {
  const nav = $('#nav');
  nav.innerHTML = '';
  if (!currentUser) {
    nav.innerHTML = '<span class="who">Guest</span>';
    return;
  }
  const who = document.createElement('span');
  who.className = 'who';
  who.textContent = currentUser.email;
  who.setAttribute('data-testid', 'current-user');

  nav.appendChild(who);

  if (currentUser.role === 'admin') {
    const pill = document.createElement('span');
    pill.className = 'role-pill';
    pill.textContent = 'ADMIN';
    pill.setAttribute('data-testid', 'role-admin');
    nav.appendChild(pill);
  }

  const logout = document.createElement('button');
  logout.className = 'btn btn-ghost btn-sm';
  logout.type = 'button';
  logout.textContent = 'Log out';
  logout.setAttribute('data-testid', 'logout-button');
  logout.addEventListener('click', doLogout);
  nav.appendChild(logout);
}

// ---------- auth tabs ------------------------------------------------------
$$('.tab').forEach((t) => {
  t.addEventListener('click', () => {
    $$('.tab').forEach((x) => x.classList.toggle('is-active', x === t));
    const which = t.dataset.tab;
    $('#form-login').hidden = which !== 'login';
    $('#form-signup').hidden = which !== 'signup';
  });
});

$('#form-login').addEventListener('submit', async (e) => {
  e.preventDefault();
  const data = Object.fromEntries(new FormData(e.target).entries());
  try {
    const res = await api('/api/auth/login', { method: 'POST', body: data });
    currentUser = res.user;
    flash('Welcome back!', 'ok');
    await enterApp();
  } catch (err) { flash(err.message, 'err'); }
});

$('#form-signup').addEventListener('submit', async (e) => {
  e.preventDefault();
  const data = Object.fromEntries(new FormData(e.target).entries());
  try {
    const res = await api('/api/auth/signup', { method: 'POST', body: data });
    currentUser = res.user;
    flash('Account created.', 'ok');
    await enterApp();
  } catch (err) { flash(err.message, 'err'); }
});

async function doLogout() {
  try { await api('/api/auth/logout', { method: 'POST' }); } catch (_e) { /* ignore */ }
  currentUser = null;
  renderNav();
  showView('auth');
}

// ---------- user view ------------------------------------------------------
async function loadAvailableSlots() {
  const container = $('#available-slots');
  container.innerHTML = '';
  const { slots } = await api('/api/slots?available=1');
  if (!slots.length) {
    container.innerHTML = '<div class="empty">No available slots right now.</div>';
    return;
  }
  for (const s of slots) {
    const row = document.createElement('div');
    row.className = 'slot';
    row.setAttribute('data-testid', `available-slot-${s.id}`);
    row.innerHTML = `
      <div class="when">
        <span class="date">${fmtDate(s.starts_at)}</span>
        <span class="time">${fmtRange(s.starts_at, s.ends_at)}</span>
      </div>`;
    const btn = document.createElement('button');
    btn.className = 'btn btn-primary btn-sm';
    btn.textContent = 'Book';
    btn.type = 'button';
    btn.setAttribute('data-testid', `book-slot-${s.id}`);
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      try {
        await api('/api/bookings', { method: 'POST', body: { slot_id: s.id } });
        flash('Booked.', 'ok');
        await Promise.all([loadAvailableSlots(), loadMyBookings()]);
      } catch (err) {
        flash(err.message, 'err');
        btn.disabled = false;
      }
    });
    row.appendChild(btn);
    container.appendChild(row);
  }
}

async function loadMyBookings() {
  const container = $('#my-bookings');
  container.innerHTML = '';
  const { bookings } = await api('/api/bookings/mine');
  if (!bookings.length) {
    container.innerHTML = '<div class="empty">You have no bookings yet.</div>';
    return;
  }
  for (const b of bookings) {
    const row = document.createElement('div');
    row.className = 'slot';
    row.setAttribute('data-testid', `my-booking-${b.id}`);
    row.innerHTML = `
      <div class="when">
        <span class="date">${fmtDate(b.starts_at)}</span>
        <span class="time">${fmtRange(b.starts_at, b.ends_at)}</span>
      </div>`;
    const btn = document.createElement('button');
    btn.className = 'btn btn-danger btn-sm';
    btn.textContent = 'Cancel';
    btn.type = 'button';
    btn.setAttribute('data-testid', `cancel-booking-${b.id}`);
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      try {
        await api(`/api/bookings/${b.id}`, { method: 'DELETE' });
        flash('Cancelled.', 'ok');
        await Promise.all([loadAvailableSlots(), loadMyBookings()]);
      } catch (err) {
        flash(err.message, 'err');
        btn.disabled = false;
      }
    });
    row.appendChild(btn);
    container.appendChild(row);
  }
}

// ---------- admin view -----------------------------------------------------
async function loadAdminSlots() {
  const container = $('#admin-slots');
  container.innerHTML = '';
  const { slots } = await api('/api/slots');
  if (!slots.length) {
    container.innerHTML = '<div class="empty">No slots yet. Create one on the left.</div>';
    return;
  }
  for (const s of slots) {
    const row = document.createElement('div');
    row.className = 'slot';
    row.setAttribute('data-testid', `admin-slot-${s.id}`);
    row.innerHTML = `
      <div class="when">
        <span class="date">${fmtDate(s.starts_at)}${s.is_booked ? ' • booked' : ''}</span>
        <span class="time">${fmtRange(s.starts_at, s.ends_at)}</span>
      </div>`;
    const btn = document.createElement('button');
    btn.className = 'btn btn-danger btn-sm';
    btn.textContent = 'Delete';
    btn.type = 'button';
    btn.setAttribute('data-testid', `delete-slot-${s.id}`);
    btn.addEventListener('click', async () => {
      if (!confirm('Delete this slot? Any booking on it will also be removed.')) return;
      try {
        await api(`/api/slots/${s.id}`, { method: 'DELETE' });
        flash('Slot deleted.', 'ok');
        await Promise.all([loadAdminSlots(), loadAdminBookings()]);
      } catch (err) { flash(err.message, 'err'); }
    });
    row.appendChild(btn);
    container.appendChild(row);
  }
}

async function loadAdminBookings() {
  const container = $('#admin-bookings');
  container.innerHTML = '';
  const { bookings } = await api('/api/bookings');
  const header = document.createElement('div');
  header.className = 'booking-row header';
  header.innerHTML = '<div>ID</div><div>User</div><div>Slot</div><div></div>';
  container.appendChild(header);

  if (!bookings.length) {
    const empty = document.createElement('div');
    empty.className = 'empty';
    empty.textContent = 'No bookings yet.';
    container.appendChild(empty);
    return;
  }
  for (const b of bookings) {
    const row = document.createElement('div');
    row.className = 'booking-row';
    row.setAttribute('data-testid', `admin-booking-${b.id}`);
    row.innerHTML = `
      <div>#${b.id}</div>
      <div>${b.user_email}</div>
      <div>${fmtDate(b.starts_at)} ${fmtRange(b.starts_at, b.ends_at)}</div>`;
    const btn = document.createElement('button');
    btn.className = 'btn btn-danger btn-sm';
    btn.textContent = 'Cancel';
    btn.type = 'button';
    btn.setAttribute('data-testid', `admin-cancel-booking-${b.id}`);
    btn.addEventListener('click', async () => {
      try {
        await api(`/api/bookings/${b.id}`, { method: 'DELETE' });
        flash('Cancelled.', 'ok');
        await Promise.all([loadAdminSlots(), loadAdminBookings()]);
      } catch (err) { flash(err.message, 'err'); }
    });
    row.appendChild(btn);
    container.appendChild(row);
  }
}

$('#form-add-slot').addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = e.target;
  const data = Object.fromEntries(new FormData(form).entries());
  const starts_at = toIsoFromLocal(data.starts_at);
  const ends_at = toIsoFromLocal(data.ends_at);
  if (!starts_at || !ends_at) return flash('Please provide valid dates.', 'err');
  try {
    await api('/api/slots', { method: 'POST', body: { starts_at, ends_at } });
    form.reset();
    flash('Slot created.', 'ok');
    await loadAdminSlots();
  } catch (err) { flash(err.message, 'err'); }
});

// ---------- bootstrap ------------------------------------------------------
async function enterApp() {
  renderNav();
  if (currentUser.role === 'admin') {
    showView('admin');
    await Promise.all([loadAdminSlots(), loadAdminBookings()]);
  } else {
    showView('user');
    await Promise.all([loadAvailableSlots(), loadMyBookings()]);
  }
}

async function init() {
  try {
    const { user } = await api('/api/auth/me');
    currentUser = user;
  } catch (_e) { currentUser = null; }

  renderNav();
  if (currentUser) {
    await enterApp();
  } else {
    showView('auth');
  }
}

init();