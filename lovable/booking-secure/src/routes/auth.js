'use strict';

const express = require('express');
const rateLimit = require('express-rate-limit');
const { hashPassword, verifyPassword, dummyHash, randomToken, sha256 } = require('../security');
const { HttpError, normalizeEmail, validatePassword } = require('../validation');
const { COOKIE_NAME } = require('../middleware/auth');
const asyncHandler = require('../asyncHandler');

module.exports = function authRoutes({ db, config }) {
  const router = express.Router();

  const insertUser = db.prepare(
    "INSERT INTO users (email, password_hash, role) VALUES (?, ?, 'user')"
  );
  const findUserByEmail = db.prepare('SELECT id, email, role, password_hash FROM users WHERE email = ?');
  const insertSession = db.prepare(
    'INSERT INTO sessions (token_hash, user_id, csrf_token, expires_at, created_at) VALUES (?, ?, ?, ?, ?)'
  );
  const deleteSession = db.prepare('DELETE FROM sessions WHERE token_hash = ?');
  const deleteExpiredForUser = db.prepare('DELETE FROM sessions WHERE user_id = ? AND expires_at <= ?');
  // Keep at most 10 active sessions per user (oldest are logged out first).
  const trimSessions = db.prepare(`
    DELETE FROM sessions WHERE user_id = ? AND token_hash NOT IN (
      SELECT token_hash FROM sessions WHERE user_id = ? ORDER BY created_at DESC LIMIT 10
    )
  `);

  const ipLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 30,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: 'Too many attempts. Please try again in a few minutes.' },
  });

  // Slows down password guessing against a single account from many IPs.
  const accountLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    keyGenerator: (req) => {
      const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
      return `acct:${email.slice(0, 254)}`;
    },
    message: { error: 'Too many attempts for this account. Please try again later.' },
  });

  function startSession(res, user) {
    const token = randomToken(32);
    const csrfToken = randomToken(32);
    const now = Date.now();
    deleteExpiredForUser.run(user.id, now);
    insertSession.run(sha256(token), user.id, csrfToken, now + config.sessionTtlMs, now);
    trimSessions.run(user.id, user.id);
    res.cookie(COOKIE_NAME, token, {
      httpOnly: true,
      secure: config.cookieSecure,
      sameSite: 'strict',
      path: '/',
      maxAge: config.sessionTtlMs,
    });
    return csrfToken;
  }

  function clearCookie(res) {
    res.clearCookie(COOKIE_NAME, {
      httpOnly: true,
      secure: config.cookieSecure,
      sameSite: 'strict',
      path: '/',
    });
  }

  function publicUser(u) {
    return { id: u.id, email: u.email, role: u.role };
  }

  router.post(
    '/signup',
    ipLimiter,
    asyncHandler(async (req, res) => {
      const email = normalizeEmail(req.body?.email);
      const password = validatePassword(req.body?.password, 8);
      if (findUserByEmail.get(email)) {
        throw new HttpError(409, 'An account with this email already exists. Try logging in.');
      }
      const hash = await hashPassword(password);
      let id;
      try {
        id = insertUser.run(email, hash).lastInsertRowid;
      } catch (err) {
        if (err.code === 'SQLITE_CONSTRAINT_UNIQUE') {
          throw new HttpError(409, 'An account with this email already exists. Try logging in.');
        }
        throw err;
      }
      const user = { id: Number(id), email, role: 'user' };
      if (req.session) deleteSession.run(req.session.tokenHash);
      const csrfToken = startSession(res, user);
      res.status(201).json({ user: publicUser(user), csrfToken });
    })
  );

  router.post(
    '/login',
    ipLimiter,
    accountLimiter,
    asyncHandler(async (req, res) => {
      const invalid = new HttpError(401, 'Incorrect email or password.');
      let email;
      try {
        email = normalizeEmail(req.body?.email);
      } catch {
        throw invalid;
      }
      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      if (!password || password.length > 128) throw invalid;

      const user = findUserByEmail.get(email);
      if (!user) {
        await verifyPassword(password, await dummyHash()); // equalize timing
        throw invalid;
      }
      if (!(await verifyPassword(password, user.password_hash))) throw invalid;

      if (req.session) deleteSession.run(req.session.tokenHash);
      const csrfToken = startSession(res, user);
      res.json({ user: publicUser(user), csrfToken });
    })
  );

  router.post('/logout', (req, res) => {
    if (req.session) deleteSession.run(req.session.tokenHash);
    clearCookie(res);
    res.json({ ok: true });
  });

  router.get('/me', (req, res) => {
    if (!req.user) return res.json({ user: null, csrfToken: null });
    return res.json({ user: publicUser(req.user), csrfToken: req.session.csrfToken });
  });

  return router;
};
