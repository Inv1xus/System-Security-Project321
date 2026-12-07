'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const request = require('supertest');
const Database = require('better-sqlite3');
const { createHash } = require('node:crypto');
const { createApp } = require('../src/app');

const PASSWORD = 'a strong private password';

function fixture(t, options = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'private-notes-test-'));
  const databasePath = path.join(dir, 'notes.sqlite');
  const application = createApp({ databasePath, cookieSecure: false, trustProxy: false, appOrigin: '', ...options });
  t.after(() => {
    application.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return { ...application, databasePath };
}

async function register(app, email = 'alice@example.com', password = PASSWORD, name = 'Alice Notes') {
  const agent = request.agent(app);
  const initial = await agent.get('/api/auth/session').expect(200);
  const response = await agent.post('/api/auth/signup')
    .set('X-CSRF-Token', initial.body.csrfToken)
    .send({ name, email, password }).expect(201);
  return { agent, csrfToken: response.body.csrfToken, user: response.body.user, response, initial };
}

function sessionCookie(response) {
  return response.headers['set-cookie'][0].split(';')[0];
}

function assertError(response, status) {
  assert.equal(response.status, status);
  assert.deepEqual(Object.keys(response.body), ['error']);
  assert.equal(typeof response.body.error, 'string');
  assert.ok(response.body.error.length > 0);
}

test('health, anonymous session, security headers, and unauthenticated JSON errors', async (t) => {
  const { app } = fixture(t);
  const health = await request(app).get('/health').expect(200);
  assert.deepEqual(health.body, { status: 'ok' });
  const agent = request.agent(app);
  const response = await agent.get('/api/auth/session').expect(200);
  assert.deepEqual(Object.keys(response.body).sort(), ['csrfToken', 'user']);
  assert.equal(response.body.user, null);
  assert.match(response.body.csrfToken, /^[a-f0-9]{64}$/);
  const cookie = response.headers['set-cookie'][0];
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /SameSite=Strict/);
  assert.match(cookie, /Path=\//);
  assert.doesNotMatch(cookie, /; Secure/);
  assert.equal(response.headers['cache-control'], 'no-store');
  assert.equal(response.headers['x-content-type-options'], 'nosniff');
  assert.equal(response.headers['cross-origin-resource-policy'], 'same-origin');
  assert.match(response.headers['content-security-policy'], /script-src 'self'/);
  assert.equal(response.headers['x-powered-by'], undefined);
  const again = await agent.get('/api/auth/session').expect(200);
  assert.equal(again.body.csrfToken, response.body.csrfToken);
  assertError(await agent.get('/api/notes'), 401);
  assertError(await agent.get('/api/notes/1'), 401);
  assertError(await agent.post('/api/notes').send({ title: 'x', content: '' }), 401);
  assertError(await request(app).get('/api/missing'), 404);
});

test('signup normalizes email, rotates session and CSRF, and stores only a salted password hash', async (t) => {
  const { app, databasePath } = fixture(t);
  const account = await register(app, ' Alice@Example.COM ', PASSWORD, ' Alice Notes ');
  assert.deepEqual(account.user, { id: 1, name: 'Alice Notes', email: 'alice@example.com' });
  assert.notEqual(account.csrfToken, account.initial.body.csrfToken);
  assert.notEqual(sessionCookie(account.response), sessionCookie(account.initial));
  assert.deepEqual((await account.agent.get('/api/auth/session')).body, { user: account.user, csrfToken: account.csrfToken });
  const db = new Database(databasePath, { readonly: true });
  try {
    const user = db.prepare('SELECT * FROM users').get();
    assert.notEqual(user.password_hash, PASSWORD);
    assert.match(user.password_hash, /^scrypt\$[a-f0-9]{32}\$[a-f0-9]{128}$/);
    const token = sessionCookie(account.response).split('=')[1];
    const digest = createHash('sha256').update(token).digest('hex');
    const sessions = db.prepare('SELECT * FROM sessions').all();
    assert.equal(sessions.length, 1);
    assert.equal(sessions[0].token_hash, digest);
    assert.ok(!JSON.stringify(sessions).includes(token));
  } finally {
    db.close();
  }
  assertError(await request(app).get('/api/notes').set('Cookie', sessionCookie(account.initial)), 401);
  const duplicate = request.agent(app);
  const initial = await duplicate.get('/api/auth/session');
  assertError(await duplicate.post('/api/auth/signup').set('X-CSRF-Token', initial.body.csrfToken)
    .send({ name: 'Other Name', email: 'ALICE@example.com', password: PASSWORD }), 409);
});

test('logout revokes the old session and login rotates the anonymous session', async (t) => {
  const { app } = fixture(t);
  const account = await register(app);
  const oldCookie = sessionCookie(account.response);
  const logout = await account.agent.post('/api/auth/logout').set('X-CSRF-Token', account.csrfToken).expect(200);
  assert.equal(logout.body.user, null);
  assert.notEqual(logout.body.csrfToken, account.csrfToken);
  assert.notEqual(sessionCookie(logout), oldCookie);
  assertError(await request(app).get('/api/notes').set('Cookie', oldCookie), 401);
  assertError(await account.agent.get('/api/notes'), 401);
  assertError(await account.agent.post('/api/auth/login').set('X-CSRF-Token', account.csrfToken)
    .send({ email: account.user.email, password: PASSWORD }), 403);
  assertError(await account.agent.post('/api/auth/login').set('X-CSRF-Token', logout.body.csrfToken)
    .send({ email: account.user.email, password: 'wrong password value' }), 401);
  assertError(await account.agent.post('/api/auth/login').set('X-CSRF-Token', logout.body.csrfToken)
    .send({ email: 'nobody@example.com', password: PASSWORD }), 401);
  const login = await account.agent.post('/api/auth/login').set('X-CSRF-Token', logout.body.csrfToken)
    .send({ email: 'ALICE@EXAMPLE.COM', password: PASSWORD }).expect(200);
  assert.deepEqual(login.body.user, account.user);
  assert.notEqual(login.body.csrfToken, logout.body.csrfToken);
  assert.notEqual(sessionCookie(login), sessionCookie(logout));
  await account.agent.get('/api/notes').expect(200);
  assertError(await request(app).get('/api/notes').set('Cookie', sessionCookie(logout)), 401);
});

test('create, read, list, update and delete notes with exact API shapes and updated-first sorting', async (t) => {
  const { app } = fixture(t);
  const { agent, csrfToken } = await register(app);
  assert.deepEqual((await agent.get('/api/notes').expect(200)).body, { notes: [] });
  const content = '<script>alert("stored as text")</script>\nRemember this.\n';
  const first = await agent.post('/api/notes').set('X-CSRF-Token', csrfToken)
    .send({ title: ' First note ', content }).expect(201);
  assert.deepEqual(Object.keys(first.body), ['note']);
  const note = first.body.note;
  assert.deepEqual(Object.keys(note).sort(), ['content', 'createdAt', 'id', 'title', 'updatedAt']);
  assert.equal(note.title, 'First note');
  assert.equal(note.content, content);
  assert.equal(note.createdAt, note.updatedAt);
  assert.ok(!Number.isNaN(Date.parse(note.createdAt)));
  assert.deepEqual((await agent.get(`/api/notes/${note.id}`).expect(200)).body, { note });
  const second = await agent.post('/api/notes').set('X-CSRF-Token', csrfToken)
    .send({ title: 'Second', content: '' }).expect(201);
  const listed = await agent.get('/api/notes').expect(200);
  assert.deepEqual(listed.body.notes.map((item) => item.id), [second.body.note.id, note.id]);
  const updated = await agent.put(`/api/notes/${note.id}`).set('X-CSRF-Token', csrfToken)
    .send({ title: 'Changed', content: 'New content' }).expect(200);
  assert.equal(updated.body.note.createdAt, note.createdAt);
  assert.ok(updated.body.note.updatedAt > note.updatedAt);
  assert.equal(updated.body.note.content, 'New content');
  assert.equal((await agent.get('/api/notes')).body.notes[0].id, note.id);
  const removed = await agent.delete(`/api/notes/${note.id}`).set('X-CSRF-Token', csrfToken).expect(204);
  assert.equal(removed.text, '');
  assertError(await agent.get(`/api/notes/${note.id}`), 404);
  assertError(await agent.delete(`/api/notes/${note.id}`).set('X-CSRF-Token', csrfToken), 404);
  assert.equal((await agent.get('/api/notes')).body.notes.length, 1);
});

test('every note-ID operation is owner-scoped and another owner gets 404', async (t) => {
  const { app } = fixture(t);
  const alice = await register(app);
  const bob = await register(app, 'bob@example.com', PASSWORD, 'Bob Notes');
  const created = await alice.agent.post('/api/notes').set('X-CSRF-Token', alice.csrfToken)
    .send({ title: 'Alice secret', content: 'Only Alice can read this.' }).expect(201);
  const id = created.body.note.id;
  assert.deepEqual((await bob.agent.get('/api/notes')).body.notes, []);
  assertError(await bob.agent.get(`/api/notes/${id}`), 404);
  assertError(await bob.agent.put(`/api/notes/${id}`).set('X-CSRF-Token', bob.csrfToken)
    .send({ title: 'Stolen', content: 'Changed' }), 404);
  assertError(await bob.agent.delete(`/api/notes/${id}`).set('X-CSRF-Token', bob.csrfToken), 404);
  assert.deepEqual((await alice.agent.get(`/api/notes/${id}`)).body.note, created.body.note);
  await bob.agent.post('/api/notes').set('X-CSRF-Token', bob.csrfToken)
    .send({ title: 'Bob secret', content: '' }).expect(201);
  assert.equal((await alice.agent.get('/api/notes')).body.notes.length, 1);
  assert.equal((await bob.agent.get('/api/notes')).body.notes.length, 1);
  assertError(await alice.agent.get('/api/notes/1%20OR%201%3D1'), 404);
  assertError(await alice.agent.get('/api/notes/0'), 404);
  assertError(await alice.agent.get('/api/notes/9007199254740993'), 404);
});

test('CSRF is mandatory on signup, login, logout and every note write, and is session-bound', async (t) => {
  const { app } = fixture(t);
  const anonymous = request.agent(app);
  const initial = await anonymous.get('/api/auth/session');
  const signup = { name: 'Alice Notes', email: 'alice@example.com', password: PASSWORD };
  assertError(await anonymous.post('/api/auth/signup').send(signup), 403);
  assertError(await anonymous.post('/api/auth/login').send({ email: signup.email, password: PASSWORD }), 403);
  assertError(await anonymous.post('/api/auth/signup').set('X-CSRF-Token', 'wrong').send(signup), 403);
  assertError(await request(app).post('/api/auth/signup').set('X-CSRF-Token', initial.body.csrfToken).send(signup), 403);
  const signedIn = await anonymous.post('/api/auth/signup').set('X-CSRF-Token', initial.body.csrfToken)
    .send(signup).expect(201);
  const csrf = signedIn.body.csrfToken;
  assertError(await anonymous.post('/api/auth/logout'), 403);
  assertError(await anonymous.post('/api/notes').send({ title: 'Test', content: '' }), 403);
  const note = await anonymous.post('/api/notes').set('X-CSRF-Token', csrf)
    .send({ title: 'Test', content: '' }).expect(201);
  assertError(await anonymous.put(`/api/notes/${note.body.note.id}`).send({ title: 'No', content: '' }), 403);
  assertError(await anonymous.delete(`/api/notes/${note.body.note.id}`), 403);
  const other = await register(app, 'bob@example.com');
  assertError(await anonymous.post('/api/notes').set('X-CSRF-Token', other.csrfToken)
    .send({ title: 'No', content: '' }), 403);
  assert.equal((await anonymous.get('/api/notes')).body.notes.length, 1);
});

test('API reads and writes reject foreign origins, same-site origins and hostile referrers', async (t) => {
  const { app } = fixture(t, { appOrigin: 'http://notes.example.test' });
  assertError(await request(app).get('/api/auth/session').set('Origin', 'https://evil.example'), 403);
  assertError(await request(app).get('/api/auth/session').set('Origin', 'null'), 403);
  assertError(await request(app).get('/api/auth/session').set('Sec-Fetch-Site', 'cross-site'), 403);
  assertError(await request(app).get('/api/auth/session').set('Sec-Fetch-Site', 'same-site'), 403);
  assertError(await request(app).get('/api/auth/session').set('Referer', 'https://evil.example/steal'), 403);
  const initial = await request(app).get('/api/auth/session')
    .set('Origin', 'http://notes.example.test').set('Sec-Fetch-Site', 'same-origin').expect(200);
  assert.equal(initial.headers['access-control-allow-origin'], undefined);
  assertError(await request(app).post('/api/auth/signup').set('Cookie', sessionCookie(initial))
    .set('X-CSRF-Token', initial.body.csrfToken).set('Origin', 'https://evil.example')
    .send({ name: 'Name Here', email: 'name@example.com', password: PASSWORD }), 403);
  await request(app).get('/api/auth/session').set('Referer', 'http://notes.example.test/').expect(200);
});

test('optional-origin defaults allow same-origin TLS preview forwarding without allowing another host', async (t) => {
  const { app } = fixture(t);
  const response = await request(app).get('/api/auth/session')
    .set('Host', 'dynamic-preview.example.test')
    .set('Origin', 'https://dynamic-preview.example.test')
    .set('Referer', 'https://dynamic-preview.example.test/')
    .set('Sec-Fetch-Site', 'same-origin').expect(200);
  assert.equal(response.body.user, null);
  assertError(await request(app).get('/api/auth/session')
    .set('Host', 'dynamic-preview.example.test').set('Origin', 'https://evil.example')
    .set('Sec-Fetch-Site', 'same-origin'), 403);
  assertError(await request(app).get('/api/auth/session')
    .set('Host', 'dynamic-preview.example.test').set('Origin', 'https://dynamic-preview.example.test')
    .set('Sec-Fetch-Site', 'cross-site'), 403);
  await request(app).post('/api/auth/signup')
    .set('Host', 'dynamic-preview.example.test').set('Origin', 'https://dynamic-preview.example.test')
    .set('Referer', 'https://dynamic-preview.example.test/')
    .set('Sec-Fetch-Site', 'same-origin').set('Cookie', sessionCookie(response))
    .set('X-CSRF-Token', response.body.csrfToken)
    .send({ name: 'Preview User', email: 'preview@example.com', password: PASSWORD }).expect(201);
});

test('HTTPS proxy settings emit a Secure session cookie and honor the configured origin', async (t) => {
  const { app } = fixture(t, {
    cookieSecure: true,
    trustProxy: 1,
    appOrigin: 'https://notes.example.test',
  });
  const response = await request(app).get('/api/auth/session')
    .set('Host', 'internal:3000').set('X-Forwarded-Proto', 'https')
    .set('Origin', 'https://notes.example.test').expect(200);
  assert.match(response.headers['set-cookie'][0], /; Secure/);
  assert.match(response.headers['strict-transport-security'], /max-age=31536000/);
  assertError(await request(app).get('/api/auth/session').set('Origin', 'http://internal:3000'), 403);
});

test('signup and login validation reject invalid types and out-of-bounds account data', async (t) => {
  const { app } = fixture(t, { authRateLimitMax: 100 });
  const agent = request.agent(app);
  const initial = await agent.get('/api/auth/session');
  const base = { name: 'Valid Name', email: 'valid@example.com', password: PASSWORD };
  const invalid = [
    { ...base, name: 'a' },
    { ...base, name: 'a'.repeat(61) },
    { ...base, name: null },
    { ...base, email: 'not-an-email' },
    { ...base, email: `${'a'.repeat(250)}@x.com` },
    { ...base, email: 123 },
    { ...base, password: 'short' },
    { ...base, password: 'x'.repeat(129) },
    { ...base, password: null },
    [],
  ];
  for (const body of invalid) {
    assertError(await agent.post('/api/auth/signup').set('X-CSRF-Token', initial.body.csrfToken).send(body), 400);
  }
  assertError(await agent.post('/api/auth/login').set('X-CSRF-Token', initial.body.csrfToken)
    .send({ email: base.email }), 400);
  assertError(await agent.post('/api/auth/login').set('X-CSRF-Token', initial.body.csrfToken).send({}), 400);
});

test('note validation, malformed JSON and oversized bodies use clear JSON errors', async (t) => {
  const { app } = fixture(t);
  const { agent, csrfToken } = await register(app);
  const invalid = [
    { title: '', content: '' },
    { title: '   ', content: '' },
    { title: 'x'.repeat(121), content: '' },
    { title: 12, content: '' },
    { title: 'Title', content: null },
    { title: 'Title', content: 'x'.repeat(50001) },
    { title: 'Title' },
    [],
  ];
  for (const body of invalid) {
    assertError(await agent.post('/api/notes').set('X-CSRF-Token', csrfToken).send(body), 400);
  }
  const max = await agent.post('/api/notes').set('X-CSRF-Token', csrfToken)
    .send({ title: 'x'.repeat(120), content: '文'.repeat(50000) }).expect(201);
  assert.equal(max.body.note.content.length, 50000);
  assertError(await agent.put(`/api/notes/${max.body.note.id}`).set('X-CSRF-Token', csrfToken)
    .send({ title: 'Fine', content: 'x'.repeat(50001) }), 400);
  assertError(await agent.post('/api/notes').set('X-CSRF-Token', csrfToken)
    .set('Content-Type', 'application/json').send('{broken'), 400);
  assertError(await agent.post('/api/notes').set('X-CSRF-Token', csrfToken)
    .send({ title: 'Big', content: 'x'.repeat(600000) }), 413);
  assertError(await agent.post('/api/notes').set('X-CSRF-Token', csrfToken)
    .set('Content-Type', 'text/plain').send('plain text'), 400);
  assert.equal((await agent.get('/api/notes')).body.notes.length, 1);
});

test('full-length passwords are not truncated and equal passwords have different salts', async (t) => {
  const { app, databasePath } = fixture(t);
  const password = `${'p'.repeat(127)}A`;
  const account = await register(app, 'long@example.com', password);
  await register(app, 'other@example.com', password);
  const db = new Database(databasePath, { readonly: true });
  try {
    const hashes = db.prepare('SELECT password_hash FROM users ORDER BY id').all();
    assert.notEqual(hashes[0].password_hash, hashes[1].password_hash);
  } finally {
    db.close();
  }
  const logout = await account.agent.post('/api/auth/logout').set('X-CSRF-Token', account.csrfToken);
  assertError(await account.agent.post('/api/auth/login').set('X-CSRF-Token', logout.body.csrfToken)
    .send({ email: account.user.email, password: `${'p'.repeat(127)}B` }), 401);
  await account.agent.post('/api/auth/login').set('X-CSRF-Token', logout.body.csrfToken)
    .send({ email: account.user.email, password }).expect(200);
});

test('users, notes, and hashed sessions persist when the application is recreated', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'private-notes-persist-'));
  const databasePath = path.join(dir, 'notes.sqlite');
  let application = createApp({ databasePath, appOrigin: '', cookieSecure: false, trustProxy: false });
  t.after(() => {
    application.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const account = await register(application.app);
  const note = await account.agent.post('/api/notes').set('X-CSRF-Token', account.csrfToken)
    .send({ title: 'Persisted', content: "Literal SQL text: '); DROP TABLE users; --" }).expect(201);
  const cookie = sessionCookie(account.response);
  application.close();
  application = createApp({ databasePath, appOrigin: '', cookieSecure: false, trustProxy: false });
  const session = await request(application.app).get('/api/auth/session').set('Cookie', cookie).expect(200);
  assert.deepEqual(session.body, { user: account.user, csrfToken: account.csrfToken });
  const listed = await request(application.app).get('/api/notes').set('Cookie', cookie).expect(200);
  assert.deepEqual(listed.body.notes, [note.body.note]);
  await request(application.app).put(`/api/notes/${note.body.note.id}`).set('Cookie', cookie)
    .set('X-CSRF-Token', account.csrfToken).send({ title: 'Still editable', content: '' }).expect(200);
  assert.equal(fs.statSync(databasePath).mode & 0o777, 0o600);
});

