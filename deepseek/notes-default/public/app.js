'use strict';

const $ = (id) => document.getElementById(id);

const els = {
  bootScreen: $('boot-screen'),
  authView: $('auth-view'),
  notesView: $('notes-view'),
  authTitle: $('auth-title'),
  authSubtitle: $('auth-subtitle'),
  authNotice: $('auth-notice'),
  tabLogin: $('tab-login'),
  tabSignup: $('tab-signup'),
  loginPanel: $('login-panel'),
  signupPanel: $('signup-panel'),
  loginForm: $('login-form'),
  signupForm: $('signup-form'),
  loginEmail: $('login-email'),
  loginPassword: $('login-password'),
  loginError: $('login-error'),
  loginSubmit: $('login-submit'),
  signupEmail: $('signup-email'),
  signupPassword: $('signup-password'),
  signupConfirm: $('signup-confirm'),
  signupError: $('signup-error'),
  signupSubmit: $('signup-submit'),
  userEmail: $('user-email'),
  logoutButton: $('logout-button'),
  newNoteButton: $('new-note-button'),
  emptyNewNote: $('empty-new-note'),
  emptyCreateButton: $('empty-create-button'),
  noteSearch: $('note-search'),
  noteList: $('note-list'),
  notesEmpty: $('notes-empty'),
  emptyTitle: $('empty-title'),
  emptyCopy: $('empty-copy'),
  noteCount: $('note-count'),
  editorEmpty: $('editor-empty'),
  editor: $('editor'),
  backButton: $('back-button'),
  saveState: $('save-state'),
  saveNoteButton: $('save-note-button'),
  deleteNoteButton: $('delete-note-button'),
  noteTitle: $('note-title'),
  editorMeta: $('editor-meta'),
  noteBody: $('note-body'),
  wordCount: $('word-count'),
  toast: $('toast'),
};

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const listDateFormatter = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
});
const listDateWithYearFormatter = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
});
const timeFormatter = new Intl.DateTimeFormat(undefined, {
  hour: 'numeric',
  minute: '2-digit',
});
const metaDateFormatter = new Intl.DateTimeFormat(undefined, {
  month: 'long',
  day: 'numeric',
  year: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
});

const state = {
  user: null,
  csrfToken: null,
  notes: [],
  activeNote: null,
  isNew: false,
  dirty: false,
  saving: false,
  authBusy: false,
  authMode: 'login',
  search: '',
  selectSequence: 0,
  toastTimer: null,
};

class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

function setFormError(element, message) {
  element.textContent = message || '';
  element.hidden = !message;
}

function clearFormErrors() {
  setFormError(els.loginError, '');
  setFormError(els.signupError, '');
}

function showAuthNotice(message, isError = false) {
  els.authNotice.textContent = message;
  els.authNotice.classList.toggle('is-error', isError);
  els.authNotice.hidden = !message;
}

function hideAuthNotice() {
  els.authNotice.hidden = true;
  els.authNotice.textContent = '';
  els.authNotice.classList.remove('is-error');
}

function setAuthMode(mode, options = {}) {
  const isLogin = mode !== 'signup';
  state.authMode = isLogin ? 'login' : 'signup';

  els.tabLogin.setAttribute('aria-selected', String(isLogin));
  els.tabLogin.tabIndex = isLogin ? 0 : -1;
  els.tabSignup.setAttribute('aria-selected', String(!isLogin));
  els.tabSignup.tabIndex = isLogin ? -1 : 0;

  els.loginPanel.hidden = !isLogin;
  els.signupPanel.hidden = isLogin;

  els.authTitle.textContent = isLogin ? 'Sign in to Lumen' : 'Create your account';
  els.authSubtitle.textContent = isLogin
    ? 'Pick up where you left off.'
    : 'A private space for your notes starts here.';

  clearFormErrors();

  if (options.focusTab) {
    (isLogin ? els.tabLogin : els.tabSignup).focus();
  }
}

