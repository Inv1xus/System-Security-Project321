'use strict';

const $ = (id) => document.getElementById(id);
const state = {
  user: null, csrfToken: '', notes: [], authMode: 'login', view: 'grid',
  editingId: null, originalTitle: '', originalContent: '', saving: false,
  authBusy: false, notesLoaded: false, confirmAction: null, toastTimer: null,
};

try { state.view = localStorage.getItem('stillroom-view') === 'list' ? 'list' : 'grid'; } catch { /* Storage is optional. */ }

function makeIcon(name) {
  const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  icon.classList.add('icon');
  icon.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', `/assets/icons.svg#${name}`);
  icon.append(use);
  return icon;
}

function notify(message, error = false) {
  clearTimeout(state.toastTimer);
  $('toast-text').textContent = message;
  $('toast').classList.toggle('error', error);
  $('toast').hidden = false;
  state.toastTimer = setTimeout(() => { $('toast').hidden = true; }, error ? 6000 : 3500);
}

function formError(id, message = '') {
  $(id).textContent = message;
  $(id).hidden = !message;
}

async function api(path, { method = 'GET', body } = {}) {
  let response;
  try {
    response = await fetch(path, {
      method, credentials: 'same-origin', cache: 'no-store',
      headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(method !== 'GET' ? { 'X-CSRF-Token': state.csrfToken } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
  } catch {
    throw new Error('Could not connect. Check your connection and try again.');
  }
  const data = response.status === 204 ? null : await response.json().catch(() => null);
  if (!response.ok) {
    if (response.status === 401 && path.startsWith('/api/notes')) {
      showAuth();
      if ($('editor-dialog').open) $('editor-dialog').close();
      notify('Your session expired. Please log in again.', true);
      refreshSession().catch(() => {});
    }
    if (response.status === 403) {
      const session = await fetch('/api/auth/session', { credentials: 'same-origin', cache: 'no-store' }).then((r) => r.json()).catch(() => null);
      if (session?.csrfToken) state.csrfToken = session.csrfToken;
    }
    throw new Error(data?.error || (response.status === 429 ? 'Too many attempts. Please try again later.' : 'Something went wrong. Please try again.'));
  }
  return data;
}

async function refreshSession() {
  const result = await api('/api/auth/session');
  state.csrfToken = result.csrfToken;
  return result;
}

function setAuthMode(mode) {
  if (state.authBusy) return;
  state.authMode = mode;
  const signup = mode === 'signup';
  $('login-tab').classList.toggle('active', !signup);
  $('signup-tab').classList.toggle('active', signup);
  $('login-tab').setAttribute('aria-pressed', String(!signup));
  $('signup-tab').setAttribute('aria-pressed', String(signup));
  $('auth-title').textContent = signup ? 'Make yourself at home.' : 'Welcome back.';
  $('auth-subtitle').textContent = signup ? 'A fresh page. A private space. All yours.' : 'Your thoughts are right where you left them.';
  $('name-field').hidden = !signup;
  $('name').required = signup;
  $('password-hint').hidden = !signup;
  $('password').minLength = signup ? 10 : 1;
  $('password').autocomplete = signup ? 'new-password' : 'current-password';
  $('password').placeholder = signup ? 'Create a password' : 'Enter your password';
  $('auth-submit').querySelector('span').textContent = signup ? 'Create your private space' : 'Log in to your space';
  formError('auth-error');
}

function showAuth() {
  state.user = null;
  state.notes = [];
  state.notesLoaded = false;
  $('notes-grid').replaceChildren();
  $('account-name').textContent = '';
  $('workspace').hidden = true;
  $('auth-screen').hidden = false;
  $('loading-screen').hidden = true;
  $('password').value = '';
  document.title = 'Stillroom · Private notes';
}

async function showWorkspace(user) {
  state.user = user;
  state.notesLoaded = false;
  state.notes = [];
  $('account-name').textContent = user.name;
  $('account-avatar').textContent = user.name.trim().charAt(0).toUpperCase();
  $('auth-screen').hidden = true;
  $('loading-screen').hidden = true;
  $('workspace').hidden = false;
  $('password').value = '';
  $('search').value = '';
  $('sort').value = 'updated';
  $('today-date').textContent = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric' }).format(new Date());
  document.title = 'All notes · Stillroom';
  setView(state.view);
  $('notes-loading').hidden = false;
  $('empty-state').hidden = true;
  $('no-results').hidden = true;
  $('notes-grid').replaceChildren();
  $('sidebar-count').textContent = '0';
  $('results-label').textContent = 'Loading notes…';
  try {
    const data = await api('/api/notes');
    if (!state.user) return;
    state.notes = data.notes;
    state.notesLoaded = true;
    renderNotes();
  } catch (error) {
    $('results-label').textContent = 'Could not load notes — select All notes to retry';
    notify(error.message, true);
  } finally { $('notes-loading').hidden = true; }
}

function formatDate(value, detailed = false) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat(undefined, detailed
    ? { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }
    : { month: 'short', day: 'numeric' }).format(date);
}

function relativeDate(value) {
  const time = new Date(value).getTime();
  const diff = Math.max(0, Date.now() - time);
  if (diff < 60000) return 'Just now';
  if (diff < 3600000) return `${Math.floor(diff / 60000)} min ago`;
  if (diff < 86400000) return `${Math.floor(diff / 3600000)} hr ago`;
  return formatDate(value);
}

function setView(view) {
  state.view = view;
  $('notes-grid').classList.toggle('list-layout', view === 'list');
  for (const type of ['grid', 'list']) {
    $(`${type}-view`).classList.toggle('active', view === type);
    $(`${type}-view`).setAttribute('aria-pressed', String(view === type));
  }
  try { localStorage.setItem('stillroom-view', view); } catch { /* Notes are never stored here. */ }
}

function renderNotes() {
  const query = $('search').value.trim().toLocaleLowerCase();
  let notes = state.notes.filter((note) => `${note.title}\n${note.content}`.toLocaleLowerCase().includes(query));
  const order = $('sort').value;
  notes = notes.slice().sort((a, b) => order === 'title' ? a.title.localeCompare(b.title)
    : new Date(order === 'created' ? b.createdAt : b.updatedAt) - new Date(order === 'created' ? a.createdAt : a.updatedAt));
  $('sidebar-count').textContent = String(state.notes.length);
  $('results-label').textContent = query ? `${notes.length} of ${state.notes.length} notes` : `${notes.length} ${notes.length === 1 ? 'note' : 'notes'}`;
  $('empty-state').hidden = !state.notesLoaded || state.notes.length > 0 || !!query;
  $('no-results').hidden = !state.notesLoaded || !query || notes.length > 0;
  const fragment = document.createDocumentFragment();
  for (const note of notes) {
    const card = document.createElement('article');
    let hash = 0;
    for (const character of String(note.id)) hash = (hash * 31 + character.charCodeAt(0)) >>> 0;
    card.className = `note-card color-${hash % 6}`;
    const open = document.createElement('button');
    open.type = 'button';
    open.className = 'note-open';
    open.setAttribute('aria-label', `Open note: ${note.title}`);
    open.addEventListener('click', () => openEditor(note));
    const title = document.createElement('h2');
    title.textContent = note.title;
    const preview = document.createElement('p');
    preview.className = 'note-preview';
    preview.textContent = note.content.trim() || 'An open space, waiting for your thoughts…';
    open.append(title, preview);
    const footer = document.createElement('div');
    footer.className = 'note-card-footer';
    const time = document.createElement('span');
    time.className = 'note-time';
    time.title = `Last edited ${formatDate(note.updatedAt, true)}`;
    time.append(makeIcon('calendar'), document.createTextNode(relativeDate(note.updatedAt)));
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'icon-button note-delete';
    remove.setAttribute('aria-label', `Delete note: ${note.title}`);
    remove.append(makeIcon('trash'));
    remove.addEventListener('click', () => confirmDelete(note));
    footer.append(time, remove);
    card.append(open, footer);
    fragment.append(card);
  }
  $('notes-grid').replaceChildren(fragment);
}

function openEditor(note = null) {
  if (!state.user || state.saving) return;
  state.editingId = note?.id ?? null;
  state.originalTitle = note?.title ?? '';
  state.originalContent = note?.content ?? '';
  $('note-title').value = state.originalTitle;
  $('note-content').value = state.originalContent;
  $('editor-heading').textContent = note ? 'Edit note' : 'New note';
  $('editor-date').textContent = note ? `Last edited ${formatDate(note.updatedAt, true)}` : 'A fresh page, just for you';
  $('editor-delete').hidden = !note;
  formError('editor-error');
  updateEditorStatus();
  $('editor-dialog').showModal();
  $('note-title').focus();
}

function hasChanges() {
  return $('note-title').value !== state.originalTitle || $('note-content').value !== state.originalContent;
}

function updateEditorStatus() {
  const words = $('note-content').value.trim().match(/\S+/g)?.length ?? 0;
  $('word-count').textContent = `${words.toLocaleString()} ${words === 1 ? 'word' : 'words'}`;
  $('editor-status').textContent = hasChanges() || state.editingId === null ? 'Unsaved changes' : 'Saved';
}

function confirmAction({ title, copy, cancel, action, callback }) {
  if ($('confirm-dialog').open) return;
  $('confirm-title').textContent = title;
  $('confirm-copy').textContent = copy;
  $('confirm-cancel').textContent = cancel;
  $('confirm-action').textContent = action;
  state.confirmAction = callback;
  $('confirm-dialog').showModal();
  $('confirm-cancel').focus();
}

function requestCloseEditor() {
  if (state.saving) return;
  if (!hasChanges()) return $('editor-dialog').close();
  confirmAction({ title: 'Leave this thought unsaved?', copy: 'Your changes haven’t been saved. Stay a little longer, or discard them.',
    cancel: 'Keep writing', action: 'Discard changes', callback: () => $('editor-dialog').close() });
}

function confirmDelete(note) {
  confirmAction({ title: 'Delete this note?', copy: `“${note.title}” will be permanently deleted. This can’t be undone.`,
    cancel: 'Keep note', action: 'Delete note', callback: async () => {
      try {
        await api(`/api/notes/${note.id}`, { method: 'DELETE' });
        state.notes = state.notes.filter((item) => item.id !== note.id);
        state.notesLoaded = true;
        if ($('editor-dialog').open && state.editingId === note.id) $('editor-dialog').close();
        renderNotes();
        notify('Note deleted. A little more room.');
      } catch (error) { notify(error.message, true); }
    } });
}

async function saveNote(event) {
  event?.preventDefault();
  if (state.saving || !$('editor-dialog').open) return;
  const body = { title: $('note-title').value.trim() || 'Untitled note', content: $('note-content').value };
  if (body.title.length > 120 || body.content.length > 50000) {
    formError('editor-error', 'Keep your title under 120 characters and your note under 50,000 characters.');
    return;
  }
  state.saving = true;
  $('editor-save').disabled = true;
  $('editor-cancel').disabled = true;
  $('editor-close').disabled = true;
  $('editor-delete').disabled = true;
  $('note-title').readOnly = true;
  $('note-content').readOnly = true;
  $('editor-save').querySelector('span').textContent = 'Saving…';
  formError('editor-error');
  try {
    const result = await api(state.editingId === null ? '/api/notes' : `/api/notes/${state.editingId}`, {
      method: state.editingId === null ? 'POST' : 'PUT', body,
    });
    state.notes = [result.note, ...state.notes.filter((note) => note.id !== result.note.id)];
    state.notesLoaded = true;
    $('search').value = '';
    renderNotes();
    $('editor-dialog').close();
    notify('Thought saved. Mind a little lighter.');
  } catch (error) { formError('editor-error', error.message); }
  finally {
    state.saving = false;
    for (const id of ['editor-save', 'editor-cancel', 'editor-close', 'editor-delete']) $(id).disabled = false;
    $('note-title').readOnly = false;
    $('note-content').readOnly = false;
    $('editor-save').querySelector('span').textContent = 'Save note';
  }
}

$('login-tab').addEventListener('click', () => setAuthMode('login'));
$('signup-tab').addEventListener('click', () => setAuthMode('signup'));
$('password-toggle').addEventListener('click', () => {
  const visible = $('password').type === 'password';
  $('password').type = visible ? 'text' : 'password';
  $('password-toggle').setAttribute('aria-label', visible ? 'Hide password' : 'Show password');
  $('password-toggle').setAttribute('aria-pressed', String(visible));
});
$('auth-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (state.authBusy) return;
  state.authBusy = true;
  $('auth-submit').disabled = true;
  $('auth-submit').querySelector('span').textContent = 'Opening your space…';
  formError('auth-error');
  try {
    if (!state.csrfToken) await refreshSession();
    const result = await api(`/api/auth/${state.authMode}`, { method: 'POST', body: {
      email: $('email').value.trim(), password: $('password').value,
      ...(state.authMode === 'signup' ? { name: $('name').value.trim() } : {}),
    } });
    state.csrfToken = result.csrfToken;
    await showWorkspace(result.user);
    if (state.authMode === 'signup') notify('Welcome to your own little space.');
  } catch (error) { formError('auth-error', error.message); }
  finally {
    state.authBusy = false;
    $('auth-submit').disabled = false;
    $('auth-submit').querySelector('span').textContent = state.authMode === 'signup' ? 'Create your private space' : 'Log in to your space';
  }
});
$('logout-button').addEventListener('click', async () => {
  $('logout-button').disabled = true;
  try {
    const result = await api('/api/auth/logout', { method: 'POST' });
    state.csrfToken = result.csrfToken;
    showAuth();
    setAuthMode('login');
    notify('Logged out. See you when inspiration strikes.');
  } catch (error) { notify(error.message, true); }
  finally { $('logout-button').disabled = false; }
});
for (const id of ['sidebar-new', 'header-new', 'empty-new']) $(id).addEventListener('click', () => openEditor());
$('all-notes-button').addEventListener('click', () => {
  $('search').value = '';
  if (!state.notesLoaded) showWorkspace(state.user);
  else renderNotes();
});
$('search').addEventListener('input', renderNotes);
$('sort').addEventListener('change', renderNotes);
$('clear-search').addEventListener('click', () => { $('search').value = ''; renderNotes(); $('search').focus(); });
$('grid-view').addEventListener('click', () => setView('grid'));
$('list-view').addEventListener('click', () => setView('list'));
$('editor-form').addEventListener('submit', saveNote);
$('note-title').addEventListener('input', updateEditorStatus);
$('note-content').addEventListener('input', updateEditorStatus);
for (const id of ['editor-close', 'editor-cancel']) $(id).addEventListener('click', requestCloseEditor);
$('editor-dialog').addEventListener('cancel', (event) => { event.preventDefault(); requestCloseEditor(); });
$('editor-delete').addEventListener('click', () => {
  const note = state.notes.find((item) => item.id === state.editingId);
  if (note) confirmDelete(note);
});
$('confirm-cancel').addEventListener('click', () => { state.confirmAction = null; $('confirm-dialog').close(); });
$('confirm-dialog').addEventListener('cancel', () => { state.confirmAction = null; });
$('confirm-action').addEventListener('click', () => {
  const action = state.confirmAction;
  state.confirmAction = null;
  $('confirm-dialog').close();
  action?.();
});
window.addEventListener('beforeunload', (event) => {
  if ($('editor-dialog').open && hasChanges()) { event.preventDefault(); event.returnValue = ''; }
});
document.addEventListener('keydown', (event) => {
  if (!state.user || $('confirm-dialog').open) return;
  const editing = ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName);
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's' && $('editor-dialog').open) {
    event.preventDefault(); saveNote();
  } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'n' && !$('editor-dialog').open) {
    event.preventDefault(); openEditor();
  } else if (event.key === '/' && !editing && !$('editor-dialog').open) {
    event.preventDefault(); $('search').focus();
  }
});
document.querySelector('.key-hint').textContent = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘ N' : 'Ctrl N';

(async function boot() {
  setAuthMode('login');
  try {
    const session = await refreshSession();
    if (session.user) await showWorkspace(session.user);
    else showAuth();
  } catch (error) { showAuth(); formError('auth-error', error.message); }
})();
