'use strict';

const express = require('express');
const bcrypt = require('bcryptjs');
const { db } = require('../db');
const {
  authRateLimiter,
  clearSessionCookie,
  createSession,
  publicUser,
  requireCsrf,
  setSessionCookie,
  verifyPassword,
} = require('../auth');
const { HttpError, asyncHandler } = require('../errors');

const router = express.Router();
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function normalizeEmail(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

router.post(
  '/signup',
  authRateLimiter,
  asyncHandler(async (req, res) => {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim().replace(/\s+/g, ' ') : '';
    const email = normalizeEmail(req.body?.email);
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (name.length < 2 || name.length > 80) {
      throw new HttpError(400, 'Name must be between 2 and 80 characters.');
    }
    if (!email || email.length > 254 || !EMAIL_PATTERN.test(email)) {
      throw new HttpError(400, 'Enter a valid email address.');
    }
    if (password.length < 8 || Buffer.byteLength(password, 'utf8') > 72) {
      throw new HttpError(400, 'Password must be at least 8 characters and at most 72 bytes.');
    }

    const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
    if (existing) {
      throw new HttpError(409, 'An account with that email already exists.');
    }

    const passwordHash = await bcrypt.hash(password, 12);
    let userId;
    try {
      const result = db
        .prepare(
          `INSERT INTO users (name, email, password_hash, role, created_at)
           VALUES (?, ?, ?, 'user', ?)`
        )
        .run(name, email, passwordHash, new Date().toISOString());
      userId = Number(result.lastInsertRowid);
    } catch (error) {
      if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') {
        throw new HttpError(409, 'An account with that email already exists.');
      }
      throw error;
    }

    const session = createSession(userId);
    setSessionCookie(res, session.token);
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);

    res.status(201).json({ user: publicUser(user), csrfToken: session.csrfToken });
  })
);

router.post(
  '/login',
  authRateLimiter,
  asyncHandler(async (req, res) => {
    const email = normalizeEmail(req.body?.email);
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!email || !password) {
      throw new HttpError(400, 'Email and password are required.');
    }

    const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
    const passwordMatches = await verifyPassword(password, user?.password_hash);

    if (!user || !passwordMatches) {
      throw new HttpError(401, 'Incorrect email or password.');
    }

    const session = createSession(user.id);
    setSessionCookie(res, session.token);

    res.json({ user: publicUser(user), csrfToken: session.csrfToken });
  })
);

router.post('/logout', requireCsrf, (req, res) => {
  if (req.auth) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(req.auth.tokenHash);
  }
  clearSessionCookie(res);
  res.json({ ok: true });
});

router.get('/me', (req, res) => {
  res.json({
    user: req.user || null,
    csrfToken: req.auth?.csrfToken || null,
  });
});

module.exports = router;
