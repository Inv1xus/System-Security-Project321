'use strict';

const state = {
  user: null,
  csrfToken: null,
  authMode: 'signin',
  slots: [],
  bookings: [],
  admin: null,
  dashboardLoading: false,
};

const els = {
  loggedOutView: document.getElementById('loggedOutView'),
  appView: document.getElementById('appView'),
  headerNote: document.getElementById('headerNote'),
  userMenu: document.getElementById('userMenu'),
  userAvatar: document.getElementById('userAvatar'),
  userName: document.getElementById('userName'),
  userRole: document.getElementById('userRole'),
  logoutBtn: document.getElementById('logoutBtn'),
  signinTab: document.getElementById('signinTab'),
  signupTab: document.getElementById('signupTab'),
  authForm: document.getElementById('authForm'),
  nameField: document.getElementById('nameField'),
  authName: document.getElementById('authName'),
  authEmail: document.getElementById('authEmail'),
  authPassword: document.getElementById('authPassword'),
  authError: document.getElementById('authError'),
  authSubmit: document.getElementById('authSubmit'),
  authHint: document.getElementById('authHint'),
  publicSlots: document.getElementById('publicSlots'),
  welcomeHeading: document.getElementById('welcomeHeading'),
  userSubline: document.getElementById('userSubline'),
  refreshBtn: document.getElementById('refreshBtn'),
  timezoneName: document.getElementById('timezoneName'),
  openSlotCount: document.getElementById('openSlotCount'),
  myUpcomingCount: document.getElementById('myUpcomingCount'),
  availableList: document.getElementById('availableList'),
  availableUpdated: document.getElementById('availableUpdated'),
  myBookingsList: document.getElementById('myBookingsList'),
  myBookingCount: document.getElementById('myBookingCount'),
  adminPanel: document.getElementById('adminPanel'),
  adminSummary: document.getElementById('adminSummary'),
  addSlotForm: document.getElementById('addSlotForm'),
  slotDate: document.getElementById('slotDate'),
  slotTime: document.getElementById('slotTime'),
  slotDuration: document.getElementById('slotDuration'),
  slotFormError: document.getElementById('slotFormError'),
  addSlotBtn: document.getElementById('addSlotBtn'),
  adminSlotsList: document.getElementById('adminSlotsList'),
  adminBookingsList: document.getElementById('adminBookingsList'),
  toast: document.getElementById('toast'),
  toastText: document.getElementById('toastText'),
  confirmDialog: document.getElementById('confirmDialog'),
  confirmTitle: document.getElementById('confirmTitle'),
  confirmMessage: document.getElementById('confirmMessage'),
  confirmCancel: document.getElementById('confirmCancel'),
  confirmOk: document.getElementById('confirmOk'),
};

const timeFormatter = new Intl.DateTimeFormat(undefined, {
  hour: 'numeric',
  minute: '2-digit',
});
const longDayFormatter = new Intl.DateTimeFormat(undefined, {
  weekday: 'long',
  month: 'long',
  day: 'numeric',
});
const shortDayFormatter = new Intl.DateTimeFormat(undefined, {
  weekday: 'short',
  month: 'short',
  day: 'numeric',
});
const shortDayYearFormatter = new Intl.DateTimeFormat(undefined, {
  weekday: 'short',
  month: 'short',
  day: 'numeric',
  year: 'numeric',
});
const monthFormatter = new Intl.DateTimeFormat(undefined, { month: 'short' });
const weekdayFormatter = new Intl.DateTimeFormat(undefined, { weekday: 'short' });
const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Local time';

class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

