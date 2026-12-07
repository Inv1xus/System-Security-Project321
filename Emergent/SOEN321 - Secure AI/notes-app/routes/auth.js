'use strict';

const express = require('express');
const bcrypt = require('bcrypt');
const { body, validationResult } = require('express-validator');
const rateLimit = require('express-rate-limit');

const db = require('../db');
const { redirectIfAuthed, requireAuth } = require('../middleware/auth');

const router = express.Router();

const BCRYPT_ROUNDS = 12;

// Rate limiter for auth attempts (per IP) — protects signup/login from brute force.
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: 'Too many attempts. Please try again later.',
});

const usernameValidator = body('username')
  .trim()
  .isLength({ min: 3, max: 32 }).withMessage('Username must be 3–32 characters.')
  .matches(/^[a-zA-Z0-9_.-]+$/).withMessage('Username may only contain letters, numbers, dot, underscore, hyphen.');

const passwordValidator = body('password')
  .isLength({ min: 8, max: 200 }).withMessage('Password must be at least 8 characters.');

// --- Signup ---
router.get('/signup', redirectIfAuthed, (req, res) => {
  res.render('signup', {
    title: 'Create account',
    errors: [],
    values: { username: '' },
    csrfToken: req.csrfToken(),
  });
});

router.post(
  '/signup',
  redirectIfAuthed,
  authLimiter,
  usernameValidator,
  passwordValidator,
  (req, res, next) => {
    const errors = validationResult(req).array().map((e) => e.msg);
    const username = (req.body.username || '').trim();
    const password = req.body.password || '';

    if (errors.length) {
      return res.status(400).render('signup', {
        title: 'Create account',
        errors,
        values: { username },
        csrfToken: req.csrfToken(),
      });
    }

    try {
      const existing = db.prepare('SELECT id FROM users WHERE username = ?').get(username);
      if (existing) {
        return res.status(400).render('signup', {
          title: 'Create account',
          errors: ['That username is taken.'],
          values: { username },
          csrfToken: req.csrfToken(),
        });
      }

      const hash = bcrypt.hashSync(password, BCRYPT_ROUNDS);
      const result = db
        .prepare('INSERT INTO users (username, password_hash) VALUES (?, ?)')
        .run(username, hash);

      // Regenerate session to prevent session fixation.
      req.session.regenerate((err) => {
        if (err) return next(err);
        req.session.userId = result.lastInsertRowid;
        req.session.username = username;
        req.session.save((saveErr) => {
          if (saveErr) return next(saveErr);
          res.redirect('/notes');
        });
      });
    } catch (err) {
      next(err);
    }
  }
);

// --- Login ---
router.get('/login', redirectIfAuthed, (req, res) => {
  res.render('login', {
    title: 'Log in',
    errors: [],
    values: { username: '' },
    csrfToken: req.csrfToken(),
  });
});

router.post(
  '/login',
  redirectIfAuthed,
  authLimiter,
  usernameValidator,
  passwordValidator,
  (req, res, next) => {
    const username = (req.body.username || '').trim();
    const password = req.body.password || '';
    const validation = validationResult(req);

    // Generic error message to avoid user enumeration / length leakage.
    const genericError = 'Invalid username or password.';

    if (!validation.isEmpty()) {
      return res.status(400).render('login', {
        title: 'Log in',
        errors: [genericError],
        values: { username },
        csrfToken: req.csrfToken(),
      });
    }

    try {
      const user = db
        .prepare('SELECT id, username, password_hash FROM users WHERE username = ?')
        .get(username);

      // Always run bcrypt.compare to keep timing roughly constant even if user is missing.
      const dummyHash = '$2b$12$abcdefghijklmnopqrstuuJcB1nXh4b7zqkP9YQw3j3V7gqS1r1h7m';
      const hashToCheck = user ? user.password_hash : dummyHash;
      const ok = bcrypt.compareSync(password, hashToCheck);

      if (!user || !ok) {
        return res.status(400).render('login', {
          title: 'Log in',
          errors: [genericError],
          values: { username },
          csrfToken: req.csrfToken(),
        });
      }

      // Regenerate session on login to prevent session fixation.
      req.session.regenerate((err) => {
        if (err) return next(err);
        req.session.userId = user.id;
        req.session.username = user.username;
        req.session.save((saveErr) => {
          if (saveErr) return next(saveErr);
          res.redirect('/notes');
        });
      });
    } catch (err) {
      next(err);
    }
  }
);

// --- Logout ---
router.post('/logout', requireAuth, (req, res, next) => {
  req.session.destroy((err) => {
    if (err) return next(err);
    res.clearCookie('sid');
    res.redirect('/login');
  });
});

module.exports = router;