'use strict';

const express = require('express');
const { statements } = require('../db');

const router = express.Router();

router.get('/', (req, res) => {
  const slots = statements.availableSlots.all(new Date().toISOString());
  res.json({ slots });
});

module.exports = router;
