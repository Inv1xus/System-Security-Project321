'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { openDatabase } = require('../src/db');
const { createApp } = require('../src/app');
const { hashPassword } = require('../src/security');

const config = {
  isProduction: false,
  cookieSecure: false,
  trustProxy: 0,
  sessionTtlMs: 60 * 60 * 1000,
};

let server;
let base;
let db;

before(async () => {
  db = openDatabase(':memory:');
  db.prepare("INSERT INTO users (email, password_hash, role) VALUES (?, ?, 'admin')").run(
    'admin@test.dev',
    await hashPassword('admin-password-123')
  );
  const app = createApp({ db, config, logger: { error() {} } });
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', resolve);
  });
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
  server.close();
  db.close();
});

// Minimal cookie-aware client that mimics the browser front-end.
function client() {
  let cookie = '';
  let csrf = null;
  return {
    get cookie() { return cookie; },
    set cookie(v) { cookie = v; },
    async req(path, { method = 'GET', body, csrfOverride, headers = {} } = {}) {
      const h = { ...headers };
      if (cookie) h.Cookie = cookie;
      if (body !== undefined) h['Content-Type'] = 'application/json';
      const token = csrfOverride !== undefined ? csrfOverride : csrf;
      if (method !== 'GET' && token) h['X-CSRF-Token'] = token;
      const res = await fetch(base + path, {
        method,
        headers: h,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const setCookie = res.headers.get('set-cookie');
      if (setCookie) cookie = setCookie.split(';')[0];
      const data = await res.json().catch(() => ({}));
      if (data.csrfToken !== undefined) csrf = data.csrfToken;
      return { status: res.status, data, headers: res.headers };
    },
  };
}

function futureSlot(hoursFromNow, minutes = 30) {
  const start = new Date(Date.now() + hoursFromNow * 3600 * 1000);
  start.setUTCSeconds(0, 0);
  const end = new Date(start.getTime() + minutes * 60 * 1000);
  return { startsAt: start.toISOString(), endsAt: end.toISOString() };
}

async function signedInUser(email) {
  const c = client();
  const r = await c.req('/api/auth/signup', { method: 'POST', body: { email, password: 'user-password-1' } });
  assert.equal(r.status, 201);
  return c;
}

async function signedInAdmin() {
  const c = client();
  const r = await c.req('/api/auth/login', {
    method: 'POST',
    body: { email: 'admin@test.dev', password: 'admin-password-123' },
  });
  assert.equal(r.status, 200);
  assert.equal(r.data.user.role, 'admin');
  return c;
}

test('signup creates a regular user (never admin) and sets an HttpOnly SameSite=Strict cookie', async () => {
  const c = client();
  const r = await c.req('/api/auth/signup', {
    method: 'POST',
    body: { email: 'Alice@Test.dev', password: 'secret-pass-1', role: 'admin' },
  });
  assert.equal(r.status, 201);
  assert.equal(r.data.user.role, 'user');
  assert.equal(r.data.user.email, 'alice@test.dev');
  const cookie = r.headers.get('set-cookie');
  assert.match(cookie, /HttpOnly/i);
  assert.match(cookie, /SameSite=Strict/i);
  const me = await c.req('/api/auth/me');
  assert.equal(me.data.user.email, 'alice@test.dev');
});

test('signup rejects passwords shorter than 8 characters and duplicate emails', async () => {
  const c = client();
  const short = await c.req('/api/auth/signup', { method: 'POST', body: { email: 'x@test.dev', password: 'short' } });
  assert.equal(short.status, 400);
  await signedInUser('dupe@test.dev');
  const dupe = await client().req('/api/auth/signup', {
    method: 'POST',
    body: { email: 'DUPE@test.dev', password: 'another-pass-1' },
  });
  assert.equal(dupe.status, 409);
});

test('login with a wrong password fails with a generic message', async () => {
  await signedInUser('bob@test.dev');
  const r = await client().req('/api/auth/login', { method: 'POST', body: { email: 'bob@test.dev', password: 'wrong-password' } });
  assert.equal(r.status, 401);
  const missing = await client().req('/api/auth/login', { method: 'POST', body: { email: 'nobody@test.dev', password: 'wrong-password' } });
  assert.equal(missing.status, 401);
  assert.equal(r.data.error, missing.data.error);
});

test('signed-out visitors cannot see slots or bookings', async () => {
  const c = client();
  assert.equal((await c.req('/api/slots')).status, 401);
  assert.equal((await c.req('/api/bookings/mine')).status, 401);
});

test('regular users cannot use admin endpoints', async () => {
  const u = await signedInUser('mallory@test.dev');
  assert.equal((await u.req('/api/admin/bookings')).status, 403);
  assert.equal((await u.req('/api/admin/slots', { method: 'POST', body: futureSlot(5) })).status, 403);
});

test('state-changing requests without the CSRF token are rejected', async () => {
  const admin = await signedInAdmin();
  const r = await admin.req('/api/admin/slots', { method: 'POST', body: futureSlot(6), csrfOverride: '' });
  assert.equal(r.status, 403);
  const cross = await admin.req('/api/admin/slots', {
    method: 'POST',
    body: futureSlot(6),
    headers: { Origin: 'https://evil.example' },
  });
  assert.equal(cross.status, 403);
});

test('a slot can be booked only once; booked slots disappear from availability', async () => {
  const admin = await signedInAdmin();
  const created = await admin.req('/api/admin/slots', { method: 'POST', body: futureSlot(24) });
  assert.equal(created.status, 201);
  const slotId = created.data.slot.id;

  const u1 = await signedInUser('u1@test.dev');
  const u2 = await signedInUser('u2@test.dev');
  assert.ok((await u1.req('/api/slots')).data.slots.some((s) => s.id === slotId));

  const b1 = await u1.req('/api/bookings', { method: 'POST', body: { slotId } });
  assert.equal(b1.status, 201);
  const b2 = await u2.req('/api/bookings', { method: 'POST', body: { slotId } });
  assert.equal(b2.status, 409);

  assert.ok(!(await u2.req('/api/slots')).data.slots.some((s) => s.id === slotId));
});

test('users can cancel only their own bookings, and a cancelled slot becomes available again', async () => {
  const admin = await signedInAdmin();
  const slotId = (await admin.req('/api/admin/slots', { method: 'POST', body: futureSlot(30) })).data.slot.id;
  const owner = await signedInUser('owner@test.dev');
  const other = await signedInUser('other@test.dev');
  const bookingId = (await owner.req('/api/bookings', { method: 'POST', body: { slotId } })).data.booking.id;

  const stolen = await other.req(`/api/bookings/${bookingId}/cancel`, { method: 'POST' });
  assert.equal(stolen.status, 404);

  const mine = await owner.req('/api/bookings/mine');
  assert.equal(mine.data.bookings.length, 1);
  assert.equal((await other.req('/api/bookings/mine')).data.bookings.length, 0);

  const ok = await owner.req(`/api/bookings/${bookingId}/cancel`, { method: 'POST' });
  assert.equal(ok.status, 200);
  assert.ok((await other.req('/api/slots')).data.slots.some((s) => s.id === slotId));
});

test('admin sees all bookings, cannot remove a booked slot, and can remove an open one', async () => {
  const admin = await signedInAdmin();
  const slotId = (await admin.req('/api/admin/slots', { method: 'POST', body: futureSlot(40) })).data.slot.id;
  const u = await signedInUser('carol@test.dev');
  const bookingId = (await u.req('/api/bookings', { method: 'POST', body: { slotId } })).data.booking.id;

  const all = await admin.req('/api/admin/bookings');
  assert.ok(all.data.bookings.some((b) => b.id === bookingId && b.userEmail === 'carol@test.dev'));

  assert.equal((await admin.req(`/api/admin/slots/${slotId}`, { method: 'DELETE' })).status, 409);
  assert.equal((await admin.req(`/api/admin/bookings/${bookingId}/cancel`, { method: 'POST' })).status, 200);
  assert.equal((await admin.req(`/api/admin/slots/${slotId}`, { method: 'DELETE' })).status, 200);
});

test('admin cannot create slots in the past or overlapping an existing slot', async () => {
  const admin = await signedInAdmin();
  const past = await admin.req('/api/admin/slots', { method: 'POST', body: futureSlot(-2) });
  assert.equal(past.status, 400);
  const slot = futureSlot(60, 60);
  assert.equal((await admin.req('/api/admin/slots', { method: 'POST', body: slot })).status, 201);
  const overlapStart = new Date(new Date(slot.startsAt).getTime() + 30 * 60 * 1000);
  const overlap = {
    startsAt: overlapStart.toISOString(),
    endsAt: new Date(overlapStart.getTime() + 60 * 60 * 1000).toISOString(),
  };
  assert.equal((await admin.req('/api/admin/slots', { method: 'POST', body: overlap })).status, 409);
});

test('logout invalidates the session server-side', async () => {
  const u = await signedInUser('dave@test.dev');
  const oldCookie = u.cookie;
  assert.equal((await u.req('/api/auth/logout', { method: 'POST' })).status, 200);
  // Replaying the old session cookie must not work: the session is gone server-side.
  u.cookie = oldCookie;
  assert.equal((await u.req('/api/bookings/mine')).status, 401);
});

test('responses carry security headers', async () => {
  const r = await fetch(`${base}/`);
  assert.match(r.headers.get('content-security-policy'), /script-src 'self'/);
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(r.headers.get('x-powered-by'), null);
});
