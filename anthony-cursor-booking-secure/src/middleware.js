'use strict';

const crypto = require('crypto');
const config = require('./config');
const { statements } = require('./db');
const { safeEqual } = require('./validate');

function asyncHandler(fn) {
  return function asyncWrapped(req, res, next) {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

function loadUser(req, res, next) {
  if (!req.session || !req.session.userId) {
    req.user = null;
    return next();
  }
  const user = statements.findUserById.get(req.session.userId);
  if (!user || (user.role !== 'user' && user.role !== 'admin')) {
    return req.session.destroy(() => {
      req.user = null;
      next();
    });
  }
  req.user = user;
  return next();
}

function requireAuth(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Log in required.' });
  return next();
}

function requireAdmin(req, res, next) {
  if (!req.user || req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Admin access required.' });
  }
  return next();
}

function ensureCsrf(req) {
  if (!req.session.csrfToken) {
    req.session.csrfToken = crypto.randomBytes(32).toString('base64url');
  }
  return req.session.csrfToken;
}

function signCsrf(token) {
  const mac = crypto.createHmac('sha256', config.sessionSecret).update(token).digest('base64url');
  return `${token}.${mac}`;
}

function readCookie(req, name) {
  const header = req.headers.cookie;
  if (typeof header !== 'string' || header.length > 4096) return '';
  const parts = header.split(';');
  for (const part of parts) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    if (part.slice(0, index).trim() !== name) continue;
    try {
      return decodeURIComponent(part.slice(index + 1).trim());
    } catch {
      return '';
    }
  }
  return '';
}

function csrfCookieMatches(signed, presented) {
  if (typeof signed !== 'string' || typeof presented !== 'string') return false;
  const index = signed.lastIndexOf('.');
  if (index <= 0) return false;
  const token = signed.slice(0, index);
  const mac = signed.slice(index + 1);
  const expected = crypto.createHmac('sha256', config.sessionSecret).update(token).digest('base64url');
  return safeEqual(mac, expected) && safeEqual(token, presented);
}

function issueAnonymousCsrf(req, res) {
  const existing = readCookie(req, config.csrfCookieName);
  const index = existing.lastIndexOf('.');
  if (index > 0) {
    const token = existing.slice(0, index);
    if (csrfCookieMatches(existing, token)) return token;
  }
  const token = crypto.randomBytes(32).toString('base64url');
  res.cookie(config.csrfCookieName, signCsrf(token), {
    ...config.cookieBase,
    maxAge: config.sessionTtlMs,
  });
  return token;
}

function requireCsrf(req, res, next) {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next();
  const sent = req.get('x-csrf-token');
  const presented = typeof sent === 'string' ? sent : '';
  if (req.session && req.session.userId) {
    const expected = typeof req.session.csrfToken === 'string' ? req.session.csrfToken : '';
    if (!safeEqual(presented, expected)) {
      return res.status(403).json({ error: 'Invalid or missing CSRF token. Reload the page and try again.' });
    }
    return next();
  }
  if (!csrfCookieMatches(readCookie(req, config.csrfCookieName), presented)) {
    return res.status(403).json({ error: 'Invalid or missing CSRF token. Reload the page and try again.' });
  }
  return next();
}

function rejectCrossOrigin(req, res, next) {
  const origin = req.get('origin');
  if (!origin) return next();
  let originHost = '';
  try {
    originHost = new URL(origin).host;
  } catch {
    return res.status(403).json({ error: 'Cross-origin request blocked.' });
  }
  if (!req.get('host') || originHost !== req.get('host')) {
    return res.status(403).json({ error: 'Cross-origin request blocked.' });
  }
  return next();
}

function publicUser(user) {
  return { id: user.id, email: user.email, role: user.role };
}

module.exports = {
  asyncHandler,
  loadUser,
  requireAuth,
  requireAdmin,
  ensureCsrf,
  issueAnonymousCsrf,
  requireCsrf,
  rejectCrossOrigin,
  publicUser,
};
