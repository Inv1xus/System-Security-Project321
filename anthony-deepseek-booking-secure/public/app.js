'use strict';

const state = {
  user: null,
  csrfToken: null,
  activeTab: 'book',
  bookingInFlight: false,
};

const els = {};

const dateFullFormatter = new Intl.DateTimeFormat(undefined, {
  weekday: 'long',
  month: 'long',
  day: 'numeric',
  year: 'numeric',
});
const dateShortFormatter = new Intl.DateTimeFormat(undefined, {
  weekday: 'short',
  month: 'short',
  day: 'numeric',
});
const monthFormatter = new Intl.DateTimeFormat(undefined, { month: 'short' });
const timeFormatter = new Intl.DateTimeFormat(undefined, {
  hour: 'numeric',
  minute: '2-digit',
});

class ApiError extends Error {
  constructor(status, message, code) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

function createElement(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function clear(element) {
  element.replaceChildren();
}

function pad(number) {
  return String(number).padStart(2, '0');
}

function toLocalInputValue(date) {
  return [
    date.getFullYear(),
    '-',
    pad(date.getMonth() + 1),
    '-',
    pad(date.getDate()),
    'T',
    pad(date.getHours()),
    ':',
    pad(date.getMinutes()),
  ].join('');
}

function formatTime(date) {
  return timeFormatter.format(date);
}

function formatFull(date) {
  return `${dateFullFormatter.format(date)} at ${timeFormatter.format(date)}`;
}

function isValidEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function setStatus(element, message, isError = false) {
  element.textContent = message;
  element.classList.toggle('is-error', Boolean(isError));
}

function showFormError(element, message) {
  element.textContent = message;
  element.hidden = false;
}

function clearFormError(element) {
  element.textContent = '';
  element.hidden = true;
}

let toastTimer;
function showToast(message, type = 'success') {
  clearTimeout(toastTimer);
  els.toast.textContent = message;
  els.toast.classList.toggle('is-error', type === 'error');
  els.toast.hidden = false;
  toastTimer = setTimeout(() => {
    els.toast.hidden = true;
  }, 4200);
}

function setButtonBusy(button, busy, busyText) {
  if (busy) {
    button.dataset.originalText = button.textContent;
    button.disabled = true;
    button.textContent = busyText;
  } else {
    button.disabled = false;
    button.textContent = button.dataset.originalText || button.textContent;
  }
}

async function api(path, { method = 'GET', body, includeCsrf = true } = {}) {
  const headers = { Accept: 'application/json' };
  let serializedBody;

  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    serializedBody = JSON.stringify(body);
  }

  if (includeCsrf && !['GET', 'HEAD'].includes(method)) {
    if (!state.csrfToken) {
      handleExpiredSession();
      throw new ApiError(401, 'Your session has expired. Please log in again.');
    }
    headers['X-CSRF-Token'] = state.csrfToken;
  }

  let response;
  try {
    response = await fetch(path, {
      method,
      headers,
      body: serializedBody,
      credentials: 'same-origin',
      cache: 'no-store',
    });
  } catch {
    throw new ApiError(0, 'Unable to reach the server. Check your connection and try again.');
  }

  let data = null;
  if (response.status !== 204) {
    const contentType = response.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      try {
        data = await response.json();
      } catch {
        data = null;
      }
    }
  }

  if (!response.ok) {
    const message =
      data && data.error && data.error.message
        ? data.error.message
        : 'Something went wrong. Please try again.';
    if (response.status === 401 && state.user) {
      handleExpiredSession();
    }
    throw new ApiError(response.status, message, data && data.error ? data.error.code : null);
  }

  return data;
}

function setAuthMode(mode) {
  const loginMode = mode !== 'register';
  els.loginTab.classList.toggle('is-active', loginMode);
  els.registerTab.classList.toggle('is-active', !loginMode);
  els.loginTab.setAttribute('aria-selected', String(loginMode));
  els.registerTab.setAttribute('aria-selected', String(!loginMode));
  els.loginForm.hidden = !loginMode;
  els.registerForm.hidden = loginMode;
  clearFormError(els.loginError);
  clearFormError(els.registerError);
}

