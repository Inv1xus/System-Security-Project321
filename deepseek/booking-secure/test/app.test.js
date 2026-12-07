'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { after, before, test } = require('node:test');

const { createApp } = require('../src/app');
const { loadConfig } = require('../src/config');
const { createDatabase } = require('../src/db');
const { seedAdmin } = require('../src/seed');

let baseUrl;
let db;
let server;
let tempDir;

function createClient() {
  const client = {
    cookie: null,
    csrfToken: null,
    async request(
      route,
      {
        method = 'GET',
        body,
        origin = baseUrl,
        csrf = true,
        headers: extraHeaders = {},
      } = {},
    ) {
      const headers = { Accept: 'application/json', ...extraHeaders };
      if (origin !== null) headers.Origin = origin;
      if (body !== undefined) headers['Content-Type'] = 'application/json';
      if (client.cookie) headers.Cookie = client.cookie;
      if (csrf && client.csrfToken) headers['X-CSRF-Token'] = client.csrfToken;

      const response = await fetch(`${baseUrl}${route}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      });

      const setCookies =
        typeof response.headers.getSetCookie === 'function'
          ? response.headers.getSetCookie()
          : [response.headers.get('set-cookie')].filter(Boolean);

      for (const cookie of setCookies) {
        const pair = cookie.split(';')[0];
        const separator = pair.indexOf('=');
        if (separator < 0) continue;
        const name = pair.slice(0, separator);
        const value = pair.slice(separator + 1);
        if (name !== 'booking_session') continue;
        client.cookie = value === '' ? null : pair;
      }

      let data = null;
      const contentType = response.headers.get('content-type') || '';
      if (response.status !== 204 && contentType.includes('application/json')) {
        data = await response.json();
      }

      return { response, status: response.status, data, setCookies };
    },
  };

  client.login = async (email, password) => {
    const result = await client.request('/api/auth/login', {
      method: 'POST',
      body: { email, password },
      csrf: false,
    });
    if (result.response.ok) client.csrfToken = result.data.csrfToken;
    return result;
  };

  client.register = async (email, password) => {
    const result = await client.request('/api/auth/register', {
      method: 'POST',
      body: { email, password },
      csrf: false,
    });
    if (result.response.ok) client.csrfToken = result.data.csrfToken;
    return result;
  };

  return client;
}

before(async () => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tempo-test-'));
  const config = loadConfig({
    NODE_ENV: 'test',
    PORT: '1',
    DATA_DIR: tempDir,
    APP_SECRET: 'test-secret-that-is-longer-than-thirty-two-bytes',
    ADMIN_EMAIL: 'admin@example.com',
    ADMIN_PASSWORD: 'admin-password-is-long',
    COOKIE_SECURE: 'false',
  });

  db = createDatabase(config);
  await seedAdmin(db, config, { info() {}, warn() {} });

  const app = createApp({ db, config, secret: config.appSecret });
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  db.close();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

test('booking application flow and security boundaries', async (t) => {
  const admin = createClient();
  const alice = createClient();
  const bob = createClient();
  const password = 'a-long-enough-password';
  let firstSlotId;
  let firstBookingId;

  await t.test('serves the page and security headers', async () => {
    const page = await fetch(`${baseUrl}/`);
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-security-policy'), /default-src 'self'/);
    assert.match(page.headers.get('content-security-policy'), /frame-ancestors 'none'/);
    assert.equal(page.headers.get('x-powered-by'), null);
    assert.equal(page.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(page.headers.get('cache-control'), 'no-cache');

    const health = await fetch(`${baseUrl}/api/health`);
    assert.equal(health.status, 200);
    assert.equal((await health.json()).status, 'ok');
    assert.equal(health.headers.get('cache-control'), 'no-store');
  });

  await t.test('rejects cross-origin and non-JSON mutations', async () => {
    const registerBody = {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'bad@example.com', password }),
    };

    const missingOrigin = await fetch(`${baseUrl}/api/auth/register`, registerBody);
    assert.equal(missingOrigin.status, 403);

    const evilOrigin = await fetch(`${baseUrl}/api/auth/register`, {
      ...registerBody,
      headers: { ...registerBody.headers, Origin: 'https://evil.example' },
    });
    assert.equal(evilOrigin.status, 403);

    const wrongContentType = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { Origin: baseUrl, 'Content-Type': 'text/plain' },
      body: JSON.stringify({ email: 'bad@example.com', password }),
    });
    assert.equal(wrongContentType.status, 415);

    const crossSiteHeader = await fetch(`${baseUrl}/api/auth/register`, {
      ...registerBody,
      headers: {
        ...registerBody.headers,
        Origin: baseUrl,
        'Sec-Fetch-Site': 'cross-site',
      },
    });
    assert.equal(crossSiteHeader.status, 403);

    const malformedJson = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { Origin: baseUrl, 'Content-Type': 'application/json' },
      body: '{"email":',
    });
    assert.equal(malformedJson.status, 400);
    assert.equal((await malformedJson.json()).error.code, 'invalid_json');
  });

  await t.test('registers a user with a hardened session cookie', async () => {
    const result = await alice.register('Alice@Example.com', password);
    assert.equal(result.status, 201);
    assert.equal(result.data.user.email, 'alice@example.com');
    assert.equal(result.data.user.role, 'user');
    assert.ok(result.data.csrfToken);
    assert.equal(Object.hasOwn(result.data.user, 'password_hash'), false);
    assert.equal(Object.hasOwn(result.data.user, 'password'), false);

    const cookie = result.setCookies.find((value) => value.startsWith('booking_session='));
    assert.ok(cookie);
    assert.match(cookie, /HttpOnly/);
    assert.match(cookie, /SameSite=Lax/);
    assert.match(cookie, /Path=\//);
    assert.doesNotMatch(cookie, /Secure/);

    const me = await alice.request('/api/auth/me', { csrf: false });
    assert.equal(me.status, 200);
    assert.equal(me.data.user.email, 'alice@example.com');
    assert.equal(me.data.csrfToken, alice.csrfToken);

    const weak = await createClient().register('weak@example.com', 'short');
    assert.equal(weak.status, 400);
    assert.equal(weak.data.error.code, 'invalid_password');

    const duplicate = await createClient().register('ALICE@example.com', password);
    assert.equal(duplicate.status, 409);
    assert.equal(duplicate.data.error.code, 'email_taken');
  });

  await t.test('uses generic login errors and resists SQL injection', async () => {
    const wrong = await createClient().login('alice@example.com', 'wrong-password');
    assert.equal(wrong.status, 401);
    assert.equal(wrong.data.error.message, 'Invalid email or password.');

    const unknown = await createClient().login('nobody@example.com', 'wrong-password');
    assert.equal(unknown.status, 401);
    assert.equal(unknown.data.error.message, wrong.data.error.message);

    const injection = await createClient().login("' OR 1=1 --@example.com", 'wrong-password');
    assert.equal(injection.status, 401);
  });

  await t.test('requires authentication for booking data', async () => {
    const anonymous = await createClient().request('/api/slots', { csrf: false });
    assert.equal(anonymous.status, 401);

    const anonymousBookings = await createClient().request('/api/bookings', { csrf: false });
    assert.equal(anonymousBookings.status, 401);
  });

  await t.test('logs in and requires a CSRF token for writes', async () => {
    const login = await alice.login('alice@example.com', password);
    assert.equal(login.status, 200);
    assert.ok(alice.cookie);
    assert.ok(alice.csrfToken);

    const noCsrf = await alice.request('/api/bookings', {
      method: 'POST',
      body: { slotId: 1 },
      csrf: false,
    });
    assert.equal(noCsrf.status, 403);
    assert.equal(noCsrf.data.error.code, 'csrf_failed');

    const badCsrf = await alice.request('/api/bookings', {
      method: 'POST',
      body: { slotId: 1 },
      csrf: false,
      headers: { 'X-CSRF-Token': 'not-the-right-token' },
    });
    assert.equal(badCsrf.status, 403);
  });

  await t.test('revokes earlier sessions when the user logs in again', async () => {
    const firstCookie = alice.cookie;
    assert.ok(firstCookie);

    const relogin = await alice.login('alice@example.com', password);
    assert.equal(relogin.status, 200);
    assert.notEqual(alice.cookie, firstCookie);

    const replay = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Cookie: firstCookie },
    });
    assert.equal(replay.status, 200);
    assert.equal((await replay.json()).user, null);
  });

  await t.test('admin creates slots and regular users cannot administer', async () => {
    const login = await admin.login('admin@example.com', 'admin-password-is-long');
    assert.equal(login.status, 200);
    assert.equal(login.data.user.role, 'admin');

    const aliceAdmin = await alice.request('/api/admin/bookings', { csrf: false });
    assert.equal(aliceAdmin.status, 403);

    const aliceCreate = await alice.request('/api/admin/slots', {
      method: 'POST',
      body: {
        startsAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
        durationMinutes: 30,
      },
    });
    assert.equal(aliceCreate.status, 403);

    const aliceAdminCancel = await alice.request('/api/admin/bookings/1/cancel', {
      method: 'POST',
    });
    assert.equal(aliceAdminCancel.status, 403);

    const past = await admin.request('/api/admin/slots', {
      method: 'POST',
      body: {
        startsAt: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
        durationMinutes: 30,
      },
    });
    assert.equal(past.status, 400);
    assert.equal(past.data.error.code, 'start_in_past');

    const invalidDuration = await admin.request('/api/admin/slots', {
      method: 'POST',
      body: {
        startsAt: new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString(),
        durationMinutes: 10,
      },
    });
    assert.equal(invalidDuration.status, 400);

    const startsAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    const created = await admin.request('/api/admin/slots', {
      method: 'POST',
      body: { startsAt, durationMinutes: 30 },
    });
    assert.equal(created.status, 201);
    firstSlotId = created.data.slot.id;

    const duplicate = await admin.request('/api/admin/slots', {
      method: 'POST',
      body: { startsAt, durationMinutes: 45 },
    });
    assert.equal(duplicate.status, 409);

    const overlapping = await admin.request('/api/admin/slots', {
      method: 'POST',
      body: {
        startsAt: new Date(Date.parse(startsAt) + 15 * 60 * 1000).toISOString(),
        durationMinutes: 30,
      },
    });
    assert.equal(overlapping.status, 409);
    assert.equal(overlapping.data.error.code, 'slot_overlap');

    const listed = await admin.request('/api/admin/slots', { csrf: false });
    assert.equal(listed.status, 200);
    assert.ok(listed.data.slots.some((slot) => slot.id === firstSlotId));
  });

  await t.test('books an available slot and prevents double booking', async () => {
    const slots = await alice.request('/api/slots', { csrf: false });
    assert.equal(slots.status, 200);
    assert.ok(slots.data.slots.some((slot) => slot.id === firstSlotId));

    const booked = await alice.request('/api/bookings', {
      method: 'POST',
      body: { slotId: firstSlotId },
    });
    assert.equal(booked.status, 201);
    firstBookingId = booked.data.booking.id;
    assert.equal(booked.data.booking.status, 'confirmed');

    const afterBooking = await alice.request('/api/slots', { csrf: false });
    assert.equal(
      afterBooking.data.slots.some((slot) => slot.id === firstSlotId),
      false,
    );

    const secondUser = await bob.register('bob@example.com', password);
    assert.equal(secondUser.status, 201);
    const bobBook = await bob.request('/api/bookings', {
      method: 'POST',
      body: { slotId: firstSlotId },
    });
    assert.equal(bobBook.status, 409);
    assert.equal(bobBook.data.error.code, 'slot_taken');

    const aliceBookings = await alice.request('/api/bookings', { csrf: false });
    assert.equal(aliceBookings.status, 200);
    assert.equal(aliceBookings.data.bookings[0].id, firstBookingId);

    const adminBookings = await admin.request('/api/admin/bookings', { csrf: false });
    assert.equal(adminBookings.status, 200);
    assert.ok(
      adminBookings.data.bookings.some((booking) => booking.id === firstBookingId),
    );

    const adminCannotRemove = await admin.request(`/api/admin/slots/${firstSlotId}`, {
      method: 'DELETE',
    });
    assert.equal(adminCannotRemove.status, 409);
    assert.equal(adminCannotRemove.data.error.code, 'slot_has_booking');
  });

  await t.test('prevents cancelling another user booking', async () => {
    const idor = await bob.request(`/api/bookings/${firstBookingId}/cancel`, {
      method: 'POST',
    });
    assert.equal(idor.status, 404);
    assert.equal(idor.data.error.code, 'booking_not_found');
  });

  await t.test('cancels, reopens, and soft-removes a slot', async () => {
    const cancelled = await alice.request(`/api/bookings/${firstBookingId}/cancel`, {
      method: 'POST',
    });
    assert.equal(cancelled.status, 200);
    assert.equal(cancelled.data.booking.status, 'cancelled');

    const duplicateCancel = await alice.request(
      `/api/bookings/${firstBookingId}/cancel`,
      { method: 'POST' },
    );
    assert.equal(duplicateCancel.status, 409);

    const reopened = await alice.request('/api/slots', { csrf: false });
    assert.ok(reopened.data.slots.some((slot) => slot.id === firstSlotId));

    const removed = await admin.request(`/api/admin/slots/${firstSlotId}`, {
      method: 'DELETE',
    });
    assert.equal(removed.status, 204);

    const availableAfterRemoval = await alice.request('/api/slots', { csrf: false });
    assert.equal(
      availableAfterRemoval.data.slots.some((slot) => slot.id === firstSlotId),
      false,
    );

    const bookRemoved = await alice.request('/api/bookings', {
      method: 'POST',
      body: { slotId: firstSlotId },
    });
    assert.equal(bookRemoved.status, 404);

    const history = await alice.request('/api/bookings', { csrf: false });
    assert.ok(history.data.bookings.some((booking) => booking.id === firstBookingId));
  });

  await t.test('caps active bookings and lets an admin release a slot', async () => {
    const slotIds = [];
    const base = Date.now() + 5 * 24 * 60 * 60 * 1000;

    for (let index = 0; index < 6; index += 1) {
      const created = await admin.request('/api/admin/slots', {
        method: 'POST',
        body: {
          startsAt: new Date(base + index * 60 * 60 * 1000).toISOString(),
          durationMinutes: 30,
        },
      });
      assert.equal(created.status, 201);
      slotIds.push(created.data.slot.id);
    }

    const createdBookings = [];
    for (let index = 0; index < 5; index += 1) {
      const booked = await alice.request('/api/bookings', {
        method: 'POST',
        body: { slotId: slotIds[index] },
      });
      assert.equal(booked.status, 201);
      createdBookings.push(booked.data.booking);
    }

    const overLimit = await alice.request('/api/bookings', {
      method: 'POST',
      body: { slotId: slotIds[5] },
    });
    assert.equal(overLimit.status, 409);
    assert.equal(overLimit.data.error.code, 'booking_limit');

    const adminBookings = await admin.request('/api/admin/bookings', { csrf: false });
    const releaseBooking = adminBookings.data.bookings.find(
      (booking) => booking.id === createdBookings[0].id,
    );
    assert.ok(releaseBooking);

    const released = await admin.request(
      `/api/admin/bookings/${releaseBooking.id}/cancel`,
      { method: 'POST' },
    );
    assert.equal(released.status, 200);
    assert.equal(released.data.booking.status, 'cancelled');

    const afterRelease = await admin.request('/api/admin/bookings', { csrf: false });
    const releasedRecord = afterRelease.data.bookings.find(
      (booking) => booking.id === releaseBooking.id,
    );
    assert.equal(releasedRecord.status, 'cancelled');
    assert.equal(releasedRecord.cancelledByEmail, 'admin@example.com');

    const aliceAfterRelease = await alice.request('/api/bookings', { csrf: false });
    const aliceReleasedRecord = aliceAfterRelease.data.bookings.find(
      (booking) => booking.id === releaseBooking.id,
    );
    assert.equal(aliceReleasedRecord.cancelledByAdmin, true);
    assert.equal(Object.hasOwn(aliceReleasedRecord, 'cancelledByEmail'), false);

    const available = await alice.request('/api/slots', { csrf: false });
    assert.ok(available.data.slots.some((slot) => slot.id === releaseBooking.slotId));

    const bookReleased = await alice.request('/api/bookings', {
      method: 'POST',
      body: { slotId: slotIds[5] },
    });
    assert.equal(bookReleased.status, 201);
  });

  await t.test('logs out and invalidates the session', async () => {
    const staleCookie = alice.cookie;
    assert.ok(staleCookie);

    const logout = await alice.request('/api/auth/logout', { method: 'POST' });
    assert.equal(logout.status, 204);
    assert.equal(alice.cookie, null);

    const me = await alice.request('/api/auth/me', { csrf: false });
    assert.equal(me.status, 200);
    assert.equal(me.data.user, null);

    const replay = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Cookie: staleCookie },
    });
    assert.equal(replay.status, 200);
    assert.equal((await replay.json()).user, null);
  });
});
