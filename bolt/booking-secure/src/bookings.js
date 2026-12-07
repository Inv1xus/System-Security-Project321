const express = require('express');
const router = express.Router();
const { db } = require('./db');
const { requireAuth, requireAdmin } = require('./auth');

function slotExists(id) {
  return db.prepare('SELECT id FROM slots WHERE id = ?').get(id) != null;
}

function bookedCount(slotId) {
  const row = db.prepare('SELECT COUNT(*) AS c FROM bookings WHERE slot_id = ?').get(slotId);
  return row ? row.c : 0;
}

// list the current user's bookings
router.get('/mine', requireAuth, (req, res) => {
  const rows = db
    .prepare(`
      SELECT b.id, b.slot_id, b.created_at, s.start_time, s.end_time
      FROM bookings b
      JOIN slots s ON s.id = b.slot_id
      WHERE b.user_id = ?
      ORDER BY s.start_time ASC
    `)
    .all(req.session.userId);
  return res.json({ bookings: rows });
});

// create a booking for the current user
router.post('/', requireAuth, (req, res) => {
  const slotId = Number((req.body || {}).slot_id);
  if (!Number.isInteger(slotId) || slotId < 1) {
    return res.status(400).json({ error: 'Choose a time slot.' });
  }
  if (!slotExists(slotId)) {
    return res.status(404).json({ error: 'That time slot no longer exists.' });
  }
  const slot = db.prepare('SELECT capacity, start_time FROM slots WHERE id = ?').get(slotId);
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const nowStr = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}T${pad(now.getHours())}:${pad(now.getMinutes())}`;
  if (slot.start_time <= nowStr) {
    return res.status(400).json({ error: 'That time slot is in the past.' });
  }
  if (bookedCount(slotId) >= slot.capacity) {
    return res.status(409).json({ error: 'That time slot is fully booked.' });
  }
  try {
    const info = db
      .prepare('INSERT INTO bookings (user_id, slot_id) VALUES (?, ?)')
      .run(req.session.userId, slotId);
    return res.json({ id: info.lastInsertRowid, slot_id: slotId });
  } catch (err) {
    if (err && err.code === 'SQLITE_CONSTRAINT_UNIQUE') {
      return res.status(409).json({ error: 'You already booked that slot.' });
    }
    throw err;
  }
});

// cancel a booking (user: own only; admin: any)
router.delete('/:id', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid booking id.' });
  const booking = db.prepare('SELECT user_id FROM bookings WHERE id = ?').get(id);
  if (!booking) return res.status(404).json({ error: 'Booking not found.' });
  const isAdmin = req.session.role === 'admin';
  if (!isAdmin && booking.user_id !== req.session.userId) {
    return res.status(403).json({ error: 'You can only cancel your own bookings.' });
  }
  db.prepare('DELETE FROM bookings WHERE id = ?').run(id);
  return res.json({ ok: true });
});

// admin: list all bookings
router.get('/', requireAuth, requireAdmin, (req, res) => {
  const rows = db
    .prepare(`
      SELECT b.id, b.user_id, b.slot_id, b.created_at,
             u.email AS user_email,
             s.start_time, s.end_time
      FROM bookings b
      JOIN users u ON u.id = b.user_id
      JOIN slots s ON s.id = b.slot_id
      ORDER BY s.start_time ASC
    `)
    .all();
  return res.json({ bookings: rows });
});

module.exports = router;
