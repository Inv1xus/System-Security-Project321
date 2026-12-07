'use strict';

const express = require('express');
const bcrypt = require('bcrypt');
const rateLimit = require('express-rate-limit');
const { z } = require('zod');

const db = require('../db');
const {
  signToken,
  setAuthCookie,
  clearAuthCookie,
  parseUser,
  requireAuth,
} = require('../middleware/auth');

const router = express.Router();

// Rate limit sensitive endpoints to mitigate brute-force attacks.
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
});

const credentialSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(8).max(200),
});

router.post('/signup', authLimiter, (req, res) => {
  const parsed = credentialSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid email or password (min 8 chars).' });
  }
  const { email, password } = parsed.data;

  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
  if (existing) {
    return res.status(409).json({ error: 'An account with that email already exists.' });
  }

  const hash = bcrypt.hashSync(password, 12);
  const info = db
    .prepare("INSERT INTO users (email, password_hash, role) VALUES (?, ?, 'user')")
    .run(email, hash);

  const user = { id: info.lastInsertRowid, email, role: 'user' };
  setAuthCookie(res, signToken(user));
  res.status(201).json({ user: { id: user.id, email: user.email, role: user.role } });
});

router.post('/login', authLimiter, (req, res) => {
  const parsed = credentialSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid credentials.' });
  }
  const { email, password } = parsed.data;

  const row = db
    .prepare('SELECT id, email, password_hash, role FROM users WHERE email = ?')
    .get(email);

  // Compare against a dummy hash when the user is missing to keep timing roughly constant.
  const DUMMY_HASH = '$2b$12$CwTycUXWue0Thq9StjUM0uJ8zH3b2Yb6qE1cJg1y6lQmVbqH6hC4K';
  const ok = row
    ? bcrypt.compareSync(password, row.password_hash)
    : (bcrypt.compareSync(password, DUMMY_HASH), false);

  if (!row || !ok) {
    return res.status(401).json({ error: 'Invalid email or password.' });
  }

  const user = { id: row.id, email: row.email, role: row.role };
  setAuthCookie(res, signToken(user));
  res.json({ user });
});

router.post('/logout', (req, res) => {
  clearAuthCookie(res);
  res.json({ ok: true });
});

router.get('/me', (req, res) => {
  const user = parseUser(req);
  if (!user) return res.json({ user: null });
  res.json({ user: { id: user.id, email: user.email, role: user.role } });
});

// Exported but currently unused; kept to help future consumers.
router.get('/profile', requireAuth, (req, res) => {
  res.json({ user: req.user });
});

module.exports = router;