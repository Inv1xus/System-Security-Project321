'use strict';

const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');
const { db } = require('./db');
const { HttpError } = require('./errors');

const SESSION_COOKIE = 'bookly_session';
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const COOKIE_SECURE = process.env.COOKIE_SECURE === 'true';
const DUMMY_PASSWORD_HASH = bcrypt.hashSync('invalid-password-placeholder', 12);

const AUTH_WINDOW_MS = 15 * 60 * 1000;
const AUTH_MAX_ATTEMPTS = 30;
const authAttempts = new Map();

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function cookieOptions() {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: COOKIE_SECURE,
    path: '/',
    maxAge: SESSION_TTL_MS,
    priority: 'high',
  };
}

function publicUser(user) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    createdAt: user.created_at || user.createdAt,
  };
}

function createSession(userId) {
  db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(new Date().toISOString());

  const token = crypto.randomBytes(32).toString('base64url');
  const csrfToken = crypto.randomBytes(32).toString('base64url');
  const now = new Date();
  const expiresAt = new Date(now.getTime() + SESSION_TTL_MS).toISOString();

  db.prepare(
    `INSERT INTO sessions (token_hash, user_id, csrf_token, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?)`
  ).run(hashToken(token), userId, csrfToken, now.toISOString(), expiresAt);

  return { token, csrfToken };
}

function setSessionCookie(res, token) {
  res.cookie(SESSION_COOKIE, token, cookieOptions());
}

function clearSessionCookie(res) {
  const options = cookieOptions();
  delete options.maxAge;
  res.clearCookie(SESSION_COOKIE, options);
}

function attachSession(req, res, next) {
  const token = req.cookies ? req.cookies[SESSION_COOKIE] : undefined;
  if (!token || typeof token !== 'string') return next();

  const tokenHash = hashToken(token);
  const session = db
    .prepare(
      `SELECT s.token_hash AS tokenHash,
              s.csrf_token AS csrfToken,
              s.expires_at AS expiresAt,
              u.id,
              u.name,
              u.email,
              u.role,
              u.created_at
         FROM sessions s
         JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = ?`
    )
    .get(tokenHash);

  if (!session || Date.parse(session.expiresAt) <= Date.now()) {
    if (session) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
    clearSessionCookie(res);
    return next();
  }

  req.user = publicUser(session);
  req.auth = {
    tokenHash: session.tokenHash,
    csrfToken: session.csrfToken,
  };
  return next();
}

function requireAuth(req, _res, next) {
  if (!req.user) return next(new HttpError(401, 'Please sign in to continue.'));
  return next();
}

function requireAdmin(req, _res, next) {
  if (!req.user) return next(new HttpError(401, 'Please sign in to continue.'));
  if (req.user.role !== 'admin') {
    return next(new HttpError(403, 'Administrator access is required.'));
  }
  return next();
}

function safeEqual(left, right) {
  const a = Buffer.from(String(left));
  const b = Buffer.from(String(right));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function requireCsrf(req, _res, next) {
  if (!req.auth) return next();
  const provided = req.get('x-csrf-token');
  if (!provided || !safeEqual(provided, req.auth.csrfToken)) {
    return next(new HttpError(403, 'Your security token is invalid. Refresh the page and try again.'));
  }
  return next();
}

function sameOrigin(req, _res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();

  const origin = req.get('origin');
  if (!origin) return next();

  try {
    if (new URL(origin).host !== req.get('host')) {
      return next(new HttpError(403, 'Cross-origin requests are not allowed.'));
    }
  } catch {
    return next(new HttpError(403, 'Invalid request origin.'));
  }
  return next();
}

function authRateLimiter(req, res, next) {
  const now = Date.now();
  const key = req.ip || 'unknown';
  let entry = authAttempts.get(key);

  if (!entry || entry.resetAt <= now) {
    entry = { count: 0, resetAt: now + AUTH_WINDOW_MS };
    authAttempts.set(key, entry);
  }

  entry.count += 1;

  if (authAttempts.size > 5000) {
    for (const [attemptKey, attempt] of authAttempts) {
      if (attempt.resetAt <= now) authAttempts.delete(attemptKey);
    }
  }

  if (entry.count > AUTH_MAX_ATTEMPTS) {
    res.set('Retry-After', String(Math.ceil((entry.resetAt - now) / 1000)));
    return next(new HttpError(429, 'Too many attempts. Please wait a few minutes and try again.'));
  }

  return next();
}

async function verifyPassword(password, passwordHash) {
  return bcrypt.compare(password, passwordHash || DUMMY_PASSWORD_HASH);
}

module.exports = {
  SESSION_COOKIE,
  attachSession,
  authRateLimiter,
  clearSessionCookie,
  createSession,
  hashToken,
  publicUser,
  requireAdmin,
  requireAuth,
  requireCsrf,
  sameOrigin,
  setSessionCookie,
  verifyPassword,
};
