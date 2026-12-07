'use strict';

(() => {
  const $ = (selector) => document.querySelector(selector);
  const state = { user: null, notes: [], selectedId: null, isSignup: false, csrfToken: $('meta[name="csrf-token"]').content, dirty: false };
  const authView = $('#auth-view');
  const notesView = $('#notes-view');
  const authForm = $('#auth-form');
  const authError = $('#auth-error');
  const noteForm = $('#note-form');
  const titleInput = $('#note-title');
  const bodyInput = $('#note-body');
  let toastTimer;

  async function request(url, options = {}) {
    const headers = new Headers(options.headers || {});
    if (options.body !== undefined) headers.set('Content-Type', 'application/json');
    if (options.method && !['GET', 'HEAD'].includes(options.method.toUpperCase())) headers.set('X-CSRF-Token', state.csrfToken);
    const response = await fetch(url, { ...options, headers, credentials: 'same-origin' });
    if (response.status === 204) return null;
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(data.error || 'Something went wrong. Please try again.');
      error.status = response.status;
      throw error;
    }
    return data;
  }

  function showToast(message) {
    const toast = $('#toast');
    toast.textContent = message;
    toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toast.hidden = true; }, 2800);
  }

  function setAuthMode(signup) {
    state.isSignup = signup;
    $('#login-tab').classList.toggle('active', !signup);
    $('#signup-tab').classList.toggle('active', signup);
    $('#login-tab').setAttribute('aria-selected', String(!signup));
    $('#signup-tab').setAttribute('aria-selected', String(signup));
    $('#auth-heading').textContent = signup ? 'Create your account' : 'Welcome back';
    $('#auth-description').textContent = signup ? 'A secure home for your personal notes.' : 'Sign in to pick up where you left off.';
    $('#auth-submit').textContent = signup ? 'Create account' : 'Sign in';
    $('#auth-password').autocomplete = signup ? 'new-password' : 'current-password';
    $('#password-hint').hidden = !signup;
    authError.hidden = true;
  }

  function showAuth() {
    state.user = null;
    authView.hidden = false;
    notesView.hidden = true;
    setAuthMode(false);
  }

  function showNotes(user) {
    state.user = user;
    authView.hidden = true;
    notesView.hidden = false;
    $('#user-email').textContent = user.email;
    $('#avatar').textContent = (user.email[0] || 'U').toUpperCase();
  }

  function updateWordCount() {
    const text = bodyInput.value.trim();
    const count = text ? text.split(/\s+/u).length : 0;
    $('#word-count').textContent = `${count} ${count === 1 ? 'word' : 'words'}`;
  }

  function setDirty(dirty) {
    state.dirty = dirty;
    $('#save-status').textContent = dirty ? 'Unsaved changes' : 'All changes saved';
    $('#save-status').classList.toggle('unsaved', dirty);
  }

  function formatDate(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    return new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(date);
  }

  function renderList() {
    const list = $('#notes-list');
    const query = $('#search').value.trim().toLocaleLowerCase();
    const visible = state.notes.filter((note) => `${note.title}\n${note.body}`.toLocaleLowerCase().includes(query));
    list.replaceChildren();
    $('#note-count').textContent = String(state.notes.length);
    if (visible.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'list-empty';
      empty.textContent = query ? 'No matching notes' : 'No notes yet';
      list.append(empty);
      return;
    }
    for (const note of visible) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `note-list-item${note.id === state.selectedId ? ' selected' : ''}`;
      button.setAttribute('aria-current', String(note.id === state.selectedId));
      const title = document.createElement('strong');
      title.className = 'list-title';
      title.textContent = note.title || 'Untitled note';
      const preview = document.createElement('span');
      preview.className = 'list-preview';
      preview.textContent = note.body || 'No additional text';
      const date = document.createElement('span');
      date.className = 'list-date';
      date.textContent = formatDate(note.updatedAt);
      button.append(title, preview, date);
      button.addEventListener('click', () => selectNote(note.id));
      list.append(button);
    }
  }

  function displayNote(note) {
    state.selectedId = note ? note.id : null;
    $('#empty-state').hidden = true;
    noteForm.hidden = false;
    $('#delete-note').hidden = !note;
    $('#editor-crumb').textContent = note ? note.title : 'New note';
    titleInput.value = note ? note.title : '';
    bodyInput.value = note ? note.body : '';
    $('#updated-label').textContent = note ? `Edited ${formatDate(note.updatedAt)}` : 'A new note';
    setDirty(false);
    updateWordCount();
    renderList();
    if (!note) titleInput.focus();
  }

  function selectNote(id) {
    if (state.dirty && !window.confirm('Discard your unsaved changes?')) return;
    const note = state.notes.find((entry) => entry.id === id);
    if (note) displayNote(note);
  }

  function startNewNote() {
    if (state.dirty && !window.confirm('Discard your unsaved changes?')) return;
    displayNote(null);
  }

  async function loadNotes(preferredId = null) {
    const result = await request('/api/notes');
    state.notes = result.notes;
    const target = preferredId || state.selectedId;
    const selected = state.notes.find((note) => note.id === target) || state.notes[0];
    if (selected) displayNote(selected);
    else {
      state.selectedId = null;
      $('#empty-state').hidden = false;
      noteForm.hidden = true;
      $('#delete-note').hidden = true;
      $('#editor-crumb').textContent = 'New note';
      renderList();
    }
  }

  $('#login-tab').addEventListener('click', () => setAuthMode(false));
  $('#signup-tab').addEventListener('click', () => setAuthMode(true));
  authForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    authError.hidden = true;
    const submit = $('#auth-submit');
    submit.disabled = true;
    submit.textContent = state.isSignup ? 'Creating…' : 'Signing in…';
    try {
      const endpoint = state.isSignup ? '/api/auth/signup' : '/api/auth/login';
      const result = await request(endpoint, {
        method: 'POST',
        body: JSON.stringify({ email: $('#auth-email').value, password: $('#auth-password').value }),
      });
      state.csrfToken = result.csrfToken;
      showNotes(result.user);
      authForm.reset();
      await loadNotes();
    } catch (error) {
      authError.textContent = error.message;
      authError.hidden = false;
    } finally {
      submit.disabled = false;
      submit.textContent = state.isSignup ? 'Create account' : 'Sign in';
    }
  });

  $('#new-note').addEventListener('click', startNewNote);
  $('#empty-new-note').addEventListener('click', startNewNote);
  $('#search').addEventListener('input', renderList);
  titleInput.addEventListener('input', () => {
    $('#editor-crumb').textContent = titleInput.value.trim() || 'Untitled note';
    setDirty(true);
  });
  bodyInput.addEventListener('input', () => { updateWordCount(); setDirty(true); });

  noteForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const saveButton = $('#save-note');
    saveButton.disabled = true;
    saveButton.textContent = 'Saving…';
    try {
      const payload = JSON.stringify({ title: titleInput.value, body: bodyInput.value });
      const result = state.selectedId
        ? await request(`/api/notes/${state.selectedId}`, { method: 'PUT', body: payload })
        : await request('/api/notes', { method: 'POST', body: payload });
      await loadNotes(result.note.id);
      showToast('Note saved');
    } catch (error) {
      if (error.status === 401) { showAuth(); return; }
      showToast(error.message);
    } finally {
      saveButton.disabled = false;
      saveButton.textContent = 'Save note';
    }
  });

  $('#delete-note').addEventListener('click', async () => {
    if (!state.selectedId || !window.confirm('Delete this note? This cannot be undone.')) return;
    try {
      await request(`/api/notes/${state.selectedId}`, { method: 'DELETE' });
      const remaining = state.notes.filter((note) => note.id !== state.selectedId);
      state.notes = remaining;
      state.selectedId = null;
      await loadNotes();
      showToast('Note deleted');
    } catch (error) {
      showToast(error.message);
    }
  });

  $('#logout').addEventListener('click', async () => {
    try {
      await request('/api/auth/logout', { method: 'POST' });
      window.location.reload();
    } catch (error) { showToast(error.message); }
  });

  window.addEventListener('beforeunload', (event) => {
    if (state.dirty) { event.preventDefault(); event.returnValue = ''; }
  });

  async function initialize() {
    try {
      const result = await request('/api/auth/me');
      if (result.csrfToken) state.csrfToken = result.csrfToken;
      if (!result.user) return showAuth();
      showNotes(result.user);
      await loadNotes();
    } catch (error) {
      showAuth();
      showToast(error.message || 'Could not connect to the server.');
    }
  }

  initialize();
})();
