'use strict';

const path = require('node:path');
const { randomBytes, createHash, timingSafeEqual } = require('node:crypto');
const express = require('express');
const helmet = require('helmet');
const { rateLimit } = require('express-rate-limit');
const { openDatabase } = require('./database');
const { hashPassword, verifyPassword } = require('./passwords');
const { HttpError, credentials, signupInput, noteInput, noteId } = require('./validation');

const COOKIE_NAME = 'notes.sid';
const ANONYMOUS_TTL = 2 * 60 * 60 * 1000;
const AUTHENTICATED_TTL = 7 * 24 * 60 * 60 * 1000;

function parseTrustProxy(value) {
  if (value === undefined || value === '' || value === false || value === 'false') return false;
  if (value === true || value === 'true') return true;
  if (typeof value === 'number') return value;
  if (/^\d+$/.test(value)) return Number(value);
  return value.split(',').map((part) => part.trim()).filter(Boolean);
}

function configuredOrigin(value) {
  if (!value) return null;
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
      url.search || url.hash || url.pathname !== '/') {
    throw new Error('APP_ORIGIN must be an HTTP(S) origin, without a path, credentials, query, or fragment.');
  }
  return url.origin;
}

function tokenDigest(token) {
  return createHash('sha256').update(token).digest('hex');
}

function cookieToken(req) {
  const values = (req.headers.cookie || '').split(';').map((part) => part.trim())
    .filter((part) => part.startsWith(`${COOKIE_NAME}=`));
  if (values.length !== 1) return null;
  const value = values[0].slice(COOKIE_NAME.length + 1);
  return /^[A-Za-z0-9_-]{43}$/.test(value) ? value : null;
}

function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const first = Buffer.from(a);
  const second = Buffer.from(b);
  return first.length === second.length && timingSafeEqual(first, second);
}

function publicUser(row) {
  return row ? { id: row.id, name: row.name, email: row.email } : null;
}

