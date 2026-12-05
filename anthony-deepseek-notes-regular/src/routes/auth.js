'use strict';

const express = require('express');
const bcrypt = require('bcryptjs');
const rateLimit = require('express-rate-limit').rateLimit;
const { db } = require('../db');
const {
  clearSessionCookie,
  createSession,
  destroyCurrentSession,
  requireAuth,
  requireCsrf,
  setSessionCookie,
} = require('../session');

const router = express.Router();
const BCRYPT_ROUNDS = 12;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Comparing against a real hash keeps failed login timing similar for
// existing and non-existing accounts.
const DUMMY_PASSWORD_HASH = bcrypt.hashSync('not-a-real-password', BCRYPT_ROUNDS);

const signupLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: {
    error: 'Too many accounts created from this address. Please try again later.',
  },
});

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  message: {
    error: 'Too many sign-in attempts. Please wait a few minutes and try again.',
  },
});

function requireJson(req, res, next) {
  if (!req.is('application/json')) {
    return res.status(415).json({ error: 'Content-Type must be application/json.' });
  }

  next();
}

function normalizeCredentials(body) {
  const email =
    body && typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const password = body && typeof body.password === 'string' ? body.password : '';

  if (!email || email.length > 254 || !EMAIL_PATTERN.test(email)) {
    return { error: 'Enter a valid email address.' };
  }

  if (password.length < 8) {
    return { error: 'Password must be at least 8 characters long.' };
  }

  if (Buffer.byteLength(password, 'utf8') > 72) {
    return { error: 'Password is too long. Use 72 characters or fewer.' };
  }

  return { email, password };
}

function publicUser(user) {
  return {
    id: user.id,
    email: user.email,
  };
}

router.get('/me', (req, res) => {
  if (!req.user || !req.session) {
    return res.json({ user: null });
  }

  res.json({
    user: publicUser(req.user),
    csrfToken: req.session.csrfToken,
  });
});

router.post('/signup', requireJson, signupLimiter, async (req, res, next) => {
  const credentials = normalizeCredentials(req.body);

  if (credentials.error) {
    return res.status(400).json({ error: credentials.error });
  }

  try {
    const passwordHash = await bcrypt.hash(credentials.password, BCRYPT_ROUNDS);
    const createdAt = new Date().toISOString();

    let userId;

    try {
      const result = db
        .prepare('INSERT INTO users (email, password_hash, created_at) VALUES (?, ?, ?)')
        .run(credentials.email, passwordHash, createdAt);
      userId = Number(result.lastInsertRowid);
    } catch (error) {
      if (error && error.code === 'SQLITE_CONSTRAINT_UNIQUE') {
        return res.status(409).json({
          error: 'An account with that email already exists. Try signing in instead.',
        });
      }

      throw error;
    }

    const session = createSession(userId);
    setSessionCookie(res, session.token);

    res.status(201).json({
      user: { id: userId, email: credentials.email },
      csrfToken: session.csrfToken,
    });
  } catch (error) {
    next(error);
  }
});

router.post('/login', requireJson, loginLimiter, async (req, res, next) => {
  const credentials = normalizeCredentials(req.body);

  if (credentials.error) {
    return res.status(400).json({ error: credentials.error });
  }

  try {
    const user = db
      .prepare('SELECT id, email, password_hash FROM users WHERE email = ?')
      .get(credentials.email);

    const passwordMatches = await bcrypt.compare(
      credentials.password,
      user ? user.password_hash : DUMMY_PASSWORD_HASH
    );

    if (!user || !passwordMatches) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    const session = createSession(user.id);
    setSessionCookie(res, session.token);

    res.json({
      user: publicUser(user),
      csrfToken: session.csrfToken,
    });
  } catch (error) {
    next(error);
  }
});

router.post('/logout', requireAuth, requireCsrf, (req, res) => {
  destroyCurrentSession(req);
  clearSessionCookie(res);
  res.status(204).end();
});

module.exports = router;