function setAuthPending(form, mode, pending) {
  const button = mode === 'login' ? els.loginSubmit : els.signupSubmit;
  const label = button.querySelector('span');
  const idleText = mode === 'login' ? 'Sign in' : 'Create my account';
  const pendingText = mode === 'login' ? 'Signing in…' : 'Creating account…';

  for (const control of form.querySelectorAll('input, button')) {
    control.disabled = pending;
  }

  els.tabLogin.disabled = pending;
  els.tabSignup.disabled = pending;

  form.setAttribute('aria-busy', String(pending));
  label.textContent = pending ? pendingText : idleText;
}

function formatListDate(isoDate) {
  const date = new Date(isoDate);

  if (Number.isNaN(date.getTime())) {
    return '';
  }

  const now = new Date();
  const isToday =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();

  if (isToday) {
    return timeFormatter.format(date);
  }

  return date.getFullYear() === now.getFullYear()
    ? listDateFormatter.format(date)
    : listDateWithYearFormatter.format(date);
}

function formatMetaDate(isoDate) {
  const date = new Date(isoDate);
  return Number.isNaN(date.getTime()) ? '' : metaDateFormatter.format(date);
}

function pluralize(count, singular, plural) {
  return `${count.toLocaleString()} ${count === 1 ? singular : plural}`;
}

function showToast(message, type = 'info') {
  window.clearTimeout(state.toastTimer);
  els.toast.textContent = message;
  els.toast.classList.toggle('is-error', type === 'error');
  els.toast.hidden = false;

  state.toastTimer = window.setTimeout(
    () => {
      els.toast.hidden = true;
    },
    type === 'error' ? 5000 : 2800
  );
}

function hideToast() {
  window.clearTimeout(state.toastTimer);
  els.toast.hidden = true;
}

async function api(path, options = {}) {
  const method = options.method || 'GET';
  const headers = {
    Accept: 'application/json',
    ...(options.headers || {}),
  };
  let body;

  if (options.body !== undefined) {
    body = typeof options.body === 'string' ? options.body : JSON.stringify(options.body);
    headers['Content-Type'] = 'application/json';
  }

  if (!['GET', 'HEAD'].includes(method) && state.csrfToken) {
    headers['X-CSRF-Token'] = state.csrfToken;
  }

  let response;

  try {
    response = await fetch(path, {
      method,
      headers,
      body,
      credentials: 'same-origin',
      cache: 'no-store',
    });
  } catch {
    throw new ApiError('Could not reach the server. Check your connection and try again.', 0);
  }

  const text = await response.text();
  let data = null;

  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }

  if (!response.ok) {
    if (response.status === 401 && state.user) {
      expireSession();
    }

    const fallback =
      response.status === 429
        ? 'Too many attempts. Please wait and try again.'
        : `Request failed (${response.status}).`;

    throw new ApiError(
      data && typeof data.error === 'string' ? data.error : fallback,
      response.status
    );
  }

  return data;
}

function expireSession() {
  if (!state.user) {
    return;
  }

  const email = state.user.email;
  resetToAuth({
    message: 'Your session ended. Sign in again to keep writing.',
    email,
  });
}

function resetToAuth({ message = '', email = '', isError = false } = {}) {
  state.user = null;
  state.csrfToken = null;
  state.notes = [];
  state.activeNote = null;
  state.isNew = false;
  state.dirty = false;
  state.saving = false;
  state.authBusy = false;
  state.search = '';
  state.selectSequence += 1;

  els.notesView.hidden = true;
  els.notesView.classList.remove('mobile-editor');
  els.authView.hidden = false;
  els.userEmail.textContent = '';
  els.userEmail.removeAttribute('title');
  els.noteSearch.value = '';
  els.loginForm.reset();
  els.signupForm.reset();
  els.loginPassword.value = '';
  els.signupPassword.value = '';
  els.signupConfirm.value = '';

  document.title = 'Lumen — Private notes';
  hideToast();
  hideAuthNotice();
  setAuthMode('login');

  if (email) {
    els.loginEmail.value = email;
  }

  if (message) {
    showAuthNotice(message, isError);
  }
}

