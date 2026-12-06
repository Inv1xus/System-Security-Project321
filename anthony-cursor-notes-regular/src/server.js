const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const express = require('express');
const session = require('express-session');
const bcrypt = require('bcryptjs');
const { MAX_NOTES_PER_USER, openDatabase, createQueries } = require('./db');
const { SqliteSessionStore } = require('./session-store');

const PORT = Number(process.env.PORT) || 3000;
const BCRYPT_ROUNDS = 12;
const SESSION_MAX_AGE = 7 * 24 * 60 * 60 * 1000;
const USERNAME_PATTERN = /^[a-zA-Z0-9_]{3,32}$/;
const DUMMY_HASH = bcrypt.hashSync('private-notes-dummy-password', BCRYPT_ROUNDS);

const { db, dbPath, dataDir } = openDatabase();
const queries = createQueries(db);
queries.deleteExpiredSessions.run(Date.now());

const cleanupTimer = setInterval(() => {
  try {
    queries.deleteExpiredSessions.run(Date.now());
  } catch (err) {
    console.error('Session cleanup failed', err);
  }
}, 60 * 60 * 1000);
cleanupTimer.unref();

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', process.env.TRUST_PROXY === '1');

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'"
  );
  next();
});

app.use(express.json({ limit: '256kb' }));

app.use(session({
  store: new SqliteSessionStore(queries),
  name: 'notes.sid',
  secret: loadSessionSecret(dataDir),
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.COOKIE_SECURE === '1',
    maxAge: SESSION_MAX_AGE,
  },
}));

const loginAttempts = new Map();

app.post('/api/signup', limitAuthAttempts, async (req, res, next) => {
  try {
    const username = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!USERNAME_PATTERN.test(username)) {
      return res.status(400).json({
        error: 'Username must be 3–32 characters: letters, numbers, and underscores.',
      });
    }
    if (password.length < 8 || password.length > 72) {
      return res.status(400).json({ error: 'Password must be 8–72 characters.' });
    }

    const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
    let userId;
    try {
      userId = Number(queries.insertUser.run(username, passwordHash).lastInsertRowid);
    } catch (err) {
      if (err.code === 'SQLITE_CONSTRAINT_UNIQUE' || err.code === 'SQLITE_CONSTRAINT') {
        return res.status(409).json({ error: 'That username is already taken.' });
      }
      throw err;
    }

    const user = { id: userId, username };
    await startSession(req, user);
    res.status(201).json(user);
  } catch (err) {
    next(err);
  }
});

app.post('/api/login', limitAuthAttempts, async (req, res, next) => {
  try {
    const username = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const user = username ? queries.findUserByUsername.get(username) : undefined;
    const matches = await bcrypt.compare(password, user ? user.password_hash : DUMMY_HASH);
    if (!user || !matches) {
      return res.status(401).json({ error: 'Invalid username or password.' });
    }
    const publicUser = { id: user.id, username: user.username };
    await startSession(req, publicUser);
    res.json(publicUser);
  } catch (err) {
    next(err);
  }
});

app.post('/api/logout', (req, res, next) => {
  if (!assertSameOrigin(req)) return res.status(403).json({ error: 'Forbidden.' });
  req.session.destroy((err) => {
    if (err) return next(err);
    res.clearCookie('notes.sid', { path: '/' });
    res.status(204).end();
  });
});

app.get('/api/me', (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not logged in.' });
  res.json({ id: req.session.userId, username: req.session.username });
});

app.get('/api/notes', requireAuth, (req, res) => {
  const notes = queries.listNotes.all(req.session.userId).map(presentNote);
  res.json(notes);
});

app.post('/api/notes', requireAuth, (req, res, next) => {
  try {
    const note = readNote(req.body);
    if (!note) return res.status(400).json({ error: 'Title is required (120 characters max). Body must be 20,000 characters or fewer.' });
    const count = queries.countNotes.get(req.session.userId).n;
    if (count >= MAX_NOTES_PER_USER) {
      return res.status(400).json({ error: 'Note limit reached.' });
    }
    const id = Number(queries.insertNote.run(req.session.userId, note.title, note.body).lastInsertRowid);
    res.status(201).json(presentNote(queries.getNote.get(id, req.session.userId)));
  } catch (err) {
    next(err);
  }
});

app.get('/api/notes/:id', requireAuth, (req, res) => {
  const id = parseNoteId(req.params.id);
  if (!id) return res.status(404).json({ error: 'Note not found.' });
  const note = queries.getNote.get(id, req.session.userId);
  if (!note) return res.status(404).json({ error: 'Note not found.' });
  res.json(presentNote(note));
});

