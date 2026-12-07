const express = require('express');
const router = express.Router();
const { db, hashPassword, verifyPassword } = require('./db');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_EMAIL = 254;
const MIN_PASSWORD = 8;
const MAX_PASSWORD = 128;

function isValidEmail(email) {
  return typeof email === 'string' && email.length <= MAX_EMAIL && EMAIL_RE.test(email);
}

function isValidPassword(password) {
  return typeof password === 'string' && password.length >= MIN_PASSWORD && password.length <= MAX_PASSWORD;
}

function requireAuth(req, res, next) {
  if (req.session && req.session.userId) {
    return next();
  }
  return res.status(401).json({ error: 'You must be logged in.' });
}

function requireAdmin(req, res, next) {
  if (req.session && req.session.userId && req.session.role === 'admin') {
    return next();
  }
  return res.status(403).json({ error: 'Admin access required.' });
}

function getSessionUser(req) {
  if (!req.session || !req.session.userId) return null;
  return db
    .prepare('SELECT id, email, role FROM users WHERE id = ?')
    .get(req.session.userId) || null;
}

router.post('/signup', (req, res) => {
  const { email, password } = req.body || {};
  if (!isValidEmail(email) || !isValidPassword(password)) {
    return res.status(400).json({ error: 'Enter a valid email and a password of at least 8 characters.' });
  }
  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
  if (existing) {
    // generic message to avoid user enumeration
    return res.status(409).json({ error: 'Could not create an account with those details.' });
  }
  const { hash, salt } = hashPassword(password);
  const info = db
    .prepare('INSERT INTO users (email, password_hash, password_salt, role) VALUES (?, ?, ?, ?)')
    .run(email, hash, salt, 'user');
  req.session.userId = info.lastInsertRowid;
  req.session.role = 'user';
  return res.json({ id: info.lastInsertRowid, email, role: 'user' });
});

router.post('/login', (req, res) => {
  const { email, password } = req.body || {};
  if (!isValidEmail(email) || typeof password !== 'string') {
    return res.status(400).json({ error: 'Enter your email and password.' });
  }
  const user = db
    .prepare('SELECT id, email, role, password_hash, password_salt FROM users WHERE email = ?')
    .get(email);
  // run verify even when user missing to keep timing roughly constant
  const ok = user
    ? verifyPassword(password, user.password_hash, user.password_salt)
    : verifyPassword(password, '0'.repeat(128), '0'.repeat(32));
  if (!user || !ok) {
    return res.status(401).json({ error: 'Incorrect email or password.' });
  }
  req.session.userId = user.id;
  req.session.role = user.role;
  return res.json({ id: user.id, email: user.email, role: user.role });
});

router.post('/logout', (req, res) => {
  req.session.destroy(() => {
    res.clearCookie('connect.sid');
    return res.json({ ok: true });
  });
});

router.get('/me', (req, res) => {
  const user = getSessionUser(req);
  if (!user) return res.status(401).json({ error: 'Not logged in.' });
  return res.json(user);
});

module.exports = {
  router,
  requireAuth,
  requireAdmin,
  getSessionUser,
  EMAIL_RE,
};
