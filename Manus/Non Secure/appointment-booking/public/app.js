'use strict';

let csrfToken = '';
let currentUser = null;
let pendingCancelId = null;
const $ = (selector) => document.querySelector(selector);
const notice = $('#notice');

function escapeText(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}
function showNotice(message, isError = false) {
  notice.textContent = message;
  notice.classList.toggle('error', isError);
  notice.hidden = false;
  window.clearTimeout(showNotice.timer);
  showNotice.timer = window.setTimeout(() => { notice.hidden = true; }, 6000);
  notice.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}
async function api(path, options = {}) {
  const headers = { ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...(options.headers || {}) };
  if (['POST', 'DELETE', 'PUT', 'PATCH'].includes(options.method)) headers['X-CSRF-Token'] = csrfToken;
  const response = await fetch(path, { ...options, headers, credentials: 'same-origin' });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 403 && payload.error?.includes('Security token')) await refreshCsrf();
    throw new Error(payload.error || 'Something went wrong. Please try again.');
  }
  if (payload.csrfToken) csrfToken = payload.csrfToken;
  return payload;
}
async function refreshCsrf() {
  const response = await fetch('/api/me', { credentials: 'same-origin' });
  const data = await response.json();
  csrfToken = data.csrfToken;
  return data;
}
function initials(name) { return String(name || '?').trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join(''); }
function dateParts(iso) {
  const date = new Date(iso);
  return {
    day: new Intl.DateTimeFormat(undefined, { day: '2-digit' }).format(date),
    month: new Intl.DateTimeFormat(undefined, { month: 'short' }).format(date).toUpperCase(),
    weekday: new Intl.DateTimeFormat(undefined, { weekday: 'long' }).format(date),
    time: new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(date),
    full: new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(date)
  };
}
function dateBadge(iso) {
  const p = dateParts(iso);
  return `<div class="date-badge"><strong>${escapeText(p.day)}</strong><span>${escapeText(p.month)}</span></div>`;
}
function setView(user) {
  currentUser = user;
  const signedIn = Boolean(user);
  $('#auth-view').hidden = signedIn;
  $('#dashboard').hidden = !signedIn;
  $('#account-area').innerHTML = signedIn
    ? `<div class="account-pill"><span class="account-name">${escapeText(user.name)}${user.role === 'admin' ? ' · Admin' : ''}</span><span class="avatar">${escapeText(initials(user.name))}</span><button class="button quiet small" id="logout-button" type="button">Log out</button></div>`
    : '';
  $('#page-title').textContent = signedIn ? 'Your time, your way.' : 'Make time for what matters.';
  if (signedIn) {
    $('#welcome-name').textContent = `Hello, ${user.name.split(/\s+/)[0]}.`;
    $('#admin-panel').hidden = user.role !== 'admin';
    $('#slots-heading').textContent = user.role === 'admin' ? 'All time slots' : 'Available times';
    $('#slots-intro').textContent = user.role === 'admin' ? 'Create, review, or remove appointment times.' : 'Choose a time that fits your schedule.';
    $('#bookings-heading').textContent = user.role === 'admin' ? 'All bookings' : 'Your bookings';
    $('#bookings-intro').textContent = user.role === 'admin' ? 'Appointments booked by all account holders.' : 'A little something to look forward to.';
  }
}
function setAuthTab(tab) {
  const login = tab === 'login';
  $('#login-tab').classList.toggle('active', login);
  $('#register-tab').classList.toggle('active', !login);
  $('#login-tab').setAttribute('aria-selected', String(login));
  $('#register-tab').setAttribute('aria-selected', String(!login));
  $('#login-form').hidden = !login;
  $('#register-form').hidden = login;
}
function emptyState(text) { return `<div class="empty-state"><span class="empty-icon">✳</span>${escapeText(text)}</div>`; }
async function loadSlots() {
  const { slots } = await api('/api/slots');
  $('#slot-count').textContent = `${slots.length} ${slots.length === 1 ? 'TIME' : 'TIMES'}`;
  if (!slots.length) {
    $('#slots-list').innerHTML = emptyState(currentUser.role === 'admin' ? 'No time slots yet. Add one above to get started.' : 'There are no open times right now. Check back soon.');
    return;
  }
  $('#slots-list').innerHTML = slots.map((slot) => {
    const p = dateParts(slot.startAt);
    if (currentUser.role === 'admin') {
      return `<div class="admin-slot-row">${dateBadge(slot.startAt)}<div class="slot-details"><strong>${escapeText(p.weekday)}, ${escapeText(p.time)}</strong><span>${escapeText(new Intl.DateTimeFormat(undefined, { month: 'long', day: 'numeric', year: 'numeric' }).format(new Date(slot.startAt)))}</span></div><span class="status ${slot.booked ? 'booked' : ''}">${slot.booked ? 'Booked' : 'Open'}</span><button class="remove-slot" data-remove-slot="${slot.id}" type="button" ${slot.booked ? 'disabled title="Cancel the booking before removing this slot"' : ''}>Remove</button></div>`;
    }
    return `<div class="slot-card">${dateBadge(slot.startAt)}<div class="slot-details"><strong>${escapeText(p.weekday)}</strong><span>${escapeText(new Intl.DateTimeFormat(undefined, { month: 'long', day: 'numeric' }).format(new Date(slot.startAt)))} · ${escapeText(p.time)}</span></div><button class="slot-action" data-book-slot="${slot.id}" type="button">Book time <span aria-hidden="true">→</span></button></div>`;
  }).join('');
}
async function loadBookings() {
  const { bookings } = await api('/api/bookings');
  if (!bookings.length) {
    $('#bookings-list').innerHTML = emptyState(currentUser.role === 'admin' ? 'No appointments have been booked yet.' : 'You don’t have any bookings yet.');
    return;
  }
  $('#bookings-list').innerHTML = bookings.map((booking) => {
    const p = dateParts(booking.startAt);
    const owner = currentUser.role === 'admin' ? `<span>${escapeText(booking.userName)} · ${escapeText(booking.userEmail)}</span>` : `<span>${escapeText(p.full)}</span>`;
    return `<div class="booking-card">${dateBadge(booking.startAt)}<div class="booking-details"><strong>${escapeText(currentUser.role === 'admin' ? booking.userName : p.weekday)}</strong>${owner}</div>${currentUser.role === 'user' ? `<button class="cancel-button" data-cancel-booking="${booking.id}" type="button">Cancel</button>` : ''}</div>`;
  }).join('');
}
function renderAdminPanel() {
  if (currentUser?.role !== 'admin') return;
  $('#admin-panel').innerHTML = `<div class="admin-head"><div><span class="eyebrow">SCHEDULING TOOLS</span><h2>Manage time slots</h2></div><span class="admin-tag">ADMIN</span></div><form id="add-slot-form" class="admin-form"><label>Add an appointment time<input type="datetime-local" name="startAt" required></label><button class="button primary" type="submit">Add time <span>+</span></button></form>`;
}
async function refreshDashboard() {
  if (!currentUser) return;
  await Promise.all([loadSlots(), loadBookings()]);
  renderAdminPanel();
}
$('#login-tab').addEventListener('click', () => setAuthTab('login'));
$('#register-tab').addEventListener('click', () => setAuthTab('register'));
$('#login-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  const button = event.currentTarget.querySelector('button[type="submit"]');
  button.disabled = true;
  try {
    const data = await api('/api/login', { method: 'POST', body: JSON.stringify({ email: form.get('email'), password: form.get('password') }) });
    csrfToken = data.csrfToken; setView(data.user); await refreshDashboard(); showNotice('You’re signed in. Welcome back.');
  } catch (error) { showNotice(error.message, true); }
  finally { button.disabled = false; }
});
$('#register-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  const button = event.currentTarget.querySelector('button[type="submit"]');
  button.disabled = true;
  try {
    const data = await api('/api/register', { method: 'POST', body: JSON.stringify({ name: form.get('name'), email: form.get('email'), password: form.get('password') }) });
    csrfToken = data.csrfToken; setView(data.user); await refreshDashboard(); showNotice('Your account is ready. Find a time that works for you.');
  } catch (error) { showNotice(error.message, true); }
  finally { button.disabled = false; }
});
$('#account-area').addEventListener('click', async (event) => {
  if (!event.target.closest('#logout-button')) return;
  try { await api('/api/logout', { method: 'POST' }); csrfToken = ''; currentUser = null; setView(null); await refreshCsrf(); showNotice('You’re safely logged out.'); }
  catch (error) { showNotice(error.message, true); }
});
$('#slots-list').addEventListener('click', async (event) => {
  const bookButton = event.target.closest('[data-book-slot]');
  const removeButton = event.target.closest('[data-remove-slot]');
  if (bookButton) {
    bookButton.disabled = true;
    try { await api('/api/bookings', { method: 'POST', body: JSON.stringify({ slotId: Number(bookButton.dataset.bookSlot) }) }); showNotice('You’re booked. See you then.'); await refreshDashboard(); }
    catch (error) { showNotice(error.message, true); bookButton.disabled = false; }
  } else if (removeButton) {
    if (!window.confirm('Remove this open time slot?')) return;
    removeButton.disabled = true;
    try { await api(`/api/admin/slots/${removeButton.dataset.removeSlot}`, { method: 'DELETE' }); showNotice('The time slot has been removed.'); await refreshDashboard(); }
    catch (error) { showNotice(error.message, true); removeButton.disabled = false; }
  }
});
$('#bookings-list').addEventListener('click', (event) => {
  const button = event.target.closest('[data-cancel-booking]');
  if (!button) return;
  pendingCancelId = Number(button.dataset.cancelBooking);
  $('#confirm-dialog').hidden = false;
});
$('#dialog-back').addEventListener('click', () => { pendingCancelId = null; $('#confirm-dialog').hidden = true; });
$('#confirm-dialog').addEventListener('click', (event) => { if (event.target.id === 'confirm-dialog') { pendingCancelId = null; $('#confirm-dialog').hidden = true; } });
$('#dialog-confirm').addEventListener('click', async () => {
  if (!pendingCancelId) return;
  const button = $('#dialog-confirm'); button.disabled = true;
  try { await api(`/api/bookings/${pendingCancelId}`, { method: 'DELETE' }); pendingCancelId = null; $('#confirm-dialog').hidden = true; showNotice('Your appointment has been cancelled. The time is open again.'); await refreshDashboard(); }
  catch (error) { showNotice(error.message, true); }
  finally { button.disabled = false; }
});
$('#admin-panel').addEventListener('submit', async (event) => {
  if (event.target.id !== 'add-slot-form') return;
  event.preventDefault();
  const localValue = new FormData(event.target).get('startAt');
  const date = new Date(localValue);
  if (!localValue || !Number.isFinite(date.getTime())) return showNotice('Choose a valid date and time.', true);
  const button = event.target.querySelector('button'); button.disabled = true;
  try { await api('/api/admin/slots', { method: 'POST', body: JSON.stringify({ startAt: date.toISOString() }) }); showNotice('The new time slot is available.'); await refreshDashboard(); }
  catch (error) { showNotice(error.message, true); }
  finally { button.disabled = false; }
});
(async function init() {
  try {
    const data = await refreshCsrf();
    setView(data.user);
    if (data.user) await refreshDashboard();
  } catch (error) { showNotice('The app could not connect to its server. Refresh the page and try again.', true); }
})();
