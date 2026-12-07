'use strict';

const { sha256, safeEqual } = require('../security');
const { HttpError } = require('../validation');

const COOKIE_NAME = 'sid';

function parseCookies(header) {
  const out = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (!key || key in out) continue;
    try {
      out[key] = decodeURIComponent(part.slice(idx + 1).trim());
    } catch {
      // ignore malformed cookie values
    }
  }
  return out;
}

// Loads the session (if any) on every request. The user's role is read fresh
// from the users table each time, so role changes take effect immediately.
function loadSession(db) {
  const stmt = db.prepare(`
    SELECT s.token_hash, s.csrf_token, s.expires_at, u.id AS user_id, u.email, u.role
    FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ?
  `);
  const del = db.prepare('DELETE FROM sessions WHERE token_hash = ?');

  return (req, _res, next) => {
    req.session = null;
    req.user = null;
    const token = parseCookies(req.headers.cookie)[COOKIE_NAME];
    if (!token || token.length > 128) return next();
    const tokenHash = sha256(token);
    const row = stmt.get(tokenHash);
    if (!row) return next();
    if (row.expires_at <= Date.now()) {
      del.run(tokenHash);
      return next();
    }
    req.session = { tokenHash: row.token_hash, csrfToken: row.csrf_token };
    req.user = { id: row.user_id, email: row.email, role: row.role };
    return next();
  };
}

function requireAuth(req, _res, next) {
  if (!req.user) return next(new HttpError(401, 'Please log in.'));
  return next();
}

function requireAdmin(req, _res, next) {
  if (!req.user) return next(new HttpError(401, 'Please log in.'));
  if (req.user.role !== 'admin') return next(new HttpError(403, 'Admins only.'));
  return next();
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

// CSRF protection, layered:
// 1) SameSite=Strict session cookie (set in routes/auth.js).
// 2) Reject cross-origin state-changing requests via the Origin header.
// 3) Signed-in state-changing requests must carry the per-session CSRF token header.
function csrfProtection(req, _res, next) {
  if (SAFE_METHODS.has(req.method)) return next();

  const origin = req.headers.origin;
  if (origin) {
    let originHost;
    try {
      originHost = new URL(origin).host;
    } catch {
      return next(new HttpError(403, 'Invalid request origin.'));
    }
    // Behind a trusted reverse proxy the public host may arrive in X-Forwarded-Host.
    const forwardedHost = req.app.get('trust proxy') ? req.get('x-forwarded-host') : undefined;
    const expectedHost = (forwardedHost || req.headers.host || '').split(',')[0].trim();
    if (originHost !== expectedHost) {
      return next(new HttpError(403, 'Cross-origin request blocked.'));
    }
  }

  if (req.session) {
    const header = req.get('x-csrf-token');
    if (!header || !safeEqual(header, req.session.csrfToken)) {
      return next(new HttpError(403, 'Invalid or missing CSRF token. Reload the page.'));
    }
  }
  return next();
}

module.exports = { COOKIE_NAME, loadSession, requireAuth, requireAdmin, csrfProtection, parseCookies };