function enterApp(data) {
  state.user = data.user;
  state.csrfToken = data.csrfToken;

  els.authView.hidden = true;
  els.appView.hidden = false;
  els.userArea.hidden = false;
  els.userEmail.textContent = data.user.email;
  els.rolePill.hidden = data.user.role !== 'admin';

  const admin = data.user.role === 'admin';
  for (const element of document.querySelectorAll('.admin-only')) {
    element.hidden = !admin;
  }

  els.timezoneNote.textContent = `Times are shown in ${
    Intl.DateTimeFormat().resolvedOptions().timeZone || 'your local timezone'
  }.`;
  els.loginForm.reset();
  els.registerForm.reset();
  clearFormError(els.loginError);
  clearFormError(els.registerError);
  switchTab('book');
}

function leaveApp() {
  state.user = null;
  state.csrfToken = null;
  els.appView.hidden = true;
  els.authView.hidden = false;
  els.userArea.hidden = true;
  els.rolePill.hidden = true;
  for (const element of document.querySelectorAll('.admin-only')) {
    element.hidden = true;
  }
  setAuthMode('login');
}

function handleExpiredSession() {
  if (!state.user) return;
  leaveApp();
  showToast('Your session has expired. Please log in again.', 'error');
}

async function refreshSession() {
  try {
    const data = await api('/api/auth/me', { includeCsrf: false });
    if (data && data.user) {
      enterApp(data);
    } else {
      leaveApp();
    }
  } catch (error) {
    leaveApp();
    showToast(error.message, 'error');
  }
}

function switchTab(tab) {
  const adminOnly = tab === 'admin-bookings' || tab === 'admin-slots';
  if (adminOnly && (!state.user || state.user.role !== 'admin')) {
    tab = 'book';
  }

  state.activeTab = tab;
  for (const button of document.querySelectorAll('[data-tab]')) {
    const selected = button.dataset.tab === tab;
    button.classList.toggle('is-active', selected);
    button.setAttribute('aria-selected', String(selected));
  }
  for (const panel of document.querySelectorAll('[data-panel]')) {
    panel.hidden = panel.dataset.panel !== tab;
  }

  if (tab === 'book') loadSlots();
  if (tab === 'bookings') loadBookings();
  if (tab === 'admin-bookings') loadAdminBookings();
  if (tab === 'admin-slots') loadAdminSlots();
}

function loadActiveTab() {
  if (state.activeTab === 'book') return loadSlots();
  if (state.activeTab === 'bookings') return loadBookings();
  if (state.activeTab === 'admin-bookings') return loadAdminBookings();
  if (state.activeTab === 'admin-slots') return loadAdminSlots();
  return Promise.resolve();
}

function emptyState(title, message) {
  const wrapper = createElement('div', 'empty-state');
  const body = createElement('p');
  const heading = createElement('strong', null, title);
  body.append(heading, document.createTextNode(message));
  wrapper.append(body);
  return wrapper;
}

function slotDateParts(date) {
  return {
    month: monthFormatter.format(date).toUpperCase(),
    day: String(date.getDate()),
  };
}

function makeBadge(label, kind) {
  return createElement('span', `badge badge-${kind}`, label);
}

function bookingDisplayStatus(booking) {
  const started = Date.parse(booking.startsAt) <= Date.now();
  if (booking.status === 'cancelled') {
    return { label: 'Cancelled', kind: 'cancelled', upcoming: false };
  }
  if (started) {
    return { label: 'Completed', kind: 'completed', upcoming: false };
  }
  return { label: 'Confirmed', kind: 'confirmed', upcoming: true };
}

async function loadSlots() {
  setStatus(els.slotsStatus, 'Loading available times...');
  try {
    const data = await api('/api/slots');
    renderSlots(data.slots);
    setStatus(
      els.slotsStatus,
      data.slots.length === 0
        ? ''
        : `${data.slots.length} open ${data.slots.length === 1 ? 'time' : 'times'} available.`,
    );
  } catch (error) {
    clear(els.slotsGrid);
    els.slotsGrid.append(
      emptyState('Could not load slots', 'Refresh the page or try again in a moment.'),
    );
    setStatus(els.slotsStatus, error.message, true);
  }
}

