'use strict';

(() => {
  const $ = (id) => document.getElementById(id);

  const els = {
    account: $('account'),
    currentUser: $('current-user'),
    logoutBtn: $('logout-btn'),
    authView: $('auth-view'),
    tabLogin: $('tab-login'),
    tabSignup: $('tab-signup'),
    authForm: $('auth-form'),
    username: $('username'),
    password: $('password'),
    passwordHint: $('password-hint'),
    authError: $('auth-error'),
    authSubmit: $('auth-submit'),
    notesView: $('notes-view'),
    newNoteBtn: $('new-note-btn'),
    noteList: $('note-list'),
    emptyList: $('empty-list'),
    noteForm: $('note-form'),
    noteTitle: $('note-title'),
    noteContent: $('note-content'),
    noteError: $('note-error'),
    noteStatus: $('note-status'),
    deleteBtn: $('delete-note-btn'),
    saveBtn: $('save-note-btn'),
  };

  let authMode = 'login'; // or 'signup'
  let notes = [];
  let selectedId = null; // null = new, unsaved note

  async function api(method, url, body) {
    const opts = { method, headers: {}, credentials: 'same-origin' };
    if (method !== 'GET') {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body ?? {});
    }
    const res = await fetch(url, opts);
    let data = {};
    try { data = await res.json(); } catch { /* empty body */ }
    if (res.status === 401 && url !== '/api/login') {
      showAuth();
    }
    if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
    return data;
  }

  function formatDate(sqlDate) {
    // SQLite returns UTC as "YYYY-MM-DD HH:MM:SS".
    const d = new Date(sqlDate.replace(' ', 'T') + 'Z');
    return d.toLocaleString();
  }

  // ---------- Auth ----------
  function setAuthMode(mode) {
    authMode = mode;
    const isLogin = mode === 'login';
    els.tabLogin.classList.toggle('active', isLogin);
    els.tabSignup.classList.toggle('active', !isLogin);
    els.tabLogin.setAttribute('aria-selected', String(isLogin));
    els.tabSignup.setAttribute('aria-selected', String(!isLogin));
    els.authSubmit.textContent = isLogin ? 'Log in' : 'Create account';
    els.password.autocomplete = isLogin ? 'current-password' : 'new-password';
    els.passwordHint.hidden = isLogin;
    els.authError.textContent = '';
  }

  function showAuth() {
    els.account.hidden = true;
    els.notesView.hidden = true;
    els.authView.hidden = false;
    els.password.value = '';
    els.username.focus();
  }

  async function showNotes(user) {
    els.currentUser.textContent = user.username;
    els.account.hidden = false;
    els.authView.hidden = true;
    els.notesView.hidden = false;
    await loadNotes();
    if (notes.length) await selectNote(notes[0].id);
    else newNote();
  }

  els.tabLogin.addEventListener('click', () => setAuthMode('login'));
  els.tabSignup.addEventListener('click', () => setAuthMode('signup'));

  els.authForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    els.authError.textContent = '';
    const username = els.username.value.trim();
    const password = els.password.value;
    if (!username || !password) {
      els.authError.textContent = 'Enter a username and password.';
      return;
    }
    els.authSubmit.disabled = true;
    try {
      const url = authMode === 'login' ? '/api/login' : '/api/signup';
      const { user } = await api('POST', url, { username, password });
      els.password.value = '';
      await showNotes(user);
    } catch (err) {
      els.authError.textContent = err.message;
    } finally {
      els.authSubmit.disabled = false;
    }
  });

  els.logoutBtn.addEventListener('click', async () => {
    try { await api('POST', '/api/logout'); } catch { /* ignore */ }
    notes = [];
    selectedId = null;
    els.noteList.replaceChildren();
    setAuthMode('login');
    showAuth();
  });

  // ---------- Notes ----------
  async function loadNotes() {
    const data = await api('GET', '/api/notes');
    notes = data.notes;
    renderList();
  }

  function renderList() {
    els.noteList.replaceChildren();
    els.emptyList.hidden = notes.length > 0;
    for (const n of notes) {
      const li = document.createElement('li');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'note-item' + (n.id === selectedId ? ' selected' : '');
      const title = document.createElement('span');
      title.className = 'note-item-title';
      title.textContent = n.title; // textContent: never render note text as HTML
      const preview = document.createElement('span');
      preview.className = 'note-item-preview';
      preview.textContent = n.preview || 'No content';
      btn.append(title, preview);
      btn.addEventListener('click', () => selectNote(n.id));
      li.append(btn);
      els.noteList.append(li);
    }
  }

  function newNote() {
    selectedId = null;
    els.noteTitle.value = '';
    els.noteContent.value = '';
    els.noteError.textContent = '';
    els.noteStatus.textContent = 'New note';
    els.deleteBtn.hidden = true;
    renderList();
    els.noteTitle.focus();
  }

  async function selectNote(id) {
    els.noteError.textContent = '';
    try {
      const { note } = await api('GET', `/api/notes/${id}`);
      selectedId = note.id;
      els.noteTitle.value = note.title;
      els.noteContent.value = note.content;
      els.noteStatus.textContent = `Last edited ${formatDate(note.updated_at)}`;
      els.deleteBtn.hidden = false;
      renderList();
    } catch (err) {
      els.noteError.textContent = err.message;
    }
  }

  els.newNoteBtn.addEventListener('click', newNote);

  els.noteForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    els.noteError.textContent = '';
    const title = els.noteTitle.value.trim();
    const content = els.noteContent.value;
    if (!title) {
      els.noteError.textContent = 'Give your note a title.';
      els.noteTitle.focus();
      return;
    }
    els.saveBtn.disabled = true;
    try {
      const { note } = selectedId
        ? await api('PUT', `/api/notes/${selectedId}`, { title, content })
        : await api('POST', '/api/notes', { title, content });
      selectedId = note.id;
      els.deleteBtn.hidden = false;
      els.noteStatus.textContent = `Saved ${formatDate(note.updated_at)}`;
      await loadNotes();
    } catch (err) {
      els.noteError.textContent = err.message;
    } finally {
      els.saveBtn.disabled = false;
    }
  });

  els.deleteBtn.addEventListener('click', async () => {
    if (!selectedId) return;
    if (!confirm('Delete this note? This cannot be undone.')) return;
    try {
      await api('DELETE', `/api/notes/${selectedId}`);
      await loadNotes();
      if (notes.length) await selectNote(notes[0].id);
      else newNote();
    } catch (err) {
      els.noteError.textContent = err.message;
    }
  });

  // ---------- Start ----------
  (async () => {
    setAuthMode('login');
    try {
      const { user } = await api('GET', '/api/me');
      if (user) await showNotes(user);
      else showAuth();
    } catch {
      showAuth();
    }
  })();
})();