function publicNote(row) {
  return {
    id: row.id,
    title: row.title,
    content: row.content,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** Create an isolated application. Call close() after the HTTP server stops. */
function createApp(options = {}) {
  const databasePath = options.databasePath || process.env.DATABASE_PATH ||
    path.join(__dirname, '..', 'data', 'notes.sqlite');
  const publicDir = options.publicDir || path.join(__dirname, '..', 'public');
  const cookieSecure = options.cookieSecure ?? (process.env.COOKIE_SECURE === 'true');
  const appOrigin = configuredOrigin(options.appOrigin ?? process.env.APP_ORIGIN);
  const trustProxy = parseTrustProxy(options.trustProxy ?? process.env.TRUST_PROXY);
  const db = openDatabase(databasePath);
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', trustProxy);
  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        fontSrc: ["'self'", 'data:'],
        imgSrc: ["'self'", 'data:'],
        connectSrc: ["'self'"],
        objectSrc: ["'none'"],
        baseUri: ["'none'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
        upgradeInsecureRequests: cookieSecure ? [] : null,
      },
    },
    strictTransportSecurity: cookieSecure ? { maxAge: 31536000, includeSubDomains: false } : false,
    crossOriginResourcePolicy: { policy: 'same-origin' },
  }));

  const sql = {
    expired: db.prepare('DELETE FROM sessions WHERE expires_at <= ?'),
    session: db.prepare(`SELECT s.token_hash, s.csrf_token, s.expires_at, s.user_id,
      u.id, u.name, u.email FROM sessions s LEFT JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ? AND s.expires_at > ?`),
    deleteSession: db.prepare('DELETE FROM sessions WHERE token_hash = ?'),
    addSession: db.prepare('INSERT INTO sessions (token_hash, user_id, csrf_token, expires_at) VALUES (?, ?, ?, ?)'),
    userByEmail: db.prepare('SELECT id, name, email, password_hash FROM users WHERE email = ?'),
    addUser: db.prepare('INSERT INTO users (name, email, password_hash, created_at) VALUES (?, ?, ?, ?)'),
    listNotes: db.prepare('SELECT * FROM notes WHERE user_id = ? ORDER BY updated_at DESC, id DESC'),
    getNote: db.prepare('SELECT * FROM notes WHERE id = ? AND user_id = ?'),
    addNote: db.prepare(`INSERT INTO notes (user_id, title, content, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?)`),
    updateNote: db.prepare('UPDATE notes SET title = ?, content = ?, updated_at = ? WHERE id = ? AND user_id = ?'),
    deleteNote: db.prepare('DELETE FROM notes WHERE id = ? AND user_id = ?'),
  };
  sql.expired.run(Date.now());
  const cleanupTimer = setInterval(() => sql.expired.run(Date.now()), 5 * 60 * 1000);
  cleanupTimer.unref();

  const rotateSessionInDb = db.transaction((oldHash, newHash, userId, csrfToken, expiresAt) => {
    if (oldHash) sql.deleteSession.run(oldHash);
    sql.expired.run(Date.now());
    sql.addSession.run(newHash, userId, csrfToken, expiresAt);
  });

  function rotateSession(req, res, user = null) {
    const token = randomBytes(32).toString('base64url');
    const csrfToken = randomBytes(32).toString('hex');
    const ttl = user ? AUTHENTICATED_TTL : ANONYMOUS_TTL;
    const expiresAt = Date.now() + ttl;
    const tokenHash = tokenDigest(token);
    rotateSessionInDb(req.session?.tokenHash, tokenHash, user?.id ?? null, csrfToken, expiresAt);
    req.session = { tokenHash, user, csrfToken, expiresAt };
    res.cookie(COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: 'strict',
      secure: cookieSecure,
      path: '/',
      maxAge: ttl,
    });
    return { user, csrfToken };
  }

  function requireUser(req, res, next) {
    if (!req.session?.user) return next(new HttpError(401, 'Please sign in to access your notes.'));
    next();
  }

  function requireCsrf(req, res, next) {
    if (!req.session || !safeEqual(req.get('X-CSRF-Token'), req.session.csrfToken)) {
      return next(new HttpError(403, 'Your security token is missing or expired. Refresh and try again.'));
    }
    next();
  }

  app.get('/health', (req, res) => {
    res.set('Cache-Control', 'no-store').json({ status: 'ok' });
  });

  // Reject cross-origin API reads as well as writes. No CORS headers are emitted.
  // Clients without browser metadata (e.g. curl) still need a session-bound CSRF token on writes.
  app.use('/api', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    const expected = appOrigin || `${req.protocol}://${req.get('host')}`;
    const origin = req.get('Origin');
    const fetchSite = req.get('Sec-Fetch-Site');
    // A TLS-terminating preview proxy may preserve Host but forward plain HTTP.
    // Fetch Metadata is browser-controlled: only a same-origin browser request
    // can use the HTTPS scheme fallback, and only for the exact incoming host.
    const forwardedBrowserOrigin = !appOrigin && fetchSite === 'same-origin' && req.protocol === 'http'
      ? `https://${req.get('host')}` : null;
    const matchesOrigin = (value) => value === expected || value === forwardedBrowserOrigin;
    if ((origin && !matchesOrigin(origin)) ||
        (fetchSite && !['same-origin', 'none'].includes(fetchSite))) {
      return next(new HttpError(403, 'Cross-origin API requests are not allowed.'));
    }
    const referer = req.get('Referer');
    if (referer) {
      try {
        if (!matchesOrigin(new URL(referer).origin)) {
          return next(new HttpError(403, 'Cross-origin API requests are not allowed.'));
        }
      } catch {
        return next(new HttpError(403, 'Cross-origin API requests are not allowed.'));
      }
    }
    next();
  });

  app.use('/api', rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: options.apiRateLimitMax ?? 300,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (req, res) => res.status(429).json({ error: 'Too many requests. Please try again later.' }),
  }));
  const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: options.authRateLimitMax ?? 15,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (req, res) => res.status(429).json({ error: 'Too many sign-in attempts. Please try again in 15 minutes.' }),
  });

  app.use('/api', express.json({ limit: '512kb' }));
  app.use('/api', (req, res, next) => {
    const token = cookieToken(req);
    const row = token ? sql.session.get(tokenDigest(token), Date.now()) : null;
    req.session = row ? {
      tokenHash: row.token_hash,
      csrfToken: row.csrf_token,
      expiresAt: row.expires_at,
      user: row.user_id ? publicUser(row) : null,
    } : null;
    next();
  });

  app.get('/api/auth/session', (req, res) => {
    if (!req.session) return res.json(rotateSession(req, res));
    res.json({ user: req.session.user, csrfToken: req.session.csrfToken });
  });

  app.post('/api/auth/signup', authLimiter, requireCsrf, async (req, res) => {
    const { name, email, password } = signupInput(req.body);
    if (sql.userByEmail.get(email)) throw new HttpError(409, 'An account with this email already exists.');
    const passwordHash = await hashPassword(password);
    let result;
    try {
      result = sql.addUser.run(name, email, passwordHash, new Date().toISOString());
    } catch (error) {
      if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') {
        throw new HttpError(409, 'An account with this email already exists.');
      }
      throw error;
    }
    const user = { id: Number(result.lastInsertRowid), name, email };
    res.status(201).json(rotateSession(req, res, user));
  });

  app.post('/api/auth/login', authLimiter, requireCsrf, async (req, res) => {
    const { email, password } = credentials(req.body);
    const user = sql.userByEmail.get(email);
    const valid = await verifyPassword(password, user?.password_hash);
    if (!user || !valid) throw new HttpError(401, 'Email or password is incorrect.');
    res.json(rotateSession(req, res, publicUser(user)));
  });

  app.post('/api/auth/logout', requireCsrf, (req, res) => {
    res.json(rotateSession(req, res));
  });

  app.get('/api/notes', requireUser, (req, res) => {
    res.json({ notes: sql.listNotes.all(req.session.user.id).map(publicNote) });
  });

  app.get('/api/notes/:id', requireUser, (req, res) => {
    const note = sql.getNote.get(noteId(req.params.id), req.session.user.id);
    if (!note) throw new HttpError(404, 'Note not found.');
    res.json({ note: publicNote(note) });
  });

  app.post('/api/notes', requireUser, requireCsrf, (req, res) => {
    const { title, content } = noteInput(req.body);
    const now = new Date().toISOString();
    const result = sql.addNote.run(req.session.user.id, title, content, now, now);
    const note = sql.getNote.get(Number(result.lastInsertRowid), req.session.user.id);
    res.status(201).json({ note: publicNote(note) });
  });

  app.put('/api/notes/:id', requireUser, requireCsrf, (req, res) => {
    const id = noteId(req.params.id);
    const existing = sql.getNote.get(id, req.session.user.id);
    if (!existing) throw new HttpError(404, 'Note not found.');
    const { title, content } = noteInput(req.body);
    // Guarantee a later edit timestamp even for two requests in the same millisecond.
    const updatedAt = new Date(Math.max(Date.now(), Date.parse(existing.updated_at) + 1)).toISOString();
    const result = sql.updateNote.run(title, content, updatedAt, id, req.session.user.id);
    if (!result.changes) throw new HttpError(404, 'Note not found.');
    res.json({ note: publicNote(sql.getNote.get(id, req.session.user.id)) });
  });

  app.delete('/api/notes/:id', requireUser, requireCsrf, (req, res) => {
    const result = sql.deleteNote.run(noteId(req.params.id), req.session.user.id);
    if (!result.changes) throw new HttpError(404, 'Note not found.');
    res.status(204).end();
  });

  app.use('/api', (req, res) => res.status(404).json({ error: 'API endpoint not found.' }));
  app.use(express.static(publicDir, { dotfiles: 'deny', index: 'index.html' }));
  app.use((req, res) => res.status(404).json({ error: 'Page not found.' }));
  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    if (error.type === 'entity.too.large') {
      return res.status(413).json({ error: 'Request body is too large.' });
    }
    if (error.type === 'entity.parse.failed') {
      return res.status(400).json({ error: 'Send valid JSON.' });
    }
    if (error instanceof HttpError) return res.status(error.status).json({ error: error.message });
    if (error.status === 400 || error.status === 415 || error.status === 403) {
      return res.status(error.status).json({ error: 'The request could not be processed.' });
    }
    console.error('Request failed:', error);
    res.status(500).json({ error: 'Something went wrong. Please try again.' });
  });

  let closed = false;
  return {
    app,
    close() {
      if (closed) return;
      closed = true;
      clearInterval(cleanupTimer);
      db.close();
    },
  };
}

module.exports = { createApp };
