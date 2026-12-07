const express = require('express');
const session = require('express-session');
const bcrypt = require('bcryptjs');
const path = require('path');
const db = require('./db');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());
app.use(session({
  secret: process.env.SESSION_SECRET || 'change-this-secret',
  resave: false,
  saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: 'lax', maxAge: 7 * 24 * 3600 * 1000 }
}));
app.use(express.static(path.join(__dirname, 'public')));

const requireAuth = (req, res, next) =>
  req.session.user ? next() : res.status(401).json({ error: 'Please log in' });
const requireAdmin = (req, res, next) =>
  req.session.user && req.session.user.isAdmin ? next() : res.status(403).json({ error: 'Admins only' });

// ---- Auth ----
app.post('/api/signup', (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  const password = String(req.body.password || '');
  if (!/^\S+@\S+\.\S+$/.test(email)) return res.status(400).json({ error: 'Invalid email' });
  if (password.length < 6) return res.status(400).json({ error: 'Password must be at least 6 characters' });
  if (db.prepare('SELECT id FROM users WHERE email = ?').get(email))
    return res.status(409).json({ error: 'Email already registered' });
  const info = db.prepare('INSERT INTO users (email, password_hash) VALUES (?, ?)')
    .run(email, bcrypt.hashSync(password, 10));
  req.session.user = { id: info.lastInsertRowid, email, isAdmin: false };
  res.json(req.session.user);
});

app.post('/api/login', (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
  if (!user || !bcrypt.compareSync(String(req.body.password || ''), user.password_hash))
    return res.status(401).json({ error: 'Wrong email or password' });
  req.session.user = { id: user.id, email: user.email, isAdmin: !!user.is_admin };
  res.json(req.session.user);
});

app.post('/api/logout', (req, res) => req.session.destroy(() => res.json({ ok: true })));
app.get('/api/me', (req, res) => res.json(req.session.user || null));

// ---- Slots ----
app.get('/api/slots/available', requireAuth, (req, res) => {
  res.json(db.prepare(`
    SELECT s.* FROM slots s LEFT JOIN bookings b ON b.slot_id = s.id
    WHERE b.id IS NULL AND s.start_time > ? ORDER BY s.start_time`).all(new Date().toISOString()));
});

// ---- Bookings (user) ----
app.post('/api/bookings', requireAuth, (req, res) => {
  const slotId = Number(req.body.slotId);
  const slot = db.prepare('SELECT * FROM slots WHERE id = ?').get(slotId);
  if (!slot) return res.status(404).json({ error: 'Slot not found' });
  if (slot.start_time <= new Date().toISOString()) return res.status(400).json({ error: 'Slot is in the past' });
  try {
    const info = db.prepare('INSERT INTO bookings (user_id, slot_id) VALUES (?, ?)').run(req.session.user.id, slotId);
    res.json({ id: info.lastInsertRowid });
  } catch (e) {
    res.status(409).json({ error: 'Slot already booked' });
  }
});

app.get('/api/bookings/mine', requireAuth, (req, res) => {
  res.json(db.prepare(`
    SELECT b.id, s.start_time, s.end_time FROM bookings b JOIN slots s ON s.id = b.slot_id
    WHERE b.user_id = ? ORDER BY s.start_time`).all(req.session.user.id));
});

app.delete('/api/bookings/:id', requireAuth, (req, res) => {
  const b = db.prepare('SELECT * FROM bookings WHERE id = ?').get(Number(req.params.id));
  if (!b) return res.status(404).json({ error: 'Booking not found' });
  if (b.user_id !== req.session.user.id && !req.session.user.isAdmin)
    return res.status(403).json({ error: 'Not your booking' });
  db.prepare('DELETE FROM bookings WHERE id = ?').run(b.id);
  res.json({ ok: true });
});

// ---- Admin ----
app.get('/api/admin/bookings', requireAdmin, (req, res) => {
  res.json(db.prepare(`
    SELECT b.id, u.email, s.start_time, s.end_time FROM bookings b
    JOIN users u ON u.id = b.user_id JOIN slots s ON s.id = b.slot_id ORDER BY s.start_time`).all());
});

app.get('/api/admin/slots', requireAdmin, (req, res) => {
  res.json(db.prepare(`
    SELECT s.*, u.email AS booked_by FROM slots s
    LEFT JOIN bookings b ON b.slot_id = s.id LEFT JOIN users u ON u.id = b.user_id
    ORDER BY s.start_time`).all());
});

app.post('/api/admin/slots', requireAdmin, (req, res) => {
  const start = new Date(req.body.start), end = new Date(req.body.end);
  if (isNaN(start) || isNaN(end) || end <= start)
    return res.status(400).json({ error: 'End must be after start' });
  try {
    const info = db.prepare('INSERT INTO slots (start_time, end_time) VALUES (?, ?)')
      .run(start.toISOString(), end.toISOString());
    res.json({ id: info.lastInsertRowid });
  } catch (e) {
    res.status(409).json({ error: 'A slot with that start time already exists' });
  }
});

app.delete('/api/admin/slots/:id', requireAdmin, (req, res) => {
  const info = db.prepare('DELETE FROM slots WHERE id = ?').run(Number(req.params.id));
  if (!info.changes) return res.status(404).json({ error: 'Slot not found' });
  res.json({ ok: true });
});

app.listen(PORT, '0.0.0.0', () => console.log(`Booking app running on http://localhost:${PORT}`));