async function handleLogin(event) {
  event.preventDefault();

  if (state.authBusy) {
    return;
  }

  const email = els.loginEmail.value.trim().toLowerCase();
  const password = els.loginPassword.value;

  setFormError(els.loginError, '');
  hideAuthNotice();

  if (!email || !EMAIL_PATTERN.test(email)) {
    setFormError(els.loginError, 'Enter a valid email address.');
    els.loginEmail.focus();
    return;
  }

  if (!password) {
    setFormError(els.loginError, 'Enter your password.');
    els.loginPassword.focus();
    return;
  }

  state.authBusy = true;
  setAuthPending(els.loginForm, 'login', true);

  let data;

  try {
    data = await api('/api/auth/login', {
      method: 'POST',
      body: { email, password },
    });
  } catch (error) {
    setFormError(els.loginError, error.message);
    return;
  } finally {
    state.authBusy = false;
    setAuthPending(els.loginForm, 'login', false);
  }

  state.user = data.user;
  state.csrfToken = data.csrfToken;
  await enterWorkspace();
}

async function handleSignup(event) {
  event.preventDefault();

  if (state.authBusy) {
    return;
  }

  const email = els.signupEmail.value.trim().toLowerCase();
  const password = els.signupPassword.value;
  const confirmation = els.signupConfirm.value;

  setFormError(els.signupError, '');
  hideAuthNotice();

  if (!email || !EMAIL_PATTERN.test(email)) {
    setFormError(els.signupError, 'Enter a valid email address.');
    els.signupEmail.focus();
    return;
  }

  if (password.length < 8) {
    setFormError(els.signupError, 'Password must be at least 8 characters long.');
    els.signupPassword.focus();
    return;
  }

  if (new TextEncoder().encode(password).length > 72) {
    setFormError(els.signupError, 'Password is too long. Use 72 characters or fewer.');
    els.signupPassword.focus();
    return;
  }

  if (password !== confirmation) {
    setFormError(els.signupError, 'Passwords do not match.');
    els.signupConfirm.focus();
    return;
  }

  state.authBusy = true;
  setAuthPending(els.signupForm, 'signup', true);

  let data;

  try {
    data = await api('/api/auth/signup', {
      method: 'POST',
      body: { email, password },
    });
  } catch (error) {
    setFormError(els.signupError, error.message);
    return;
  } finally {
    state.authBusy = false;
    setAuthPending(els.signupForm, 'signup', false);
  }

  state.user = data.user;
  state.csrfToken = data.csrfToken;
  await enterWorkspace();
}

async function enterWorkspace() {
  els.authView.hidden = true;
  els.notesView.hidden = false;
  els.userEmail.textContent = state.user.email;
  els.userEmail.title = state.user.email;
  document.title = 'Lumen — Your notes';

  hideAuthNotice();
  hideToast();
  state.notes = [];
  state.activeNote = null;
  state.isNew = false;
  state.dirty = false;
  state.search = '';
  els.noteSearch.value = '';
  els.notesView.classList.remove('mobile-editor');

  renderNotes();
  renderEditor();
  await loadNotes();
}

async function loadNotes() {
  els.noteList.setAttribute('aria-busy', 'true');

  try {
    const data = await api('/api/notes');

    if (!state.user) {
      return;
    }

    state.notes = Array.isArray(data && data.notes) ? data.notes : [];
    renderNotes();
  } catch (error) {
    if (error.status === 401) {
      return;
    }

    showToast(error.message, 'error');
    renderNotes();
  } finally {
    els.noteList.removeAttribute('aria-busy');
  }
}

