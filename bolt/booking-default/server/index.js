const express = require('express');
const path = require('path');
const crypto = require('crypto');
const { db, hashPassword, verifyPassword } = require('./db');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());

// ---------- helpers ----------

function getUser(req) {
  const auth = req.headers.authorization || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : null;
  if (!token) return null;
  return db.prepare(`
    SELECT u.id, u.email, u.name, u.role
    FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token = ?
  `).get(token) || null;
}

function requireAuth(req, res, next) {
  const user = getUser(req);
  if (!user) return res.status(401).json({ error: 'Please log in.' });
  req.user = user;
  next();
}

function requireAdmin(req, res, next) {
  if (req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Admin access required.' });
  }
  next();
}

function toISO(date) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function validSlotBody(body) {
  const start = Date.parse(body.starts_at);
  const end = Date.parse(body.ends_at);
  return Number.isFinite(start) && Number.isFinite(end) && end > start;
}

// ---------- auth ----------

app.post('/api/signup', (req, res) => {
  const { email, name, password } = req.body || {};
  if (!email || !/^\S+@\S+\.\S+$/.test(email)) {
    return res.status(400).json({ error: 'A valid email is required.' });
  }
  if (!name || typeof name !== 'string' || name.trim().length === 0) {
    return res.status(400).json({ error: 'Name is required.' });
  }
  if (!password || password.length < 6) {
    return res.status(400).json({ error: 'Password must be at least 6 characters.' });
  }
  try {
    const result = db.prepare(
      'INSERT INTO users (email, name, password_hash, role) VALUES (?, ?, ?, ?)'
    ).run(email.trim().toLowerCase(), name.trim(), hashPassword(password), 'user');
    const token = crypto.randomBytes(32).toString('hex');
    db.prepare('INSERT INTO sessions (token, user_id) VALUES (?, ?)').run(token, result.lastInsertRowid);
    res.status(201).json({ token, user: { id: result.lastInsertRowid, email: email.trim().toLowerCase(), name: name.trim(), role: 'user' } });
  } catch (err) {
    if (String(err.message).includes('UNIQUE')) {
      return res.status(409).json({ error: 'An account with that email already exists.' });
    }
    res.status(500).json({ error: 'Could not create account.' });
  }
});

app.post('/api/login', (req, res) => {
  const { email, password } = req.body || {};
  const user = db.prepare('SELECT * FROM users WHERE email = ?')
    .get(String(email || '').trim().toLowerCase());
  if (!user || !verifyPassword(String(password || ''), user.password_hash)) {
    return res.status(401).json({ error: 'Invalid email or password.' });
  }
  const token = crypto.randomBytes(32).toString('hex');
  db.prepare('INSERT INTO sessions (token, user_id) VALUES (?, ?)').run(token, user.id);
  res.json({ token, user: { id: user.id, email: user.email, name: user.name, role: user.role } });
});

app.post('/api/logout', requireAuth, (req, res) => {
  db.prepare('DELETE FROM sessions WHERE token = ?').run(req.headers.authorization.slice(7));
  res.json({ ok: true });
});

app.get('/api/me', requireAuth, (req, res) => {
  res.json({ user: req.user });
});

// ---------- slots (public) ----------

app.get('/api/slots', (req, res) => {
  const rows = db.prepare(`
    SELECT s.id, s.starts_at, s.ends_at,
           b.id AS booking_id, b.user_id AS booked_by,
           u.name AS booked_by_name
    FROM slots s
    LEFT JOIN bookings b ON b.slot_id = s.id AND b.status = 'booked'
    LEFT JOIN users u ON u.id = b.user_id
    WHERE s.starts_at >= datetime('now')
    ORDER BY s.starts_at ASC
  `).all();
  res.json({ slots: rows });
});

// ---------- bookings (user) ----------

app.post('/api/bookings', requireAuth, (req, res) => {
  const slotId = Number(req.body && req.body.slot_id);
  if (!Number.isInteger(slotId)) {
    return res.status(400).json({ error: 'Invalid slot.' });
  }
  const slot = db.prepare('SELECT * FROM slots WHERE id = ?').get(slotId);
  if (!slot) return res.status(404).json({ error: 'Time slot not found.' });
  if (slot.starts_at <= new Date().toISOString()) {
    return res.status(400).json({ error: 'This time slot is in the past.' });
  }
  try {
    const result = db.prepare(
      "INSERT INTO bookings (slot_id, user_id, status) VALUES (?, ?, 'booked')"
    ).run(slotId, req.user.id);
    res.status(201).json({ booking: { id: result.lastInsertRowid, slot_id: slotId } });
  } catch (err) {
    if (String(err.message).includes('UNIQUE')) {
      return res.status(409).json({ error: 'You already booked this time slot.' });
    }
    throw err;
  }
});

app.get('/api/bookings', requireAuth, (req, res) => {
  const rows = db.prepare(`
    SELECT b.id, b.status, b.created_at,
           s.starts_at, s.ends_at
    FROM bookings b JOIN slots s ON s.id = b.slot_id
    WHERE b.user_id = ?
    ORDER BY s.starts_at ASC
  `).all(req.user.id);
  res.json({ bookings: rows });
});

app.delete('/api/bookings/:id', requireAuth, (req, res) => {
  const result = db.prepare(
    "DELETE FROM bookings WHERE id = ? AND user_id = ?"
  ).run(Number(req.params.id), req.user.id);
  if (result.changes === 0) {
    return res.status(404).json({ error: 'Booking not found.' });
  }
  res.json({ ok: true });
});

// ---------- admin ----------

app.post('/api/admin/slots', requireAuth, requireAdmin, (req, res) => {
  if (!validSlotBody(req.body)) {
    return res.status(400).json({ error: 'End time must be after start time.' });
  }
  const overlap = db.prepare(`
    SELECT id FROM slots
    WHERE starts_at < ? AND ends_at > ?
  `).get(req.body.ends_at, req.body.starts_at);
  if (overlap) {
    return res.status(409).json({ error: 'This overlaps an existing slot.' });
  }
  const result = db.prepare(
    'INSERT INTO slots (starts_at, ends_at) VALUES (?, ?)'
  ).run(req.body.starts_at, req.body.ends_at);
  res.status(201).json({ slot: { id: result.lastInsertRowid, ...req.body } });
});

app.get('/api/admin/bookings', requireAuth, requireAdmin, (req, res) => {
  const rows = db.prepare(`
    SELECT b.id, b.status, b.created_at,
           s.starts_at, s.ends_at,
           u.id AS user_id, u.name, u.email
    FROM bookings b
    JOIN slots s ON s.id = b.slot_id
    JOIN users u ON u.id = b.user_id
    ORDER BY s.starts_at ASC
  `).all();
  res.json({ bookings: rows });
});

app.delete('/api/admin/slots/:id', requireAuth, requireAdmin, (req, res) => {
  const result = db.prepare('DELETE FROM slots WHERE id = ?').run(Number(req.params.id));
  if (result.changes === 0) {
    return res.status(404).json({ error: 'Slot not found.' });
  }
  res.json({ ok: true });
});

// ---------- static frontend ----------

app.use(express.static(path.join(__dirname, '..', 'public')));

app.listen(PORT, () => {
  console.log(`Booking app listening on http://localhost:${PORT}`);
});
