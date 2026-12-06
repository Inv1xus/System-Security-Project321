'use strict';

const crypto = require('node:crypto');
const { db } = require('./db');

const SESSION_COOKIE = 'lumen_sid';
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const secureCookies = process.env.COOKIE_SECURE === 'true';

const cookieOptions = {
  httpOnly: true,
  sameSite: 'strict',
  secure: secureCookies,
  path: '/',
};

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function parseCookies(header) {
  const cookies = Object.create(null);

  if (!header) {
    return cookies;
  }

  for (const part of header.split(';')) {
    const separator = part.indexOf('=');

    if (separator === -1) {
      continue;
    }

    const name = part.slice(0, separator).trim();
    const rawValue = part.slice(separator + 1).trim();

    if (!name || Object.prototype.hasOwnProperty.call(cookies, name)) {
      continue;
    }

    try {
      cookies[name] = decodeURIComponent(rawValue);
    } catch {
      cookies[name] = rawValue;
    }
  }

  return cookies;
}

function createSession(userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  const csrfToken = crypto.randomBytes(32).toString('base64url');
  const tokenHash = hashToken(token);
  const now = Date.now();
  const expiresAt = now + SESSION_TTL_MS;

  db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now);
  db.prepare(
    `INSERT INTO sessions (token_hash, user_id, csrf_token, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?)`
  ).run(tokenHash, userId, csrfToken, now, expiresAt);

  return { token, csrfToken, expiresAt };
}

function setSessionCookie(res, token) {
  res.cookie(SESSION_COOKIE, token, {
    ...cookieOptions,
    maxAge: SESSION_TTL_MS,
  });
}

function clearSessionCookie(res) {
  res.clearCookie(SESSION_COOKIE, cookieOptions);
}

function attachSession(req, res, next) {
  const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];

  if (!token || token.length > 512) {
    return next();
  }

  const tokenHash = hashToken(token);
  const row = db
    .prepare(
      `SELECT s.token_hash, s.csrf_token, s.expires_at, u.id AS user_id, u.email
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ?`
    )
    .get(tokenHash);

  if (!row || row.expires_at <= Date.now()) {
    if (row) {
      db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
    }

    clearSessionCookie(res);
    return next();
  }

  req.user = {
    id: row.user_id,
    email: row.email,
  };
  req.session = {
    tokenHash,
    csrfToken: row.csrf_token,
    expiresAt: row.expires_at,
  };

  next();
}

function requireAuth(req, res, next) {
  if (!req.user) {
    return res.status(401).json({ error: 'Authentication required.' });
  }

  next();
}

function requireCsrf(req, res, next) {
  const supplied = req.get('x-csrf-token');
  const suppliedBuffer =
    req.session && typeof supplied === 'string' ? Buffer.from(supplied) : null;
  const expectedBuffer = req.session ? Buffer.from(req.session.csrfToken) : null;

  if (
    !suppliedBuffer ||
    !expectedBuffer ||
    suppliedBuffer.length !== expectedBuffer.length ||
    !crypto.timingSafeEqual(suppliedBuffer, expectedBuffer)
  ) {
    return res.status(403).json({
      error: 'Invalid security token. Refresh the page and try again.',
    });
  }

  next();
}

function destroyCurrentSession(req) {
  if (req.session) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(req.session.tokenHash);
  }
}

module.exports = {
  SESSION_COOKIE,
  attachSession,
  clearSessionCookie,
  createSession,
  destroyCurrentSession,
  requireAuth,
  requireCsrf,
  setSessionCookie,
};
