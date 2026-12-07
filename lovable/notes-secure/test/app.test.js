'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { openDatabase } = require('../src/db');
const { createApp } = require('../src/app');

const config = {
  isProduction: false,
  cookieSecure: false,
  trustProxy: false,
  sessionTtlMs: 60 * 60 * 1000,
  loginRateLimit: 5,
  signupRateLimit: 50,
  maxNotesPerUser: 3,
};

let server;
let base;
let db;

before(async () => {
  db = openDatabase(':memory:');
  const { app } = createApp({ db, config });
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', resolve);
  });
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
  server.close();
  db.close();
});

// Minimal client that keeps the session cookie and CSRF token like a browser tab would.
function client() {
  let cookie = null;
  let csrf = null;
  async function call(method, path, body, extraHeaders = {}) {
    const headers = { Accept: 'application/json', ...extraHeaders };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (cookie) headers.Cookie = cookie;
    if (csrf && method !== 'GET' && !('X-CSRF-Token' in extraHeaders)) headers['X-CSRF-Token'] = csrf;
    const res = await fetch(base + path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const setCookie = res.headers.get('set-cookie');
    if (setCookie) {
      const pair = setCookie.split(';')[0];
      cookie = pair.endsWith('=') ? null : pair;
    }
    const data = res.status === 204 ? null : await res.json().catch(() => null);
    if (data && data.csrfToken) csrf = data.csrfToken;
    return { status: res.status, data, headers: res.headers };
  }
  return { call, get cookie() { return cookie; } };
}

test('sign up, log out, and log back in', async () => {
  const c = client();
  const signup = await c.call('POST', '/api/auth/signup', { username: 'Alice', password: 'correct horse' });
  assert.equal(signup.status, 201);
  assert.equal(signup.data.user.username, 'alice');

  const cookieHeader = signup.headers.get('set-cookie');
  assert.match(cookieHeader, /HttpOnly/i);
  assert.match(cookieHeader, /SameSite=Strict/i);

  assert.equal((await c.call('GET', '/api/auth/me')).data.user.username, 'alice');
  assert.equal((await c.call('POST', '/api/auth/logout')).status, 204);
  assert.equal((await c.call('GET', '/api/auth/me')).data.user, null);

  const login = await c.call('POST', '/api/auth/login', { username: 'alice', password: 'correct horse' });
  assert.equal(login.status, 200);
  assert.equal((await c.call('GET', '/api/auth/me')).data.user.username, 'alice');
});

test('a logged-out session token cannot be reused', async () => {
  const c = client();
  await c.call('POST', '/api/auth/signup', { username: 'replay', password: 'password123' });
  const oldCookie = c.cookie;
  await c.call('POST', '/api/auth/logout');
  const res = await fetch(`${base}/api/auth/me`, { headers: { Cookie: oldCookie } });
  assert.equal((await res.json()).user, null);
});

test('duplicate usernames are rejected regardless of case', async () => {
  const res = await client().call('POST', '/api/auth/signup', { username: 'ALICE', password: 'another pass' });
  assert.equal(res.status, 409);
});

test('weak passwords and bad usernames are rejected', async () => {
  const c = client();
  assert.equal((await c.call('POST', '/api/auth/signup', { username: 'bob', password: 'short' })).status, 400);
  assert.equal((await c.call('POST', '/api/auth/signup', { username: '<script>', password: 'long enough' })).status, 400);
});

test('wrong password and unknown user give the same error', async () => {
  const c = client();
  const wrong = await c.call('POST', '/api/auth/login', { username: 'alice', password: 'wrong password' });
  const unknown = await c.call('POST', '/api/auth/login', { username: 'nobody', password: 'wrong password' });
  assert.equal(wrong.status, 401);
  assert.equal(unknown.status, 401);
  assert.equal(wrong.data.error, unknown.data.error);
});

test('notes require login', async () => {
  const res = await client().call('GET', '/api/notes');
  assert.equal(res.status, 401);
});

test('create, view, edit and delete own notes', async () => {
  const c = client();
  await c.call('POST', '/api/auth/signup', { username: 'carol', password: 'password123' });

  const created = await c.call('POST', '/api/notes', { title: '  Groceries ', body: 'milk' });
  assert.equal(created.status, 201);
  assert.equal(created.data.note.title, 'Groceries');
  const id = created.data.note.id;

  assert.equal((await c.call('GET', `/api/notes/${id}`)).data.note.body, 'milk');

  const updated = await c.call('PUT', `/api/notes/${id}`, { title: 'Groceries', body: 'milk, eggs' });
  assert.equal(updated.status, 200);
  assert.equal(updated.data.note.body, 'milk, eggs');

  assert.equal((await c.call('GET', '/api/notes')).data.notes.length, 1);
  assert.equal((await c.call('DELETE', `/api/notes/${id}`)).status, 204);
  assert.equal((await c.call('GET', `/api/notes/${id}`)).status, 404);
});

test("users cannot see, edit or delete another user's notes", async () => {
  const owner = client();
  const intruder = client();
  await owner.call('POST', '/api/auth/signup', { username: 'dave', password: 'password123' });
  await intruder.call('POST', '/api/auth/signup', { username: 'eve', password: 'password123' });

  const { data } = await owner.call('POST', '/api/notes', { title: 'Secret', body: 'top secret' });
  const id = data.note.id;

  assert.equal((await intruder.call('GET', '/api/notes')).data.notes.length, 0);
  assert.equal((await intruder.call('GET', `/api/notes/${id}`)).status, 404);
  assert.equal((await intruder.call('PUT', `/api/notes/${id}`, { title: 'pwned', body: '' })).status, 404);
  assert.equal((await intruder.call('DELETE', `/api/notes/${id}`)).status, 404);

  const still = await owner.call('GET', `/api/notes/${id}`);
  assert.equal(still.data.note.title, 'Secret');
});

test('changes without the CSRF token are refused', async () => {
  const c = client();
  await c.call('POST', '/api/auth/signup', { username: 'frank', password: 'password123' });
  const res = await c.call('POST', '/api/notes', { title: 'x' }, { 'X-CSRF-Token': 'wrong' });
  assert.equal(res.status, 403);
});

test('cross-site and non-JSON requests are refused', async () => {
  const c = client();
  await c.call('POST', '/api/auth/signup', { username: 'grace', password: 'password123' });
  const crossSite = await c.call('POST', '/api/notes', { title: 'x' }, { 'Sec-Fetch-Site': 'cross-site' });
  assert.equal(crossSite.status, 403);

  const form = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'username=grace&password=password123',
  });
  assert.equal(form.status, 415);
});

test('each user can keep at most the configured number of notes', async () => {
  const c = client();
  await c.call('POST', '/api/auth/signup', { username: 'heidi', password: 'password123' });
  for (let i = 0; i < config.maxNotesPerUser; i += 1) {
    assert.equal((await c.call('POST', '/api/notes', { title: `n${i}` })).status, 201);
  }
  assert.equal((await c.call('POST', '/api/notes', { title: 'one too many' })).status, 409);
});

test('repeated failed logins are rate limited', async () => {
  const c = client();
  let last;
  for (let i = 0; i < config.loginRateLimit + 1; i += 1) {
    last = await c.call('POST', '/api/auth/login', { username: 'mallory', password: 'guess-' + i });
  }
  assert.equal(last.status, 429);
});

test('security headers are set on the page', async () => {
  const res = await fetch(`${base}/`);
  assert.equal(res.status, 200);
  const csp = res.headers.get('content-security-policy');
  assert.match(csp, /script-src 'self'/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(res.headers.get('x-powered-by'), null);
});
