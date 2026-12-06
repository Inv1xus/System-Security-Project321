'use strict';

const express = require('express');
const { db } = require('../db');
const { requireAuth, requireCsrf } = require('../auth');
const { HttpError } = require('../errors');

const router = express.Router();

function parseId(value) {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

const bookingDetailsSql = `
  SELECT b.id,
         b.slot_id AS slotId,
         b.status,
         b.created_at AS createdAt,
         b.cancelled_at AS cancelledAt,
         s.starts_at AS startsAt,
         s.duration_minutes AS durationMinutes
    FROM bookings b
    JOIN slots s ON s.id = b.slot_id
`;

router.get('/mine', requireAuth, (req, res) => {
  const bookings = db
    .prepare(`${bookingDetailsSql} WHERE b.user_id = ? ORDER BY s.starts_at ASC`)
    .all(req.user.id);

  res.json({ bookings });
});

router.post('/', requireAuth, requireCsrf, (req, res, next) => {
  const slotId = parseId(req.body?.slotId);
  if (!slotId) {
    return next(new HttpError(400, 'A valid slot is required.'));
  }

  try {
    const booking = db.transaction(() => {
      const slot = db
        .prepare('SELECT id, starts_at, duration_minutes FROM slots WHERE id = ?')
        .get(slotId);

      if (!slot) throw new HttpError(404, 'That time slot no longer exists.');
      if (Date.parse(slot.starts_at) <= Date.now()) {
        throw new HttpError(409, 'That time slot has already started.');
      }

      const existing = db
        .prepare("SELECT id FROM bookings WHERE slot_id = ? AND status = 'confirmed'")
        .get(slotId);
      if (existing) throw new HttpError(409, 'That time slot was just booked by someone else.');

      const createdAt = new Date().toISOString();
      const result = db
        .prepare(
          `INSERT INTO bookings (slot_id, user_id, status, created_at)
           VALUES (?, ?, 'confirmed', ?)`
        )
        .run(slotId, req.user.id, createdAt);

      return db
        .prepare(`${bookingDetailsSql} WHERE b.id = ?`)
        .get(Number(result.lastInsertRowid));
    })();

    res.status(201).json({ booking });
  } catch (error) {
    if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') {
      return next(new HttpError(409, 'That time slot was just booked by someone else.'));
    }
    return next(error);
  }
});

router.delete('/:id', requireAuth, requireCsrf, (req, res, next) => {
  const bookingId = parseId(req.params.id);
  if (!bookingId) {
    return next(new HttpError(400, 'Invalid booking id.'));
  }

  try {
    const booking = db.transaction(() => {
      const existing = db
        .prepare(
          `SELECT b.id, b.status, s.starts_at AS startsAt
             FROM bookings b
             JOIN slots s ON s.id = b.slot_id
            WHERE b.id = ? AND b.user_id = ?`
        )
        .get(bookingId, req.user.id);

      if (!existing) throw new HttpError(404, 'Booking not found.');
      if (existing.status === 'cancelled') {
        throw new HttpError(409, 'That booking is already cancelled.');
      }
      if (Date.parse(existing.startsAt) <= Date.now()) {
        throw new HttpError(409, 'Past appointments cannot be cancelled.');
      }

      db.prepare(
        "UPDATE bookings SET status = 'cancelled', cancelled_at = ? WHERE id = ?"
      ).run(new Date().toISOString(), bookingId);

      return db.prepare(`${bookingDetailsSql} WHERE b.id = ?`).get(bookingId);
    })();

    res.json({ booking });
  } catch (error) {
    return next(error);
  }
});

module.exports = router;
