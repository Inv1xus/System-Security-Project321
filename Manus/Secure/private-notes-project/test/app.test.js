'use strict';

const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { createApp, openDatabase } = require('../src/server');

let tempDir;
let db;
let app;
let dbPath;
let alice;
let bob;

function signup(agent, email) {
  return agent.get('/').then((page) => {
    const match = page.text.match(/<meta name="csrf-token" content="([a-f0-9]+)">/);
    assert.ok(match, 'home page should include a CSRF token');
    return agent.post('/api/auth/signup')
      .set('X-CSRF-Token', match[1])
      .send({ email, password: 'a-strong-password-123' });
  });
}

before(async () => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'private-notes-test-'));
  dbPath = path.join(tempDir, 'test.sqlite');
  db = openDatabase(dbPath);
  app = createApp({ db, sessionSecret: 'test-secret-value-that-is-longer-than-32-bytes', cookieSecure: false });
  alice = request.agent(app);
  bob = request.agent(app);
  const aliceResult = await signup(alice, 'alice@example.test');
  const bobResult = await signup(bob, 'bob@example.test');
  assert.equal(aliceResult.status, 201);
  assert.equal(bobResult.status, 201);
});

after(() => {
  if (app && app.locals.sessionStore) app.locals.sessionStore.close();
  if (db && db.open) db.close();
  if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
});

test('requires CSRF token for state-changing requests', async () => {
  const response = await request(app).post('/api/auth/signup').send({ email: 'attacker@example.test', password: 'another-strong-pass' });
  assert.equal(response.status, 403);
});

test('health check queries the database and database file is private', async () => {
  const response = await request(app).get('/healthz');
  assert.equal(response.status, 200);
  assert.deepEqual(response.body, { status: 'ok' });
  assert.equal(fs.statSync(dbPath).mode & 0o077, 0);
});

test('users can create and read only their own notes', async () => {
  const csrf = await alice.get('/api/auth/me');
  assert.equal(csrf.status, 200);
  const created = await alice.post('/api/notes')
    .set('X-CSRF-Token', csrf.body.csrfToken)
    .send({ title: 'Alice secret', body: 'only for Alice' });
  assert.equal(created.status, 201);
  const noteId = created.body.note.id;
  const aliceList = await alice.get('/api/notes');
  const bobList = await bob.get('/api/notes');
  assert.equal(aliceList.body.notes.length, 1);
  assert.equal(bobList.body.notes.length, 0);

  const bobCsrf = await bob.get('/api/auth/me');
  const stolenRead = await bob.put(`/api/notes/${noteId}`)
    .set('X-CSRF-Token', bobCsrf.body.csrfToken)
    .send({ title: 'Hijacked', body: 'not allowed' });
  assert.equal(stolenRead.status, 404);
  const stolenDelete = await bob.delete(`/api/notes/${noteId}`).set('X-CSRF-Token', bobCsrf.body.csrfToken);
  assert.equal(stolenDelete.status, 404);
  const unchanged = await alice.get('/api/notes');
  assert.equal(unchanged.body.notes[0].title, 'Alice secret');
});

test('supports note update and delete with valid CSRF token', async () => {
  const csrf = await alice.get('/api/auth/me');
  const created = await alice.post('/api/notes').set('X-CSRF-Token', csrf.body.csrfToken).send({ title: 'Temporary', body: '' });
  assert.equal(created.status, 201);
  const id = created.body.note.id;
  const updated = await alice.put(`/api/notes/${id}`).set('X-CSRF-Token', csrf.body.csrfToken).send({ title: 'Updated', body: 'saved' });
  assert.equal(updated.status, 200);
  assert.equal(updated.body.note.title, 'Updated');
  const deleted = await alice.delete(`/api/notes/${id}`).set('X-CSRF-Token', csrf.body.csrfToken);
  assert.equal(deleted.status, 204);
});

test('rejects unauthenticated note access', async () => {
  const response = await request(app).get('/api/notes');
  assert.equal(response.status, 401);
});
