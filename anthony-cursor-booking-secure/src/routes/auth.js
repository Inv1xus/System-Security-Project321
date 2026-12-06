'use strict';

const crypto = require('crypto');
const express = require('express');
const bcrypt = require('bcrypt');
const rateLimit = require('express-rate-limit');
const config = require('../config');
const { statements, createUser, BCRYPT_COST } = require('../db');
const { asyncHandler, ensureCsrf, issueAnonymousCsrf, publicUser } = require('../middleware');
const { normalizeEmail, passwordIssue, isJsonObject } = require('../validate');

const router = express.Router();

const DUMMY_HASH = bcrypt.hashSync(crypto.randomBytes(32).toString('hex'), BCRYPT_COST);

function limitHandler(message) {
  return function limited(req, res) {
    res.status(429).json({ error: message });
  };
}

const signupLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 5,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler: limitHandler('Too many signups from this network. Try again later.'),
});

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  handler: limitHandler('Too many login attempts. Try again later.'),
});

function establishSession(req, user) {
  return new Promise((resolve, reject) => {
    req.session.regenerate((error) => {
      if (error) return reject(error);
      req.session.userId = user.id;
      req.session.csrfToken = crypto.randomBytes(32).toString('base64url');
      return resolve(req.session.csrfToken);
    });
  });
}

router.get('/me', (req, res) => {
  if (!req.user) {
    return res.json({ user: null, csrfToken: issueAnonymousCsrf(req, res) });
  }
  return res.json({ user: publicUser(req.user), csrfToken: ensureCsrf(req) });
});

router.post('/signup', signupLimiter, asyncHandler(async (req, res) => {
  if (!isJsonObject(req.body)) return res.status(400).json({ error: 'Invalid request.' });
  const email = normalizeEmail(req.body.email);
  const issue = passwordIssue(req.body.password);
  if (!email) return res.status(400).json({ error: 'Enter a valid email address.' });
  if (issue) return res.status(400).json({ error: issue });

  const created = await createUser(email, req.body.password);
  if (created.conflict) {
    return res.status(409).json({ error: 'An account with that email already exists.' });
  }

  const csrfToken = await establishSession(req, created);
  res.clearCookie(config.csrfCookieName, config.cookieBase);
  return res.status(201).json({ user: publicUser(created), csrfToken });
}));

router.post('/login', loginLimiter, asyncHandler(async (req, res) => {
  if (!isJsonObject(req.body)) {
    return res.status(401).json({ error: 'Invalid email or password.' });
  }
  const email = normalizeEmail(req.body.email);
  const password = typeof req.body.password === 'string' ? req.body.password : '';
  const user = email ? statements.findUserByEmail.get(email) : null;
  const hash = user ? user.password_hash : DUMMY_HASH;
  const passwordOk = passwordIssue(password) === null;
  const matches = await bcrypt.compare(passwordOk ? password : crypto.randomBytes(24).toString('hex'), hash);
  if (!user || !passwordOk || !matches) {
    return res.status(401).json({ error: 'Invalid email or password.' });
  }

  const csrfToken = await establishSession(req, user);
  res.clearCookie(config.csrfCookieName, config.cookieBase);
  return res.json({ user: publicUser(user), csrfToken });
}));

router.post('/logout', (req, res, next) => {
  req.session.destroy((error) => {
    if (error) return next(error);
    res.clearCookie(config.cookieName, config.cookieBase);
    res.clearCookie(config.csrfCookieName, config.cookieBase);
    return res.json({ ok: true });
  });
});

module.exports = router;
