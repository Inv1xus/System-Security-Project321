'use strict';

const express = require('express');
const { db } = require('../db');
const { requireAdmin, requireAuth, requireCsrf } = require('../auth');
const { HttpError } = require('../errors');

const router = express.Router();

router.use(requireAuth, requireAdmin);

function parseId(value) {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

router.get('/overview', (_req, res) => {
  const now = new Date().toISOString();

  const slots = db
    .prepare(
      `SELECT s.id,
              s.starts_at AS startsAt,
              s.duration_minutes AS durationMinutes,
              s.created_at AS createdAt,
              b.id AS activeBookingId,
              u.name AS bookedByName,
              u.email AS bookedByEmail
         FROM slots s
         LEFT JOIN bookings b
           ON b.slot_id = s.id AND b.status = 'confirmed'
         LEFT JOIN users u ON u.id = b.user_id
        ORDER BY s.starts_at ASC`
    )
    .all()
    .map((slot) => ({ ...slot, isPast: slot.startsAt <= now }));

  const bookings = db
    .prepare(
      `SELECT b.id,
              b.status,
              b.created_at AS createdAt,
              b.cancelled_at AS cancelledAt,
              s.starts_at AS startsAt,
              s.duration_minutes AS durationMinutes,
              u.id AS userId,
              u.name AS userName,
              u.email AS userEmail
         FROM bookings b
         JOIN slots s ON s.id = b.slot_id
         JOIN users u ON u.id = b.user_id
        ORDER BY s.starts_at DESC`
    )
    .all();

  const counts = db
    .prepare(
      `SELECT COUNT(*) AS totalBookings,
              COALESCE(SUM(CASE WHEN status = 'confirmed' THEN 1 ELSE 0 END), 0) AS confirmedBookings,
              COALESCE(SUM(CASE WHEN status = 'cancelled' THEN 1 ELSE 0 END), 0) AS cancelledBookings
         FROM bookings`
    )
    .get();

  res.json({
    slots,
    bookings,
    summary: {
      ...counts,
      totalSlots: slots.length,
      upcomingOpenSlots: slots.filter((slot) => !slot.isPast && !slot.activeBookingId).length,
    },
    serverTime: now,
  });
});

router.post('/slots', requireCsrf, (req, res, next) => {
  const rawStartsAt = req.body?.startsAt;
  const durationMinutes = Number(req.body?.durationMinutes);

  if (typeof rawStartsAt !== 'string' || !rawStartsAt.trim()) {
    return next(new HttpError(400, 'Choose a date and time for the slot.'));
  }

  const parsed = new Date(rawStartsAt);
  if (Number.isNaN(parsed.getTime())) {
    return next(new HttpError(400, 'The slot date and time is invalid.'));
  }

  const roundedMs = Math.floor(parsed.getTime() / 60000) * 60000;
  const startsAt = new Date(roundedMs);
  const now = Date.now();

  if (startsAt.getTime() <= now) {
    return next(new HttpError(400, 'The slot must be in the future.'));
  }
  if (startsAt.getTime() > now + 5 * 365 * 24 * 60 * 60 * 1000) {
    return next(new HttpError(400, 'The slot must be within the next five years.'));
  }
  if (!Number.isInteger(durationMinutes) || durationMinutes < 15 || durationMinutes > 480) {
    return next(new HttpError(400, 'Duration must be between 15 and 480 minutes.'));
  }

  try {
    const result = db
      .prepare(
        `INSERT INTO slots (starts_at, duration_minutes, created_at)
         VALUES (?, ?, ?)`
      )
      .run(startsAt.toISOString(), durationMinutes, new Date().toISOString());

    const slot = db
      .prepare(
        `SELECT id, starts_at AS startsAt, duration_minutes AS durationMinutes, created_at AS createdAt
           FROM slots WHERE id = ?`
      )
      .get(Number(result.lastInsertRowid));

    res.status(201).json({ slot });
  } catch (error) {
    if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') {
      return next(new HttpError(409, 'A slot already exists at that exact time.'));
    }
    return next(error);
  }
});

router.delete('/slots/:id', requireCsrf, (req, res, next) => {
  const slotId = parseId(req.params.id);
  if (!slotId) {
    return next(new HttpError(400, 'Invalid slot id.'));
  }

  try {
    db.transaction(() => {
      const slot = db.prepare('SELECT id FROM slots WHERE id = ?').get(slotId);
      if (!slot) throw new HttpError(404, 'Slot not found.');

      const activeBooking = db
        .prepare("SELECT id FROM bookings WHERE slot_id = ? AND status = 'confirmed'")
        .get(slotId);
      if (activeBooking) {
        throw new HttpError(409, 'This slot has a confirmed booking. Cancel that booking first.');
      }

      db.prepare('DELETE FROM slots WHERE id = ?').run(slotId);
    })();

    res.json({ ok: true });
  } catch (error) {
    return next(error);
  }
});

module.exports = router;