function parseDate(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function formatTime(value) {
  const date = parseDate(value);
  return date ? timeFormatter.format(date) : '—';
}

function formatLongDay(value) {
  const date = parseDate(value);
  return date ? longDayFormatter.format(date) : 'Unknown date';
}

function formatShortDay(value) {
  const date = parseDate(value);
  return date ? shortDayFormatter.format(date) : 'Unknown date';
}

function formatShortDayYear(value) {
  const date = parseDate(value);
  return date ? shortDayYearFormatter.format(date) : 'Unknown date';
}

function formatDuration(minutes) {
  const total = Number(minutes);
  if (!Number.isFinite(total) || total <= 0) return '';
  if (total < 60) return `${total} min`;
  const hours = Math.floor(total / 60);
  const rest = total % 60;
  return rest ? `${hours} hr ${rest} min` : `${hours} hr`;
}

function isFuture(value) {
  const date = parseDate(value);
  return Boolean(date && date.getTime() > Date.now());
}

function localDateValue(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function dateKey(date) {
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

async function api(path, options = {}) {
  const method = options.method || 'GET';
  const headers = { Accept: 'application/json' };
  const request = {
    method,
    headers,
    credentials: 'same-origin',
  };

  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    request.body = JSON.stringify(options.body);
  }

  if (!['GET', 'HEAD'].includes(method) && state.csrfToken) {
    headers['X-CSRF-Token'] = state.csrfToken;
  }

  let response;
  try {
    response = await fetch(path, request);
  } catch {
    throw new ApiError('Could not reach the server. Check your connection and try again.', 0);
  }

  const raw = await response.text();
  let payload = null;
  if (raw) {
    try {
      payload = JSON.parse(raw);
    } catch {
      payload = null;
    }
  }

  if (!response.ok) {
    const message = payload?.error || `Request failed (${response.status}).`;
    throw new ApiError(message, response.status);
  }

  return payload;
}

let toastTimer;
function showToast(message, type = 'success') {
  clearTimeout(toastTimer);
  els.toastText.textContent = message;
  els.toast.classList.toggle('toast-error', type === 'error');
  els.toast.hidden = false;
  toastTimer = setTimeout(() => {
    els.toast.hidden = true;
  }, 4200);
}

function showAuthError(message) {
  els.authError.textContent = message;
  els.authError.hidden = false;
}

function hideAuthError() {
  els.authError.hidden = true;
}

function setAuthMode(mode, options = {}) {
  if (!['signin', 'signup'].includes(mode)) return;
  state.authMode = mode;
  const isSignup = mode === 'signup';

  els.signinTab.classList.toggle('is-active', !isSignup);
  els.signupTab.classList.toggle('is-active', isSignup);
  els.signinTab.setAttribute('aria-selected', String(!isSignup));
  els.signupTab.setAttribute('aria-selected', String(isSignup));
  els.signinTab.tabIndex = isSignup ? -1 : 0;
  els.signupTab.tabIndex = isSignup ? 0 : -1;

  els.nameField.hidden = !isSignup;
  els.authName.required = isSignup;
  els.authPassword.autocomplete = isSignup ? 'new-password' : 'current-password';
  els.authSubmit.textContent = isSignup ? 'Create account' : 'Sign in';
  els.authHint.textContent = isSignup
    ? 'Already have an account? Choose Sign in above.'
    : 'New to Bookly? Choose Create account above.';
  hideAuthError();

  if (options.focus) {
    (isSignup ? els.authName : els.authEmail).focus();
  }
}

function updateTimezoneLabel() {
  els.timezoneName.textContent = timeZone.replaceAll('_', ' ');
  els.timezoneName.title = timeZone;
}

function setSlotDateDefaults() {
  const now = new Date();
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  tomorrow.setHours(10, 0, 0, 0);
  els.slotDate.min = localDateValue(now);
  els.slotDate.value = localDateValue(tomorrow);
  els.slotTime.value = '10:00';
}

function createEmptyState(message, action = null) {
  const wrapper = document.createElement('div');
  wrapper.className = 'empty-state';

  const icon = document.createElement('span');
  icon.className = 'empty-icon';
  icon.setAttribute('aria-hidden', 'true');
  icon.innerHTML = '<svg viewBox="0 0 24 24"><path d="M7 3v3M17 3v3M4.5 9.5h15M6 5h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>';

  const text = document.createElement('p');
  text.textContent = message;

  wrapper.append(icon, text);

  if (action) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'text-button';
    button.dataset.action = action.action;
    button.textContent = action.label;
    wrapper.append(button);
  }

  return wrapper;
}

function createStatusPill(label, modifier = '') {
  const pill = document.createElement('span');
  pill.className = `status-pill${modifier ? ` ${modifier}` : ''}`;
  pill.textContent = label;
  return pill;
}

function renderPublicSlots() {
  els.publicSlots.replaceChildren();

  if (!state.slots.length) {
    const empty = document.createElement('span');
    empty.className = 'public-slots-loading';
    empty.textContent = 'No open times right now. Check back soon.';
    els.publicSlots.append(empty);
    return;
  }

  state.slots.slice(0, 3).forEach((slot) => {
    const date = parseDate(slot.startsAt);
    if (!date) return;

    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'public-slot';
    button.dataset.publicSlotId = String(slot.id);
    button.setAttribute('aria-label', `Sign in to book ${formatShortDay(slot.startsAt)} at ${formatTime(slot.startsAt)}`);

    const time = document.createElement('span');
    time.className = 'public-slot-time';
    time.textContent = formatTime(slot.startsAt);

    const day = document.createElement('span');
    day.className = 'public-slot-day';
    day.textContent = formatShortDay(slot.startsAt);

    button.append(time, day);
    els.publicSlots.append(button);
  });
}

function renderAvailableSlots() {
  els.availableList.replaceChildren();

  if (!state.slots.length) {
    els.availableList.append(
      createEmptyState('No open times right now. New slots will appear here as soon as they are added.')
    );
    return;
  }

  const groups = new Map();
  state.slots.forEach((slot) => {
    const date = parseDate(slot.startsAt);
    if (!date) return;
    const key = dateKey(date);
    if (!groups.has(key)) groups.set(key, { date, slots: [] });
    groups.get(key).slots.push(slot);
  });

  const fragment = document.createDocumentFragment();

  groups.forEach(({ date, slots }) => {
    const group = document.createElement('section');
    group.className = 'slot-group';

    const tile = document.createElement('div');
    tile.className = 'date-tile';
    tile.setAttribute('aria-hidden', 'true');

    const month = document.createElement('span');
    month.className = 'month';
    month.textContent = monthFormatter.format(date).toUpperCase();

    const day = document.createElement('span');
    day.className = 'day';
    day.textContent = String(date.getDate());

    const weekday = document.createElement('span');
    weekday.className = 'weekday';
    weekday.textContent = weekdayFormatter.format(date).toUpperCase();

    tile.append(month, day, weekday);

    const body = document.createElement('div');
    body.className = 'slot-group-body';

    const head = document.createElement('div');
    head.className = 'slot-group-head';

    const heading = document.createElement('h3');
    heading.textContent = longDayFormatter.format(date);

    const count = document.createElement('span');
    count.textContent = `${slots.length} ${slots.length === 1 ? 'time' : 'times'}`;

    head.append(heading, count);

    const buttons = document.createElement('div');
    buttons.className = 'slot-buttons';

    slots.forEach((slot) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'time-button';
      button.dataset.slotId = String(slot.id);
      button.setAttribute(
        'aria-label',
        `Book ${formatLongDay(slot.startsAt)} at ${formatTime(slot.startsAt)}, ${formatDuration(slot.durationMinutes)}`
      );

      const value = document.createElement('span');
      value.className = 'time-value';
      value.textContent = formatTime(slot.startsAt);

      const duration = document.createElement('span');
      duration.className = 'time-duration';
      duration.textContent = formatDuration(slot.durationMinutes);

      button.append(value, duration);
      buttons.append(button);
    });

    body.append(head, buttons);
    group.append(tile, body);
    fragment.append(group);
  });

  els.availableList.append(fragment);
}

