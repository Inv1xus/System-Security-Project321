const express = require('express');
const db = require('../db');
const { authRequired, adminRequired } = require('../auth');

const router = express.Router();

// List all slots with availability info. Public to authenticated users.
router.get('/', authRequired, (req, res) => {
  const rows = db
    .prepare(
      `SELECT s.id, s.start_at, s.duration_min,
              b.id AS booking_id, b.user_id AS booked_by
       FROM slots s
       LEFT JOIN bookings b ON b.slot_id = s.id
       ORDER BY s.start_at ASC`
    )
    .all();
  const slots = rows.map((r) => ({
    id: r.id,
    start_at: r.start_at,
    duration_min: r.duration_min,
    is_booked: !!r.booking_id,
    booked_by_me: r.booked_by === req.user.id,
  }));
  res.json({ slots });
});

// Admin: create a new slot
router.post('/', authRequired, adminRequired, (req, res) => {
  const { start_at, duration_min } = req.body || {};
  if (!start_at || !duration_min) {
    return res.status(400).json({ error: 'start_at and duration_min required' });
  }
  const dur = parseInt(duration_min, 10);
  if (!Number.isFinite(dur) || dur <= 0) {
    return res.status(400).json({ error: 'duration_min must be a positive integer' });
  }
  const parsed = new Date(start_at);
  if (isNaN(parsed.getTime())) {
    return res.status(400).json({ error: 'start_at must be a valid ISO datetime' });
  }
  const iso = parsed.toISOString();
  const info = db
    .prepare('INSERT INTO slots (start_at, duration_min) VALUES (?, ?)')
    .run(iso, dur);
  res.json({ slot: { id: info.lastInsertRowid, start_at: iso, duration_min: dur } });
});

// Admin: delete a slot (cascades to booking)
router.delete('/:id', authRequired, adminRequired, (req, res) => {
  const id = parseInt(req.params.id, 10);
  const info = db.prepare('DELETE FROM slots WHERE id = ?').run(id);
  if (info.changes === 0) return res.status(404).json({ error: 'Slot not found' });
  res.json({ ok: true });
});

module.exports = router;