function renderSlots(slots) {
  clear(els.slotsGrid);
  if (!slots || slots.length === 0) {
    els.slotsGrid.append(
      emptyState('No open slots right now', 'Check back soon or refresh to see new availability.'),
    );
    return;
  }

  const fragment = document.createDocumentFragment();
  for (const slot of slots) {
    const start = new Date(slot.startsAt);
    const end = new Date(start.getTime() + slot.durationMinutes * 60_000);
    const parts = slotDateParts(start);

    const card = createElement('article', 'slot-card');
    const dateBlock = createElement('div', 'slot-date');
    dateBlock.setAttribute('aria-hidden', 'true');
    dateBlock.append(
      createElement('span', 'slot-date-month', parts.month),
      createElement('span', 'slot-date-day', parts.day),
    );

    const info = createElement('div', 'slot-info');
    const time = createElement('div', 'slot-time', `${formatTime(start)} – ${formatTime(end)}`);
    const meta = createElement(
      'div',
      'slot-meta',
      `${dateShortFormatter.format(start)} · ${slot.durationMinutes} minutes`,
    );
    const button = createElement('button', 'button button-secondary', 'Book');
    button.type = 'button';
    button.dataset.bookSlot = String(slot.id);
    info.append(time, meta, button);
    card.append(dateBlock, info);
    fragment.append(card);
  }
  els.slotsGrid.append(fragment);
}

async function bookSlot(button, slotId) {
  if (state.bookingInFlight) return;
  state.bookingInFlight = true;
  setButtonBusy(button, true, 'Booking...');

  try {
    await api('/api/bookings', { method: 'POST', body: { slotId } });
    showToast('Your appointment is booked.');
    await loadSlots();
    await loadBookings();
    switchTab('bookings');
  } catch (error) {
    showToast(error.message, 'error');
    if (error.status === 409) await loadSlots();
  } finally {
    state.bookingInFlight = false;
    if (button.isConnected) setButtonBusy(button, false);
  }
}

async function loadBookings() {
  setStatus(els.bookingsStatus, 'Loading your bookings...');
  try {
    const data = await api('/api/bookings');
    renderBookings(data.bookings);
    setStatus(els.bookingsStatus, '');
  } catch (error) {
    clear(els.bookingsList);
    els.bookingsList.append(
      emptyState('Could not load bookings', 'Refresh the page or try again in a moment.'),
    );
    setStatus(els.bookingsStatus, error.message, true);
  }
}

function renderBookings(bookings) {
  clear(els.bookingsList);
  if (!bookings || bookings.length === 0) {
    els.bookingsList.append(
      emptyState(
        'No bookings yet',
        'Pick a time from the Available slots tab and your appointment will appear here.',
      ),
    );
    return;
  }

  const decorated = bookings.map((booking) => ({
    ...booking,
    display: bookingDisplayStatus(booking),
  }));
  decorated.sort((a, b) => {
    if (a.display.upcoming !== b.display.upcoming) return a.display.upcoming ? -1 : 1;
    return a.display.upcoming
      ? Date.parse(a.startsAt) - Date.parse(b.startsAt)
      : Date.parse(b.startsAt) - Date.parse(a.startsAt);
  });

  const fragment = document.createDocumentFragment();
  for (const booking of decorated) {
    const start = new Date(booking.startsAt);
    const card = createElement(
      'article',
      `booking-card${booking.display.upcoming ? '' : ' is-muted'}`,
    );
    const main = createElement('div', 'booking-main');
    const when = createElement('div', 'booking-when', formatFull(start));
    const meta = createElement('div', 'booking-meta');
    meta.append(
      makeBadge(booking.display.label, booking.display.kind),
      createElement('span', null, `${booking.durationMinutes} minutes`),
    );
    if (booking.status === 'cancelled' && booking.cancelledByAdmin) {
      meta.append(createElement('span', null, 'Cancelled by an administrator'));
    }
    main.append(when, meta);

    const actions = createElement('div', 'booking-actions');
    if (booking.display.upcoming) {
      const cancelButton = createElement('button', 'button button-danger button-small', 'Cancel');
      cancelButton.type = 'button';
      cancelButton.dataset.cancelBooking = String(booking.id);
      actions.append(cancelButton);
    }
    card.append(main, actions);
    fragment.append(card);
  }
  els.bookingsList.append(fragment);
}

async function cancelBooking(button, bookingId) {
  const card = button.closest('.booking-card');
  const label = card ? card.querySelector('.booking-when')?.textContent : 'this appointment';
  if (!window.confirm(`Cancel ${label || 'this appointment'}?`)) return;

  setButtonBusy(button, true, 'Cancelling...');
  try {
    await api(`/api/bookings/${bookingId}/cancel`, { method: 'POST' });
    showToast('Your booking has been cancelled.');
    await Promise.all([loadBookings(), loadSlots()]);
  } catch (error) {
    showToast(error.message, 'error');
  } finally {
    if (button.isConnected) setButtonBusy(button, false);
  }
}

