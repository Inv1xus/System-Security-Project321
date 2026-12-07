'use strict';

const express = require('express');
const { statements, bookSlotSafe, cancelOwnBooking } = require('../db');
const { asyncHandler } = require('../middleware');
const { parseId, isJsonObject } = require('../validate');

const router = express.Router();

router.get('/', (req, res) => {
  res.json({ bookings: statements.myBookings.all(req.user.id) });
});

router.post('/', asyncHandler(async (req, res) => {
  if (!isJsonObject(req.body)) return res.status(400).json({ error: 'Invalid request.' });
  const slotId = parseId(typeof req.body.slotId === 'number' ? String(req.body.slotId) : req.body.slotId);
  if (!slotId) return res.status(400).json({ error: 'Choose a valid time slot.' });

  const result = bookSlotSafe(req.user.id, slotId);
  if (!result.ok) return res.status(result.status).json({ error: result.error });
  return res.status(201).json({ booking: result.booking });
}));

router.delete('/:id', (req, res) => {
  const bookingId = parseId(req.params.id);
  if (!bookingId || !cancelOwnBooking(req.user.id, bookingId)) {
    return res.status(404).json({ error: 'Booking not found.' });
  }
  return res.json({ ok: true });
});

module.exports = router;