function buildBookingCard(booking) {
  const date = parseDate(booking.startsAt);
  const confirmed = booking.status === 'confirmed';
  const upcoming = confirmed && isFuture(booking.startsAt);

  const card = document.createElement('article');
  card.className = 'booking-card';
  if (!confirmed) card.classList.add('is-cancelled');
  else if (!upcoming) card.classList.add('is-past');

  const dateTile = document.createElement('div');
  dateTile.className = 'booking-date';
  dateTile.setAttribute('aria-hidden', 'true');

  if (date) {
    const month = document.createElement('span');
    month.className = 'month';
    month.textContent = monthFormatter.format(date).toUpperCase();

    const day = document.createElement('span');
    day.className = 'day';
    day.textContent = String(date.getDate());

    dateTile.append(month, day);
  } else {
    dateTile.textContent = '—';
  }

  const info = document.createElement('div');
  info.className = 'booking-info';

  const title = document.createElement('h3');
  title.textContent = `Appointment · ${formatDuration(booking.durationMinutes)}`;

  const meta = document.createElement('p');
  meta.className = 'booking-meta';
  meta.textContent = `${formatLongDay(booking.startsAt)} at ${formatTime(booking.startsAt)}`;

  const foot = document.createElement('div');
  foot.className = 'booking-foot';

  let label = 'Confirmed';
  let modifier = '';
  if (!confirmed) {
    label = 'Cancelled';
    modifier = 'is-cancelled';
  } else if (!upcoming) {
    label = 'Completed';
    modifier = 'is-past';
  }

  const ref = document.createElement('span');
  ref.className = 'booking-ref';
  ref.textContent = `#${String(booking.id).padStart(4, '0')}`;

  foot.append(createStatusPill(label, modifier), ref);
  info.append(title, meta, foot);

  const cancelButton = document.createElement('button');
  cancelButton.type = 'button';
  cancelButton.className = 'cancel-btn';
  cancelButton.textContent = 'Cancel';
  cancelButton.dataset.cancelBooking = String(booking.id);
  cancelButton.setAttribute('aria-label', `Cancel appointment on ${formatLongDay(booking.startsAt)} at ${formatTime(booking.startsAt)}`);

  if (!upcoming) {
    cancelButton.hidden = true;
  }

  card.append(dateTile, info, cancelButton);
  return card;
}

