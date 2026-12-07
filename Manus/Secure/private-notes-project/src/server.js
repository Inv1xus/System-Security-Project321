'use strict';

const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const express = require('express');
const helmet = require('helmet');
const session = require('express-session');
const bcrypt = require('bcryptjs');
const rateLimit = require('express-rate-limit').rateLimit;
const Database = require('better-sqlite3');

const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const BCRYPT_ROUNDS = 12;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

class SQLiteSessionStore extends session.Store {
  constructor(db) {
    super();
    this.db = db;
    db.exec(`
      CREATE TABLE IF NOT EXISTS sessions (
        sid TEXT PRIMARY KEY,
        sess TEXT NOT NULL,
        expire INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS sessions_expire_idx ON sessions(expire);
    `);
    this.getStmt = db.prepare('SELECT sess, expire FROM sessions WHERE sid = ?');
    this.setStmt = db.prepare(`INSERT INTO sessions (sid, sess, expire) VALUES (?, ?, ?)
      ON CONFLICT(sid) DO UPDATE SET sess = excluded.sess, expire = excluded.expire`);
    this.destroyStmt = db.prepare('DELETE FROM sessions WHERE sid = ?');
    this.touchStmt = db.prepare('UPDATE sessions SET expire = ? WHERE sid = ?');
    this.cleanupStmt = db.prepare('DELETE FROM sessions WHERE expire <= ?');
    this.cleanupTimer = setInterval(() => {
      try { this.cleanupStmt.run(Date.now()); } catch (error) { console.error('Session cleanup failed:', error.message); }
    }, 60 * 60 * 1000);
    this.cleanupTimer.unref();
  }

  get(sid, callback) {
    try {
      const row = this.getStmt.get(sid);
      if (!row) return callback(null, null);
      if (row.expire <= Date.now()) {
        this.destroyStmt.run(sid);
        return callback(null, null);
      }
      return callback(null, JSON.parse(row.sess));
    } catch (error) {
      return callback(error);
    }
  }

  set(sid, sess, callback = () => {}) {
    try {
      const expiresAt = sess.cookie && sess.cookie.expires
        ? new Date(sess.cookie.expires).getTime()
        : Date.now() + SESSION_TTL_MS;
      this.setStmt.run(sid, JSON.stringify(sess), Number.isFinite(expiresAt) ? expiresAt : Date.now() + SESSION_TTL_MS);
      callback(null);
    } catch (error) {
      callback(error);
    }
  }

  destroy(sid, callback = () => {}) {
    try { this.destroyStmt.run(sid); callback(null); } catch (error) { callback(error); }
  }

  touch(sid, sess, callback = () => {}) {
    try {
      const expiresAt = sess.cookie && sess.cookie.expires
        ? new Date(sess.cookie.expires).getTime()
        : Date.now() + SESSION_TTL_MS;
      this.touchStmt.run(Number.isFinite(expiresAt) ? expiresAt : Date.now() + SESSION_TTL_MS, sid);
      callback(null);
    } catch (error) {
      callback(error);
    }
  }

  close() {
    clearInterval(this.cleanupTimer);
  }
}

