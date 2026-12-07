'use strict';

const crypto = require('node:crypto');

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function parseCookies(header) {
  const out = Object.create(null);
  if (typeof header !== 'string') return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 1) continue;
    const name = part.slice(0, idx).trim();
    const raw = part.slice(idx + 1).trim();
    if (name in out) continue; // first occurrence wins
    try {
      out[name] = decodeURIComponent(raw);
    } catch {
      out[name] = raw;
    }
  }
  return out;
}

function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
}

function createAuth({ db, config }) {
  // "__Host-" cookies must be Secure, path=/ and host-only: browsers then refuse
  // to let subdomains or plain-HTTP pages overwrite them.
  const cookieName = config.cookieSecure ? '__Host-sid' : 'sid';

  const insertSession = db.prepare(
    'INSERT INTO sessions (token_hash, user_id, csrf_token, created_at, expires_at) VALUES (?, ?, ?, ?, ?)'
  );
  const findSession = db.prepare(`
    SELECT s.user_id AS userId, s.csrf_token AS csrfToken, u.username AS username
    FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ? AND s.expires_at > ?
  `);
  const deleteSession = db.prepare('DELETE FROM sessions WHERE token_hash = ?');
  const deleteExpired = db.prepare('DELETE FROM sessions WHERE expires_at <= ?');

  function createSession(userId) {
    const token = crypto.randomBytes(32).toString('base64url');
    const csrfToken = crypto.randomBytes(32).toString('base64url');
    const now = Date.now();
    insertSession.run(sha256(token), userId, csrfToken, now, now + config.sessionTtlMs);
    return { token, csrfToken };
  }

  function setSessionCookie(res, token) {
    res.cookie(cookieName, token, {
      httpOnly: true,
      secure: config.cookieSecure,
      sameSite: 'strict',
      path: '/',
      maxAge: config.sessionTtlMs,
    });
  }

  function clearSessionCookie(res) {
    res.clearCookie(cookieName, { httpOnly: true, secure: config.cookieSecure, sameSite: 'strict', path: '/' });
  }

  // Deletes the session the request came with, if any.
  function destroySession(req) {
    if (req.sessionTokenHash) deleteSession.run(req.sessionTokenHash);
    req.user = null;
    req.session = null;
    req.sessionTokenHash = null;
  }

  function loadSession(req, res, next) {
    req.user = null;
    req.session = null;
    req.sessionTokenHash = null;
    const token = parseCookies(req.headers.cookie)[cookieName];
    if (token && token.length <= 128) {
      const tokenHash = sha256(token);
      const row = findSession.get(tokenHash, Date.now());
      if (row) {
        req.sessionTokenHash = tokenHash;
        req.session = { csrfToken: row.csrfToken };
        req.user = { id: row.userId, username: row.username };
      }
    }
    next();
  }

  function requireAuth(req, res, next) {
    if (!req.user) return res.status(401).json({ error: 'Please log in.' });
    next();
  }

  function requireCsrf(req, res, next) {
    if (SAFE_METHODS.has(req.method)) return next();
    if (!req.session || !safeEqual(req.get('x-csrf-token'), req.session.csrfToken)) {
      return res.status(403).json({ error: 'Invalid or missing security token. Please reload the page.' });
    }
    next();
  }

  function purgeExpired() {
    return deleteExpired.run(Date.now()).changes;
  }

  return {
    cookieName,
    createSession,
    setSessionCookie,
    clearSessionCookie,
    destroySession,
    loadSession,
    requireAuth,
    requireCsrf,
    purgeExpired,
  };
}

module.exports = { createAuth, parseCookies, SAFE_METHODS };
