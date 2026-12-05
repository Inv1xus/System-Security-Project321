'use strict';

const express = require('express');
const { redirectIfAuthenticated, requireAuth } = require('../middleware/auth');
const { DUMMY_PASSWORD_HASH, hashPassword, verifyPassword } = require('../utils/passwords');
const { validateLogin, validateSignup } = require('../utils/validation');

const NOTICES = Object.freeze({
  'account-created': 'Your account is ready. Log in to continue.',
  'logged-out': 'You have been logged out.'
});

function createAuthRouter({ db, sessionStore, rateLimiters }) {
  const router = express.Router();

  const findUserByEmail = db.prepare(`
    SELECT id, email, password_hash AS passwordHash
    FROM users
    WHERE email = ?
  `);

  const insertUser = db.prepare(`
    INSERT INTO users (email, password_hash, created_at)
    VALUES (?, ?, ?)
  `);

  router.get('/login', redirectIfAuthenticated, sessionStore.ensureSession, (req, res) => {
    const notice =
      typeof req.query.notice === 'string' && Object.hasOwn(NOTICES, req.query.notice)
        ? NOTICES[req.query.notice]
        : null;

    return res.render('auth/login', {
      title: 'Log in',
      email: '',
      notice: notice || null
    });
  });

  router.post('/login', redirectIfAuthenticated, rateLimiters.login, async (req, res) => {
    const { email, password, errors } = validateLogin(req.body);

    if (errors.length > 0) {
      return res.status(400).render('auth/login', {
        title: 'Log in',
        email,
        error: errors[0]
      });
    }

    const user = findUserByEmail.get(email);
    const passwordHash = user ? user.passwordHash : DUMMY_PASSWORD_HASH;
    const passwordIsValid = await verifyPassword(password, passwordHash);

    if (!user || !passwordIsValid) {
      return res.status(401).render('auth/login', {
        title: 'Log in',
        email,
        error: 'Incorrect email or password.'
      });
    }

    sessionStore.rotateSessionForUser(req, res, user.id);
    return res.redirect(303, '/notes');
  });

  router.get('/signup', redirectIfAuthenticated, sessionStore.ensureSession, (req, res) => {
    return res.render('auth/signup', {
      title: 'Create account',
      email: ''
    });
  });

  router.post('/signup', redirectIfAuthenticated, rateLimiters.signup, async (req, res) => {
    const { email, password, errors } = validateSignup(req.body);

    if (errors.length > 0) {
      return res.status(400).render('auth/signup', {
        title: 'Create account',
        email,
        error: errors[0]
      });
    }

    const passwordHash = await hashPassword(password);

    try {
      insertUser.run(email, passwordHash, Date.now());
    } catch (error) {
      if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') {
        return res.status(400).render('auth/signup', {
          title: 'Create account',
          email,
          error: 'Unable to create an account with those details. Try logging in instead.'
        });
      }

      throw error;
    }

    return res.redirect(303, '/login?notice=account-created');
  });

  router.post('/logout', requireAuth, (req, res) => {
    sessionStore.deleteSessionByHash(req.session.tokenHash);
    sessionStore.clearSessionCookie(res, req);
    return res.redirect(303, '/login?notice=logged-out');
  });

  return router;
}

module.exports = {
  createAuthRouter
};