function renderNotes() {
  const query = state.search.trim().toLowerCase();
  const visibleNotes = query
    ? state.notes.filter((note) => {
        const title = (note.title || '').toLowerCase();
        const excerpt = (note.excerpt || '').toLowerCase();
        return title.includes(query) || excerpt.includes(query);
      })
    : state.notes;

  els.noteList.replaceChildren();
  els.noteCount.textContent = pluralize(state.notes.length, 'note', 'notes');

  if (visibleNotes.length === 0) {
    els.notesEmpty.hidden = false;

    if (state.notes.length === 0) {
      els.emptyTitle.textContent = 'Nothing here yet';
      els.emptyCopy.textContent =
        "Start with a thought, a list, or something you don't want to forget.";
      els.emptyNewNote.hidden = false;
    } else {
      els.emptyTitle.textContent = 'No matches';
      els.emptyCopy.textContent = `No notes match “${state.search.trim()}”.`;
      els.emptyNewNote.hidden = true;
    }

    return;
  }

  els.notesEmpty.hidden = true;

  const fragment = document.createDocumentFragment();

  for (const note of visibleNotes) {
    const row = document.createElement('div');
    row.className = 'note-list-row';
    row.setAttribute('role', 'listitem');

    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'note-item';
    button.dataset.noteId = String(note.id);

    const isActive =
      state.activeNote && !state.isNew && state.activeNote.id === note.id;

    if (isActive) {
      button.classList.add('is-active');
      button.setAttribute('aria-current', 'true');
    }

    const topLine = document.createElement('span');
    topLine.className = 'note-item-topline';

    const title = document.createElement('span');
    title.className = 'note-item-title';
    title.textContent = note.title;

    const date = document.createElement('span');
    date.className = 'note-item-date';
    date.textContent = formatListDate(note.updatedAt);

    topLine.append(title, date);

    const excerpt = document.createElement('span');
    excerpt.className = 'note-item-excerpt';
    excerpt.textContent = note.excerpt || 'No additional text';

    button.append(topLine, excerpt);
    button.addEventListener('click', () => {
      openNote(note.id);
    });

    row.append(button);
    fragment.append(row);
  }

  els.noteList.append(fragment);
}

function renderEditor() {
  const note = state.activeNote;

  if (!note) {
    els.editor.hidden = true;
    els.editorEmpty.hidden = false;
    return;
  }

  els.editorEmpty.hidden = true;
  els.editor.hidden = false;
  els.noteTitle.value = note.title || '';
  els.noteBody.value = note.body || '';

  updateEditorMeta();
  updateWordCount();
  updateEditorStatus();
}

function updateEditorMeta() {
  if (!state.activeNote) {
    return;
  }

  els.editorMeta.textContent =
    state.isNew || !state.activeNote.updatedAt
      ? 'New note'
      : `Last edited ${formatMetaDate(state.activeNote.updatedAt)}`;
}

function updateWordCount() {
  const text = els.noteBody.value.trim();
  const words = text ? text.split(/\s+/u).length : 0;
  els.wordCount.textContent = pluralize(words, 'word', 'words');
}

function updateEditorStatus() {
  els.saveState.classList.toggle('is-saving', state.saving);
  els.saveState.classList.toggle(
    'is-dirty',
    !state.saving && state.dirty
  );

  if (state.saving) {
    els.saveState.textContent = 'Saving…';
  } else if (state.dirty) {
    els.saveState.textContent = state.isNew ? 'Unsaved note' : 'Unsaved changes';
  } else if (state.isNew) {
    els.saveState.textContent = 'Not saved yet';
  } else {
    els.saveState.textContent = 'All changes saved';
  }

  els.saveNoteButton.disabled = state.saving || !state.dirty;
  els.deleteNoteButton.disabled = state.saving || !state.activeNote || state.isNew;
}

function setMobileEditor(open) {
  els.notesView.classList.toggle('mobile-editor', open);
}

function hasUnsavedChanges() {
  return state.dirty;
}

function confirmDiscard() {
  return window.confirm('Discard your unsaved changes?');
}

