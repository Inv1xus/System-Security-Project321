const authView = document.querySelector('#auth-view');
const appView = document.querySelector('#app-view');
const authError = document.querySelector('#auth-error');
const loginForm = document.querySelector('#login-form');
const signupForm = document.querySelector('#signup-form');
const tabLogin = document.querySelector('#tab-login');
const tabSignup = document.querySelector('#tab-signup');
const currentUser = document.querySelector('#current-user');
const logoutBtn = document.querySelector('#logout-btn');
const newNoteBtn = document.querySelector('#new-note-btn');
const noteList = document.querySelector('#note-list');
const noteForm = document.querySelector('#note-form');
const noteTitle = document.querySelector('#note-title');
const noteBody = document.querySelector('#note-body');
const deleteBtn = document.querySelector('#delete-btn');
const saveBtn = document.querySelector('#save-btn');
const saveStatus = document.querySelector('#save-status');
const editorEmpty = document.querySelector('#editor-empty');

let notes = [];
let currentId = null;
let snapshot = { title: '', body: '' };
let loadToken = 0;
let editorOpen = false;

tabLogin.addEventListener('click', () => showAuthTab('login'));
tabSignup.addEventListener('click', () => showAuthTab('signup'));
loginForm.addEventListener('submit', (event) => submitAuth(event, '/api/login', loginForm));
signupForm.addEventListener('submit', (event) => submitAuth(event, '/api/signup', signupForm));
logoutBtn.addEventListener('click', logout);
newNoteBtn.addEventListener('click', startDraft);
noteForm.addEventListener('submit', (event) => {
  event.preventDefault();
  saveNote();
});
deleteBtn.addEventListener('click', deleteNote);
document.addEventListener('keydown', (event) => {
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's' && editorOpen) {
    event.preventDefault();
    saveNote();
  }
});

boot();

async function boot() {
  try {
    const me = await api('/api/me');
    await showApp(me);
  } catch (err) {
    if (err.status !== 401) authError.textContent = err.message;
    showAuth();
  }
}

function showAuthTab(which) {
  const login = which === 'login';
  loginForm.hidden = !login;
  signupForm.hidden = login;
  tabLogin.classList.toggle('active', login);
  tabSignup.classList.toggle('active', !login);
  tabLogin.setAttribute('aria-selected', String(login));
  tabSignup.setAttribute('aria-selected', String(!login));
  authError.textContent = '';
}

async function submitAuth(event, path, form) {
  event.preventDefault();
  authError.textContent = '';
  const data = new FormData(form);
  const button = form.querySelector('button[type="submit"]');
  button.disabled = true;
  try {
    const user = await api(path, {
      method: 'POST',
      body: {
        username: data.get('username'),
        password: data.get('password'),
      },
    });
    form.reset();
    await showApp(user);
  } catch (err) {
    authError.textContent = err.message;
  } finally {
    button.disabled = false;
  }
}

function showAuth() {
  appView.hidden = true;
  authView.hidden = false;
}

async function showApp(user) {
  currentUser.textContent = user.username;
  authView.hidden = true;
  appView.hidden = false;
  closeEditor();
  await refreshNotes();
}

async function logout() {
  logoutBtn.disabled = true;
  try {
    await api('/api/logout', { method: 'POST' });
    notes = [];
    currentId = null;
    showAuth();
  } catch (err) {
    saveStatus.textContent = err.message;
  } finally {
    logoutBtn.disabled = false;
  }
}

async function refreshNotes() {
  notes = await api('/api/notes');
  renderList();
}

function renderList() {
  noteList.replaceChildren();
  if (notes.length === 0) {
    const item = document.createElement('li');
    item.className = 'empty-list';
    item.textContent = 'No notes yet';
    noteList.appendChild(item);
    return;
  }
  for (const note of notes) {
    const item = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `note-link${note.id === currentId ? ' active' : ''}`;
    const title = document.createElement('span');
    title.className = 'note-link-title';
    title.textContent = note.title;
    const time = document.createElement('span');
    time.className = 'note-link-time';
    time.textContent = formatTime(note.updated_at);
    button.append(title, time);
    button.addEventListener('click', () => openNote(note.id));
    item.appendChild(button);
    noteList.appendChild(item);
  }
}

function startDraft() {
  if (!confirmDiscard()) return;
  loadToken += 1;
  currentId = null;
  editorOpen = true;
  editorEmpty.hidden = true;
  noteForm.hidden = false;
  deleteBtn.hidden = true;
  noteTitle.value = '';
  noteBody.value = '';
  snapshot = { title: '', body: '' };
  saveStatus.textContent = '';
  renderList();
  noteTitle.focus();
}

async function openNote(id) {
  if (id === currentId && editorOpen) return;
  if (!confirmDiscard()) return;
  const token = ++loadToken;
  saveStatus.textContent = '';
  try {
    const note = await api(`/api/notes/${id}`);
    if (token !== loadToken) return;
    currentId = note.id;
    editorOpen = true;
    editorEmpty.hidden = true;
    noteForm.hidden = false;
    deleteBtn.hidden = false;
    noteTitle.value = note.title;
    noteBody.value = note.body;
    snapshot = { title: note.title, body: note.body };
    renderList();
  } catch (err) {
    if (token !== loadToken) return;
    saveStatus.textContent = err.message;
    await refreshNotes();
  }
}

async function saveNote() {
  if (!editorOpen) return;
  const title = noteTitle.value.trim();
  const body = noteBody.value;
  if (!title) {
    saveStatus.textContent = 'A title is required.';
    noteTitle.focus();
    return;
  }
  saveBtn.disabled = true;
  saveStatus.textContent = 'Saving…';
  try {
    const payload = { title, body };
    const saved = currentId
      ? await api(`/api/notes/${currentId}`, { method: 'PUT', body: payload })
      : await api('/api/notes', { method: 'POST', body: payload });
    currentId = saved.id;
    noteTitle.value = saved.title;
    noteBody.value = saved.body;
    snapshot = { title: saved.title, body: saved.body };
    deleteBtn.hidden = false;
    saveStatus.textContent = 'Saved';
    await refreshNotes();
  } catch (err) {
    saveStatus.textContent = err.message;
  } finally {
    saveBtn.disabled = false;
  }
}

async function deleteNote() {
  if (!currentId) return;
  if (!window.confirm('Delete this note?')) return;
  deleteBtn.disabled = true;
  try {
    await api(`/api/notes/${currentId}`, { method: 'DELETE' });
    currentId = null;
    closeEditor();
    await refreshNotes();
  } catch (err) {
    saveStatus.textContent = err.message;
  } finally {
    deleteBtn.disabled = false;
  }
}

function closeEditor() {
  editorOpen = false;
  currentId = null;
  snapshot = { title: '', body: '' };
  noteForm.hidden = true;
  editorEmpty.hidden = false;
  saveStatus.textContent = '';
  noteTitle.value = '';
  noteBody.value = '';
}

function confirmDiscard() {
  if (!editorOpen) return true;
  const dirty = noteTitle.value !== snapshot.title || noteBody.value !== snapshot.body;
  if (!dirty) return true;
  return window.confirm('Discard unsaved changes?');
}

function formatTime(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

async function api(path, { method = 'GET', body } = {}) {
  const response = await fetch(path, {
    method,
    credentials: 'same-origin',
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : {},
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (response.status === 204) return null;
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.error || 'Request failed.');
    error.status = response.status;
    throw error;
  }
  return data;
}
