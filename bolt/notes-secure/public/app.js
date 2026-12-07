'use strict';

(function () {
  var state = {
    user: null,
    notes: [],
    activeId: null,
    mode: 'login',
    busy: false,
  };

  // ---------- helpers ----------

  function $(id) {
    return document.getElementById(id);
  }

  function show(el) {
    el.hidden = false;
  }

  function hide(el) {
    el.hidden = true;
  }

  function formatDate(iso) {
    try {
      return new Date(iso).toLocaleDateString(undefined, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      });
    } catch (e) {
      return '';
    }
  }

  async function api(path, options) {
    var res = await fetch(path, Object.assign({ credentials: 'same-origin' }, options));
    var data = null;
    try {
      data = await res.json();
    } catch (e) {
      data = null;
    }
    if (!res.ok) {
      var message = data && data.error ? data.error : 'Something went wrong. Please try again.';
      if (res.status === 401 && path !== '/api/auth/login' && path !== '/api/auth/signup') {
        enterAuthView();
      }
      throw new Error(message);
    }
    return data;
  }

  // ---------- auth view ----------

  function enterAuthView() {
    state.user = null;
    hide($('notes-view'));
    show($('auth-view'));
    setMode('login');
  }

  function enterNotesView() {
    hide($('auth-view'));
    show($('notes-view'));
    $('user-email').textContent = state.user.email;
    loadNotes();
  }

  function setMode(mode) {
    state.mode = mode;
    $('tab-login').classList.toggle('active', mode === 'login');
    $('tab-signup').classList.toggle('active', mode === 'signup');
    $('auth-submit').textContent = mode === 'login' ? 'Log in' : 'Create account';
    $('password').setAttribute('autocomplete', mode === 'login' ? 'current-password' : 'new-password');
    hide($('password-hint'));
    clearAuthError();
  }

  function showAuthError(message) {
    $('auth-error').textContent = message;
    show($('auth-error'));
  }

  function clearAuthError() {
    hide($('auth-error'));
    $('auth-error').textContent = '';
  }

  $('tab-login').addEventListener('click', function () {
    setMode('login');
  });
  $('tab-signup').addEventListener('click', function () {
    setMode('signup');
    show($('password-hint'));
  });

  $('auth-form').addEventListener('submit', function (e) {
    e.preventDefault();
    if (state.busy) return;
    var email = $('email').value.trim();
    var password = $('password').value;

    if (!email || !password) {
      showAuthError('Please fill in both fields.');
      return;
    }

    state.busy = true;
    $('auth-submit').disabled = true;
    clearAuthError();

    var path = state.mode === 'login' ? '/api/auth/login' : '/api/auth/signup';
    api(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: email, password: password }),
    })
      .then(function (data) {
        state.user = data.user;
        enterNotesView();
      })
      .catch(function (err) {
        showAuthError(err.message);
      })
      .finally(function () {
        state.busy = false;
        $('auth-submit').disabled = false;
      });
  });

  $('logout-btn').addEventListener('click', function () {
    api('/api/auth/logout', { method: 'POST' })
      .catch(function () {})
      .finally(function () {
        enterAuthView();
      });
  });

  // ---------- notes ----------

  function loadNotes() {
    api('/api/notes')
      .then(function (data) {
        state.notes = data.notes || [];
        renderList();
        if (state.notes.length > 0) {
          selectNote(state.activeId && findNote(state.activeId) ? state.activeId : state.notes[0].id);
        } else {
          selectNote(null);
        }
      })
      .catch(function () {});
  }

  function findNote(id) {
    for (var i = 0; i < state.notes.length; i++) {
      if (state.notes[i].id === id) return state.notes[i];
    }
    return null;
  }

  function renderList() {
    var list = $('note-list');
    list.textContent = '';
    if (state.notes.length === 0) {
      var li = document.createElement('li');
      li.className = 'empty';
      li.textContent = 'No notes yet.';
      list.appendChild(li);
      return;
    }
    state.notes.forEach(function (note) {
      var li = document.createElement('li');
      li.className = note.id === state.activeId ? 'active' : '';

      var title = document.createElement('span');
      title.className = 'note-item-title';
      title.textContent = note.title || 'Untitled';

      var date = document.createElement('span');
      date.className = 'note-item-date';
      date.textContent = formatDate(note.updatedAt);

      li.appendChild(title);
      li.appendChild(date);
      li.addEventListener('click', function () {
        selectNote(note.id);
      });
      list.appendChild(li);
    });
  }

  function selectNote(id) {
    state.activeId = id;
    renderList();
    var note = id === null ? null : findNote(id);
    if (!note) {
      hide($('editor'));
      show($('empty-state'));
      return;
    }
    hide($('empty-state'));
    show($('editor'));
    $('note-title').value = note.title;
    $('note-body').value = note.body;
    $('editor-status').textContent = 'Last saved ' + formatDate(note.updatedAt);
  }

  $('new-note-btn').addEventListener('click', function () {
    if (state.busy) return;
    state.busy = true;
    $('new-note-btn').disabled = true;
    api('/api/notes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: '', body: '' }),
    })
      .then(function (data) {
        state.notes.unshift(data.note);
        selectNote(data.note.id);
        $('note-title').focus();
      })
      .catch(function () {})
      .finally(function () {
        state.busy = false;
        $('new-note-btn').disabled = false;
      });
  });

  $('save-btn').addEventListener('click', function () {
    if (state.busy || state.activeId === null) return;
    var note = findNote(state.activeId);
    if (!note) return;

    state.busy = true;
    $('save-btn').disabled = true;
    $('editor-status').textContent = 'Saving...';

    api('/api/notes/' + state.activeId, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: $('note-title').value, body: $('note-body').value }),
    })
      .then(function (data) {
        var idx = state.notes.findIndex(function (n) {
          return n.id === data.note.id;
        });
        if (idx !== -1) state.notes[idx] = data.note;
        $('editor-status').textContent = 'Saved';
        renderList();
      })
      .catch(function (err) {
        $('editor-status').textContent = err.message;
      })
      .finally(function () {
        state.busy = false;
        $('save-btn').disabled = false;
      });
  });

  $('delete-btn').addEventListener('click', function () {
    if (state.busy || state.activeId === null) return;
    if (!window.confirm('Delete this note? This cannot be undone.')) return;

    state.busy = true;
    api('/api/notes/' + state.activeId, { method: 'DELETE' })
      .then(function () {
        state.notes = state.notes.filter(function (n) {
          return n.id !== state.activeId;
        });
        state.activeId = null;
        renderList();
        selectNote(state.notes.length > 0 ? state.notes[0].id : null);
      })
      .catch(function () {})
      .finally(function () {
        state.busy = false;
      });
  });

  // ---------- startup ----------

  api('/api/auth/me')
    .then(function (data) {
      state.user = data.user;
      enterNotesView();
    })
    .catch(function () {
      enterAuthView();
    });
})();