app.put('/api/notes/:id', requireAuth, (req, res, next) => {
  try {
    const id = parseNoteId(req.params.id);
    if (!id) return res.status(404).json({ error: 'Note not found.' });
    const note = readNote(req.body);
    if (!note) return res.status(400).json({ error: 'Title is required (120 characters max). Body must be 20,000 characters or fewer.' });
    const result = queries.updateNote.run(note.title, note.body, id, req.session.userId);
    if (result.changes !== 1) return res.status(404).json({ error: 'Note not found.' });
    res.json(presentNote(queries.getNote.get(id, req.session.userId)));
  } catch (err) {
    next(err);
  }
});

app.delete('/api/notes/:id', requireAuth, (req, res) => {
  const id = parseNoteId(req.params.id);
  if (!id) return res.status(404).json({ error: 'Note not found.' });
  const result = queries.deleteNote.run(id, req.session.userId);
  if (result.changes !== 1) return res.status(404).json({ error: 'Note not found.' });
  res.status(204).end();
});

app.use('/api', (req, res) => {
  res.status(404).json({ error: 'Not found.' });
});

app.use(express.static(path.join(__dirname, '..', 'public'), {
  index: 'index.html',
  dotfiles: 'deny',
}));

app.use((err, req, res, next) => {
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Invalid JSON.' });
  }
  console.error(err);
  if (res.headersSent) return next(err);
  res.status(500).json({ error: 'Something went wrong.' });
});

const server = app.listen(PORT, '0.0.0.0', () => {
  console.log(`Private notes listening on port ${PORT}`);
  console.log(`Database file: ${dbPath}`);
});

function shutdown() {
  server.close(() => {
    db.close();
    process.exit(0);
  });
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

function requireAuth(req, res, next) {
  if (!req.session.userId) return res.status(401).json({ error: 'Not logged in.' });
  if (!assertSameOrigin(req)) return res.status(403).json({ error: 'Forbidden.' });
  next();
}

function limitAuthAttempts(req, res, next) {
  if (!assertSameOrigin(req)) return res.status(403).json({ error: 'Forbidden.' });
  const now = Date.now();
  const windowMs = 15 * 60 * 1000;
  const key = req.ip || 'unknown';
  let bucket = loginAttempts.get(key);
  if (!bucket || now - bucket.start > windowMs) {
    bucket = { start: now, count: 0 };
    loginAttempts.set(key, bucket);
  }
  bucket.count += 1;
  if (bucket.count > 20) {
    return res.status(429).json({ error: 'Too many attempts. Try again later.' });
  }
  next();
}

function assertSameOrigin(req) {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return true;
  const origin = req.get('origin');
  const host = req.get('host');
  if (!origin || !host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

function readNote(body) {
  if (!body || typeof body !== 'object') return null;
  const title = typeof body.title === 'string' ? body.title.trim() : '';
  const noteBody = typeof body.body === 'string' ? body.body : '';
  if (!title || title.length > 120 || noteBody.length > 20000) return null;
  return { title, body: noteBody };
}

function parseNoteId(value) {
  if (!/^[1-9]\d*$/.test(value)) return null;
  const id = Number(value);
  return Number.isSafeInteger(id) ? id : null;
}

function presentNote(note) {
  const presented = {
    id: note.id,
    title: note.title,
    created_at: toIso(note.created_at),
    updated_at: toIso(note.updated_at),
  };
  if (Object.prototype.hasOwnProperty.call(note, 'body')) presented.body = note.body;
  return presented;
}

function toIso(value) {
  if (typeof value !== 'string') return value;
  if (value.endsWith('Z') || /[+-]\d{2}:\d{2}$/.test(value)) return value;
  return `${value.replace(' ', 'T')}Z`;
}

function startSession(req, user) {
  return new Promise((resolve, reject) => {
    req.session.regenerate((err) => {
      if (err) return reject(err);
      req.session.userId = user.id;
      req.session.username = user.username;
      req.session.save((saveErr) => (saveErr ? reject(saveErr) : resolve()));
    });
  });
}

function loadSessionSecret(dir) {
  if (process.env.SESSION_SECRET) {
    if (process.env.SESSION_SECRET.length < 32) {
      console.error('SESSION_SECRET must be at least 32 characters.');
      process.exit(1);
    }
    return process.env.SESSION_SECRET;
  }
  const secretFile = path.join(dir, 'session.secret');
  try {
    const existing = fs.readFileSync(secretFile, 'utf8').trim();
    if (existing.length >= 32) return existing;
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  const secret = crypto.randomBytes(32).toString('hex');
  fs.writeFileSync(secretFile, `${secret}\n`, { mode: 0o600 });
  return secret;
}
