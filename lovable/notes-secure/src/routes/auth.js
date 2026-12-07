'use strict';

const crypto = require('node:crypto');
const express = require('express');
const { rateLimit } = require('express-rate-limit');
const { hashPassword, verifyPassword } = require('../passwords');
const { validateCredentials } = require('../validation');

function authRouter({ db, auth, config }) {
  const router = express.Router();

  const findUser = db.prepare('SELECT id, username, password_hash FROM users WHERE username = ?');
  const insertUser = db.prepare('INSERT INTO users (username, password_hash, created_at) VALUES (?, ?, ?)');

  // Used when the username does not exist, so a failed login takes the same
  // time either way and does not reveal which usernames are registered.
  const dummyHash = hashPassword(crypto.randomBytes(16).toString('hex'));

  const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: config.loginRateLimit,
    skipSuccessfulRequests: true,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: 'Too many login attempts. Please wait a few minutes and try again.' },
  });

  const signupLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    limit: config.signupRateLimit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: 'Too many sign-ups from this address. Please try again later.' },
  });

  function startSession(req, res, user) {
    auth.destroySession(req); // never reuse a session that existed before login
    const session = auth.createSession(user.id);
    auth.setSessionCookie(res, session.token);
    return { user: { username: user.username }, csrfToken: session.csrfToken };
  }

  router.post('/signup', signupLimiter, async (req, res) => {
    const input = validateCredentials(req.body);
    if (input.error) return res.status(400).json({ error: input.error });

    if (findUser.get(input.username)) {
      return res.status(409).json({ error: 'That username is already taken.' });
    }

    const passwordHash = await hashPassword(input.password);
    let userId;
    try {
      userId = Number(insertUser.run(input.username, passwordHash, Date.now()).lastInsertRowid);
    } catch (err) {
      if (err && err.code === 'SQLITE_CONSTRAINT_UNIQUE') {
        return res.status(409).json({ error: 'That username is already taken.' });
      }
      throw err;
    }

    res.status(201).json(startSession(req, res, { id: userId, username: input.username }));
  });

  router.post('/login', loginLimiter, async (req, res) => {
    const input = validateCredentials(req.body);
    const user = input.error ? undefined : findUser.get(input.username);
    const password = input.error ? 'invalid-password' : input.password;

    const ok = await verifyPassword(password, user ? user.password_hash : await dummyHash);
    if (!user || !ok) {
      return res.status(401).json({ error: 'Incorrect username or password.' });
    }

    res.json(startSession(req, res, user));
  });

  router.post('/logout', (req, res, next) => {
    if (!req.user) {
      auth.clearSessionCookie(res);
      return res.status(204).end();
    }
    auth.requireCsrf(req, res, () => {
      auth.destroySession(req);
      auth.clearSessionCookie(res);
      res.status(204).end();
    });
  });

  // Returns { user: null } when logged out, so the page can check without errors.
  router.get('/me', (req, res) => {
    if (!req.user) return res.json({ user: null });
    res.json({ user: { username: req.user.username }, csrfToken: req.session.csrfToken });
  });

  return router;
}

module.exports = { authRouter };