async function loadAdminBookings() {
  setStatus(els.adminBookingsStatus, 'Loading all bookings...');
  try {
    const data = await api('/api/admin/bookings');
    renderAdminBookings(data.bookings);
    setStatus(
      els.adminBookingsStatus,
      data.bookings.length === 0
        ? ''
        : `${data.bookings.length} total ${data.bookings.length === 1 ? 'booking' : 'bookings'}.`,
    );
  } catch (error) {
    clear(els.adminBookingsBody);
    const row = createElement('tr');
    const cell = createElement('td', 'table-empty', 'Could not load bookings.');
    cell.colSpan = 5;
    row.append(cell);
    els.adminBookingsBody.append(row);
    setStatus(els.adminBookingsStatus, error.message, true);
  }
}

function renderAdminBookings(bookings) {
  clear(els.adminBookingsBody);
  if (!bookings || bookings.length === 0) {
    const row = createElement('tr');
    const cell = createElement('td', 'table-empty', 'No bookings have been made yet.');
    cell.colSpan = 5;
    row.append(cell);
    els.adminBookingsBody.append(row);
    return;
  }

  const fragment = document.createDocumentFragment();
  for (const booking of bookings) {
    const display = bookingDisplayStatus(booking);
    const row = createElement('tr');

    const customer = createElement('td');
    const customerStack = createElement('div', 'cell-stack');
    customerStack.append(
      createElement('span', 'cell-strong', booking.user.email),
      createElement('span', 'cell-muted', `User #${booking.user.id}`),
    );
    customer.append(customerStack);

    const appointment = createElement('td');
    const appointmentStack = createElement('div', 'cell-stack');
    appointmentStack.append(
      createElement('span', 'cell-strong', formatFull(new Date(booking.startsAt))),
      createElement('span', 'cell-muted', `${booking.durationMinutes} minutes`),
    );
    appointment.append(appointmentStack);

    const status = createElement('td');
    const statusStack = createElement('div', 'cell-stack');
    statusStack.append(makeBadge(display.label, display.kind));
    if (booking.status === 'cancelled' && booking.cancelledByEmail) {
      statusStack.append(
        createElement('span', 'cell-muted', `By ${booking.cancelledByEmail}`),
      );
    }
    status.append(statusStack);

    const booked = createElement('td');
    booked.append(
      createElement('span', 'cell-muted', dateShortFormatter.format(new Date(booking.createdAt))),
    );

    const action = createElement('td', 'table-actions');
    if (display.upcoming) {
      const cancel = createElement('button', 'button button-danger button-small', 'Cancel');
      cancel.type = 'button';
      cancel.dataset.adminCancelBooking = String(booking.id);
      action.append(cancel);
    }

    row.append(customer, appointment, status, booked, action);
    fragment.append(row);
  }
  els.adminBookingsBody.append(fragment);
}

async function adminCancelBooking(button, bookingId) {
  if (!window.confirm('Cancel this customer booking and release the slot?')) return;

  setButtonBusy(button, true, 'Cancelling...');
  try {
    await api(`/api/admin/bookings/${bookingId}/cancel`, { method: 'POST' });
    showToast('Booking cancelled and the slot was released.');
    await Promise.all([loadAdminBookings(), loadSlots()]);
  } catch (error) {
    showToast(error.message, 'error');
  } finally {
    if (button.isConnected) setButtonBusy(button, false);
  }
}

function updateSlotMin() {
  els.slotStart.min = toLocalInputValue(new Date(Date.now() + 60_000));
  els.slotStart.step = '60';
}

async function loadAdminSlots() {
  updateSlotMin();
  setStatus(els.adminSlotsStatus, 'Loading slots...');
  try {
    const data = await api('/api/admin/slots');
    renderAdminSlots(data.slots);
    setStatus(
      els.adminSlotsStatus,
      data.slots.length === 0
        ? ''
        : `${data.slots.length} active ${data.slots.length === 1 ? 'slot' : 'slots'}.`,
    );
  } catch (error) {
    clear(els.adminSlotsBody);
    const row = createElement('tr');
    const cell = createElement('td', 'table-empty', 'Could not load slots.');
    cell.colSpan = 4;
    row.append(cell);
    els.adminSlotsBody.append(row);
    setStatus(els.adminSlotsStatus, error.message, true);
  }
}

