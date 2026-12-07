'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { after, before, describe, it } = require('node:test');

const { createApp } = require('../src/app');
const { loadConfig } = require('../src/config');
const { openDatabase } = require('../src/db');

const PASSWORD = 'correct horse battery staple';
const SCRIPT_BODY = 'Line one.\n<script>alert("x")</script>';

function extractCsrf(html) {
  const match = /name="_csrf" value="([^"]+)"/.exec(html);
  assert.ok(match, 'Expected a CSRF token in the page');
  return match[1];
}

class TestClient {
  constructor(port) {
    this.port = port;
    this.cookies = new Map();
  }

  cookieHeader() {
    return [...this.cookies.entries()]
      .map(([name, value]) => `${name}=${value}`)
      .join('; ');
  }

  storeCookies(setCookieHeaders) {
    const headers = Array.isArray(setCookieHeaders)
      ? setCookieHeaders
      : setCookieHeaders
        ? [setCookieHeaders]
        : [];

    for (const header of headers) {
      const pair = header.split(';', 1)[0];
      const separator = pair.indexOf('=');

      if (separator <= 0) {
        continue;
      }

      const name = pair.slice(0, separator).trim();
      const value = pair.slice(separator + 1).trim();

      if (!value || /(?:^|;)\s*max-age=0(?:;|$)/i.test(header)) {
        this.cookies.delete(name);
      } else {
        this.cookies.set(name, value);
      }
    }
  }

  request(target, { method = 'GET', form = null, headers = {} } = {}) {
    const body = form ? new URLSearchParams(form).toString() : null;
    const requestHeaders = { ...headers };

    if (body !== null) {
      requestHeaders['content-type'] = 'application/x-www-form-urlencoded';
      requestHeaders['content-length'] = Buffer.byteLength(body);
    }

    const cookie = this.cookieHeader();

    if (cookie) {
      requestHeaders.cookie = cookie;
    }

    return new Promise((resolve, reject) => {
      const req = http.request(
        {
          host: '127.0.0.1',
          port: this.port,
          path: target,
          method,
          headers: requestHeaders
        },
        (res) => {
          const chunks = [];

          res.on('data', (chunk) => chunks.push(chunk));
          res.on('end', () => {
            this.storeCookies(res.headers['set-cookie']);
            resolve({
              status: res.statusCode,
              headers: res.headers,
              body: Buffer.concat(chunks).toString('utf8')
            });
          });
        }
      );

      req.on('error', reject);

      if (body !== null) {
        req.write(body);
      }

      req.end();
    });
  }

  async get(target) {
    return this.request(target);
  }

  async post(target, form, headers = {}) {
    return this.request(target, { method: 'POST', form, headers });
  }
}

