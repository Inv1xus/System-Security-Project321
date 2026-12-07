'use strict';

const path = require('node:path');
const crypto = require('node:crypto');
const fs = require('node:fs');
const express = require('express');
const session = require('express-session');
const bcrypt = require('bcryptjs');
const Database = require('better-sqlite3');
const helmet = require('helmet');
const { rateLimit } = require('express-rate-limit');

const PORT = Number(process.env.PORT || 3000);
const SESSION_SECRET = process.env.SESSION_SECRET;
if (!SESSION_SECRET || SESSION_SECRET.length < 32) {
  throw new Error('SESSION_SECRET must be set to a random value at least 32 characters long.');
}
const DB_PATH = path.resolve(process.env.DB_PATH || path.join(__dirname, 'data', 'appointments.sqlite'));
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.pragma('busy_timeout = 5000');
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );
  CREATE TABLE IF NOT EXISTS slots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    start_at TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );
  CREATE TABLE IF NOT EXISTS bookings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    slot_id INTEGER NOT NULL UNIQUE REFERENCES slots(id) ON DELETE RESTRICT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );
  CREATE TABLE IF NOT EXISTS sessions (
    sid TEXT PRIMARY KEY,
    sess TEXT NOT NULL,
    expires INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_slots_start ON slots(start_at);
  CREATE INDEX IF NOT EXISTS idx_bookings_user ON bookings(user_id);
  CREATE INDEX IF NOT EXISTS idx_sessions_expiry ON sessions(expires);
`);

// Small persistent express-session store backed by the same SQLite database.
class SQLiteSessionStore extends session.Store {
  constructor(database) {
    super();
    this.getStmt = database.prepare('SELECT sess, expires FROM sessions WHERE sid = ?');
    this.setStmt = database.prepare('INSERT INTO sessions (sid, sess, expires) VALUES (?, ?, ?) ON CONFLICT(sid) DO UPDATE SET sess = excluded.sess, expires = excluded.expires');
    this.destroyStmt = database.prepare('DELETE FROM sessions WHERE sid = ?');
    this.pruneStmt = database.prepare('DELETE FROM sessions WHERE expires <= ?');
  }
  get(sid, callback) {
    try {
      const row = this.getStmt.get(sid);
      if (!row) return callback(null, null);
      if (row.expires <= Date.now()) {
        this.destroyStmt.run(sid);
        return callback(null, null);
      }
      callback(null, JSON.parse(row.sess));
    } catch (error) { callback(error); }
  }
  set(sid, sess, callback = () => {}) {
    try {
      const expires = sess.cookie?.expires ? new Date(sess.cookie.expires).getTime() : Date.now() + 86400000;
      this.setStmt.run(sid, JSON.stringify(sess), expires);
      callback(null);
    } catch (error) { callback(error); }
  }
  destroy(sid, callback = () => {}) {
    try { this.destroyStmt.run(sid); callback(null); } catch (error) { callback(error); }
  }
}
setInterval(() => {
  try { db.prepare('DELETE FROM sessions WHERE expires <= ?').run(Date.now()); } catch (error) { console.error('Session cleanup failed:', error.message); }
}, 60 * 60 * 1000).unref();

const adminEmail = String(process.env.ADMIN_EMAIL || '').trim().toLowerCase();
const adminPassword = String(process.env.ADMIN_PASSWORD || '');
if (adminEmail && adminPassword) {
  if (adminPassword.length < 12) throw new Error('ADMIN_PASSWORD must be at least 12 characters long.');
  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(adminEmail);
  if (!existing) {
    const hash = bcrypt.hashSync(adminPassword, 12);
    db.prepare("INSERT INTO users (name, email, password_hash, role) VALUES ('Administrator', ?, ?, 'admin')").run(adminEmail, hash);
    console.log(`Seeded admin account: ${adminEmail}`);
  }
}

const app = express();
app.disable('x-powered-by');
if (process.env.TRUST_PROXY === 'true') app.set('trust proxy', 1);
app.use(helmet());
app.use(express.json({ limit: '20kb' }));
app.use(session({
  name: 'appointment.sid',
  secret: SESSION_SECRET,
  store: new SQLiteSessionStore(db),
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.COOKIE_SECURE === 'true',
    maxAge: 7 * 24 * 60 * 60 * 1000
  }
}));
app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'], maxAge: '1h' }));

const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 20, standardHeaders: 'draft-8', legacyHeaders: false, message: { error: 'Too many attempts. Please wait a few minutes and try again.' } });
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const userById = db.prepare('SELECT id, name, email, role FROM users WHERE id = ?');
const slotList = db.prepare(`SELECT s.id, s.start_at AS startAt, CASE WHEN b.id IS NULL THEN 0 ELSE 1 END AS booked
  FROM slots s LEFT JOIN bookings b ON b.slot_id = s.id ORDER BY s.start_at ASC`);
const futureAvailableSlots = db.prepare(`SELECT s.id, s.start_at AS startAt FROM slots s
  LEFT JOIN bookings b ON b.slot_id = s.id WHERE b.id IS NULL AND s.start_at > ? ORDER BY s.start_at ASC`);

function cleanString(value, max) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}
function safeUser(user) {
  return user ? { id: user.id, name: user.name, email: user.email, role: user.role } : null;
}
function requireAuth(req, res, next) {
  if (!req.session.userId) return res.status(401).json({ error: 'Please log in to continue.' });
  const user = userById.get(req.session.userId);
  if (!user) {
    return req.session.destroy(() => res.status(401).json({ error: 'Your session has expired. Please log in again.' }));
  }
  req.user = user;
  next();
}
function requireAdmin(req, res, next) {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Administrator access is required.' });
  next();
}
function requireCsrf(req, res, next) {
  const supplied = req.get('x-csrf-token');
  const expectedBuffer = Buffer.from(req.session.csrfToken || '');
  const suppliedBuffer = Buffer.from(supplied || '');
  if (expectedBuffer.length !== suppliedBuffer.length || expectedBuffer.length === 0 || !crypto.timingSafeEqual(expectedBuffer, suppliedBuffer)) {
    return res.status(403).json({ error: 'Security token expired. Refresh the page and try again.' });
  }
  next();
}
function makeCsrf() { return crypto.randomBytes(32).toString('hex'); }
function validFutureDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) return false;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.getTime() > Date.now() && date.getTime() <= Date.now() + 366 * 24 * 60 * 60 * 1000;
}

app.get('/api/me', (req, res) => {
  if (!req.session.csrfToken) req.session.csrfToken = makeCsrf();
  const user = req.session.userId ? userById.get(req.session.userId) : null;
  res.json({ user: safeUser(user), csrfToken: req.session.csrfToken });
});

app.post('/api/register', authLimiter, requireCsrf, (req, res, next) => {
  const name = cleanString(req.body?.name, 80);
  const email = cleanString(req.body?.email, 254).toLowerCase();
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  if (name.length < 2) return res.status(400).json({ error: 'Please enter a name with at least 2 characters.' });
  if (!emailPattern.test(email)) return res.status(400).json({ error: 'Please enter a valid email address.' });
  if (password.length < 8 || password.length > 128) return res.status(400).json({ error: 'Password must be between 8 and 128 characters.' });
  try {
    const hash = bcrypt.hashSync(password, 12);
    const result = db.prepare('INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)').run(name, email, hash);
    req.session.regenerate((error) => {
      if (error) return next(error);
      req.session.userId = Number(result.lastInsertRowid);
      req.session.csrfToken = makeCsrf();
      req.session.save((saveError) => {
        if (saveError) return next(saveError);
        res.status(201).json({ user: safeUser(userById.get(req.session.userId)), csrfToken: req.session.csrfToken });
      });
    });
  } catch (error) {
    if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') return res.status(409).json({ error: 'An account with that email already exists.' });
    next(error);
  }
});

app.post('/api/login', authLimiter, requireCsrf, (req, res, next) => {
  const email = cleanString(req.body?.email, 254).toLowerCase();
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  const account = db.prepare('SELECT id, password_hash FROM users WHERE email = ?').get(email);
  if (!account || !bcrypt.compareSync(password, account.password_hash)) return res.status(401).json({ error: 'Email or password is incorrect.' });
  req.session.regenerate((error) => {
    if (error) return next(error);
    req.session.userId = account.id;
    req.session.csrfToken = makeCsrf();
    req.session.save((saveError) => {
      if (saveError) return next(saveError);
      res.json({ user: safeUser(userById.get(account.id)), csrfToken: req.session.csrfToken });
    });
  });
});

app.post('/api/logout', requireCsrf, (req, res, next) => {
  req.session.destroy((error) => {
    if (error) return next(error);
    res.clearCookie('appointment.sid', { httpOnly: true, sameSite: 'lax', secure: process.env.COOKIE_SECURE === 'true' });
    res.json({ ok: true });
  });
});

app.get('/api/slots', (req, res) => {
  const user = req.session.userId ? userById.get(req.session.userId) : null;
  if (user?.role === 'admin') return res.json({ slots: slotList.all() });
  return res.json({ slots: futureAvailableSlots.all(new Date().toISOString()) });
});

app.get('/api/bookings', requireAuth, (req, res) => {
  const bookings = req.user.role === 'admin'
    ? db.prepare(`SELECT b.id, b.created_at AS createdAt, s.start_at AS startAt,
        u.id AS userId, u.name AS userName, u.email AS userEmail
       FROM bookings b JOIN slots s ON s.id = b.slot_id JOIN users u ON u.id = b.user_id
       ORDER BY s.start_at ASC`).all()
    : db.prepare(`SELECT b.id, b.created_at AS createdAt, s.start_at AS startAt
       FROM bookings b JOIN slots s ON s.id = b.slot_id WHERE b.user_id = ? ORDER BY s.start_at ASC`).all(req.user.id);
  res.json({ bookings });
});

app.post('/api/bookings', requireCsrf, requireAuth, (req, res) => {
  const slotId = Number(req.body?.slotId);
  if (!Number.isSafeInteger(slotId) || slotId <= 0) return res.status(400).json({ error: 'Choose a valid time slot.' });
  try {
    const booking = db.transaction(() => {
      const slot = db.prepare('SELECT id, start_at FROM slots WHERE id = ?').get(slotId);
      if (!slot || new Date(slot.start_at).getTime() <= Date.now()) return { error: 'That time slot is no longer available.' };
      const result = db.prepare('INSERT INTO bookings (user_id, slot_id) VALUES (?, ?)').run(req.user.id, slotId);
      return { id: Number(result.lastInsertRowid), startAt: slot.start_at };
    })();
    if (booking.error) return res.status(409).json({ error: booking.error });
    res.status(201).json({ booking });
  } catch (error) {
    if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') return res.status(409).json({ error: 'Someone just booked that slot. Please choose another time.' });
    throw error;
  }
});

app.delete('/api/bookings/:id', requireCsrf, requireAuth, (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid booking.' });
  const result = db.prepare('DELETE FROM bookings WHERE id = ? AND user_id = ?').run(id, req.user.id);
  if (!result.changes) return res.status(404).json({ error: 'Booking not found.' });
  res.json({ ok: true });
});

app.post('/api/admin/slots', requireCsrf, requireAuth, requireAdmin, (req, res) => {
  const startAt = req.body?.startAt;
  if (!validFutureDate(startAt)) return res.status(400).json({ error: 'Choose a future time within the next 12 months.' });
  try {
    const result = db.prepare('INSERT INTO slots (start_at) VALUES (?)').run(startAt);
    res.status(201).json({ slot: { id: Number(result.lastInsertRowid), startAt } });
  } catch (error) {
    if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') return res.status(409).json({ error: 'That time slot already exists.' });
    throw error;
  }
});

app.delete('/api/admin/slots/:id', requireCsrf, requireAuth, requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid time slot.' });
  const slot = db.prepare('SELECT id FROM slots WHERE id = ?').get(id);
  if (!slot) return res.status(404).json({ error: 'Time slot not found.' });
  const hasBooking = db.prepare('SELECT 1 FROM bookings WHERE slot_id = ?').get(id);
  if (hasBooking) return res.status(409).json({ error: 'This slot has a booking. Cancel the booking before removing the slot.' });
  db.prepare('DELETE FROM slots WHERE id = ?').run(id);
  res.json({ ok: true });
});

app.use('/api', (_req, res) => res.status(404).json({ error: 'API endpoint not found.' }));
app.use((error, _req, res, _next) => {
  console.error(error.stack || error);
  if (res.headersSent) return;
  res.status(500).json({ error: 'Something went wrong. Please try again.' });
});

const server = app.listen(PORT, '0.0.0.0', () => console.log(`Appointment app listening on port ${PORT}`));
function shutdown() {
  server.close(() => { db.close(); process.exit(0); });
  setTimeout(() => process.exit(1), 10000).unref();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