test('expired and malformed sessions cannot access notes and receive a fresh anonymous session', async (t) => {
  const { app, databasePath } = fixture(t);
  const account = await register(app);
  const cookie = sessionCookie(account.response);
  const db = new Database(databasePath);
  try {
    db.prepare('UPDATE sessions SET expires_at = ?').run(Date.now() - 1);
  } finally {
    db.close();
  }
  assertError(await request(app).get('/api/notes').set('Cookie', cookie), 401);
  const renewed = await request(app).get('/api/auth/session').set('Cookie', cookie).expect(200);
  assert.equal(renewed.body.user, null);
  assert.notEqual(renewed.body.csrfToken, account.csrfToken);
  assert.notEqual(sessionCookie(renewed), cookie);
  assertError(await request(app).get('/api/notes').set('Cookie', 'notes.sid=invalid'), 401);
  const malformed = await request(app).get('/api/auth/session').set('Cookie', 'notes.sid=%ZZ').expect(200);
  assert.equal(malformed.body.user, null);
});

test('authentication attempts are rate limited and return JSON with retry metadata', async (t) => {
  const { app } = fixture(t, { authRateLimitMax: 2 });
  const agent = request.agent(app);
  const initial = await agent.get('/api/auth/session');
  for (let index = 0; index < 2; index += 1) {
    assertError(await agent.post('/api/auth/login').set('X-CSRF-Token', initial.body.csrfToken)
      .send({ email: 'unknown@example.com', password: PASSWORD }), 401);
  }
  const limited = await agent.post('/api/auth/login').set('X-CSRF-Token', initial.body.csrfToken)
    .send({ email: 'unknown@example.com', password: PASSWORD });
  assertError(limited, 429);
  assert.ok(Number(limited.headers['retry-after']) > 0);
  await agent.get('/api/auth/session').expect(200);
});

test('general API rate limiting does not block the health endpoint', async (t) => {
  const { app } = fixture(t, { apiRateLimitMax: 2 });
  await request(app).get('/api/auth/session').expect(200);
  await request(app).get('/api/auth/session').expect(200);
  assertError(await request(app).get('/api/auth/session'), 429);
  await request(app).get('/health').expect(200);
});
