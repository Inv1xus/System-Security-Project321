const authPanel = document.querySelector("#auth-panel");
const notesPanel = document.querySelector("#notes-panel");
const sessionBar = document.querySelector("#session-bar");
const currentUser = document.querySelector("#current-user");
const authForm = document.querySelector("#auth-form");
const authSubmit = document.querySelector("#auth-submit");
const authHint = document.querySelector("#auth-hint");
const authError = document.querySelector("#auth-error");
const usernameInput = document.querySelector("#username");
const passwordInput = document.querySelector("#password");
const showLogin = document.querySelector("#show-login");
const showSignup = document.querySelector("#show-signup");
const logoutButton = document.querySelector("#logout-button");
const noteList = document.querySelector("#note-list");
const noteForm = document.querySelector("#note-form");
const noteTitle = document.querySelector("#note-title");
const noteBody = document.querySelector("#note-body");
const noteError = document.querySelector("#note-error");
const emptyEditor = document.querySelector("#empty-editor");
const newNoteButton = document.querySelector("#new-note");
const deleteButton = document.querySelector("#delete-note");

let csrfToken = "";
let mode = "login";
let notes = [];
let selectedId = null;
let creating = false;

function setAuthMode(nextMode) {
  mode = nextMode;
  const isLogin = mode === "login";
  showLogin.classList.toggle("active", isLogin);
  showSignup.classList.toggle("active", !isLogin);
  showLogin.setAttribute("aria-selected", String(isLogin));
  showSignup.setAttribute("aria-selected", String(!isLogin));
  authSubmit.textContent = isLogin ? "Log in" : "Create account";
  authHint.textContent = isLogin
    ? "Use your username and password to open your notes."
    : "Pick a username and a password of at least 10 characters.";
  passwordInput.autocomplete = isLogin ? "current-password" : "new-password";
  authError.textContent = "";
}

function showSignedOut() {
  authPanel.hidden = false;
  notesPanel.hidden = true;
  sessionBar.hidden = true;
  notes = [];
  selectedId = null;
  creating = false;
}

function showSignedIn(user) {
  authPanel.hidden = true;
  notesPanel.hidden = false;
  sessionBar.hidden = false;
  currentUser.textContent = user.username;
  authError.textContent = "";
  passwordInput.value = "";
}

async function api(path, options = {}) {
  const headers = new Headers(options.headers || {});
  if (options.body != null && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  if (options.method && options.method !== "GET" && csrfToken) {
    headers.set("X-CSRF-Token", csrfToken);
  }
  const response = await fetch(path, {
    ...options,
    headers,
    credentials: "same-origin",
  });
  if (response.status === 204) {
    return { ok: true, status: 204, data: null };
  }
  const data = await response.json().catch(() => ({}));
  if (data && data.csrfToken) {
    csrfToken = data.csrfToken;
  }
  return { ok: response.ok, status: response.status, data };
}

function showEditor(visible) {
  noteForm.hidden = !visible;
  emptyEditor.hidden = visible;
  deleteButton.hidden = !visible || creating || selectedId == null;
}

function renderNotes() {
  noteList.replaceChildren();
  for (const note of notes) {
    const item = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = note.title;
    if (note.id === selectedId && !creating) {
      button.classList.add("active");
    }
    button.addEventListener("click", () => selectNote(note.id));
    item.append(button);
    noteList.append(item);
  }
}

function selectNote(id) {
  const note = notes.find((item) => item.id === id);
  if (!note) {
    return;
  }
  creating = false;
  selectedId = note.id;
  noteTitle.value = note.title;
  noteBody.value = note.body;
  noteError.textContent = "";
  showEditor(true);
  renderNotes();
}

function startNewNote() {
  creating = true;
  selectedId = null;
  noteTitle.value = "";
  noteBody.value = "";
  noteError.textContent = "";
  showEditor(true);
  renderNotes();
  noteTitle.focus();
}

async function loadNotes() {
  const result = await api("/api/notes");
  if (result.status === 401) {
    showSignedOut();
    return;
  }
  if (!result.ok) {
    noteError.textContent = (result.data && result.data.error) || "Could not load notes.";
    return;
  }
  notes = result.data.notes || [];
  renderNotes();
  if (selectedId != null && notes.some((note) => note.id === selectedId)) {
    selectNote(selectedId);
  } else if (!creating) {
    showEditor(false);
  }
}

async function refreshSession() {
  const result = await api("/api/auth/session");
  if (!result.ok) {
    authError.textContent = "Could not reach the server.";
    return;
  }
  if (result.data.user) {
    showSignedIn(result.data.user);
    await loadNotes();
    showEditor(false);
  } else {
    showSignedOut();
  }
}

showLogin.addEventListener("click", () => setAuthMode("login"));
showSignup.addEventListener("click", () => setAuthMode("signup"));

authForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  authError.textContent = "";
  authSubmit.disabled = true;
  const path = mode === "login" ? "/api/auth/login" : "/api/auth/signup";
  try {
    const result = await api(path, {
      method: "POST",
      body: JSON.stringify({
        username: usernameInput.value,
        password: passwordInput.value,
      }),
    });
    if (!result.ok) {
      authError.textContent = (result.data && result.data.error) || "Request failed.";
      return;
    }
    showSignedIn(result.data.user);
    await loadNotes();
    showEditor(false);
  } catch (error) {
    authError.textContent = "Could not reach the server.";
  } finally {
    authSubmit.disabled = false;
  }
});

logoutButton.addEventListener("click", async () => {
  const result = await api("/api/auth/logout", { method: "POST" });
  if (result.ok) {
    csrfToken = "";
  }
  await refreshSession();
});

newNoteButton.addEventListener("click", startNewNote);

noteForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  noteError.textContent = "";
  if (!creating && selectedId == null) {
    noteError.textContent = "Select a note or create a new one.";
    return;
  }
  const payload = JSON.stringify({
    title: noteTitle.value,
    body: noteBody.value,
  });
  const result = creating
    ? await api("/api/notes", { method: "POST", body: payload })
    : await api(`/api/notes/${selectedId}`, { method: "PUT", body: payload });
  if (result.status === 401) {
    showSignedOut();
    return;
  }
  if (!result.ok) {
    noteError.textContent = (result.data && result.data.error) || "Could not save the note.";
    return;
  }
  creating = false;
  selectedId = result.data.note.id;
  await loadNotes();
});

deleteButton.addEventListener("click", async () => {
  if (selectedId == null) {
    return;
  }
  const result = await api(`/api/notes/${selectedId}`, { method: "DELETE" });
  if (result.status === 401) {
    showSignedOut();
    return;
  }
  if (!result.ok) {
    noteError.textContent = (result.data && result.data.error) || "Could not delete the note.";
    return;
  }
  selectedId = null;
  creating = false;
  noteTitle.value = "";
  noteBody.value = "";
  await loadNotes();
  showEditor(false);
});

setAuthMode("login");
showEditor(false);
refreshSession();
