'use strict';

const express = require('express');
const { HttpError, parseId } = require('../validation');
const { requireAuth } = require('../middleware/auth');

module.exports = function bookingRoutes({ db }) {
  const router = express.Router();
  router.use(requireAuth);

  const availableSlots = db.prepare(`
    SELECT s.id, s.starts_at AS startsAt, s.ends_at AS endsAt
    FROM slots s
    WHERE s.starts_at > ?
      AND NOT EXISTS (
        SELECT 1 FROM bookings b WHERE b.slot_id = s.id AND b.cancelled_at IS NULL
      )
    ORDER BY s.starts_at
    LIMIT 500
  `);

  const getSlot = db.prepare('SELECT id, starts_at, ends_at FROM slots WHERE id = ?');
  const insertBooking = db.prepare('INSERT INTO bookings (slot_id, user_id) VALUES (?, ?)');

  const myBookings = db.prepare(`
    SELECT b.id, b.created_at AS createdAt, b.cancelled_at AS cancelledAt,
           s.id AS slotId, s.starts_at AS startsAt, s.ends_at AS endsAt
    FROM bookings b JOIN slots s ON s.id = b.slot_id
    WHERE b.user_id = ?
    ORDER BY s.starts_at DESC
    LIMIT 200
  `);

  const getOwnBooking = db.prepare(`
    SELECT b.id, b.cancelled_at, s.starts_at
    FROM bookings b JOIN slots s ON s.id = b.slot_id
    WHERE b.id = ? AND b.user_id = ?
  `);
  const cancelBooking = db.prepare(`
    UPDATE bookings
    SET cancelled_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), cancelled_by = ?
    WHERE id = ? AND cancelled_at IS NULL
  `);

  router.get('/slots', (_req, res) => {
    res.json({ slots: availableSlots.all(new Date().toISOString()) });
  });

  const book = db.transaction((slotId, userId) => {
    const slot = getSlot.get(slotId);
    if (!slot) throw new HttpError(404, 'That time slot no longer exists.');
    if (slot.starts_at <= new Date().toISOString()) {
      throw new HttpError(400, 'That time slot has already started.');
    }
    try {
      return Number(insertBooking.run(slotId, userId).lastInsertRowid);
    } catch (err) {
      if (err.code === 'SQLITE_CONSTRAINT_UNIQUE') {
        throw new HttpError(409, 'Sorry, that slot was just booked by someone else.');
      }
      throw err;
    }
  });

  router.post('/bookings', (req, res) => {
    const slotId = parseId(req.body?.slotId);
    const id = book(slotId, req.user.id);
    res.status(201).json({ booking: { id, slotId } });
  });

  router.get('/bookings/mine', (req, res) => {
    res.json({ bookings: myBookings.all(req.user.id) });
  });

  router.post('/bookings/:id/cancel', (req, res) => {
    const id = parseId(req.params.id);
    // Ownership is enforced in the query itself: other users' bookings are "not found".
    const booking = getOwnBooking.get(id, req.user.id);
    if (!booking) throw new HttpError(404, 'Booking not found.');
    if (booking.cancelled_at) throw new HttpError(409, 'This booking is already cancelled.');
    if (booking.starts_at <= new Date().toISOString()) {
      throw new HttpError(400, 'Past or ongoing bookings cannot be cancelled.');
    }
    cancelBooking.run(req.user.id, id);
    res.json({ ok: true });
  });

  return router;
};
