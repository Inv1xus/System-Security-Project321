'use strict';

(() => {
  const $ = (id) => document.getElementById(id);

  const state = {
    user: null,
    csrfToken: null,
    notes: [],
    currentId: null,
    mode: 'login', // or 'signup'
  };

  // ---------- API helper ----------
  async function api(method, url, body) {
    const headers = { Accept: 'application/json' };
    const options = { method, headers, credentials: 'same-origin', cache: 'no-store' };
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      options.body = JSON.stringify(body);
    }
    if (method !== 'GET' && state.csrfToken) headers['X-CSRF-Token'] = state.csrfToken;

    const res = await fetch(url, options);
    let data = null;
    if (res.status !== 204) {
      try { data = await res.json(); } catch { data = null; }
    }
    if (!res.ok) {
      const error = new Error((data && data.error) || `Request failed (${res.status}).`);
      error.status = res.status;
      throw error;
    }
    return data;
  }

  function handleAuthLost(err) {
    if (err && err.status === 401 && state.user) {
      state.user = null;
      state.csrfToken = null;
      showAuth('Your session has ended. Please log in again.');
      return true;
    }
    return false;
  }

  // ---------- Views ----------
  function showView(name) {
    $('loading-view').hidden = name !== 'loading';
    $('auth-view').hidden = name !== 'auth';
    $('notes-view').hidden = name !== 'notes';
    $('account').hidden = name !== 'notes';
  }

  function setMode(mode) {
    state.mode = mode;
    const signup = mode === 'signup';
    $('auth-title').textContent = signup ? 'Create your account' : 'Welcome back';
    $('auth-subtitle').textContent = signup ? 'Your notes are visible only to you.' : 'Log in to see your notes.';
    $('auth-submit').textContent = signup ? 'Sign up' : 'Log in';
    $('switch-text').textContent = signup ? 'Already have an account?' : 'New here?';
    $('switch-mode').textContent = signup ? 'Log in' : 'Create an account';
    $('password').setAttribute('autocomplete', signup ? 'new-password' : 'current-password');
    $('auth-hint').hidden = !signup;
    $('auth-error').textContent = '';
  }

  function showAuth(message) {
    state.notes = [];
    state.currentId = null;
    $('note-list').replaceChildren();
    $('password').value = '';
    showView('auth');
    $('auth-error').textContent = message || '';
    $('username').focus();
  }

  function formatDate(iso) {
    const date = new Date(iso);
    return date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  }

  // All user content is inserted with textContent, never innerHTML.
  function renderList() {
    const list = $('note-list');
    const items = state.notes.map((note) => {
      const li = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'note-item';
      button.setAttribute('aria-current', String(note.id === state.currentId));
      const title = document.createElement('span');
      title.className = 'note-item-title';
      title.textContent = note.title;
      const meta = document.createElement('span');
      meta.className = 'note-item-meta';
      meta.textContent = formatDate(note.updatedAt);
      button.append(title, meta);
      button.addEventListener('click', () => openNote(note.id));
      li.append(button);
      return li;
    });
    list.replaceChildren(...items);
    $('empty-list').hidden = state.notes.length > 0;
  }

  function openEditor(note) {
    state.currentId = note ? note.id : null;
    $('note-title').value = note ? note.title : '';
    $('note-body').value = note ? note.body : '';
    $('note-error').textContent = '';
    $('note-status').textContent = note ? `Last saved ${formatDate(note.updatedAt)}` : 'New note';
    $('delete-note-btn').hidden = !note;
    renderList();
  }

  function openNote(id) {
    const note = state.notes.find((n) => n.id === id);
    if (note) openEditor(note);
  }

  async function showNotes() {
    $('whoami').textContent = `Signed in as ${state.user.username}`;
    showView('notes');
    try {
      const data = await api('GET', '/api/notes');
      state.notes = data.notes;
      openEditor(state.notes[0] || null);
      if (!state.notes.length) $('note-title').focus();
    } catch (err) {
      if (!handleAuthLost(err)) $('note-error').textContent = err.message;
    }
  }

  // ---------- Event handlers ----------
  $('switch-mode').addEventListener('click', () => {
    setMode(state.mode === 'login' ? 'signup' : 'login');
    $('username').focus();
  });

  $('auth-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const username = $('username').value.trim();
    const password = $('password').value;
    const errorEl = $('auth-error');
    errorEl.textContent = '';
    if (!username || !password) {
      errorEl.textContent = 'Please enter a username and password.';
      return;
    }

    const submit = $('auth-submit');
    submit.disabled = true;
    try {
      const path = state.mode === 'signup' ? '/api/auth/signup' : '/api/auth/login';
      await api('POST', path, { username, password });
      // Confirm the browser kept the session cookie before moving on.
      const me = await api('GET', '/api/auth/me');
      if (!me.user) {
        errorEl.textContent =
          'You were signed in, but your browser did not keep the login cookie. ' +
          'Open the app over HTTPS or at http://localhost, or ask the administrator to check COOKIE_SECURE.';
        return;
      }
      state.user = me.user;
      state.csrfToken = me.csrfToken;
      $('password').value = '';
      await showNotes();
    } catch (err) {
      errorEl.textContent = err.message;
    } finally {
      submit.disabled = false;
    }
  });

  $('logout-btn').addEventListener('click', async () => {
    try {
      await api('POST', '/api/auth/logout');
    } catch {
      // Even if the request fails, drop local state.
    }
    state.user = null;
    state.csrfToken = null;
    setMode('login');
    showAuth();
  });

  $('new-note-btn').addEventListener('click', () => {
    openEditor(null);
    $('note-title').focus();
  });

  $('note-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const title = $('note-title').value.trim();
    const body = $('note-body').value;
    const errorEl = $('note-error');
    errorEl.textContent = '';
    if (!title) {
      errorEl.textContent = 'Please give the note a title.';
      $('note-title').focus();
      return;
    }

    const save = $('save-note-btn');
    save.disabled = true;
    try {
      let saved;
      if (state.currentId === null) {
        saved = (await api('POST', '/api/notes', { title, body })).note;
        state.notes.unshift(saved);
      } else {
        saved = (await api('PUT', `/api/notes/${state.currentId}`, { title, body })).note;
        state.notes = [saved, ...state.notes.filter((n) => n.id !== saved.id)];
      }
      openEditor(saved);
    } catch (err) {
      if (!handleAuthLost(err)) errorEl.textContent = err.message;
    } finally {
      save.disabled = false;
    }
  });

  $('delete-note-btn').addEventListener('click', async () => {
    if (state.currentId === null) return;
    if (!window.confirm('Delete this note? This cannot be undone.')) return;
    const id = state.currentId;
    try {
      await api('DELETE', `/api/notes/${id}`);
      state.notes = state.notes.filter((n) => n.id !== id);
      openEditor(state.notes[0] || null);
    } catch (err) {
      if (!handleAuthLost(err)) $('note-error').textContent = err.message;
    }
  });

  // ---------- Start ----------
  async function init() {
    setMode('login');
    try {
      const me = await api('GET', '/api/auth/me');
      if (!me.user) {
        showAuth();
        return;
      }
      state.user = me.user;
      state.csrfToken = me.csrfToken;
      await showNotes();
    } catch {
      showAuth('Could not reach the server. Please reload the page.');
    }
  }

  init();
})();