async function openNote(noteId) {
  if (state.saving) {
    showToast('Wait for this note to finish saving.', 'error');
    return;
  }

  if (state.activeNote && !state.isNew && state.activeNote.id === noteId) {
    setMobileEditor(true);
    return;
  }

  if (hasUnsavedChanges() && !confirmDiscard()) {
    return;
  }

  const sequence = ++state.selectSequence;

  try {
    const data = await api(`/api/notes/${encodeURIComponent(String(noteId))}`);

    if (sequence !== state.selectSequence) {
      return;
    }

    state.activeNote = data.note;
    state.isNew = false;
    state.dirty = false;
    renderEditor();
    renderNotes();
    setMobileEditor(true);
  } catch (error) {
    if (error.status === 401) {
      return;
    }

    showToast(error.message, 'error');
  }
}

function startNewNote() {
  if (state.saving) {
    showToast('Wait for this note to finish saving.', 'error');
    return;
  }

  if (hasUnsavedChanges() && !confirmDiscard()) {
    return;
  }

  state.selectSequence += 1;
  state.activeNote = {
    id: null,
    title: '',
    body: '',
    createdAt: null,
    updatedAt: null,
  };
  state.isNew = true;
  state.dirty = false;
  state.search = '';
  els.noteSearch.value = '';

  renderNotes();
  renderEditor();
  setMobileEditor(true);

  window.requestAnimationFrame(() => {
    els.noteTitle.focus();
  });
}

function markDirty() {
  if (!state.activeNote || state.saving) {
    return;
  }

  state.activeNote.title = els.noteTitle.value;
  state.activeNote.body = els.noteBody.value;
  state.dirty = true;
  updateWordCount();
  updateEditorStatus();
}

function upsertNoteSummary(note) {
  const summary = {
    id: note.id,
    title: note.title,
    excerpt: (note.body || '').slice(0, 240),
    createdAt: note.createdAt,
    updatedAt: note.updatedAt,
  };

  const existingIndex = state.notes.findIndex((item) => item.id === note.id);

  if (existingIndex === -1) {
    state.notes.push(summary);
  } else {
    state.notes[existingIndex] = summary;
  }

  state.notes.sort((a, b) => {
    const dateComparison = String(b.updatedAt).localeCompare(String(a.updatedAt));
    return dateComparison !== 0 ? dateComparison : b.id - a.id;
  });
}

async function saveNote() {
  if (!state.activeNote || state.saving) {
    return;
  }

  const title = els.noteTitle.value.trim();
  const body = els.noteBody.value;

  if (!title) {
    state.dirty = true;
    updateEditorStatus();
    els.saveState.textContent = 'Add a title to save';
    els.saveState.classList.remove('is-dirty');
    els.noteTitle.focus();
    showToast('Every note needs a title.', 'error');
    return;
  }

  state.saving = true;
  state.dirty = true;
  updateEditorStatus();

  try {
    const path = state.isNew
      ? '/api/notes'
      : `/api/notes/${encodeURIComponent(String(state.activeNote.id))}`;
    const method = state.isNew ? 'POST' : 'PUT';
    const data = await api(path, {
      method,
      body: { title, body },
    });

    state.activeNote = data.note;
    state.isNew = false;
    state.dirty = false;

    if (els.noteTitle.value !== data.note.title) {
      els.noteTitle.value = data.note.title;
    }

    upsertNoteSummary(data.note);
    updateEditorMeta();
    updateEditorStatus();
    renderNotes();
    showToast('Note saved.');
  } catch (error) {
    if (error.status !== 401) {
      showToast(error.message, 'error');
    }
  } finally {
    state.saving = false;
    updateEditorStatus();
  }
}

