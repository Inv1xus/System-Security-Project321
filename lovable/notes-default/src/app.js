'use strict';

const path = require('path');
const crypto = require('crypto');
const express = require('express');
const bcrypt = require('bcryptjs');

const SESSION_COOKIE = 'sid';
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const USERNAME_RE = /^[a-zA-Z0-9_.-]{3,32}$/;
const MAX_TITLE = 200;
const MAX_CONTENT = 100_000;

// Simple in-memory limiter for failed logins: 10 failures per 15 minutes per IP.
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_FAILURES = 10;

function parseCookies(header) {
  const out = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    try {
      out[key] = decodeURIComponent(value);
    } catch {
      out[key] = value;
    }
  }
  return out;
}

function createApp(db, options = {}) {
  const secureCookies = options.secureCookies ?? process.env.COOKIE_SECURE === 'true';
  const app = express();
  app.disable('x-powered-by');
  if (process.env.TRUST_PROXY === 'true') app.set('trust proxy', 1);

  // ---------- Prepared statements ----------
  const stmt = {
    insertUser: db.prepare('INSERT INTO users (username, password_hash) VALUES (?, ?)'),
    userByName: db.prepare('SELECT id, username, password_hash FROM users WHERE username = ?'),
    insertSession: db.prepare('INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)'),
    sessionUser: db.prepare(`
      SELECT u.id, u.username, s.expires_at
      FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.id = ?`),
    deleteSession: db.prepare('DELETE FROM sessions WHERE id = ?'),
    deleteExpired: db.prepare('DELETE FROM sessions WHERE expires_at < ?'),
    listNotes: db.prepare(`
      SELECT id, title, substr(content, 1, 140) AS preview, created_at, updated_at
      FROM notes WHERE user_id = ? ORDER BY updated_at DESC, id DESC`),
    getNote: db.prepare(
      'SELECT id, title, content, created_at, updated_at FROM notes WHERE id = ? AND user_id = ?'
    ),
    insertNote: db.prepare('INSERT INTO notes (user_id, title, content) VALUES (?, ?, ?)'),
    updateNote: db.prepare(`
      UPDATE notes SET title = ?, content = ?, updated_at = datetime('now')
      WHERE id = ? AND user_id = ?`),
    deleteNote: db.prepare('DELETE FROM notes WHERE id = ? AND user_id = ?'),
  };

  stmt.deleteExpired.run(Date.now());
  const cleanup = setInterval(() => stmt.deleteExpired.run(Date.now()), 60 * 60 * 1000);
  cleanup.unref();

  // ---------- Helpers ----------
  function hashSessionId(token) {
    // Only a hash of the token is stored, so a leaked database cannot be used to log in.
    return crypto.createHash('sha256').update(token).digest('hex');
  }

  function startSession(res, userId) {
    const token = crypto.randomBytes(32).toString('base64url');
    stmt.insertSession.run(hashSessionId(token), userId, Date.now() + SESSION_TTL_MS);
    res.cookie(SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: secureCookies,
      maxAge: SESSION_TTL_MS,
      path: '/',
    });
  }

  function clearSessionCookie(res) {
    res.clearCookie(SESSION_COOKIE, { httpOnly: true, sameSite: 'lax', secure: secureCookies, path: '/' });
  }

  function readCredentials(body) {
    const username = typeof body?.username === 'string' ? body.username.trim() : '';
    const password = typeof body?.password === 'string' ? body.password : '';
    return { username, password };
  }

  function readNote(body) {
    const title = typeof body?.title === 'string' ? body.title.trim() : '';
    const content = typeof body?.content === 'string' ? body.content : '';
    if (!title) return { error: 'Title is required.' };
    if (title.length > MAX_TITLE) return { error: `Title must be at most ${MAX_TITLE} characters.` };
    if (content.length > MAX_CONTENT) return { error: `Note must be at most ${MAX_CONTENT} characters.` };
    return { title, content };
  }

  function noteId(req) {
    const id = Number(req.params.id);
    return Number.isInteger(id) && id > 0 ? id : null;
  }

  const loginFailures = new Map(); // ip -> { count, resetAt }
  function tooManyFailures(ip) {
    const entry = loginFailures.get(ip);
    if (!entry) return false;
    if (entry.resetAt < Date.now()) {
      loginFailures.delete(ip);
      return false;
    }
    return entry.count >= LOGIN_MAX_FAILURES;
  }
  function recordFailure(ip) {
    const now = Date.now();
    const entry = loginFailures.get(ip);
    if (!entry || entry.resetAt < now) loginFailures.set(ip, { count: 1, resetAt: now + LOGIN_WINDOW_MS });
    else entry.count += 1;
  }

  // A real hash to compare against when the username doesn't exist, so response
  // time doesn't reveal which usernames are registered.
  const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 10);

  // ---------- Middleware ----------
  app.use((req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'same-origin',
      'Content-Security-Policy':
        "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
    });
    next();
  });

  app.use(express.json({ limit: '200kb' }));

  // CSRF protection: POST/PUT/PATCH API calls must be JSON. Browsers can't send a
  // cross-site JSON request (or any DELETE) with cookies without a CORS preflight,
  // which this server never allows.
  app.use('/api', (req, res, next) => {
    if (['POST', 'PUT', 'PATCH'].includes(req.method) && !req.is('application/json')) {
      return res.status(415).json({ error: 'Requests must use Content-Type: application/json.' });
    }
    next();
  });

  // Load the logged-in user (if any) from the session cookie.
  app.use((req, res, next) => {
    const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
    req.user = null;
    if (token) {
      const id = hashSessionId(token);
      const row = stmt.sessionUser.get(id);
      if (row && row.expires_at > Date.now()) {
        req.user = { id: row.id, username: row.username };
        req.sessionId = id;
      } else if (row) {
        stmt.deleteSession.run(id);
      }
    }
    next();
  });

  function requireAuth(req, res, next) {
    if (!req.user) return res.status(401).json({ error: 'Please log in.' });
    next();
  }

  // ---------- Auth routes ----------
  app.post('/api/signup', (req, res) => {
    const { username, password } = readCredentials(req.body);
    if (!USERNAME_RE.test(username)) {
      return res.status(400).json({
        error: 'Username must be 3-32 characters: letters, numbers, dots, dashes or underscores.',
      });
    }
    if (password.length < 8 || password.length > 72) {
      return res.status(400).json({ error: 'Password must be between 8 and 72 characters.' });
    }
    if (stmt.userByName.get(username)) {
      return res.status(409).json({ error: 'That username is already taken.' });
    }
    const hash = bcrypt.hashSync(password, 12);
    const info = stmt.insertUser.run(username, hash);
    const userId = Number(info.lastInsertRowid);
    startSession(res, userId);
    res.status(201).json({ user: { id: userId, username } });
  });

  app.post('/api/login', (req, res) => {
    const ip = req.ip || 'unknown';
    if (tooManyFailures(ip)) {
      return res.status(429).json({ error: 'Too many failed attempts. Try again in 15 minutes.' });
    }
    const { username, password } = readCredentials(req.body);
    const user = username ? stmt.userByName.get(username) : undefined;
    const ok = bcrypt.compareSync(password, user ? user.password_hash : DUMMY_HASH);
    if (!user || !ok) {
      recordFailure(ip);
      return res.status(401).json({ error: 'Wrong username or password.' });
    }
    loginFailures.delete(ip);
    if (req.sessionId) stmt.deleteSession.run(req.sessionId);
    startSession(res, user.id);
    res.json({ user: { id: user.id, username: user.username } });
  });

  app.post('/api/logout', (req, res) => {
    if (req.sessionId) stmt.deleteSession.run(req.sessionId);
    clearSessionCookie(res);
    res.json({ ok: true });
  });

  app.get('/api/me', (req, res) => {
    res.json({ user: req.user });
  });

  // ---------- Notes routes (always scoped to the logged-in user) ----------
  app.get('/api/notes', requireAuth, (req, res) => {
    res.json({ notes: stmt.listNotes.all(req.user.id) });
  });

  app.post('/api/notes', requireAuth, (req, res) => {
    const note = readNote(req.body);
    if (note.error) return res.status(400).json({ error: note.error });
    const info = stmt.insertNote.run(req.user.id, note.title, note.content);
    res.status(201).json({ note: stmt.getNote.get(Number(info.lastInsertRowid), req.user.id) });
  });

  app.get('/api/notes/:id', requireAuth, (req, res) => {
    const id = noteId(req);
    const note = id && stmt.getNote.get(id, req.user.id);
    if (!note) return res.status(404).json({ error: 'Note not found.' });
    res.json({ note });
  });

  app.put('/api/notes/:id', requireAuth, (req, res) => {
    const id = noteId(req);
    if (!id) return res.status(404).json({ error: 'Note not found.' });
    const note = readNote(req.body);
    if (note.error) return res.status(400).json({ error: note.error });
    const info = stmt.updateNote.run(note.title, note.content, id, req.user.id);
    if (info.changes === 0) return res.status(404).json({ error: 'Note not found.' });
    res.json({ note: stmt.getNote.get(id, req.user.id) });
  });

  app.delete('/api/notes/:id', requireAuth, (req, res) => {
    const id = noteId(req);
    const info = id ? stmt.deleteNote.run(id, req.user.id) : { changes: 0 };
    if (info.changes === 0) return res.status(404).json({ error: 'Note not found.' });
    res.json({ ok: true });
  });

  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found.' }));

  // ---------- Web page ----------
  app.use(express.static(path.join(__dirname, '..', 'public')));

  // ---------- Errors ----------
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON.' });
    if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Request is too large.' });
    console.error(err);
    res.status(500).json({ error: 'Something went wrong.' });
  });

  return app;
}

module.exports = { createApp };