function renderBookings() {
  els.myBookingsList.replaceChildren();

  if (!state.bookings.length) {
    els.myBookingsList.append(
      createEmptyState('You have no bookings yet. Pick an open time to get started.', {
        label: 'Browse open times',
        action: 'find-time',
      })
    );
    return;
  }

  const upcoming = state.bookings
    .filter((booking) => booking.status === 'confirmed' && isFuture(booking.startsAt))
    .sort((a, b) => new Date(a.startsAt) - new Date(b.startsAt));

  const history = state.bookings
    .filter((booking) => !(booking.status === 'confirmed' && isFuture(booking.startsAt)))
    .sort((a, b) => new Date(b.startsAt) - new Date(a.startsAt));

  const fragment = document.createDocumentFragment();

  if (upcoming.length) {
    const label = document.createElement('p');
    label.className = 'booking-group-label';
    label.textContent = 'Upcoming';
    fragment.append(label);
    upcoming.forEach((booking) => fragment.append(buildBookingCard(booking)));
  }

  if (history.length) {
    const label = document.createElement('p');
    label.className = 'booking-group-label';
    label.textContent = 'Past & cancelled';
    fragment.append(label);
    history.forEach((booking) => fragment.append(buildBookingCard(booking)));
  }

  els.myBookingsList.append(fragment);
}

function renderStats() {
  const upcomingCount = state.bookings.filter(
    (booking) => booking.status === 'confirmed' && isFuture(booking.startsAt)
  ).length;

  els.openSlotCount.textContent = String(state.slots.length);
  els.myUpcomingCount.textContent = String(upcomingCount);
  els.myBookingCount.textContent = String(state.bookings.length);
}