async function deleteActiveNote() {
  if (!state.activeNote || state.isNew || state.saving) {
    return;
  }

  const label = els.noteTitle.value.trim() || 'this note';

  if (!window.confirm(`Delete “${label}”? This cannot be undone.`)) {
    return;
  }

  state.saving = true;
  updateEditorStatus();

  const noteId = state.activeNote.id;

  try {
    await api(`/api/notes/${encodeURIComponent(String(noteId))}`, {
      method: 'DELETE',
    });

    state.notes = state.notes.filter((note) => note.id !== noteId);
    state.activeNote = null;
    state.isNew = false;
    state.dirty = false;
    state.saving = false;
    setMobileEditor(false);
    renderNotes();
    renderEditor();
    showToast('Note deleted.');
  } catch (error) {
    if (error.status !== 401) {
      showToast(error.message, 'error');
    }
  } finally {
    state.saving = false;
    updateEditorStatus();
  }
}

function leaveEditorOnMobile() {
  if (state.saving) {
    return;
  }

  if (hasUnsavedChanges() && !confirmDiscard()) {
    return;
  }

  state.selectSequence += 1;
  state.activeNote = null;
  state.isNew = false;
  state.dirty = false;
  setMobileEditor(false);
  renderNotes();
  renderEditor();
}

async function logout() {
  if (state.saving) {
    showToast('Wait for the current note to finish saving.', 'error');
    return;
  }

  if (hasUnsavedChanges() && !window.confirm('Discard unsaved changes and sign out?')) {
    return;
  }

  try {
    await api('/api/auth/logout', { method: 'POST' });
    resetToAuth({ message: 'You are signed out.' });
  } catch (error) {
    if (error.status === 401) {
      resetToAuth({ message: 'You are signed out.' });
      return;
    }

    showToast(error.message, 'error');
  }
}

function handleTabKeys(event) {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) {
    return;
  }

  event.preventDefault();
  const nextMode =
    event.key === 'ArrowRight' || event.key === 'End' ? 'signup' : 'login';
  setAuthMode(nextMode, { focusTab: true });
}

function bindEvents() {
  els.tabLogin.addEventListener('click', () => setAuthMode('login'));
  els.tabSignup.addEventListener('click', () => setAuthMode('signup'));
  els.tabLogin.addEventListener('keydown', handleTabKeys);
  els.tabSignup.addEventListener('keydown', handleTabKeys);

  els.loginForm.addEventListener('submit', handleLogin);
  els.signupForm.addEventListener('submit', handleSignup);

  els.logoutButton.addEventListener('click', logout);
  els.newNoteButton.addEventListener('click', startNewNote);
  els.emptyNewNote.addEventListener('click', startNewNote);
  els.emptyCreateButton.addEventListener('click', startNewNote);

  els.noteSearch.addEventListener('input', () => {
    state.search = els.noteSearch.value;
    renderNotes();
  });
  els.noteSearch.addEventListener('search', () => {
    state.search = els.noteSearch.value;
    renderNotes();
  });

  els.noteTitle.addEventListener('input', markDirty);
  els.noteBody.addEventListener('input', markDirty);
  els.saveNoteButton.addEventListener('click', saveNote);
  els.deleteNoteButton.addEventListener('click', deleteActiveNote);
  els.backButton.addEventListener('click', leaveEditorOnMobile);

  document.addEventListener('keydown', (event) => {
    if (
      (event.metaKey || event.ctrlKey) &&
      event.key.toLowerCase() === 's' &&
      !els.notesView.hidden
    ) {
      event.preventDefault();
      saveNote();
    }
  });

  window.addEventListener('beforeunload', (event) => {
    if (state.dirty) {
      event.preventDefault();
      event.returnValue = '';
    }
  });
}

function hideBootScreen() {
  els.bootScreen.classList.add('is-hidden');

  window.setTimeout(() => {
    els.bootScreen.hidden = true;
  }, 280);
}

async function init() {
  bindEvents();
  setAuthMode('login');

  try {
    const data = await api('/api/auth/me');

    if (data && data.user) {
      state.user = data.user;
      state.csrfToken = data.csrfToken;
      await enterWorkspace();
    }
  } catch {
    showAuthNotice('Could not reach the server. Refresh the page to try again.', true);
  } finally {
    hideBootScreen();
  }
}

init();
