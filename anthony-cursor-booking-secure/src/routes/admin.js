'use strict';

const express = require('express');
const { statements, createSlot, removeSlot } = require('../db');
const { parseId, parseSlotStart, isJsonObject } = require('../validate');

const router = express.Router();

router.get('/bookings', (req, res) => {
  res.json({ bookings: statements.allBookings.all() });
});

router.post('/slots', (req, res) => {
  if (!isJsonObject(req.body)) return res.status(400).json({ error: 'Invalid request.' });
  const startsAt = parseSlotStart(req.body.startsAt);
  if (!startsAt) {
    return res.status(400).json({ error: 'Enter a future time within the next two years.' });
  }
  const result = createSlot(startsAt);
  if (!result.ok) return res.status(result.status).json({ error: result.error });
  return res.status(201).json({ slot: result.slot });
});

router.delete('/slots/:id', (req, res) => {
  const slotId = parseId(req.params.id);
  if (!slotId) return res.status(404).json({ error: 'Time slot not found.' });
  const result = removeSlot(slotId);
  if (!result.ok) return res.status(result.status).json({ error: result.error });
  return res.json({ ok: true });
});

module.exports = router;