describe('Quiet Notes', () => {
  let temporaryDirectory;
  let database;
  let server;
  let port;

  before(async () => {
    temporaryDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'quiet-notes-test-'));
    const config = loadConfig({
      NODE_ENV: 'test',
      HOST: '127.0.0.1',
      PORT: '3000',
      DATABASE_PATH: path.join(temporaryDirectory, 'notes.db'),
      SESSION_TTL_HOURS: '1',
      COOKIE_SECURE: 'false',
      RATE_LIMIT_WINDOW_MS: '60000',
      RATE_LIMIT_GENERAL_MAX: '100000',
      RATE_LIMIT_LOGIN_MAX: '10000',
      RATE_LIMIT_SIGNUP_MAX: '10000',
      MAX_NOTES_PER_USER: '3'
    });

    database = openDatabase(config.databasePath);
    const app = createApp({ db: database, config });

    await new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        port = server.address().port;
        resolve();
      });
    });
  });

  after(async () => {
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }

    if (database && database.open) {
      database.close();
    }

    if (temporaryDirectory) {
      fs.rmSync(temporaryDirectory, { recursive: true, force: true });
    }
  });

  async function signup(client, email) {
    const page = await client.get('/signup');
    assert.equal(page.status, 200);
    const csrf = extractCsrf(page.body);

    return client.post('/signup', {
      _csrf: csrf,
      email,
      password: PASSWORD,
      confirmPassword: PASSWORD
    });
  }

  async function login(client, email, password = PASSWORD) {
    const page = await client.get('/login');
    assert.equal(page.status, 200);
    const csrf = extractCsrf(page.body);

    return client.post('/login', {
      _csrf: csrf,
      email,
      password
    });
  }

  async function createUser(email) {
    const client = new TestClient(port);
    const signupResponse = await signup(client, email);
    assert.equal(signupResponse.status, 303);
    assert.equal(signupResponse.headers.location, '/login?notice=account-created');

    const loginResponse = await login(client, email);
    assert.equal(loginResponse.status, 303);
    assert.equal(loginResponse.headers.location, '/notes');

    return client;
  }

  async function createNote(client, title, body) {
    const page = await client.get('/notes/new');
    assert.equal(page.status, 200);
    const csrf = extractCsrf(page.body);

    const response = await client.post('/notes', {
      _csrf: csrf,
      title,
      body
    });

    assert.equal(response.status, 303);
    return response.headers.location;
  }

  async function csrfFor(client, target) {
    const page = await client.get(target);
    assert.equal(page.status, 200);
    return { csrf: extractCsrf(page.body), page };
  }

  it('serves private pages with hardened response headers', async () => {
    const client = new TestClient(port);
    const response = await client.get('/login');

    assert.equal(response.status, 200);
    assert.match(response.headers['content-security-policy'], /default-src 'self'/);
    assert.match(response.headers['content-security-policy'], /script-src 'none'/);
    assert.match(response.headers['content-security-policy'], /frame-ancestors 'none'/);
    assert.doesNotMatch(response.headers['content-security-policy'], /unsafe-inline/);
    assert.equal(response.headers['x-frame-options'], 'DENY');
    assert.equal(response.headers['x-content-type-options'], 'nosniff');
    assert.equal(response.headers['referrer-policy'], 'no-referrer');
    assert.equal(response.headers['cache-control'], 'no-store');
    assert.equal(response.headers['x-powered-by'], undefined);
    assert.equal(response.headers['access-control-allow-origin'], undefined);
    assert.match(response.headers['set-cookie'][0], /HttpOnly/i);
    assert.match(response.headers['set-cookie'][0], /SameSite=Lax/i);
  });

  it('parses security configuration strictly', () => {
    const configured = loadConfig({
      COOKIE_SECURE: 'true',
      PUBLIC_ORIGIN: 'https://notes.example.com/'
    });

    assert.equal(configured.cookieSecure, true);
    assert.equal(configured.publicOrigin, 'https://notes.example.com');
    assert.throws(
      () => loadConfig({ PUBLIC_ORIGIN: 'https://notes.example.com/notes' }),
      /PUBLIC_ORIGIN/
    );
    assert.throws(() => loadConfig({ TRUST_PROXY: 'true' }), /TRUST_PROXY/);
  });

  it('accepts same-host origins across proxy scheme differences', async () => {
    const client = new TestClient(port);
    const page = await client.request('/login', {
      headers: { host: 'notes.example.com' }
    });
    const csrf = extractCsrf(page.body);

    const response = await client.post(
      '/login',
      {
        _csrf: csrf,
        email: 'nobody@example.test',
        password: PASSWORD
      },
      {
        host: 'notes.example.com',
        origin: 'https://notes.example.com'
      }
    );

    assert.equal(response.status, 401);
  });

  it('trusts Fetch Metadata same-origin even when proxy headers differ', async () => {
    const client = new TestClient(port);
    const page = await client.get('/login');
    const csrf = extractCsrf(page.body);

    const response = await client.post(
      '/login',
      {
        _csrf: csrf,
        email: 'nobody@example.test',
        password: PASSWORD
      },
      {
        origin: 'https://preview.example.test',
        'sec-fetch-site': 'same-origin'
      }
    );

    assert.equal(response.status, 401);
  });

  it('rejects cross-site Fetch Metadata requests with valid CSRF tokens', async () => {
    const client = new TestClient(port);
    const page = await client.get('/login');
    const csrf = extractCsrf(page.body);
    const origin = `http://127.0.0.1:${port}`;

    const response = await client.post(
      '/login',
      {
        _csrf: csrf,
        email: 'nobody@example.test',
        password: PASSWORD
      },
      {
        origin,
        'sec-fetch-site': 'cross-site'
      }
    );

    assert.equal(response.status, 403);
  });

  it('does not reflect prototype properties from the notice query parameter', async () => {
    const client = new TestClient(port);
    const response = await client.get('/login?notice=constructor');

    assert.equal(response.status, 200);
    assert.doesNotMatch(response.body, /native code/);
  });

  it('redirects unauthenticated users and rejects missing CSRF tokens', async () => {
    const client = new TestClient(port);

    const notes = await client.get('/notes');
    assert.equal(notes.status, 303);
    assert.equal(notes.headers.location, '/login');

    const login = await client.get('/login');
    const response = await client.post('/login', {
      email: 'nobody@example.test',
      password: PASSWORD
    });

    assert.equal(response.status, 403);
    assert.equal(login.status, 200);
  });

  it('rejects mismatched CSRF tokens and cross-origin form submissions', async () => {
    const client = new TestClient(port);
    const page = await client.get('/login');
    const csrf = extractCsrf(page.body);

    const wrongToken = await client.post('/login', {
      _csrf: 'not-the-token',
      email: 'nobody@example.test',
      password: PASSWORD
    });
    assert.equal(wrongToken.status, 403);

    const crossOrigin = await client.post(
      '/login',
      {
        _csrf: csrf,
        email: 'nobody@example.test',
        password: PASSWORD
      },
      { origin: 'https://attacker.example' }
    );
    assert.equal(crossOrigin.status, 403);
  });

  it('accepts same-origin browser form posts', async () => {
    const client = new TestClient(port);
    const page = await client.get('/login');
    const csrf = extractCsrf(page.body);

    const response = await client.post(
      '/login',
      {
        _csrf: csrf,
        email: 'nobody@example.test',
        password: PASSWORD
      },
      { origin: `http://127.0.0.1:${port}` }
    );

    assert.equal(response.status, 401);
  });

  it('does not create sessions for anonymous 404 requests', async () => {
    const before = database.prepare('SELECT COUNT(*) AS count FROM sessions').get().count;
    const client = new TestClient(port);
    const response = await client.get('/this-page-does-not-exist');
    const after = database.prepare('SELECT COUNT(*) AS count FROM sessions').get().count;

    assert.equal(response.status, 404);
    assert.equal(after, before);
  });

  it('signs up, logs in with a rotated session, and supports note CRUD', async () => {
    const client = new TestClient(port);
    const email = 'alice@example.test';
    const signupPage = await client.get('/signup');
    const anonymousCsrf = extractCsrf(signupPage.body);
    const anonymousCookie = client.cookies.get('notes.sid');

    const signupResponse = await signup(client, email);
    assert.equal(signupResponse.status, 303);

    const storedUser = database
      .prepare('SELECT password_hash AS passwordHash FROM users WHERE email = ?')
      .get(email);
    assert.match(storedUser.passwordHash, /^scrypt\$/);
    assert.notEqual(storedUser.passwordHash, PASSWORD);

    const loginResponse = await login(client, email);
    assert.equal(loginResponse.status, 303);
    assert.equal(loginResponse.headers.location, '/notes');
    assert.notEqual(client.cookies.get('notes.sid'), anonymousCookie);

    const dashboard = await client.get('/notes');
    const authenticatedCsrf = extractCsrf(dashboard.body);
    assert.notEqual(authenticatedCsrf, anonymousCsrf);
    assert.match(dashboard.body, /A blank page is a good start/);

    const noteLocation = await createNote(client, 'Focus plan', SCRIPT_BODY);
    assert.match(noteLocation, /^\/notes\/\d+$/);

    const shown = await client.get(noteLocation);
    assert.equal(shown.status, 200);
    assert.match(shown.body, /Focus plan/);
    assert.match(shown.body, /&lt;script&gt;alert/);
    assert.doesNotMatch(shown.body, /<script>alert/);

    const list = await client.get('/notes');
    assert.match(list.body, /Focus plan/);

    const editPage = await client.get(`${noteLocation}/edit`);
    assert.equal(editPage.status, 200);
    const editCsrf = extractCsrf(editPage.body);

    const updateResponse = await client.post(noteLocation, {
      _csrf: editCsrf,
      title: 'Updated plan',
      body: 'A calmer second draft.'
    });
    assert.equal(updateResponse.status, 303);

    const updated = await client.get(noteLocation);
    assert.match(updated.body, /Updated plan/);
    assert.match(updated.body, /A calmer second draft\./);

    const deletePage = await client.get(`${noteLocation}/delete`);
    assert.equal(deletePage.status, 200);
    const deleteCsrf = extractCsrf(deletePage.body);

    const deleteResponse = await client.post(`${noteLocation}/delete`, {
      _csrf: deleteCsrf
    });
    assert.equal(deleteResponse.status, 303);
    assert.equal(deleteResponse.headers.location, '/notes');

    const deleted = await client.get(noteLocation);
    assert.equal(deleted.status, 404);

    const notesPage = await client.get('/notes');
    const logoutCsrf = extractCsrf(notesPage.body);
    const logoutResponse = await client.post('/logout', { _csrf: logoutCsrf });
    assert.equal(logoutResponse.status, 303);
    assert.equal(logoutResponse.headers.location, '/login?notice=logged-out');

    const afterLogout = await client.get('/notes');
    assert.equal(afterLogout.status, 303);
  });

  it('keeps notes isolated between accounts', async () => {
    const alice = await createUser('owner@example.test');
    const bob = await createUser('intruder@example.test');
    const noteLocation = await createNote(alice, 'Alice only', 'Private contents.');

    const bobRead = await bob.get(noteLocation);
    assert.equal(bobRead.status, 404);

    const bobEdit = await bob.get(`${noteLocation}/edit`);
    assert.equal(bobEdit.status, 404);

    const bobNotes = await bob.get('/notes');
    assert.doesNotMatch(bobNotes.body, /Alice only/);
    const bobCsrf = extractCsrf(bobNotes.body);

    const bobUpdate = await bob.post(noteLocation, {
      _csrf: bobCsrf,
      title: 'Hijacked',
      body: 'Should never be saved.'
    });
    assert.equal(bobUpdate.status, 404);

    const bobDelete = await bob.post(`${noteLocation}/delete`, {
      _csrf: bobCsrf
    });
    assert.equal(bobDelete.status, 404);

    const aliceView = await alice.get(noteLocation);
    assert.equal(aliceView.status, 200);
    assert.match(aliceView.body, /Alice only/);
    assert.doesNotMatch(aliceView.body, /Hijacked/);
  });

  it('handles duplicate signup attempts without exposing a server error', async () => {
    const client = new TestClient(port);
    const email = 'duplicate@example.test';

    const first = await signup(client, email);
    assert.equal(first.status, 303);

    const second = await signup(client, email);
    assert.equal(second.status, 400);
    assert.match(second.body, /Unable to create an account/);
    assert.doesNotMatch(second.body, /SQLITE_CONSTRAINT|SqliteError|node:internal/);
  });

  it('returns generic login errors and rejects weak signup details', async () => {
    const setup = new TestClient(port);
    const created = await signup(setup, 'known@example.test');
    assert.equal(created.status, 303);

    const client = new TestClient(port);
    const unknown = await login(client, 'missing@example.test');
    assert.equal(unknown.status, 401);
    assert.match(unknown.body, /Incorrect email or password\./);

    const wrongPassword = await login(client, 'known@example.test', 'wrong password 123');
    assert.equal(wrongPassword.status, 401);
    assert.match(wrongPassword.body, /Incorrect email or password\./);

    const signupPage = await client.get('/signup');
    const csrf = extractCsrf(signupPage.body);
    const weak = await client.post('/signup', {
      _csrf: csrf,
      email: 'weak@example.test',
      password: 'short',
      confirmPassword: 'short'
    });
    assert.equal(weak.status, 400);
    assert.match(weak.body, /at least 12 characters/);
  });

  it('enforces the per-user note quota', async () => {
    const client = await createUser('quota@example.test');
    await createNote(client, 'Quota one', 'Body one.');
    await createNote(client, 'Quota two', 'Body two.');
    await createNote(client, 'Quota three', 'Body three.');

    const page = await client.get('/notes/new');
    const csrf = extractCsrf(page.body);
    const response = await client.post('/notes', {
      _csrf: csrf,
      title: 'Quota four',
      body: 'Body four.'
    });

    assert.equal(response.status, 400);
    assert.match(response.body, /limit of 3 notes/);
  });

  it('accepts a maximum-length Unicode note despite URL encoding overhead', async () => {
    const client = await createUser('unicode@example.test');
    const body = '界'.repeat(20000);
    const location = await createNote(client, 'Large Unicode note', body);

    assert.match(location, /^\/notes\/\d+$/);
    const shown = await client.get(location);
    assert.equal(shown.status, 200);
    assert.match(shown.body, /Large Unicode note/);
  });

  it('reports database health without authentication', async () => {
    const client = new TestClient(port);
    const response = await client.get('/healthz');

    assert.equal(response.status, 200);
    assert.deepEqual(JSON.parse(response.body), { status: 'ok' });
  });
});
