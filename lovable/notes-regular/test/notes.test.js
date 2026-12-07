'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { openDatabase } = require('../src/db');
const { createApp } = require('../src/app');

let server;
let base;

test.before(async () => {
  const app = createApp(openDatabase(':memory:'), { secureCookies: false });
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', resolve);
  });
  base = `http://127.0.0.1:${server.address().port}`;
});

test.after(() => server.close());

function client() {
  let cookie = '';
  return async (method, path, body) => {
    const headers = {};
    if (cookie) headers.Cookie = cookie;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(base + path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const setCookie = res.headers.get('set-cookie');
    if (setCookie) cookie = setCookie.split(';')[0];
    return { status: res.status, body: await res.json() };
  };
}

test('notes require being logged in', async () => {
  const anon = client();
  assert.equal((await anon('GET', '/api/notes')).status, 401);
  assert.equal((await anon('POST', '/api/notes', { title: 'x' })).status, 401);
});

test('a user can create, view, edit and delete their own note', async () => {
  const alice = client();
  assert.equal((await alice('POST', '/api/signup', { username: 'alice', password: 'password123' })).status, 201);

  const created = await alice('POST', '/api/notes', { title: 'Groceries', content: 'milk' });
  assert.equal(created.status, 201);
  const id = created.body.note.id;

  assert.equal((await alice('GET', `/api/notes/${id}`)).body.note.content, 'milk');

  const edited = await alice('PUT', `/api/notes/${id}`, { title: 'Groceries', content: 'milk, eggs' });
  assert.equal(edited.body.note.content, 'milk, eggs');

  assert.equal((await alice('DELETE', `/api/notes/${id}`)).status, 200);
  assert.equal((await alice('GET', `/api/notes/${id}`)).status, 404);
});

test("a user cannot see, edit or delete another user's note", async () => {
  const owner = client();
  await owner('POST', '/api/signup', { username: 'owner', password: 'password123' });
  const { body } = await owner('POST', '/api/notes', { title: 'Secret', content: 'mine' });
  const id = body.note.id;

  const other = client();
  await other('POST', '/api/signup', { username: 'other', password: 'password123' });
  assert.deepEqual((await other('GET', '/api/notes')).body.notes, []);
  assert.equal((await other('GET', `/api/notes/${id}`)).status, 404);
  assert.equal((await other('PUT', `/api/notes/${id}`, { title: 'hacked', content: '' })).status, 404);
  assert.equal((await other('DELETE', `/api/notes/${id}`)).status, 404);

  assert.equal((await owner('GET', `/api/notes/${id}`)).body.note.content, 'mine');
});

test('log out ends the session and log in starts a new one', async () => {
  const bob = client();
  await bob('POST', '/api/signup', { username: 'bob', password: 'password123' });
  await bob('POST', '/api/logout', {});
  assert.equal((await bob('GET', '/api/notes')).status, 401);

  assert.equal((await bob('POST', '/api/login', { username: 'bob', password: 'wrong-pass' })).status, 401);
  assert.equal((await bob('POST', '/api/login', { username: 'bob', password: 'password123' })).status, 200);
  assert.equal((await bob('GET', '/api/notes')).status, 200);
});

test('usernames must be unique', async () => {
  const a = client();
  assert.equal((await a('POST', '/api/signup', { username: 'carol', password: 'password123' })).status, 201);
  const b = client();
  assert.equal((await b('POST', '/api/signup', { username: 'Carol', password: 'password123' })).status, 409);
});
