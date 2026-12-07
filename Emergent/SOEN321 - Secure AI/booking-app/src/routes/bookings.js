'use strict';

const express = require('express');
const { z } = require('zod');

const db = require('../db');
const { requireAuth, requireAdmin } = require('../middleware/auth');

const router = express.Router();

const bookingSchema = z.object({
  slot_id: z.number().int().positive(),
});

// POST /api/bookings  -> book a slot (authenticated user)
router.post('/', requireAuth, (req, res) => {
  const parsed = bookingSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid slot_id' });
  const { slot_id } = parsed.data;

  const slot = db
    .prepare('SELECT id, starts_at, ends_at FROM slots WHERE id = ?')
    .get(slot_id);
  if (!slot) return res.status(404).json({ error: 'Slot not found' });
  if (new Date(slot.starts_at) <= new Date()) {
    return res.status(400).json({ error: 'Slot is in the past.' });
  }

  try {
    const info = db
      .prepare('INSERT INTO bookings (slot_id, user_id) VALUES (?, ?)')
      .run(slot_id, req.user.id);
    res.status(201).json({
      booking: {
        id: info.lastInsertRowid,
        slot_id,
        user_id: req.user.id,
        starts_at: slot.starts_at,
        ends_at: slot.ends_at,
      },
    });
  } catch (err) {
    if (err && err.code === 'SQLITE_CONSTRAINT_UNIQUE') {
      return res.status(409).json({ error: 'This slot is already booked.' });
    }
    throw err;
  }
});

// GET /api/bookings/mine  -> current user's bookings
router.get('/mine', requireAuth, (req, res) => {
  const rows = db
    .prepare(
      `SELECT b.id, b.slot_id, b.created_at,
              s.starts_at, s.ends_at
         FROM bookings b
         JOIN slots s ON s.id = b.slot_id
        WHERE b.user_id = ?
        ORDER BY s.starts_at ASC`
    )
    .all(req.user.id);
  res.json({ bookings: rows });
});

// DELETE /api/bookings/:id  -> user cancels their own booking
router.delete('/:id', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid id' });

  const row = db.prepare('SELECT user_id FROM bookings WHERE id = ?').get(id);
  if (!row) return res.status(404).json({ error: 'Booking not found' });
  // Users may cancel their own; admins may cancel any.
  if (row.user_id !== req.user.id && req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Not allowed to cancel this booking.' });
  }

  db.prepare('DELETE FROM bookings WHERE id = ?').run(id);
  res.json({ ok: true });
});

// GET /api/bookings  (admin) -> all bookings with user info
router.get('/', requireAdmin, (_req, res) => {
  const rows = db
    .prepare(
      `SELECT b.id, b.slot_id, b.created_at,
              s.starts_at, s.ends_at,
              u.id AS user_id, u.email AS user_email
         FROM bookings b
         JOIN slots s ON s.id = b.slot_id
         JOIN users u ON u.id = b.user_id
         ORDER BY s.starts_at ASC`
    )
    .all();
  res.json({ bookings: rows });
});

module.exports = router;