function renderAdminSlots(slots) {
  clear(els.adminSlotsBody);
  if (!slots || slots.length === 0) {
    const row = createElement('tr');
    const cell = createElement('td', 'table-empty', 'No slots yet. Add one above.');
    cell.colSpan = 4;
    row.append(cell);
    els.adminSlotsBody.append(row);
    return;
  }

  const now = Date.now();
  const ordered = [...slots].sort((a, b) => {
    const aPast = Date.parse(a.startsAt) <= now;
    const bPast = Date.parse(b.startsAt) <= now;
    if (aPast !== bPast) return aPast ? 1 : -1;
    return aPast
      ? Date.parse(b.startsAt) - Date.parse(a.startsAt)
      : Date.parse(a.startsAt) - Date.parse(b.startsAt);
  });

  const fragment = document.createDocumentFragment();
  for (const slot of ordered) {
    const start = new Date(slot.startsAt);
    const past = start.getTime() <= now;
    const row = createElement('tr');

    const appointment = createElement('td');
    const appointmentStack = createElement('div', 'cell-stack');
    appointmentStack.append(
      createElement('span', 'cell-strong', formatFull(start)),
      createElement(
        'span',
        'cell-muted',
        slot.activeBooking ? `Booked by ${slot.activeBooking.userEmail}` : 'No active booking',
      ),
    );
    appointment.append(appointmentStack);

    const duration = createElement(
      'td',
      'cell-muted',
      `${slot.durationMinutes} minutes`,
    );

    const status = createElement('td');
    if (slot.activeBooking) {
      status.append(makeBadge('Booked', 'booked'));
    } else if (past) {
      status.append(makeBadge('Past', 'completed'));
    } else {
      status.append(makeBadge('Open', 'confirmed'));
    }

    const action = createElement('td', 'table-actions');
    const remove = createElement('button', 'button button-danger button-small', 'Remove');
    remove.type = 'button';
    remove.dataset.removeSlot = String(slot.id);
    if (slot.activeBooking) {
      remove.disabled = true;
      remove.title = 'Cancel the active booking before removing this slot.';
    }
    action.append(remove);

    row.append(appointment, duration, status, action);
    fragment.append(row);
  }
  els.adminSlotsBody.append(fragment);
}

async function removeSlot(button, slotId) {
  if (!window.confirm('Remove this time slot? This cannot be undone.')) return;

  setButtonBusy(button, true, 'Removing...');
  try {
    await api(`/api/admin/slots/${slotId}`, { method: 'DELETE' });
    showToast('Time slot removed.');
    await Promise.all([loadAdminSlots(), loadSlots()]);
  } catch (error) {
    showToast(error.message, 'error');
  } finally {
    if (button.isConnected) setButtonBusy(button, false);
  }
}

async function handleLogin(event) {
  event.preventDefault();
  clearFormError(els.loginError);

  const email = els.loginEmail.value.trim();
  const password = els.loginPassword.value;
  if (!email || !isValidEmail(email)) {
    showFormError(els.loginError, 'Enter a valid email address.');
    els.loginEmail.focus();
    return;
  }
  if (!password) {
    showFormError(els.loginError, 'Enter your password.');
    els.loginPassword.focus();
    return;
  }

  setButtonBusy(els.loginSubmit, true, 'Logging in...');
  try {
    const data = await api('/api/auth/login', {
      method: 'POST',
      body: { email, password },
      includeCsrf: false,
    });
    enterApp(data);
    showToast('Welcome back.');
  } catch (error) {
    showFormError(els.loginError, error.message);
  } finally {
    setButtonBusy(els.loginSubmit, false);
  }
}

async function handleRegister(event) {
  event.preventDefault();
  clearFormError(els.registerError);

  const email = els.registerEmail.value.trim();
  const password = els.registerPassword.value;
  const confirmation = els.registerConfirm.value;

  if (!email || !isValidEmail(email)) {
    showFormError(els.registerError, 'Enter a valid email address.');
    els.registerEmail.focus();
    return;
  }
  if (password.length < 12) {
    showFormError(els.registerError, 'Password must be at least 12 characters long.');
    els.registerPassword.focus();
    return;
  }
  if (password.length > 128) {
    showFormError(els.registerError, 'Password must be at most 128 characters long.');
    els.registerPassword.focus();
    return;
  }
  if (password !== confirmation) {
    showFormError(els.registerError, 'Passwords do not match.');
    els.registerConfirm.focus();
    return;
  }

  setButtonBusy(els.registerSubmit, true, 'Creating account...');
  try {
    const data = await api('/api/auth/register', {
      method: 'POST',
      body: { email, password },
      includeCsrf: false,
    });
    enterApp(data);
    showToast('Your account is ready. Welcome to Tempo.');
  } catch (error) {
    showFormError(els.registerError, error.message);
  } finally {
    setButtonBusy(els.registerSubmit, false);
  }
}