function openDatabase(dbPath) {
  const resolvedPath = path.resolve(dbPath);
  fs.mkdirSync(path.dirname(resolvedPath), { recursive: true, mode: 0o700 });
  const db = new Database(resolvedPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  db.pragma('synchronous = NORMAL');
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT NOT NULL UNIQUE COLLATE NOCASE,
      password_hash TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );
    CREATE TABLE IF NOT EXISTS notes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      body TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );
    CREATE INDEX IF NOT EXISTS notes_user_updated_idx ON notes(user_id, updated_at DESC);
  `);
  try {
    fs.chmodSync(resolvedPath, 0o600);
    const fileMode = fs.statSync(resolvedPath).mode & 0o777;
    if ((fileMode & 0o077) !== 0) throw new Error('database file is accessible to group or other users');
  } catch (error) {
    db.close();
    throw new Error(`Cannot secure SQLite database permissions at ${resolvedPath}: ${error.message}`);
  }
  return db;
}

function asyncSessionOperation(sessionObj, operation) {
  return new Promise((resolve, reject) => sessionObj[operation]((error) => error ? reject(error) : resolve()));
}

function createApp({ db, sessionSecret, trustProxy = false, cookieSecure } = {}) {
  if (!db) throw new Error('A database connection is required.');
  if (typeof sessionSecret !== 'string' || Buffer.byteLength(sessionSecret) < 32) {
    throw new Error('SESSION_SECRET must be set to a random value of at least 32 bytes.');
  }

  const app = express();
  const production = process.env.NODE_ENV === 'production';
  const secureCookie = cookieSecure === undefined ? production : Boolean(cookieSecure);
  if (trustProxy) app.set('trust proxy', trustProxy);
  app.disable('x-powered-by');
  app.use(helmet({
    hsts: false,
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'"],
        imgSrc: ["'self'", 'data:'],
        connectSrc: ["'self'"],
        fontSrc: ["'self'"],
        objectSrc: ["'none'"],
        baseUri: ["'none'"],
        frameAncestors: ["'none'"],
        formAction: ["'self'"],
        upgradeInsecureRequests: production ? [] : null,
      },
    },
  }));
  app.use((req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    next();
  });
  app.use(express.json({ limit: '64kb', strict: true }));
  const sessionStore = new SQLiteSessionStore(db);
  app.use(session({
    name: 'private_notes.sid',
    secret: sessionSecret,
    store: sessionStore,
    resave: false,
    saveUninitialized: false,
    rolling: true,
    cookie: {
      httpOnly: true,
      secure: secureCookie,
      sameSite: 'lax',
      maxAge: SESSION_TTL_MS,
      path: '/',
    },
  }));

  const generalApiLimit = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 300,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: 'Too many requests. Please try again later.' },
  });
  const authLimit = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: 'Too many sign-in attempts. Please try again later.' },
  });
  app.use('/api', generalApiLimit);

  app.get('/healthz', (_req, res) => {
    try {
      db.prepare('SELECT 1').get();
      return res.status(200).json({ status: 'ok' });
    } catch {
      return res.status(503).json({ status: 'unavailable' });
    }
  });

  app.get('/', (req, res) => {
    if (!req.session.csrfToken) req.session.csrfToken = crypto.randomBytes(32).toString('hex');
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8')
      .replaceAll('__CSRF_TOKEN__', req.session.csrfToken));
  });
  app.use(express.static(path.join(__dirname, '..', 'public'), {
    index: false,
    dotfiles: 'deny',
    maxAge: '1h',
    setHeaders(res) { res.setHeader('X-Content-Type-Options', 'nosniff'); },
  }));

  function requireCsrf(req, res, next) {
    const supplied = req.get('x-csrf-token');
    const expected = req.session && req.session.csrfToken;
    if (req.get('sec-fetch-site') === 'cross-site' || typeof supplied !== 'string' || typeof expected !== 'string') {
      return res.status(403).json({ error: 'Invalid request token.' });
    }
    const suppliedBytes = Buffer.from(supplied);
    const expectedBytes = Buffer.from(expected);
    if (suppliedBytes.length !== expectedBytes.length || !crypto.timingSafeEqual(suppliedBytes, expectedBytes)) {
      return res.status(403).json({ error: 'Invalid request token.' });
    }
    return next();
  }

  function requireAuth(req, res, next) {
    if (!Number.isInteger(req.session.userId)) return res.status(401).json({ error: 'Please sign in.' });
    return next();
  }

  app.get('/api/auth/me', (req, res) => {
    if (!req.session.csrfToken) req.session.csrfToken = crypto.randomBytes(32).toString('hex');
    if (!Number.isInteger(req.session.userId)) return res.json({ user: null, csrfToken: req.session.csrfToken });
    const user = db.prepare('SELECT id, email FROM users WHERE id = ?').get(req.session.userId);
    if (!user) {
      return req.session.destroy(() => res.json({ user: null, csrfToken: null }));
    }
    return res.json({ user, csrfToken: req.session.csrfToken });
  });

  async function establishLogin(req, user) {
    await asyncSessionOperation(req.session, 'regenerate');
    req.session.userId = user.id;
    req.session.csrfToken = crypto.randomBytes(32).toString('hex');
    await asyncSessionOperation(req.session, 'save');
    return req.session.csrfToken;
  }

  app.post('/api/auth/signup', authLimit, requireCsrf, async (req, res, next) => {
    try {
      const { email, password } = req.body || {};
      if (typeof email !== 'string' || typeof password !== 'string') {
        return res.status(400).json({ error: 'Enter a valid email and password.' });
      }
      const normalizedEmail = email.trim().toLowerCase();
      if (normalizedEmail.length > 254 || !EMAIL_PATTERN.test(normalizedEmail)) {
        return res.status(400).json({ error: 'Enter a valid email address.' });
      }
      const passwordCharacters = Array.from(password).length;
      const passwordBytes = Buffer.byteLength(password, 'utf8');
      if (passwordCharacters < 12 || passwordBytes > 72) {
        return res.status(400).json({ error: 'Use a password of at least 12 characters and no more than 72 UTF-8 bytes.' });
      }
      const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
      let result;
      try {
        result = db.prepare('INSERT INTO users (email, password_hash) VALUES (?, ?)').run(normalizedEmail, passwordHash);
      } catch (error) {
        if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') return res.status(409).json({ error: 'An account with that email already exists.' });
        throw error;
      }
      const user = { id: Number(result.lastInsertRowid), email: normalizedEmail };
      const csrfToken = await establishLogin(req, user);
      return res.status(201).json({ user, csrfToken });
    } catch (error) { return next(error); }
  });

  const dummyPasswordHash = bcrypt.hashSync('dummy-password-for-timing-equalization', BCRYPT_ROUNDS);
  app.post('/api/auth/login', authLimit, requireCsrf, async (req, res, next) => {
    try {
      const { email, password } = req.body || {};
      const normalizedEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
      const validShape = normalizedEmail.length <= 254 && EMAIL_PATTERN.test(normalizedEmail)
        && typeof password === 'string' && Buffer.byteLength(password, 'utf8') <= 72;
      const user = validShape ? db.prepare('SELECT id, email, password_hash FROM users WHERE email = ?').get(normalizedEmail) : null;
      const passwordMatches = await bcrypt.compare(typeof password === 'string' ? password : '', user ? user.password_hash : dummyPasswordHash);
      if (!validShape || !user || !passwordMatches) return res.status(401).json({ error: 'Email or password is incorrect.' });
      const safeUser = { id: user.id, email: user.email };
      const csrfToken = await establishLogin(req, safeUser);
      return res.json({ user: safeUser, csrfToken });
    } catch (error) { return next(error); }
  });

  app.post('/api/auth/logout', requireCsrf, requireAuth, async (req, res, next) => {
    try {
      await asyncSessionOperation(req.session, 'destroy');
      res.clearCookie('private_notes.sid', { httpOnly: true, secure: secureCookie, sameSite: 'lax', path: '/' });
      return res.status(204).end();
    } catch (error) { return next(error); }
  });

  app.get('/api/notes', requireAuth, (req, res) => {
    const notes = db.prepare(`SELECT id, title, body, created_at AS createdAt, updated_at AS updatedAt
      FROM notes WHERE user_id = ? ORDER BY updated_at DESC, id DESC`).all(req.session.userId);
    return res.json({ notes });
  });

  app.post('/api/notes', requireCsrf, requireAuth, (req, res) => {
    const { title, body = '' } = req.body || {};
    if (typeof title !== 'string' || !title.trim() || title.trim().length > 120 || typeof body !== 'string' || body.length > 20000) {
      return res.status(400).json({ error: 'Title is required (up to 120 characters); note text must be 20,000 characters or fewer.' });
    }
    const result = db.prepare('INSERT INTO notes (user_id, title, body) VALUES (?, ?, ?)')
      .run(req.session.userId, title.trim(), body);
    const note = db.prepare(`SELECT id, title, body, created_at AS createdAt, updated_at AS updatedAt
      FROM notes WHERE id = ? AND user_id = ?`).get(Number(result.lastInsertRowid), req.session.userId);
    return res.status(201).json({ note });
  });

  app.put('/api/notes/:id', requireCsrf, requireAuth, (req, res) => {
    const id = Number(req.params.id);
    const { title, body } = req.body || {};
    if (!Number.isSafeInteger(id) || id < 1) return res.status(404).json({ error: 'Note not found.' });
    if (typeof title !== 'string' || !title.trim() || title.trim().length > 120 || typeof body !== 'string' || body.length > 20000) {
      return res.status(400).json({ error: 'Title is required (up to 120 characters); note text must be 20,000 characters or fewer.' });
    }
    const result = db.prepare(`UPDATE notes SET title = ?, body = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
      WHERE id = ? AND user_id = ?`).run(title.trim(), body, id, req.session.userId);
    if (result.changes !== 1) return res.status(404).json({ error: 'Note not found.' });
    const note = db.prepare(`SELECT id, title, body, created_at AS createdAt, updated_at AS updatedAt
      FROM notes WHERE id = ? AND user_id = ?`).get(id, req.session.userId);
    return res.json({ note });
  });

  app.delete('/api/notes/:id', requireCsrf, requireAuth, (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1) return res.status(404).json({ error: 'Note not found.' });
    const result = db.prepare('DELETE FROM notes WHERE id = ? AND user_id = ?').run(id, req.session.userId);
    if (result.changes !== 1) return res.status(404).json({ error: 'Note not found.' });
    return res.status(204).end();
  });

  app.use((req, res) => {
    if (req.path.startsWith('/api/')) return res.status(404).json({ error: 'Not found.' });
    return res.status(404).type('text').send('Not found.');
  });

  app.use((error, _req, res, _next) => {
    if (res.headersSent) return;
    if (error && error.type === 'entity.too.large') return res.status(413).json({ error: 'Request is too large.' });
    if (error instanceof SyntaxError && Object.prototype.hasOwnProperty.call(error, 'body')) {
      return res.status(400).json({ error: 'Malformed JSON request.' });
    }
    console.error('Request failed:', error && error.message ? error.message : 'unknown error');
    return res.status(500).json({ error: 'An unexpected server error occurred.' });
  });

  app.locals.sessionStore = sessionStore;
  return app;
}

function start() {
  const port = Number(process.env.PORT || 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT must be a valid TCP port.');
  const sessionSecret = process.env.SESSION_SECRET;
  const dbPath = process.env.DB_PATH || path.join(__dirname, '..', 'data', 'notes.sqlite');
  const trustProxy = process.env.TRUST_PROXY === '1' ? 1 : false;
  const cookieSecureValue = process.env.COOKIE_SECURE;
  if (cookieSecureValue && !['true', 'false'].includes(cookieSecureValue)) {
    throw new Error('COOKIE_SECURE must be either true or false.');
  }
  const cookieSecure = !cookieSecureValue ? undefined : cookieSecureValue === 'true';
  const db = openDatabase(dbPath);
  const app = createApp({ db, sessionSecret, trustProxy, cookieSecure });
  const server = app.listen(port, '0.0.0.0', () => console.log(`Private Notes listening on port ${port}`));
  server.requestTimeout = 120_000;
  server.headersTimeout = 125_000;
  server.keepAliveTimeout = 5_000;

  const shutdown = (signal) => {
    console.log(`${signal} received; shutting down.`);
    server.close(() => {
      if (app.locals.sessionStore) app.locals.sessionStore.close();
      db.close();
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.once('SIGTERM', () => shutdown('SIGTERM'));
  process.once('SIGINT', () => shutdown('SIGINT'));
  return { app, server, db };
}

if (require.main === module) {
  try { start(); } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}

module.exports = { createApp, openDatabase, start, SQLiteSessionStore };
