'use strict';

(() => {
  const $ = (id) => document.getElementById(id);
  const state = { user: null, csrfToken: null, mode: 'login' };

  // ---------- helpers ----------
  const dateFmt = new Intl.DateTimeFormat(undefined, {
    weekday: 'short', year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
  });
  const timeFmt = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });

  function formatRange(startIso, endIso) {
    const s = new Date(startIso);
    const e = new Date(endIso);
    return `${dateFmt.format(s)} – ${timeFmt.format(e)}`;
  }

  function el(tag, opts = {}, children = []) {
    const node = document.createElement(tag);
    if (opts.className) node.className = opts.className;
    if (opts.text !== undefined) node.textContent = opts.text; // never innerHTML: avoids XSS
    if (opts.type) node.type = opts.type;
    if (opts.onClick) node.addEventListener('click', opts.onClick);
    for (const c of children) if (c) node.appendChild(c);
    return node;
  }

  let toastTimer;
  function toast(message, isError = false) {
    const t = $('toast');
    t.textContent = message;
    t.classList.toggle('toast-error', isError);
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, 3500);
  }

  function showError(id, message) {
    const node = $(id);
    node.textContent = message || '';
    node.hidden = !message;
  }

  async function api(path, { method = 'GET', body } = {}) {
    const headers = { Accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (method !== 'GET' && state.csrfToken) headers['X-CSRF-Token'] = state.csrfToken;
    const res = await fetch(`/api${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: 'same-origin',
    });
    let data = {};
    try { data = await res.json(); } catch { /* empty body */ }
    if (res.status === 401 && state.user) {
      setUser(null, null);
    }
    if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
    return data;
  }

  async function withBusy(button, fn) {
    button.disabled = true;
    try { await fn(); } finally { button.disabled = false; }
  }

  // ---------- auth ----------
  function setMode(mode) {
    state.mode = mode;
    const signup = mode === 'signup';
    $('tab-login').classList.toggle('active', !signup);
    $('tab-signup').classList.toggle('active', signup);
    $('tab-login').setAttribute('aria-selected', String(!signup));
    $('tab-signup').setAttribute('aria-selected', String(signup));
    $('auth-submit').textContent = signup ? 'Create account' : 'Log in';
    $('auth-password').autocomplete = signup ? 'new-password' : 'current-password';
    $('password-hint').hidden = !signup;
    showError('auth-error', '');
  }

  function setUser(user, csrfToken) {
    state.user = user;
    state.csrfToken = csrfToken;
    $('auth-view').hidden = !!user;
    $('app-view').hidden = !user;
    $('account').hidden = !user;
    $('admin-view').hidden = !(user && user.role === 'admin');
    if (user) {
      $('account-email').textContent = user.email;
      $('account-role').hidden = user.role !== 'admin';
      refreshAll();
    }
  }

  $('tab-login').addEventListener('click', () => setMode('login'));
  $('tab-signup').addEventListener('click', () => setMode('signup'));

  $('auth-form').addEventListener('submit', (e) => {
    e.preventDefault();
    showError('auth-error', '');
    const email = $('auth-email').value.trim();
    const password = $('auth-password').value;
    if (!email || !password) return showError('auth-error', 'Enter your email and password.');
    if (state.mode === 'signup' && password.length < 8) {
      return showError('auth-error', 'Password must be at least 8 characters.');
    }
    withBusy($('auth-submit'), async () => {
      try {
        const data = await api(`/auth/${state.mode}`, { method: 'POST', body: { email, password } });
        $('auth-password').value = '';
        setUser(data.user, data.csrfToken);
        toast(state.mode === 'signup' ? 'Account created. Welcome!' : 'Logged in.');
      } catch (err) {
        showError('auth-error', err.message);
      }
    });
  });

  $('logout-btn').addEventListener('click', async () => {
    try { await api('/auth/logout', { method: 'POST' }); } catch { /* ignore */ }
    setUser(null, null);
    setMode('login');
  });

  // ---------- user views ----------
  async function loadSlots() {
    const { slots } = await api('/slots');
    const list = $('slots-list');
    list.replaceChildren();
    $('slots-empty').hidden = slots.length > 0;
    for (const slot of slots) {
      const btn = el('button', { className: 'btn btn-primary btn-sm', type: 'button', text: 'Book' });
      btn.addEventListener('click', () => withBusy(btn, async () => {
        try {
          await api('/bookings', { method: 'POST', body: { slotId: slot.id } });
          toast('Booked! See it under My bookings.');
        } catch (err) {
          toast(err.message, true);
        }
        await refreshAll();
      }));
      list.appendChild(el('li', {}, [el('span', { className: 'when', text: formatRange(slot.startsAt, slot.endsAt) }), btn]));
    }
  }

  async function loadMine() {
    const { bookings } = await api('/bookings/mine');
    const list = $('mine-list');
    list.replaceChildren();
    $('mine-empty').hidden = bookings.length > 0;
    const now = Date.now();
    for (const b of bookings) {
      const cancelled = !!b.cancelledAt;
      const past = new Date(b.startsAt).getTime() <= now;
      let action = null;
      if (!cancelled && !past) {
        action = el('button', { className: 'btn btn-danger btn-sm', type: 'button', text: 'Cancel' });
        action.addEventListener('click', () => {
          if (!window.confirm('Cancel this booking?')) return;
          withBusy(action, async () => {
            try {
              await api(`/bookings/${b.id}/cancel`, { method: 'POST' });
              toast('Booking cancelled.');
            } catch (err) {
              toast(err.message, true);
            }
            await refreshAll();
          });
        });
      }
      const label = cancelled ? 'Cancelled' : past ? 'Completed' : 'Confirmed';
      const info = el('div', {}, [
        el('div', { className: 'when', text: formatRange(b.startsAt, b.endsAt) }),
        el('div', { className: 'sub', text: label }),
      ]);
      list.appendChild(el('li', { className: cancelled ? 'cancelled' : '' }, [info, action]));
    }
  }

  // ---------- admin views ----------
  async function loadAdminSlots() {
    const { slots } = await api('/admin/slots');
    const list = $('admin-slots-list');
    list.replaceChildren();
    $('admin-slots-empty').hidden = slots.length > 0;
    for (const s of slots) {
      const btn = el('button', { className: 'btn btn-danger btn-sm', type: 'button', text: 'Remove' });
      if (s.bookingId) {
        btn.disabled = true;
        btn.title = 'Cancel the booking first';
      }
      btn.addEventListener('click', () => {
        if (!window.confirm('Remove this time slot?')) return;
        withBusy(btn, async () => {
          try {
            await api(`/admin/slots/${s.id}`, { method: 'DELETE' });
            toast('Slot removed.');
          } catch (err) {
            toast(err.message, true);
          }
          await refreshAll();
        });
      });
      const info = el('div', {}, [
        el('div', { className: 'when', text: formatRange(s.startsAt, s.endsAt) }),
        el('div', { className: 'sub', text: s.bookedBy ? `Booked by ${s.bookedBy}` : 'Open' }),
      ]);
      list.appendChild(el('li', {}, [info, btn]));
    }
  }

  async function loadAdminBookings() {
    const { bookings } = await api('/admin/bookings');
    const body = $('admin-bookings-body');
    body.replaceChildren();
    $('admin-bookings-empty').hidden = bookings.length > 0;
    $('admin-bookings-table').hidden = bookings.length === 0;
    for (const b of bookings) {
      const cancelled = !!b.cancelledAt;
      let action = null;
      if (!cancelled) {
        action = el('button', { className: 'btn btn-danger btn-sm', type: 'button', text: 'Cancel' });
        action.addEventListener('click', () => {
          if (!window.confirm(`Cancel the booking for ${b.userEmail}?`)) return;
          withBusy(action, async () => {
            try {
              await api(`/admin/bookings/${b.id}/cancel`, { method: 'POST' });
              toast('Booking cancelled.');
            } catch (err) {
              toast(err.message, true);
            }
            await refreshAll();
          });
        });
      }
      const status = el('span', {
        className: `status ${cancelled ? 'status-cancelled' : 'status-active'}`,
        text: cancelled ? 'Cancelled' : 'Active',
      });
      const tr = el('tr', {}, [
        el('td', { text: formatRange(b.startsAt, b.endsAt) }),
        el('td', { text: b.userEmail }),
        el('td', {}, [status]),
        el('td', {}, [action]),
      ]);
      body.appendChild(tr);
    }
  }

  $('slot-form').addEventListener('submit', (e) => {
    e.preventDefault();
    showError('slot-error', '');
    const startValue = $('slot-start').value;
    if (!startValue) return showError('slot-error', 'Pick a start date and time.');
    const start = new Date(startValue); // interpreted in the admin's local timezone
    if (Number.isNaN(start.getTime())) return showError('slot-error', 'Invalid date.');
    const minutes = Number($('slot-duration').value);
    const end = new Date(start.getTime() + minutes * 60 * 1000);
    const submit = e.submitter || e.target.querySelector('button[type="submit"]');
    withBusy(submit, async () => {
      try {
        await api('/admin/slots', {
          method: 'POST',
          body: { startsAt: start.toISOString(), endsAt: end.toISOString() },
        });
        toast('Slot added.');
        $('slot-start').value = '';
        await refreshAll();
      } catch (err) {
        showError('slot-error', err.message);
      }
    });
  });

  // ---------- refresh ----------
  async function refreshAll() {
    if (!state.user) return;
    const tasks = [loadSlots(), loadMine()];
    if (state.user.role === 'admin') tasks.push(loadAdminSlots(), loadAdminBookings());
    const results = await Promise.allSettled(tasks);
    const failed = results.find((r) => r.status === 'rejected');
    if (failed && state.user) toast(failed.reason.message, true);
  }

  $('refresh-btn').addEventListener('click', () => withBusy($('refresh-btn'), refreshAll));

  // ---------- boot ----------
  api('/auth/me')
    .then((data) => {
      setMode('login');
      setUser(data.user, data.csrfToken);
    })
    .catch(() => {
      setMode('login');
      setUser(null, null);
    });
})();
