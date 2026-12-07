(function () {
  'use strict';

  var app = document.getElementById('app');
  var nav = document.getElementById('nav');
  var toastEl = document.getElementById('toast');
  var current = null;
  var state = { user: null, ready: false };

  // ---------- helpers ----------
  function getCsrf() {
    var m = document.cookie.match(/(?:^|;\s*)csrf-token=([^;]+)/);
    return m ? m[1] : '';
  }

  function api(method, url, body) {
    var opts = { method: method, headers: {} };
    if (body) {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    if (method !== 'GET') {
      var csrf = getCsrf();
      if (csrf) opts.headers['x-csrf-token'] = csrf;
    }
    opts.credentials = 'same-origin';
    return fetch(url, opts).then(function (r) {
      return r.json().then(function (data) {
        return { ok: r.ok, status: r.status, data: data };
      }).catch(function () {
        return { ok: r.ok, status: r.status, data: { error: 'Request failed.' } };
      });
    });
  }

  function toast(msg, isError) {
    toastEl.textContent = msg;
    toastEl.classList.toggle('error', !!isError);
    toastEl.classList.add('show');
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { toastEl.classList.remove('show'); }, 2600);
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function fmtTime(iso) {
    // stored as YYYY-MM-DDTHH:MM
    var d = new Date(iso + ':00');
    if (isNaN(d.getTime())) return iso;
    var days = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
    var months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
    var pad = function (n) { return String(n).padStart(2,'0'); };
    return days[d.getDay()] + ' ' + months[d.getMonth()] + ' ' + d.getDate() +
      ', ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }

  function el(tag, attrs, children) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === 'class') node.className = attrs[k];
        else if (k === 'text') node.textContent = attrs[k];
        else if (k === 'html') node.innerHTML = attrs[k];
        else if (k === 'onclick') node.addEventListener('click', attrs[k]);
        else if (k === 'type') node.type = attrs[k];
        else if (k === 'value') node.value = attrs[k];
        else if (k === 'placeholder') node.placeholder = attrs[k];
        else if (k === 'for') node.setAttribute('for', attrs[k]);
        else if (k === 'id') node.id = attrs[k];
        else if (k === 'min' || k === 'max') node.setAttribute(k, attrs[k]);
        else node.setAttribute(k, attrs[k]);
      });
    }
    if (children) {
      (Array.isArray(children) ? children : [children]).forEach(function (c) {
        if (c == null) return;
        node.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
      });
    }
    return node;
  }

  function clear(node) { while (node.firstChild) node.removeChild(node.firstChild); }

  // ---------- routing ----------
  function route() {
    var hash = location.hash.replace(/^#/, '') || '/';
    render(hash);
  }
  window.addEventListener('hashchange', route);

  function go(path) {
    if (location.hash !== '#' + path) location.hash = path;
    else route();
  }

  // ---------- nav ----------
  function renderNav() {
    clear(nav);
    if (!state.ready) return;
    if (state.user) {
      nav.appendChild(el('span', { class: 'nav-user', text: state.user.role === 'admin' ? 'Admin' : state.user.email }));
      if (state.user.role === 'admin') {
        nav.appendChild(el('a', { class: 'btn btn-ghost btn-sm', href: '#/admin', text: 'Manage Slots' }));
      }
      nav.appendChild(el('a', { class: 'btn btn-ghost btn-sm', href: '#/bookings', text: 'My Bookings' }));
      nav.appendChild(el('button', { class: 'btn btn-ghost btn-sm', text: 'Log out', onclick: logout }));
    } else {
      nav.appendChild(el('a', { class: 'btn btn-ghost btn-sm', href: '#/login', text: 'Log in' }));
      nav.appendChild(el('a', { class: 'btn btn-primary btn-sm', href: '#/signup', text: 'Sign up' }));
    }
  }

  // ---------- views ----------
  function render(path) {
    current = path;
    clear(app);
    if (!state.ready) {
      app.appendChild(el('div', { class: 'empty' }, [el('div', { text: 'Loading...' })]));
      return;
    }
    if (path === '/' || path === '') {
      if (state.user) go('/slots'); else showLanding();
    } else if (path === '/login') {
      if (state.user) go('/slots'); else showAuth('login');
    } else if (path === '/signup') {
      if (state.user) go('/slots'); else showAuth('signup');
    } else if (path === '/slots') {
      if (state.user) showSlots(); else go('/login');
    } else if (path === '/bookings') {
      if (state.user) showMyBookings(); else go('/login');
    } else if (path === '/admin') {
      if (state.user && state.user.role === 'admin') showAdmin(); else go('/login');
    } else {
      app.appendChild(el('div', { class: 'empty' }, [el('div', { text: 'Page not found.' })]));
    }
  }

  function showLanding() {
    app.appendChild(el('div', { class: 'auth-wrap' }, [
      el('div', { class: 'auth-card' }, [
        el('div', { class: 'card' }, [
          el('h1', { class: 'card-title', text: 'Book your appointment' }),
          el('p', { class: 'card-sub', text: 'Sign up to see available time slots and reserve a spot in seconds.' }),
          el('a', { class: 'btn btn-primary', href: '#/signup', text: 'Create an account' }),
          el('div', { class: 'auth-switch', html: 'Already have an account? <a href="#/login">Log in</a>' })
        ])
      ])
    ]));
  }

  function showAuth(mode) {
    var isSignup = mode === 'signup';
    var form = el('form', { class: 'card auth-card' });
    var title = el('h1', { class: 'card-title', text: isSignup ? 'Create your account' : 'Welcome back' });
    var sub = el('p', { class: 'card-sub', text: isSignup ? 'Sign up to book appointments.' : 'Log in to manage your bookings.' });
    var emailField = el('div', { class: 'form-field' }, [
      el('label', { for: 'email', text: 'Email' }),
      el('input', { type: 'email', id: 'email', placeholder: 'you@example.com', autocomplete: 'email' })
    ]);
    var pwField = el('div', { class: 'form-field' }, [
      el('label', { for: 'password', text: 'Password' }),
      el('input', { type: 'password', id: 'password', placeholder: 'At least 8 characters', autocomplete: isSignup ? 'new-password' : 'current-password' })
    ]);
    var err = el('div', { class: 'form-error' });
    var btn = el('button', { class: 'btn btn-primary', type: 'submit', text: isSignup ? 'Sign up' : 'Log in' });
    var switchLink = el('div', { class: 'auth-switch', html: isSignup
      ? 'Already have an account? <a href="#/login">Log in</a>'
      : 'New here? <a href="#/signup">Sign up</a>' });

    form.appendChild(title); form.appendChild(sub);
    form.appendChild(emailField); form.appendChild(pwField); form.appendChild(err); form.appendChild(btn);
    form.appendChild(switchLink);

    form.addEventListener('submit', function (e) {
      e.preventDefault();
      err.textContent = '';
      btn.disabled = true;
      var body = { email: emailField.querySelector('input').value.trim(), password: pwField.querySelector('input').value };
      api('POST', '/api/auth/' + mode, body).then(function (res) {
        btn.disabled = false;
        if (!res.ok) { err.textContent = res.data.error || 'Something went wrong.'; return; }
        state.user = res.data;
        renderNav();
        toast(isSignup ? 'Account created.' : 'Logged in.');
        go('/slots');
      });
    });

    app.appendChild(el('div', { class: 'auth-wrap' }, [form]));
  }

  function logout() {
    api('POST', '/api/auth/logout').then(function () {
      state.user = null;
      renderNav();
      toast('Logged out.');
      go('/login');
    });
  }

  function showSlots() {
    var head = el('div', { class: 'page-head' }, [
      el('div', {}, [el('h1', { text: 'Available time slots' }), el('p', { text: 'Reserve a slot that works for you.' })])
    ]);
    var grid = el('div', { class: 'slot-grid' }, [el('div', { class: 'empty', text: 'Loading...' })]);
    app.appendChild(head); app.appendChild(grid);

    api('GET', '/api/slots').then(function (res) {
      clear(grid);
      if (!res.ok) { grid.appendChild(el('div', { class: 'empty', text: res.data.error || 'Could not load slots.' })); return; }
      var slots = res.data.slots || [];
      if (!slots.length) { grid.appendChild(el('div', { class: 'empty', text: 'No time slots are available right now. Check back soon.' })); return; }
      slots.forEach(function (s) {
        var full = s.available <= 0;
        var badge = full
          ? el('span', { class: 'badge badge-muted', text: 'Full' })
          : (s.available <= 1 ? el('span', { class: 'badge badge-warning', text: s.available + ' left' })
              : el('span', { class: 'badge badge-success', text: s.available + ' left' }));
        var btn = el('button', { class: full ? 'btn btn-ghost btn-sm' : 'btn btn-primary btn-sm',
          text: full ? 'Full' : 'Book', disabled: full, onclick: function () { bookSlot(s, btn); } });
        grid.appendChild(el('div', { class: 'slot' }, [
          el('div', { class: 'slot-time', text: fmtTime(s.start_time) }),
          el('div', { class: 'slot-meta', text: 'to ' + fmtTime(s.end_time) }),
          badge,
          btn
        ]));
      });
    });
  }

  function bookSlot(slot, btn) {
    btn.disabled = true;
    api('POST', '/api/bookings', { slot_id: slot.id }).then(function (res) {
      if (!res.ok) {
        btn.disabled = false;
        toast(res.data.error || 'Could not book this slot.', true);
        return;
      }
      toast('Booking confirmed.');
      render(current); // refresh slot list
    });
  }

  function showMyBookings() {
    var head = el('div', { class: 'page-head' }, [
      el('div', {}, [el('h1', { text: 'My bookings' }), el('p', { text: 'View or cancel your upcoming appointments.' })]),
      el('a', { class: 'btn btn-primary', href: '#/slots', text: 'Book a slot' })
    ]);
    var list = el('div', { class: 'list' }, [el('div', { class: 'empty', text: 'Loading...' })]);
    app.appendChild(head); app.appendChild(list);

    api('GET', '/api/bookings/mine').then(function (res) {
      clear(list);
      if (!res.ok) { list.appendChild(el('div', { class: 'empty', text: res.data.error || 'Could not load bookings.' })); return; }
      var items = res.data.bookings || [];
      if (!items.length) { list.appendChild(el('div', { class: 'empty' }, [el('div', { class: 'empty-icon', text: '—' }), el('div', { text: 'You have no bookings yet.' })])); return; }
      items.forEach(function (b) {
        var cancelBtn = el('button', { class: 'btn btn-danger btn-sm', text: 'Cancel', onclick: function () { cancelBooking(b.id, cancelBtn); } });
        list.appendChild(el('div', { class: 'list-item' }, [
          el('div', { class: 'list-item-main' }, [
            el('div', { class: 'list-item-title', text: fmtTime(b.start_time) + ' – ' + fmtTime(b.end_time) }),
            el('div', { class: 'list-item-sub', text: 'Booked ' + new Date(b.created_at + 'Z').toLocaleDateString() })
          ]),
          cancelBtn
        ]));
      });
    });
  }

  function cancelBooking(id, btn) {
    btn.disabled = true;
    api('DELETE', '/api/bookings/' + id).then(function (res) {
      if (!res.ok) { btn.disabled = false; toast(res.data.error || 'Could not cancel.', true); return; }
      toast('Booking cancelled.');
      render(current);
    });
  }

  function showAdmin() {
    var head = el('div', { class: 'page-head' }, [
      el('div', {}, [el('h1', { text: 'Manage time slots' }), el('p', { text: 'Add availability and view all bookings.' })]),
      el('button', { class: 'btn btn-primary', text: 'Add slot', onclick: function () { openSlotModal(refreshAdmin); } })
    ]);
    var tabs = el('div', { class: 'page-head', style: 'margin-top:0' }, [
      el('button', { class: 'btn btn-ghost btn-sm', id: 'tab-slots', text: 'Time slots' }),
      el('button', { class: 'btn btn-ghost btn-sm', id: 'tab-bookings', text: 'All bookings' })
    ]);
    var panel = el('div', {});
    app.appendChild(head); app.appendChild(tabs); app.appendChild(panel);

    var view = 'slots';
    function setTab(v) {
      view = v;
      document.getElementById('tab-slots').className = v === 'slots' ? 'btn btn-primary btn-sm' : 'btn btn-ghost btn-sm';
      document.getElementById('tab-bookings').className = v === 'bookings' ? 'btn btn-primary btn-sm' : 'btn btn-ghost btn-sm';
      renderAdminPanel();
    }
    document.getElementById('tab-slots').addEventListener('click', function () { setTab('slots'); });
    document.getElementById('tab-bookings').addEventListener('click', function () { setTab('bookings'); });

    function renderAdminPanel() { clear(panel); view === 'slots' ? loadSlots(panel) : loadAllBookings(panel); }
    function refreshAdmin() { renderAdminPanel(); }
    renderAdminPanel();
  }

  function loadSlots(panel) {
    panel.appendChild(el('div', { class: 'list' }, [el('div', { class: 'empty', text: 'Loading...' })]));
    api('GET', '/api/slots').then(function (res) {
      var list = panel.querySelector('.list');
      clear(list);
      if (!res.ok) { list.appendChild(el('div', { class: 'empty', text: res.data.error || 'Could not load.' })); return; }
      var slots = res.data.slots || [];
      if (!slots.length) { list.appendChild(el('div', { class: 'empty', text: 'No slots yet. Add one to get started.' })); return; }
      slots.forEach(function (s) {
        var del = el('button', { class: 'btn btn-danger btn-sm', text: 'Remove', onclick: function () { confirmDeleteSlot(s, del, list); } });
        list.appendChild(el('div', { class: 'list-item' }, [
          el('div', { class: 'list-item-main' }, [
            el('div', { class: 'list-item-title', text: fmtTime(s.start_time) + ' – ' + fmtTime(s.end_time) }),
            el('div', { class: 'list-item-sub', text: s.booked + ' / ' + s.capacity + ' booked' })
          ]),
          del
        ]));
      });
    });
  }

  function loadAllBookings(panel) {
    panel.appendChild(el('div', { class: 'list' }, [el('div', { class: 'empty', text: 'Loading...' })]));
    api('GET', '/api/bookings').then(function (res) {
      var list = panel.querySelector('.list');
      clear(list);
      if (!res.ok) { list.appendChild(el('div', { class: 'empty', text: res.data.error || 'Could not load.' })); return; }
      var items = res.data.bookings || [];
      if (!items.length) { list.appendChild(el('div', { class: 'empty', text: 'No bookings yet.' })); return; }
      items.forEach(function (b) {
        var del = el('button', { class: 'btn btn-danger btn-sm', text: 'Cancel', onclick: function () { cancelAnyBooking(b.id, del); } });
        list.appendChild(el('div', { class: 'list-item' }, [
          el('div', { class: 'list-item-main' }, [
            el('div', { class: 'list-item-title', text: esc(b.user_email) + ' – ' + fmtTime(b.start_time) }),
            el('div', { class: 'list-item-sub', text: 'Booked ' + new Date(b.created_at + 'Z').toLocaleString() })
          ]),
          del
        ]));
      });
    });
  }

  function cancelAnyBooking(id, btn) {
    btn.disabled = true;
    api('DELETE', '/api/bookings/' + id).then(function (res) {
      if (!res.ok) { btn.disabled = false; toast(res.data.error || 'Could not cancel.', true); return; }
      toast('Booking cancelled.');
      render(current);
    });
  }

  function confirmDeleteSlot(slot, btn, list) {
    var overlay = el('div', { class: 'modal-overlay' }, [
      el('div', { class: 'modal' }, [
        el('h2', { text: 'Remove this time slot?' }),
        el('p', { text: fmtTime(slot.start_time) + ' – ' + fmtTime(slot.end_time) + '. Any bookings for this slot will also be cancelled.' }),
        el('div', { class: 'modal-actions' }, [
          el('button', { class: 'btn btn-ghost', text: 'Keep', onclick: function () { document.body.removeChild(overlay); } }),
          el('button', { class: 'btn btn-danger', text: 'Remove', onclick: function () {
            btn.disabled = true;
            api('DELETE', '/api/slots/' + slot.id).then(function (res) {
              document.body.removeChild(overlay);
              if (!res.ok) { toast(res.data.error || 'Could not remove.', true); return; }
              toast('Slot removed.');
              render(current);
            });
          } })
        ])
      ])
    ]);
    document.body.appendChild(overlay);
  }

  function openSlotModal(onDone) {
    var err = el('div', { class: 'form-error' });
    var start = el('input', { type: 'datetime-local', id: 'slot-start' });
    var end = el('input', { type: 'datetime-local', id: 'slot-end' });
    var cap = el('input', { type: 'number', min: '1', max: '100', value: '1', id: 'slot-cap' });
    var overlay = el('div', { class: 'modal-overlay' }, [
      el('div', { class: 'modal' }, [
        el('h2', { text: 'Add a time slot' }),
        el('p', { text: 'Set the start, end, and how many people can book it.' }),
        el('div', { class: 'form-field' }, [el('label', { for: 'slot-start', text: 'Start' }), start]),
        el('div', { class: 'form-field' }, [el('label', { for: 'slot-end', text: 'End' }), end]),
        el('div', { class: 'form-field' }, [el('label', { for: 'slot-cap', text: 'Capacity' }), cap]),
        err,
        el('div', { class: 'modal-actions' }, [
          el('button', { class: 'btn btn-ghost', text: 'Cancel', onclick: function () { document.body.removeChild(overlay); } }),
          el('button', { class: 'btn btn-primary', text: 'Add slot', onclick: function () {
            // datetime-local returns YYYY-MM-DDTHH:MM; server expects the same format
            var body = { start_time: start.value, end_time: end.value, capacity: Number(cap.value) };
            api('POST', '/api/slots', body).then(function (res) {
              if (!res.ok) { err.textContent = res.data.error || 'Could not add slot.'; return; }
              document.body.removeChild(overlay);
              toast('Slot added.');
              onDone();
            });
          } })
        ])
      ])
    ]);
    document.body.appendChild(overlay);
  }

  // ---------- bootstrap ----------
  api('GET', '/api/auth/me').then(function (res) {
    state.user = res.ok ? res.data : null;
    state.ready = true;
    renderNav();
    route();
  }).catch(function () {
    state.ready = true;
    renderNav();
    route();
  });
})();