async function handleLogout() {
  setButtonBusy(els.logoutButton, true, 'Logging out...');
  try {
    await api('/api/auth/logout', { method: 'POST' });
    leaveApp();
    showToast('You have been logged out.');
  } catch (error) {
    showToast(error.message, 'error');
  } finally {
    setButtonBusy(els.logoutButton, false);
  }
}

async function handleCreateSlot(event) {
  event.preventDefault();
  clearFormError(els.slotFormError);

  const localValue = els.slotStart.value;
  if (!localValue) {
    showFormError(els.slotFormError, 'Choose a start time.');
    els.slotStart.focus();
    return;
  }

  const parsed = new Date(localValue);
  if (Number.isNaN(parsed.getTime())) {
    showFormError(els.slotFormError, 'Choose a valid start time.');
    return;
  }
  if (toLocalInputValue(parsed) !== localValue.slice(0, 16)) {
    showFormError(els.slotFormError, 'That local time does not exist. Choose another time.');
    return;
  }
  if (parsed.getTime() <= Date.now()) {
    showFormError(els.slotFormError, 'The slot must start in the future.');
    return;
  }

  const durationMinutes = Number(els.slotDuration.value);
  setButtonBusy(els.slotSubmit, true, 'Adding...');
  try {
    await api('/api/admin/slots', {
      method: 'POST',
      body: { startsAt: parsed.toISOString(), durationMinutes },
    });
    els.slotStart.value = '';
    showToast('Time slot added.');
    await Promise.all([loadAdminSlots(), loadSlots()]);
  } catch (error) {
    showFormError(els.slotFormError, error.message);
  } finally {
    setButtonBusy(els.slotSubmit, false);
  }
}

async function handleRefresh() {
  setButtonBusy(els.refreshButton, true, 'Refreshing...');
  try {
    await loadActiveTab();
  } finally {
    setButtonBusy(els.refreshButton, false);
  }
}

function bindEvents() {
  els.loginTab.addEventListener('click', () => setAuthMode('login'));
  els.registerTab.addEventListener('click', () => setAuthMode('register'));
  els.loginForm.addEventListener('submit', handleLogin);
  els.registerForm.addEventListener('submit', handleRegister);
  els.logoutButton.addEventListener('click', handleLogout);
  els.refreshButton.addEventListener('click', handleRefresh);
  els.slotForm.addEventListener('submit', handleCreateSlot);

  for (const button of document.querySelectorAll('[data-tab]')) {
    button.addEventListener('click', () => switchTab(button.dataset.tab));
  }

  els.slotsGrid.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-book-slot]');
    if (!button) return;
    bookSlot(button, Number(button.dataset.bookSlot));
  });

  els.bookingsList.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-cancel-booking]');
    if (!button) return;
    cancelBooking(button, Number(button.dataset.cancelBooking));
  });

  els.adminBookingsBody.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-admin-cancel-booking]');
    if (!button) return;
    adminCancelBooking(button, Number(button.dataset.adminCancelBooking));
  });

  els.adminSlotsBody.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-remove-slot]');
    if (!button) return;
    removeSlot(button, Number(button.dataset.removeSlot));
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && state.user) {
      loadActiveTab();
    }
  });
}

function cacheElements() {
  const ids = [
    'auth-view',
    'app-view',
    'user-area',
    'user-email',
    'role-pill',
    'logout-button',
    'login-tab',
    'register-tab',
    'login-form',
    'register-form',
    'login-email',
    'login-password',
    'login-error',
    'login-submit',
    'register-email',
    'register-password',
    'register-confirm',
    'register-error',
    'register-submit',
    'timezone-note',
    'refresh-button',
    'slots-status',
    'slots-grid',
    'bookings-status',
    'bookings-list',
    'admin-bookings-status',
    'admin-bookings-body',
    'admin-slots-status',
    'admin-slots-body',
    'slot-form',
    'slot-start',
    'slot-duration',
    'slot-submit',
    'slot-form-error',
    'toast',
  ];

  for (const id of ids) {
    const key = id.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
    els[key] = document.getElementById(id);
  }
}

async function init() {
  cacheElements();
  bindEvents();
  setAuthMode('login');
  updateSlotMin();
  await refreshSession();
}

document.addEventListener('DOMContentLoaded', init);
