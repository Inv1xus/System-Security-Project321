const $ = (id) => document.getElementById(id);
let me = null;

async function api(url, method = 'GET', body) {
  const res = await fetch(url, {
    method, headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Request failed');
  return data;
}

function flash(text, ok = false) {
  const m = $('msg');
  m.textContent = text; m.className = ok ? 'ok' : '';
  clearTimeout(flash.t); flash.t = setTimeout(() => m.classList.add('hidden'), 3500);
}

const fmt = (iso) => new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
const range = (s) => `${fmt(s.start_time)} – ${new Date(s.end_time).toLocaleTimeString([], { timeStyle: 'short' })}`;

function renderList(el, items, render) {
  el.innerHTML = '';
  if (!items.length) { el.innerHTML = '<li class="empty">Nothing here yet.</li>'; return; }
  items.forEach((it) => {
    const li = document.createElement('li');
    const [text, btnLabel, onClick, cls] = render(it);
    const span = document.createElement('span'); span.textContent = text; li.appendChild(span);
    if (btnLabel) {
      const b = document.createElement('button'); b.textContent = btnLabel;
      if (cls) b.className = cls;
      b.onclick = async () => { try { await onClick(); await refresh(); } catch (e) { flash(e.message); } };
      li.appendChild(b);
    }
    el.appendChild(li);
  });
}

async function refresh() {
  me = await api('/api/me');
  $('auth').classList.toggle('hidden', !!me);
  $('userbar').classList.toggle('hidden', !me);
  $('userView').classList.toggle('hidden', !me);
  $('adminView').classList.toggle('hidden', !(me && me.isAdmin));
  if (!me) return;
  $('who').textContent = me.email + (me.isAdmin ? ' (admin)' : '');

  const [available, mine] = await Promise.all([api('/api/slots/available'), api('/api/bookings/mine')]);
  renderList($('available'), available, (s) => [range(s), 'Book', async () => {
    await api('/api/bookings', 'POST', { slotId: s.id }); flash('Booked!', true);
  }]);
  renderList($('mine'), mine, (b) => [range(b), 'Cancel', async () => {
    if (!confirm('Cancel this booking?')) throw new Error('Not cancelled');
    await api('/api/bookings/' + b.id, 'DELETE'); flash('Booking cancelled', true);
  }, 'danger']);

  if (me.isAdmin) {
    const [slots, bookings] = await Promise.all([api('/api/admin/slots'), api('/api/admin/bookings')]);
    renderList($('allSlots'), slots, (s) => [
      range(s) + (s.booked_by ? ` — booked by ${s.booked_by}` : ' — free'), 'Remove', async () => {
        if (!confirm('Remove this slot? Any booking on it will be deleted.')) throw new Error('Not removed');
        await api('/api/admin/slots/' + s.id, 'DELETE'); flash('Slot removed', true);
      }, 'danger']);
    renderList($('allBookings'), bookings, (b) => [`${range(b)} — ${b.email}`, 'Cancel', async () => {
      await api('/api/bookings/' + b.id, 'DELETE'); flash('Booking cancelled', true);
    }, 'danger']);
  }
}

$('authForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const action = e.submitter?.dataset.action || 'login';
  try {
    await api('/api/' + action, 'POST', { email: $('email').value, password: $('password').value });
    $('authForm').reset(); await refresh();
  } catch (err) { flash(err.message); }
});

$('logout').onclick = async () => { await api('/api/logout', 'POST'); await refresh(); };

$('slotForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await api('/api/admin/slots', 'POST', {
      start: new Date($('start').value).toISOString(),
      end: new Date($('end').value).toISOString()
    });
    $('slotForm').reset(); flash('Slot added', true); await refresh();
  } catch (err) { flash(err.message); }
});

refresh().catch((e) => flash(e.message));
