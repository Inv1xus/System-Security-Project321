'use strict';

const express = require('express');
const { db } = require('../db');

const router = express.Router();

router.get('/', (_req, res) => {
  const now = new Date().toISOString();
  const slots = db
    .prepare(
      `SELECT s.id,
              s.starts_at AS startsAt,
              s.duration_minutes AS durationMinutes
         FROM slots s
        WHERE s.starts_at > ?
          AND NOT EXISTS (
            SELECT 1
              FROM bookings b
             WHERE b.slot_id = s.id
               AND b.status = 'confirmed'
          )
        ORDER BY s.starts_at ASC
        LIMIT 500`
    )
    .all(now);

  res.json({ slots, serverTime: now });
});

module.exports = router;
