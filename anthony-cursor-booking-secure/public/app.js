'use strict';

const state = {
  csrfToken: '',
  user: null,
};

const statusNode = document.querySelector('#status');
const authPanel = document.querySelector('#auth-panel');
const appPanel = document.querySelector('#app-panel');
const adminPanel = document.querySelector('#admin-panel');
const account = document.querySelector('#account');
const accountLabel = document.querySelector('#account-label');

function setStatus(message) {
  statusNode.textContent = message || '';
}

function formatWhen(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'Unknown time';
  return new Intl.DateTimeFormat(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(date);
}

async function api(path, options = {}) {
  const headers = { Accept: 'application/json' };
  const method = options.method || 'GET';
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  if (method !== 'GET' && method !== 'HEAD' && state.csrfToken) {
    headers['x-csrf-token'] = state.csrfToken;
  }
  const response = await fetch(path, {
    method,
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    credentials: 'same-origin',
  });
  let data = {};
  try {
    data = await response.json();
  } catch {
    data = {};
  }
  if (data && typeof data.csrfToken === 'string') state.csrfToken = data.csrfToken;
  if (response.status === 401) {
    showSignedOut();
  }
  if (!response.ok) {
    const error = new Error(typeof data.error === 'string' ? data.error : 'Request failed.');
    error.status = response.status;
    throw error;
  }
  return data;
}

function showSignedOut() {
  state.user = null;
  authPanel.hidden = false;
  appPanel.hidden = true;
  adminPanel.hidden = true;
  account.hidden = true;
}

function showSignedIn(user) {
  state.user = user;
  authPanel.hidden = true;
  appPanel.hidden = false;
  account.hidden = false;
  accountLabel.textContent = user.role === 'admin' ? `${user.email} · admin` : user.email;
  adminPanel.hidden = user.role !== 'admin';
  const slotInput = document.querySelector('#slot-start');
  const local = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  slotInput.min = local;
}

function emptyItem(text) {
  const item = document.createElement('li');
  item.textContent = text;
  return item;
}

function renderSlots(slots) {
  const list = document.querySelector('#slot-list');
  list.replaceChildren();
  if (!slots.length) {
    list.append(emptyItem('No open times right now.'));
    return;
  }
  slots.forEach((slot) => {
    const item = document.createElement('li');
    const label = document.createElement('span');
    label.textContent = formatWhen(slot.startsAt);
    const actions = document.createElement('div');
    actions.className = 'actions';
    const book = document.createElement('button');
    book.type = 'button';
    book.textContent = 'Book';
    book.addEventListener('click', () => bookSlot(slot.id, book));
    actions.append(book);
    if (state.user && state.user.role === 'admin') {
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'danger';
      remove.textContent = 'Remove';
      remove.addEventListener('click', () => removeSlot(slot.id, remove));
      actions.append(remove);
    }
    item.append(label, actions);
    list.append(item);
  });
}

function renderBookings(bookings) {
  const list = document.querySelector('#booking-list');
  list.replaceChildren();
  if (!bookings.length) {
    list.append(emptyItem('You have no bookings.'));
    return;
  }
  bookings.forEach((booking) => {
    const item = document.createElement('li');
    const label = document.createElement('span');
    label.textContent = formatWhen(booking.startsAt);
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'ghost';
    cancel.textContent = 'Cancel';
    cancel.addEventListener('click', () => cancelBooking(booking.id, cancel));
    item.append(label, cancel);
    list.append(item);
  });
}

function renderAdminBookings(bookings) {
  const list = document.querySelector('#admin-booking-list');
  list.replaceChildren();
  if (!bookings.length) {
    list.append(emptyItem('No bookings yet.'));
    return;
  }
  bookings.forEach((booking) => {
    const item = document.createElement('li');
    const label = document.createElement('span');
    label.textContent = formatWhen(booking.startsAt);
    const who = document.createElement('span');
    who.className = 'who';
    who.textContent = booking.email;
    label.append(who);
    item.append(label);
    list.append(item);
  });
}

async function refresh() {
  const slots = await api('/api/slots');
  const mine = await api('/api/bookings');
  renderSlots(slots.slots);
  renderBookings(mine.bookings);
  if (state.user && state.user.role === 'admin') {
    const all = await api('/api/admin/bookings');
    renderAdminBookings(all.bookings);
  }
}

async function bookSlot(slotId, button) {
  button.disabled = true;
  try {
    await api('/api/bookings', { method: 'POST', body: { slotId } });
    setStatus('Booked.');
    await refresh();
  } catch (error) {
    setStatus(error.message);
  } finally {
    button.disabled = false;
  }
}

async function cancelBooking(bookingId, button) {
  button.disabled = true;
  try {
    await api(`/api/bookings/${bookingId}`, { method: 'DELETE' });
    setStatus('Booking cancelled.');
    await refresh();
  } catch (error) {
    setStatus(error.message);
  } finally {
    button.disabled = false;
  }
}

async function removeSlot(slotId, button) {
  button.disabled = true;
  try {
    await api(`/api/admin/slots/${slotId}`, { method: 'DELETE' });
    setStatus('Time removed.');
    await refresh();
  } catch (error) {
    setStatus(error.message);
  } finally {
    button.disabled = false;
  }
}

document.querySelector('#show-login').addEventListener('click', () => {
  document.querySelector('#login-form').hidden = false;
  document.querySelector('#signup-form').hidden = true;
  document.querySelector('#show-login').setAttribute('aria-selected', 'true');
  document.querySelector('#show-signup').setAttribute('aria-selected', 'false');
});

document.querySelector('#show-signup').addEventListener('click', () => {
  document.querySelector('#login-form').hidden = true;
  document.querySelector('#signup-form').hidden = false;
  document.querySelector('#show-login').setAttribute('aria-selected', 'false');
  document.querySelector('#show-signup').setAttribute('aria-selected', 'true');
});

document.querySelector('#login-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  setStatus('');
  try {
    const data = await api('/api/auth/login', {
      method: 'POST',
      body: {
        email: form.email.value,
        password: form.password.value,
      },
    });
    form.reset();
    showSignedIn(data.user);
    await refresh();
  } catch (error) {
    setStatus(error.message);
  }
});