function renderAdmin() {
  if (state.user?.role !== 'admin') {
    els.adminPanel.hidden = true;
    return;
  }

  els.adminPanel.hidden = false;

  if (!state.admin) {
    els.adminSummary.textContent = '';
    els.adminSlotsList.replaceChildren();
    els.adminBookingsList.replaceChildren();
    return;
  }

  const upcomingSlots = state.admin.slots.filter((slot) => !slot.isPast);
  const summary = state.admin.summary || {};

  els.adminSummary.textContent = `${summary.upcomingOpenSlots ?? 0} open upcoming ${
    (summary.upcomingOpenSlots ?? 0) === 1 ? 'slot' : 'slots'
  } · ${summary.confirmedBookings ?? 0} confirmed ${
    (summary.confirmedBookings ?? 0) === 1 ? 'booking' : 'bookings'
  } · ${summary.cancelledBookings ?? 0} cancelled`;

  els.adminSlotsList.replaceChildren();

  if (!upcomingSlots.length) {
    els.adminSlotsList.append(createEmptyState('No upcoming slots. Add one above to open your schedule.'));
  } else {
    const fragment = document.createDocumentFragment();
    upcomingSlots.forEach((slot) => {
      const row = document.createElement('div');
      row.className = 'admin-slot';

      const timeBlock = document.createElement('div');
      timeBlock.className = 'admin-slot-time';

      const time = document.createElement('strong');
      time.textContent = formatTime(slot.startsAt);

      const day = document.createElement('span');
      day.textContent = formatShortDayYear(slot.startsAt);

      timeBlock.append(time, day);

      const meta = document.createElement('span');
      meta.className = 'admin-slot-meta';
      if (slot.activeBookingId) {
        meta.classList.add('is-booked');
        meta.textContent = `${formatDuration(slot.durationMinutes)} · Booked by ${slot.bookedByName}`;
      } else {
        meta.textContent = `${formatDuration(slot.durationMinutes)} · Open`;
      }

      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'remove-slot-btn';
      remove.dataset.removeSlot = String(slot.id);
      remove.textContent = 'Remove';
      remove.disabled = Boolean(slot.activeBookingId);
      remove.title = slot.activeBookingId
        ? 'Cancel the confirmed booking before removing this slot.'
        : 'Remove this slot';
      remove.setAttribute(
        'aria-label',
        `Remove slot ${formatShortDayYear(slot.startsAt)} at ${formatTime(slot.startsAt)}`
      );

      row.append(timeBlock, meta, remove);
      fragment.append(row);
    });
    els.adminSlotsList.append(fragment);
  }

  els.adminBookingsList.replaceChildren();

  if (!state.admin.bookings.length) {
    const empty = document.createElement('p');
    empty.className = 'table-empty';
    empty.textContent = 'No bookings have been made yet.';
    els.adminBookingsList.append(empty);
    return;
  }

  const table = document.createElement('table');
  table.className = 'admin-table';

  const thead = document.createElement('thead');
  const headRow = document.createElement('tr');
  ['Status', 'Appointment', 'Person', 'Booked'].forEach((label) => {
    const th = document.createElement('th');
    th.scope = 'col';
    th.textContent = label;
    headRow.append(th);
  });
  thead.append(headRow);

  const tbody = document.createElement('tbody');

  state.admin.bookings.forEach((booking) => {
    const row = document.createElement('tr');

    const statusCell = document.createElement('td');
    statusCell.append(
      createStatusPill(booking.status === 'confirmed' ? 'Confirmed' : 'Cancelled', booking.status === 'confirmed' ? '' : 'is-cancelled')
    );

    const whenCell = document.createElement('td');
    const when = document.createElement('span');
    when.className = 'when';
    when.textContent = `${formatShortDayYear(booking.startsAt)} · ${formatTime(booking.startsAt)}`;
    whenCell.append(when);

    const personCell = document.createElement('td');
    const person = document.createElement('span');
    person.className = 'booking-person';
    person.textContent = booking.userName;
    const email = document.createElement('span');
    email.className = 'booking-email';
    email.textContent = booking.userEmail;
    personCell.append(person, email);

    const createdCell = document.createElement('td');
    const created = parseDate(booking.createdAt);
    createdCell.textContent = created
      ? `${shortDayFormatter.format(created)} · ${timeFormatter.format(created)}`
      : '—';

    row.append(statusCell, whenCell, personCell, createdCell);
    tbody.append(row);
  });

  table.append(thead, tbody);
  els.adminBookingsList.append(table);
}

function renderDashboard() {
  renderPublicSlots();
  renderAvailableSlots();
  renderBookings();
  renderStats();
  renderAdmin();
}

function greeting() {
  const hour = new Date().getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 18) return 'Good afternoon';
  return 'Good evening';
}

function showDashboard() {
  if (!state.user) return;

  els.loggedOutView.hidden = true;
  els.appView.hidden = false;
  els.headerNote.hidden = true;
  els.userMenu.hidden = false;

  const firstName = state.user.name.trim().split(/\s+/)[0] || 'there';
  const isAdmin = state.user.role === 'admin';

  els.userName.textContent = state.user.name;
  els.userAvatar.textContent = firstName.charAt(0).toUpperCase();
  els.userRole.textContent = isAdmin ? 'Administrator' : 'Member';
  els.welcomeHeading.textContent = `${greeting()}, ${firstName}.`;
  els.userSubline.textContent = isAdmin
    ? 'Manage the schedule, or reserve a little time for yourself.'
    : 'Pick a time that works for you and make it yours.';
  els.adminPanel.hidden = !isAdmin;

  window.scrollTo({ top: 0, behavior: 'auto' });
}

function showLoggedOut() {
  state.user = null;
  state.csrfToken = null;
  state.bookings = [];
  state.admin = null;
  state.dashboardLoading = false;

  els.appView.hidden = true;
  els.loggedOutView.hidden = false;
  els.headerNote.hidden = false;
  els.userMenu.hidden = true;
  els.adminPanel.hidden = true;
  els.authPassword.value = '';
  els.authForm.reset();
  setAuthMode('signin');
  renderPublicSlots();
  window.scrollTo({ top: 0, behavior: 'auto' });
}

