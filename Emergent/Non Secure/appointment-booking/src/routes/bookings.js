const express = require('express');
const db = require('../db');
const { authRequired, adminRequired } = require('../auth');

const router = express.Router();

// Current user's bookings
router.get('/mine', authRequired, (req, res) => {
  const rows = db
    .prepare(
      `SELECT b.id AS booking_id, s.id AS slot_id, s.start_at, s.duration_min
       FROM bookings b
       JOIN slots s ON s.id = b.slot_id
       WHERE b.user_id = ?
       ORDER BY s.start_at ASC`
    )
    .all(req.user.id);
  res.json({ bookings: rows });
});

// Admin: all bookings
router.get('/', authRequired, adminRequired, (req, res) => {
  const rows = db
    .prepare(
      `SELECT b.id AS booking_id, s.id AS slot_id, s.start_at, s.duration_min,
              u.id AS user_id, u.email, u.name
       FROM bookings b
       JOIN slots s ON s.id = b.slot_id
       JOIN users u ON u.id = b.user_id
       ORDER BY s.start_at ASC`
    )
    .all();
  res.json({ bookings: rows });
});

// Book a slot
router.post('/', authRequired, (req, res) => {
  const { slot_id } = req.body || {};
  if (!slot_id) return res.status(400).json({ error: 'slot_id required' });
  const slot = db.prepare('SELECT * FROM slots WHERE id = ?').get(slot_id);
  if (!slot) return res.status(404).json({ error: 'Slot not found' });
  const existing = db.prepare('SELECT * FROM bookings WHERE slot_id = ?').get(slot_id);
  if (existing) return res.status(409).json({ error: 'Slot already booked' });
  const info = db
    .prepare('INSERT INTO bookings (slot_id, user_id) VALUES (?, ?)')
    .run(slot_id, req.user.id);
  res.json({ booking: { id: info.lastInsertRowid, slot_id, user_id: req.user.id } });
});

// Cancel own booking
router.delete('/:id', authRequired, (req, res) => {
  const id = parseInt(req.params.id, 10);
  const booking = db.prepare('SELECT * FROM bookings WHERE id = ?').get(id);
  if (!booking) return res.status(404).json({ error: 'Booking not found' });
  if (booking.user_id !== req.user.id && !req.user.is_admin) {
    return res.status(403).json({ error: 'Not your booking' });
  }
  db.prepare('DELETE FROM bookings WHERE id = ?').run(id);
  res.json({ ok: true });
});

module.exports = router;