document.querySelector('#signup-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  setStatus('');
  try {
    const data = await api('/api/auth/signup', {
      method: 'POST',
      body: {
        email: form.email.value,
        password: form.password.value,
      },
    });
    form.reset();
    showSignedIn(data.user);
    setStatus('Account created.');
    await refresh();
  } catch (error) {
    setStatus(error.message);
  }
});

document.querySelector('#logout-button').addEventListener('click', async () => {
  try {
    await api('/api/auth/logout', { method: 'POST', body: {} });
    showSignedOut();
    const session = await api('/api/auth/me');
    state.csrfToken = session.csrfToken;
    setStatus('Logged out.');
  } catch (error) {
    setStatus(error.message);
  }
});

document.querySelector('#refresh-button').addEventListener('click', async () => {
  try {
    await refresh();
    setStatus('Updated.');
  } catch (error) {
    setStatus(error.message);
  }
});

document.querySelector('#slot-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const value = form.startsAt.value;
  if (!value) return;
  try {
    await api('/api/admin/slots', {
      method: 'POST',
      body: { startsAt: new Date(value).toISOString() },
    });
    form.reset();
    setStatus('Time added.');
    await refresh();
  } catch (error) {
    setStatus(error.message);
  }
});

async function boot() {
  try {
    const session = await api('/api/auth/me');
    if (!session.user) {
      showSignedOut();
      return;
    }
    showSignedIn(session.user);
    await refresh();
  } catch (error) {
    showSignedOut();
    setStatus(error.message);
  }
}

boot();
