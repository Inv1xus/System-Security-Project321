const express = require('express');
const router = express.Router();
const { db } = require('./db');
const { requireAuth, requireAdmin } = require('./auth');

const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

function parseAndValidateSlot(startStr, endStr, capacity) {
  if (typeof startStr !== 'string' || typeof endStr !== 'string' || !ISO_RE.test(startStr) || !ISO_RE.test(endStr)) {
    return { error: 'Times must be in YYYY-MM-DDTHH:MM format.' };
  }
  // interpret as local naive time; construct ISO strings
  const start = new Date(startStr + ':00');
  const end = new Date(endStr + ':00');
  if (isNaN(start.getTime()) || isNaN(end.getTime())) {
    return { error: 'Invalid date or time.' };
  }
  if (end <= start) {
    return { error: 'End time must be after start time.' };
  }
  const cap = Number(capacity);
  if (!Number.isInteger(cap) || cap < 1 || cap > 100) {
    return { error: 'Capacity must be a whole number between 1 and 100.' };
  }
  return { start: startStr, end: endStr, capacity: cap };
}

// list available slots (future only, with booking counts)
router.get('/', (req, res) => {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const nowStr = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}T${pad(now.getHours())}:${pad(now.getMinutes())}`;
  const rows = db
    .prepare(`
      SELECT s.id, s.start_time, s.end_time, s.capacity,
             COUNT(b.id) AS booked
      FROM slots s
      LEFT JOIN bookings b ON b.slot_id = s.id
      WHERE s.start_time > ?
      GROUP BY s.id
      ORDER BY s.start_time ASC
    `)
    .all(nowStr);
  const result = rows.map((r) => ({
    id: r.id,
    start_time: r.start_time,
    end_time: r.end_time,
    capacity: r.capacity,
    booked: r.booked,
    available: Math.max(0, r.capacity - r.booked),
  }));
  return res.json({ slots: result });
});

// create slot (admin)
router.post('/', requireAuth, requireAdmin, (req, res) => {
  const { start_time, end_time, capacity } = req.body || {};
  const parsed = parseAndValidateSlot(start_time, end_time, capacity || 1);
  if (parsed.error) return res.status(400).json({ error: parsed.error });
  const info = db
    .prepare('INSERT INTO slots (start_time, end_time, capacity) VALUES (?, ?, ?)')
    .run(parsed.start, parsed.end, parsed.capacity);
  return res.json({ id: info.lastInsertRowid, start_time: parsed.start, end_time: parsed.end, capacity: parsed.capacity });
});

// delete slot (admin) - bookings cascade delete
router.delete('/:id', requireAuth, requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid slot id.' });
  const info = db.prepare('DELETE FROM slots WHERE id = ?').run(id);
  if (info.changes === 0) return res.status(404).json({ error: 'Slot not found.' });
  return res.json({ ok: true });
});

module.exports = router;
