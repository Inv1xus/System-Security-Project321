'use strict';

const express = require('express');
const { HttpError, parseId, validateSlotRange } = require('../validation');
const { requireAdmin } = require('../middleware/auth');

module.exports = function adminRoutes({ db }) {
  const router = express.Router();
  router.use(requireAdmin);

  const listSlots = db.prepare(`
    SELECT s.id, s.starts_at AS startsAt, s.ends_at AS endsAt,
           b.id AS bookingId, u.email AS bookedBy
    FROM slots s
    LEFT JOIN bookings b ON b.slot_id = s.id AND b.cancelled_at IS NULL
    LEFT JOIN users u ON u.id = b.user_id
    WHERE s.ends_at > ?
    ORDER BY s.starts_at
    LIMIT 1000
  `);

  const findOverlap = db.prepare(`
    SELECT id FROM slots WHERE starts_at < ? AND ends_at > ? LIMIT 1
  `);
  const insertSlot = db.prepare('INSERT INTO slots (starts_at, ends_at, created_by) VALUES (?, ?, ?)');
  const getSlot = db.prepare('SELECT id FROM slots WHERE id = ?');
  const activeBookingForSlot = db.prepare(
    'SELECT id FROM bookings WHERE slot_id = ? AND cancelled_at IS NULL'
  );
  const deleteSlot = db.prepare('DELETE FROM slots WHERE id = ?');

  const listBookings = db.prepare(`
    SELECT b.id, b.created_at AS createdAt, b.cancelled_at AS cancelledAt,
           u.email AS userEmail, s.id AS slotId, s.starts_at AS startsAt, s.ends_at AS endsAt
    FROM bookings b
    JOIN users u ON u.id = b.user_id
    JOIN slots s ON s.id = b.slot_id
    ORDER BY s.starts_at DESC, b.id DESC
    LIMIT 1000
  `);
  const getBooking = db.prepare('SELECT id, cancelled_at FROM bookings WHERE id = ?');
  const cancelBooking = db.prepare(`
    UPDATE bookings
    SET cancelled_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), cancelled_by = ?
    WHERE id = ? AND cancelled_at IS NULL
  `);

  router.get('/slots', (_req, res) => {
    // Show slots that have not ended yet, including booked ones.
    res.json({ slots: listSlots.all(new Date().toISOString()) });
  });

  const createSlot = db.transaction((startsAt, endsAt, adminId) => {
    if (findOverlap.get(endsAt, startsAt)) {
      throw new HttpError(409, 'This slot overlaps an existing slot.');
    }
    return Number(insertSlot.run(startsAt, endsAt, adminId).lastInsertRowid);
  });

  router.post('/slots', (req, res) => {
    const { startsAt, endsAt } = validateSlotRange(req.body?.startsAt, req.body?.endsAt);
    const id = createSlot(startsAt, endsAt, req.user.id);
    res.status(201).json({ slot: { id, startsAt, endsAt } });
  });

  const removeSlot = db.transaction((id) => {
    if (!getSlot.get(id)) throw new HttpError(404, 'Slot not found.');
    if (activeBookingForSlot.get(id)) {
      throw new HttpError(409, 'This slot is booked. Cancel the booking first, then remove the slot.');
    }
    deleteSlot.run(id);
  });

  router.delete('/slots/:id', (req, res) => {
    removeSlot(parseId(req.params.id));
    res.json({ ok: true });
  });

  router.get('/bookings', (_req, res) => {
    res.json({ bookings: listBookings.all() });
  });

  router.post('/bookings/:id/cancel', (req, res) => {
    const id = parseId(req.params.id);
    const booking = getBooking.get(id);
    if (!booking) throw new HttpError(404, 'Booking not found.');
    if (booking.cancelled_at) throw new HttpError(409, 'This booking is already cancelled.');
    cancelBooking.run(req.user.id, id);
    res.json({ ok: true });
  });

  return router;
};
