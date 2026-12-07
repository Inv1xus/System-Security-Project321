'use strict';

const express = require('express');
const { z } = require('zod');

const db = require('../db');
const { requireAuth, requireAdmin } = require('../middleware/auth');

const router = express.Router();

// ISO 8601 datetime, e.g. "2026-02-14T09:30:00Z"
const isoDateTime = z
  .string()
  .refine((v) => !Number.isNaN(Date.parse(v)), 'Must be an ISO datetime');

const slotCreateSchema = z
  .object({
    starts_at: isoDateTime,
    ends_at: isoDateTime,
  })
  .refine((v) => Date.parse(v.ends_at) > Date.parse(v.starts_at), {
    message: 'ends_at must be after starts_at',
    path: ['ends_at'],
  });

// GET /api/slots  -> list slots (public, authenticated or not).
// `available=1` filters to slots with no booking that are in the future.
router.get('/', (req, res) => {
  const availableOnly = req.query.available === '1';
  const nowIso = new Date().toISOString();

  const sql = availableOnly
    ? `SELECT s.id, s.starts_at, s.ends_at,
              b.id IS NOT NULL AS is_booked
         FROM slots s
         LEFT JOIN bookings b ON b.slot_id = s.id
         WHERE b.id IS NULL AND s.starts_at > ?
         ORDER BY s.starts_at ASC`
    : `SELECT s.id, s.starts_at, s.ends_at,
              b.id IS NOT NULL AS is_booked
         FROM slots s
         LEFT JOIN bookings b ON b.slot_id = s.id
         ORDER BY s.starts_at ASC`;

  const rows = availableOnly
    ? db.prepare(sql).all(nowIso)
    : db.prepare(sql).all();
  res.json({ slots: rows.map((r) => ({ ...r, is_booked: !!r.is_booked })) });
});

// POST /api/slots  (admin) -> create a slot
router.post('/', requireAdmin, (req, res) => {
  const parsed = slotCreateSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0].message });
  }
  const starts_at = new Date(parsed.data.starts_at).toISOString();
  const ends_at = new Date(parsed.data.ends_at).toISOString();

  if (new Date(starts_at) <= new Date()) {
    return res.status(400).json({ error: 'Slot must start in the future.' });
  }

  try {
    const info = db
      .prepare('INSERT INTO slots (starts_at, ends_at) VALUES (?, ?)')
      .run(starts_at, ends_at);
    res.status(201).json({ slot: { id: info.lastInsertRowid, starts_at, ends_at, is_booked: false } });
  } catch (err) {
    if (err && err.code === 'SQLITE_CONSTRAINT_UNIQUE') {
      return res.status(409).json({ error: 'A slot with the same time already exists.' });
    }
    throw err;
  }
});

// DELETE /api/slots/:id  (admin) -> delete a slot (cascades bookings)
router.delete('/:id', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid id' });

  const info = db.prepare('DELETE FROM slots WHERE id = ?').run(id);
  if (info.changes === 0) return res.status(404).json({ error: 'Slot not found' });
  res.json({ ok: true });
});

// Keep requireAuth import referenced in case of future per-user listings.
// (Lint-safe: used below as a no-op placeholder route.)
router.get('/mine-ping', requireAuth, (_req, res) => res.json({ ok: true }));

module.exports = router;