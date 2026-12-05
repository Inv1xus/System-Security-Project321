'use strict';

const crypto = require('node:crypto');

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function parseCookies(header) {
  const cookies = Object.create(null);

  if (typeof header !== 'string' || header.length === 0) {
    return cookies;
  }

  for (const part of header.split(';')) {
    const separator = part.indexOf('=');

    if (separator <= 0) {
      continue;
    }

    const name = part.slice(0, separator).trim();

    if (!name || cookies[name] !== undefined) {
      continue;
    }

    const rawValue = part.slice(separator + 1).trim();

    try {
      cookies[name] = decodeURIComponent(rawValue);
    } catch {
      // Ignore malformed cookies rather than failing the whole request.
    }
  }

  return cookies;
}

function cookieIsSecure(config, req) {
  if (config.cookieSecure === true) {
    return true;
  }

  if (config.cookieSecure === false) {
    return false;
  }

  return req.secure;
}

function baseCookieOptions(config, req) {
  return {
    httpOnly: true,
    secure: cookieIsSecure(config, req),
    sameSite: 'lax',
    path: '/'
  };
}

function createSessionStore(db, config) {
  const getSession = db.prepare(`
    SELECT
      s.token_hash AS tokenHash,
      s.user_id AS userId,
      s.csrf_token AS csrfToken,
      s.expires_at AS expiresAt,
      u.email AS email
    FROM sessions s
    LEFT JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ?
  `);

  const insertSession = db.prepare(`
    INSERT INTO sessions (token_hash, user_id, csrf_token, created_at, expires_at)
    VALUES (?, ?, ?, ?, ?)
  `);

  const deleteSession = db.prepare('DELETE FROM sessions WHERE token_hash = ?');
  const pruneUserSessions = db.prepare(`
    DELETE FROM sessions
    WHERE token_hash IN (
      SELECT token_hash
      FROM sessions
      WHERE user_id = ?
      ORDER BY created_at DESC, token_hash DESC
      LIMIT -1 OFFSET ?
    )
  `);

  function makeSession(userId, ttlMs = config.sessionTtlMs) {
    const token = crypto.randomBytes(32).toString('base64url');
    const tokenHash = hashToken(token);
    const csrfToken = crypto.randomBytes(32).toString('base64url');
    const now = Date.now();
    const expiresAt = now + ttlMs;

    insertSession.run(tokenHash, userId, csrfToken, now, expiresAt);

    return {
      token,
      tokenHash,
      csrfToken,
      userId,
      expiresAt
    };
  }

  const rotateForUser = db.transaction((oldTokenHash, userId) => {
    const session = makeSession(userId);

    if (oldTokenHash) {
      deleteSession.run(oldTokenHash);
    }

    pruneUserSessions.run(userId, config.maxSessionsPerUser);
    return session;
  });

  const createAnonymousSession = db.transaction(() =>
    makeSession(null, Math.min(config.sessionTtlMs, config.anonymousSessionTtlMs))
  );

  function removeExistingSessionCookieHeader(res) {
    const existing = res.getHeader('Set-Cookie');

    if (!existing) {
      return;
    }

    const cookies = Array.isArray(existing) ? existing : [existing];
    const remaining = cookies.filter(
      (cookie) => !String(cookie).startsWith(`${config.sessionCookieName}=`)
    );

    if (remaining.length > 0) {
      res.setHeader('Set-Cookie', remaining);
    } else {
      res.removeHeader('Set-Cookie');
    }
  }

  function setSessionCookie(res, req, token, maxAgeMs = config.sessionTtlMs) {
    // Keep exactly one session cookie in the response, even if a route rotates
    // an anonymous session created earlier in the same request.
    removeExistingSessionCookieHeader(res);
    res.cookie(config.sessionCookieName, token, {
      ...baseCookieOptions(config, req),
      maxAge: maxAgeMs
    });
  }

  function clearSessionCookie(res, req) {
    removeExistingSessionCookieHeader(res);
    res.clearCookie(config.sessionCookieName, baseCookieOptions(config, req));
  }

  function rotateSessionForUser(req, res, userId) {
    const session = rotateForUser(req.session?.tokenHash || null, userId);
    setSessionCookie(res, req, session.token, config.sessionTtlMs);
    return session;
  }

  function ensureSession(req, res, next) {
    if (req.session) {
      return next();
    }

    const anonymous = createAnonymousSession();
    const maxAgeMs = Math.max(1_000, anonymous.expiresAt - Date.now());

    req.session = {
      tokenHash: anonymous.tokenHash,
      csrfToken: anonymous.csrfToken,
      expiresAt: anonymous.expiresAt
    };
    req.user = null;
    res.locals.user = null;
    res.locals.csrfToken = anonymous.csrfToken;
    setSessionCookie(res, req, anonymous.token, maxAgeMs);

    return next();
  }

  function sessionMiddleware(req, res, next) {
    const cookies = parseCookies(req.headers.cookie);
    const cookieToken = cookies[config.sessionCookieName];
    let session = null;

    if (typeof cookieToken === 'string' && TOKEN_PATTERN.test(cookieToken)) {
      session = getSession.get(hashToken(cookieToken)) || null;
    }

    if (session && session.expiresAt <= Date.now()) {
      deleteSession.run(session.tokenHash);
      session = null;
    }

    if (session && session.userId !== null && !session.email) {
      deleteSession.run(session.tokenHash);
      session = null;
    }

    if (!session) {
      req.session = null;
      req.user = null;
      res.locals.user = null;
      res.locals.csrfToken = '';
      return next();
    }

    req.session = {
      tokenHash: session.tokenHash,
      csrfToken: session.csrfToken,
      expiresAt: session.expiresAt
    };
    req.user =
      session.userId === null
        ? null
        : {
            id: session.userId,
            email: session.email
          };

    res.locals.user = req.user;
    res.locals.csrfToken = session.csrfToken;

    return next();
  }

  return {
    sessionMiddleware,
    ensureSession,
    rotateSessionForUser,
    clearSessionCookie,
    deleteSessionByHash(tokenHash) {
      deleteSession.run(tokenHash);
    }
  };
}

module.exports = {
  createSessionStore,
  parseCookies
};