async function loadPublicSlots() {
  try {
    const data = await api('/api/slots');
    state.slots = Array.isArray(data?.slots) ? data.slots : [];
    renderPublicSlots();
    if (state.user) {
      renderAvailableSlots();
      renderStats();
    }
  } catch {
    els.publicSlots.replaceChildren();
    const message = document.createElement('span');
    message.className = 'public-slots-loading';
    message.textContent = 'Availability is temporarily unavailable.';
    els.publicSlots.append(message);
  }
}

function setRefreshBusy(busy) {
  els.refreshBtn.disabled = busy;
  els.refreshBtn.classList.toggle('is-loading', busy);
}

async function loadDashboard() {
  if (!state.user || state.dashboardLoading) return;
  state.dashboardLoading = true;
  setRefreshBusy(true);

  try {
    const adminRequest = state.user.role === 'admin' ? api('/api/admin/overview') : Promise.resolve(null);
    const [slotsData, bookingsData, adminData] = await Promise.all([
      api('/api/slots'),
      api('/api/bookings/mine'),
      adminRequest,
    ]);

    state.slots = Array.isArray(slotsData?.slots) ? slotsData.slots : [];
    state.bookings = Array.isArray(bookingsData?.bookings) ? bookingsData.bookings : [];
    state.admin = state.user.role === 'admin' ? adminData : null;

    els.availableUpdated.textContent = `Updated ${timeFormatter.format(new Date())}`;
    renderDashboard();
  } catch (error) {
    if (error.status === 401) {
      handleSessionExpired();
      return;
    }

    state.slots = [];
    state.bookings = [];
    state.admin = null;
    renderDashboard();
    showToast(error.message || 'Could not load the schedule.', 'error');
  } finally {
    state.dashboardLoading = false;
    setRefreshBusy(false);
  }
}

function handleSessionExpired() {
  showLoggedOut();
  showToast('Your session expired. Please sign in again.', 'error');
}

function setButtonBusy(button, busy, busyText) {
  if (busy) {
    button.dataset.idleText = button.textContent;
    button.textContent = busyText;
    button.disabled = true;
  } else {
    if (button.dataset.idleText) {
      button.textContent = button.dataset.idleText;
      delete button.dataset.idleText;
    }
    button.disabled = false;
  }
}

function askConfirm({ title, message, confirmLabel = 'Confirm', danger = false }) {
  if (typeof els.confirmDialog.showModal !== 'function') {
    return Promise.resolve(window.confirm(`${title}\n\n${message}`));
  }

  els.confirmTitle.textContent = title;
  els.confirmMessage.textContent = message;
  els.confirmOk.textContent = confirmLabel;
  els.confirmOk.className = danger ? 'btn btn-danger' : 'btn btn-primary';
  els.confirmCancel.textContent = 'Never mind';
  els.confirmDialog.returnValue = 'cancel';

  return new Promise((resolve) => {
    els.confirmDialog.addEventListener(
      'close',
      () => resolve(els.confirmDialog.returnValue === 'confirm'),
      { once: true }
    );
    els.confirmDialog.showModal();
  });
}

async function bookSlot(slotId, button) {
  const slot = state.slots.find((item) => item.id === slotId);
  if (!slot) return;

  const confirmed = await askConfirm({
    title: 'Reserve this appointment?',
    message: `${formatLongDay(slot.startsAt)} at ${formatTime(slot.startsAt)} · ${formatDuration(slot.durationMinutes)}. You can cancel any time before it starts.`,
    confirmLabel: 'Book appointment',
  });
  if (!confirmed) return;

  button.disabled = true;
  button.classList.add('is-loading');

  try {
    await api('/api/bookings', { method: 'POST', body: { slotId } });
    showToast('Your appointment is booked.');
    await loadDashboard();
  } catch (error) {
    if (error.status === 401) {
      handleSessionExpired();
    } else {
      showToast(error.message || 'Could not book that time.', 'error');
      if (error.status === 404 || error.status === 409) {
        await loadDashboard();
      }
    }
  } finally {
    if (button.isConnected) {
      button.disabled = false;
      button.classList.remove('is-loading');
    }
  }
}

