// ---------- state ----------
const state = { token: localStorage.getItem('token') || null, user: null };

// ---------- helpers ----------
async function api(path, opts = {}) {
  const headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
  if (state.token) headers['Authorization'] = `Bearer ${state.token}`;
  const res = await fetch(path, { ...opts, headers });
  let data = null;
  try { data = await res.json(); } catch (e) {}
  if (!res.ok) throw new Error((data && data.error) || `HTTP ${res.status}`);
  return data;
}

function fmtDateTime(iso) {
  const d = new Date(iso);
  return d.toLocaleString(undefined, {
    weekday: 'short', month: 'short', day: 'numeric',
    hour: '2-digit', minute: '2-digit',
  });
}

function toast(msg, kind = '') {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.className = `toast ${kind}`;
  setTimeout(() => t.classList.add('hidden'), 2600);
}

function setError(msg) {
  const el = document.getElementById('auth-error');
  el.textContent = msg || '';
}

// ---------- views ----------
function showAuth() {
  document.getElementById('auth-view').classList.remove('hidden');
  document.getElementById('app-view').classList.add('hidden');
  document.getElementById('logout-btn').classList.add('hidden');
  document.getElementById('user-badge').classList.add('hidden');
}

function showApp() {
  document.getElementById('auth-view').classList.add('hidden');
  document.getElementById('app-view').classList.remove('hidden');
  document.getElementById('logout-btn').classList.remove('hidden');
  const badge = document.getElementById('user-badge');
  badge.textContent = `${state.user.name} · ${state.user.email}${state.user.is_admin ? ' · admin' : ''}`;
  badge.classList.remove('hidden');
  document.getElementById('admin-panel').classList.toggle('hidden', !state.user.is_admin);
  refreshAll();
}

// ---------- auth flows ----------
async function tryLoadMe() {
  if (!state.token) return showAuth();
  try {
    const { user } = await api('/api/auth/me');
    state.user = user;
    showApp();
  } catch (e) {
    state.token = null;
    localStorage.removeItem('token');
    showAuth();
  }
}

document.getElementById('login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  setError('');
  const fd = new FormData(e.target);
  try {
    const data = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: fd.get('email'), password: fd.get('password') }),
    });
    state.token = data.token; state.user = data.user;
    localStorage.setItem('token', data.token);
    showApp();
  } catch (err) { setError(err.message); }
});

document.getElementById('signup-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  setError('');
  const fd = new FormData(e.target);
  try {
    const data = await api('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify({
        name: fd.get('name'), email: fd.get('email'), password: fd.get('password'),
      }),
    });
    state.token = data.token; state.user = data.user;
    localStorage.setItem('token', data.token);
    showApp();
  } catch (err) { setError(err.message); }
});

document.getElementById('logout-btn').addEventListener('click', () => {
  state.token = null; state.user = null;
  localStorage.removeItem('token');
  showAuth();
});

// Tabs
document.querySelectorAll('.tab').forEach((t) => {
  t.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach((x) => x.classList.remove('active'));
    t.classList.add('active');
    const which = t.dataset.tab;
    document.getElementById('login-form').classList.toggle('hidden', which !== 'login');
    document.getElementById('signup-form').classList.toggle('hidden', which !== 'signup');
    setError('');
  });
});

// ---------- slots & bookings ----------
async function refreshAll() {
  await Promise.all([loadSlots(), loadMyBookings(), state.user.is_admin ? loadAllBookings() : null]);
}

async function loadSlots() {
  const list = document.getElementById('slots-list');
  list.innerHTML = '<div class="empty">Loading…</div>';
  try {
    const { slots } = await api('/api/slots');
    if (!slots.length) { list.innerHTML = '<div class="empty">No slots yet.</div>'; return; }
    list.innerHTML = '';
    slots.forEach((s) => {
      const el = document.createElement('div');
      el.className = `item${s.is_booked ? ' booked' : ''}`;
      el.setAttribute('data-testid', `slot-item-${s.id}`);
      const right = s.is_booked
        ? `<span class="pill taken">Booked</span>`
        : `<button class="btn btn-primary small" data-testid="book-btn-${s.id}">Book</button>`;
      const adminDel = state.user.is_admin
        ? `<button class="btn btn-danger small" data-testid="slot-delete-${s.id}" style="margin-left:8px">Delete</button>` : '';
      el.innerHTML = `
        <div class="meta">
          <div class="time">${fmtDateTime(s.start_at)}</div>
          <div class="sub-info">${s.duration_min} min</div>
        </div>
        <div>${right}${adminDel}</div>`;
      if (!s.is_booked) {
        el.querySelector(`[data-testid="book-btn-${s.id}"]`).addEventListener('click', () => bookSlot(s.id));
      }
      if (state.user.is_admin) {
        el.querySelector(`[data-testid="slot-delete-${s.id}"]`).addEventListener('click', () => deleteSlot(s.id));
      }
      list.appendChild(el);
    });
  } catch (e) { list.innerHTML = `<div class="empty">${e.message}</div>`; }
}