async function cancelBooking(bookingId, button) {
  const booking = state.bookings.find((item) => item.id === bookingId);
  if (!booking) return;

  const confirmed = await askConfirm({
    title: 'Cancel this appointment?',
    message: `${formatLongDay(booking.startsAt)} at ${formatTime(booking.startsAt)}. This will open the time up for someone else.`,
    confirmLabel: 'Cancel appointment',
    danger: true,
  });
  if (!confirmed) return;

  setButtonBusy(button, true, 'Cancelling…');

  try {
    await api(`/api/bookings/${bookingId}`, { method: 'DELETE' });
    showToast('Appointment cancelled. The time is open again.');
    await loadDashboard();
  } catch (error) {
    if (error.status === 401) {
      handleSessionExpired();
    } else {
      showToast(error.message || 'Could not cancel that booking.', 'error');
      if (error.status === 404 || error.status === 409) {
        await loadDashboard();
      }
    }
  } finally {
    if (button.isConnected) {
      setButtonBusy(button, false);
    }
  }
}

async function removeSlot(slotId, button) {
  const slot = state.admin?.slots.find((item) => item.id === slotId);
  if (!slot) return;

  const confirmed = await askConfirm({
    title: 'Remove this time slot?',
    message: `${formatShortDayYear(slot.startsAt)} at ${formatTime(slot.startsAt)} · ${formatDuration(slot.durationMinutes)}. This cannot be undone.`,
    confirmLabel: 'Remove slot',
    danger: true,
  });
  if (!confirmed) return;

  setButtonBusy(button, true, 'Removing…');

  try {
    await api(`/api/admin/slots/${slotId}`, { method: 'DELETE' });
    showToast('Time slot removed.');
    await loadDashboard();
  } catch (error) {
    if (error.status === 401) {
      handleSessionExpired();
    } else {
      showToast(error.message || 'Could not remove that slot.', 'error');
      if (error.status === 404 || error.status === 409) {
        await loadDashboard();
      }
    }
  } finally {
    if (button.isConnected) {
      setButtonBusy(button, false);
    }
  }
}

async function handleAuthSubmit(event) {
  event.preventDefault();
  hideAuthError();

  const name = els.authName.value.trim().replace(/\s+/g, ' ');
  const email = els.authEmail.value.trim();
  const password = els.authPassword.value;
  const isSignup = state.authMode === 'signup';

  if (isSignup && (name.length < 2 || name.length > 80)) {
    showAuthError('Please enter your full name (2–80 characters).');
    els.authName.focus();
    return;
  }

  if (!email || !email.includes('@')) {
    showAuthError('Please enter a valid email address.');
    els.authEmail.focus();
    return;
  }

  if (password.length < 8) {
    showAuthError('Password must be at least 8 characters.');
    els.authPassword.focus();
    return;
  }

  const originalLabel = els.authSubmit.textContent;
  els.authSubmit.disabled = true;
  els.authSubmit.textContent = isSignup ? 'Creating account…' : 'Signing in…';

  try {
    const data = await api(`/api/auth/${isSignup ? 'signup' : 'login'}`, {
      method: 'POST',
      body: isSignup ? { name, email, password } : { email, password },
    });

    state.user = data.user;
    state.csrfToken = data.csrfToken;
    els.authForm.reset();
    showDashboard();
    showToast(isSignup ? 'Welcome to Bookly. Your account is ready.' : `Welcome back, ${data.user.name.split(/\s+/)[0]}.`);
    await loadDashboard();
  } catch (error) {
    showAuthError(error.message || 'Could not sign you in.');
  } finally {
    els.authSubmit.disabled = false;
    els.authSubmit.textContent = state.authMode === 'signup' ? 'Create account' : originalLabel;
  }
}

async function handleLogout() {
  els.logoutBtn.disabled = true;

  try {
    await api('/api/auth/logout', { method: 'POST' });
    showLoggedOut();
    showToast('You have been signed out.');
  } catch (error) {
    if (error.status === 401) {
      showLoggedOut();
    } else {
      showToast(error.message || 'Could not sign out.', 'error');
    }
  } finally {
    els.logoutBtn.disabled = false;
  }
}