async function loadMyBookings() {
  const list = document.getElementById('bookings-list');
  list.innerHTML = '<div class="empty">Loading…</div>';
  try {
    const { bookings } = await api('/api/bookings/mine');
    if (!bookings.length) { list.innerHTML = '<div class="empty">No bookings yet. Grab a slot →</div>'; return; }
    list.innerHTML = '';
    bookings.forEach((b) => {
      const el = document.createElement('div');
      el.className = 'item';
      el.setAttribute('data-testid', `booking-item-${b.booking_id}`);
      el.innerHTML = `
        <div class="meta">
          <div class="time">${fmtDateTime(b.start_at)}</div>
          <div class="sub-info">${b.duration_min} min</div>
        </div>
        <button class="btn btn-danger small" data-testid="cancel-btn-${b.booking_id}">Cancel</button>`;
      el.querySelector(`[data-testid="cancel-btn-${b.booking_id}"]`).addEventListener('click', () => cancelBooking(b.booking_id));
      list.appendChild(el);
    });
  } catch (e) { list.innerHTML = `<div class="empty">${e.message}</div>`; }
}

async function loadAllBookings() {
  const list = document.getElementById('all-bookings');
  list.innerHTML = '<div class="empty">Loading…</div>';
  try {
    const { bookings } = await api('/api/bookings');
    if (!bookings.length) { list.innerHTML = '<div class="empty">No bookings yet.</div>'; return; }
    list.innerHTML = '';
    bookings.forEach((b) => {
      const el = document.createElement('div');
      el.className = 'item';
      el.innerHTML = `
        <div class="meta">
          <div class="time">${fmtDateTime(b.start_at)}</div>
          <div class="sub-info">${b.duration_min} min · ${b.name} &lt;${b.email}&gt;</div>
        </div>`;
      list.appendChild(el);
    });
  } catch (e) { list.innerHTML = `<div class="empty">${e.message}</div>`; }
}

async function bookSlot(id) {
  try {
    await api('/api/bookings', { method: 'POST', body: JSON.stringify({ slot_id: id }) });
    toast('Booked!', 'success'); refreshAll();
  } catch (e) { toast(e.message, 'error'); }
}

async function cancelBooking(id) {
  try {
    await api(`/api/bookings/${id}`, { method: 'DELETE' });
    toast('Cancelled', 'success'); refreshAll();
  } catch (e) { toast(e.message, 'error'); }
}

async function deleteSlot(id) {
  if (!confirm('Delete this slot? Any booking on it will also be removed.')) return;
  try {
    await api(`/api/slots/${id}`, { method: 'DELETE' });
    toast('Slot deleted', 'success'); refreshAll();
  } catch (e) { toast(e.message, 'error'); }
}

document.getElementById('refresh-btn').addEventListener('click', refreshAll);

document.getElementById('new-slot-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const fd = new FormData(e.target);
  const startLocal = fd.get('start_at');
  const duration = parseInt(fd.get('duration_min'), 10);
  if (!startLocal) return;
  // datetime-local gives "YYYY-MM-DDTHH:mm" without TZ; treat as local time -> ISO
  const iso = new Date(startLocal).toISOString();
  try {
    await api('/api/slots', { method: 'POST', body: JSON.stringify({ start_at: iso, duration_min: duration }) });
    e.target.reset();
    document.querySelector('[data-testid="slot-duration"]').value = 30;
    toast('Slot added', 'success'); refreshAll();
  } catch (err) { toast(err.message, 'error'); }
});

// ---------- boot ----------
tryLoadMe();