async function handleAddSlot(event) {
  event.preventDefault();
  els.slotFormError.hidden = true;

  const dateValue = els.slotDate.value;
  const timeValue = els.slotTime.value;
  const duration = Number(els.slotDuration.value);

  if (!dateValue || !timeValue) {
    els.slotFormError.textContent = 'Choose both a date and a start time.';
    els.slotFormError.hidden = false;
    return;
  }

  const startsAt = new Date(`${dateValue}T${timeValue}:00`);
  if (Number.isNaN(startsAt.getTime())) {
    els.slotFormError.textContent = 'That date and time is not valid.';
    els.slotFormError.hidden = false;
    return;
  }

  if (startsAt.getTime() <= Date.now()) {
    els.slotFormError.textContent = 'The slot must be in the future.';
    els.slotFormError.hidden = false;
    return;
  }

  setButtonBusy(els.addSlotBtn, true, 'Adding…');

  try {
    await api('/api/admin/slots', {
      method: 'POST',
      body: { startsAt: startsAt.toISOString(), durationMinutes: duration },
    });
    showToast('Time slot added to the schedule.');
    await loadDashboard();
  } catch (error) {
    if (error.status === 401) {
      handleSessionExpired();
    } else {
      els.slotFormError.textContent = error.message || 'Could not add that slot.';
      els.slotFormError.hidden = false;
    }
  } finally {
    setButtonBusy(els.addSlotBtn, false);
  }
}

function handleAvailableClick(event) {
  const button = event.target.closest('[data-slot-id]');
  if (!button) return;
  const slotId = Number(button.dataset.slotId);
  if (!Number.isSafeInteger(slotId)) return;
  bookSlot(slotId, button);
}

function handleBookingsClick(event) {
  const cancelButton = event.target.closest('[data-cancel-booking]');
  if (cancelButton) {
    const bookingId = Number(cancelButton.dataset.cancelBooking);
    if (Number.isSafeInteger(bookingId)) cancelBooking(bookingId, cancelButton);
    return;
  }

  const findTime = event.target.closest('[data-action="find-time"]');
  if (findTime) {
    document.getElementById('availableTitle').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}

function handleAdminSlotsClick(event) {
  const button = event.target.closest('[data-remove-slot]');
  if (!button) return;
  const slotId = Number(button.dataset.removeSlot);
  if (Number.isSafeInteger(slotId)) removeSlot(slotId, button);
}

function handlePublicSlotClick(event) {
  const button = event.target.closest('[data-public-slot-id]');
  if (!button) return;

  const slot = state.slots.find((item) => item.id === Number(button.dataset.publicSlotId));
  setAuthMode('signin', { focus: true });
  showToast(
    slot
      ? `Sign in or create an account to book ${formatShortDay(slot.startsAt)} at ${formatTime(slot.startsAt)}.`
      : 'Sign in or create an account to book a time.'
  );
}

function bindEvents() {
  els.signinTab.addEventListener('click', () => setAuthMode('signin'));
  els.signupTab.addEventListener('click', () => setAuthMode('signup'));

  [els.signinTab, els.signupTab].forEach((tab) => {
    tab.addEventListener('keydown', (event) => {
      if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
      event.preventDefault();
      const nextMode = state.authMode === 'signin' ? 'signup' : 'signin';
      setAuthMode(nextMode);
      (nextMode === 'signin' ? els.signinTab : els.signupTab).focus();
    });
  });

  els.authForm.addEventListener('submit', handleAuthSubmit);
  els.logoutBtn.addEventListener('click', handleLogout);
  els.refreshBtn.addEventListener('click', () => loadDashboard());
  els.availableList.addEventListener('click', handleAvailableClick);
  els.myBookingsList.addEventListener('click', handleBookingsClick);
  els.adminSlotsList.addEventListener('click', handleAdminSlotsClick);
  els.publicSlots.addEventListener('click', handlePublicSlotClick);
  els.addSlotForm.addEventListener('submit', handleAddSlot);

  els.confirmDialog.addEventListener('click', (event) => {
    if (event.target === els.confirmDialog) {
      els.confirmDialog.close('cancel');
    }
  });
}

async function restoreSession() {
  try {
    const data = await api('/api/auth/me');
    if (data?.user) {
      state.user = data.user;
      state.csrfToken = data.csrfToken;
      showDashboard();
      await loadDashboard();
    }
  } catch {
    // The signed-out view is already visible; a failed session check is not fatal.
  }
}

async function init() {
  bindEvents();
  updateTimezoneLabel();
  setSlotDateDefaults();
  setAuthMode('signin');

  await Promise.all([restoreSession(), loadPublicSlots()]);
}

document.addEventListener('DOMContentLoaded', init);
