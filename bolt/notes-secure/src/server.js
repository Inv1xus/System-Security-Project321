'use strict';

const express = require('express');
const compression = require('compression');
const path = require('path');

const auth = require('./auth');
const notes = require('./notes');

const app = express();
const PORT = Number(process.env.PORT || 3000);
const TRUST_PROXY = process.env.TRUST_PROXY === 'true';

// COOKIE_SECURE: 'true' or 'false' forces a value; unset = auto-detect per request.
const cookieSecureForced =
  process.env.COOKIE_SECURE === 'true' ? true : process.env.COOKIE_SECURE === 'false' ? false : null;

function cookieSecureForReq(req) {
  if (cookieSecureForced !== null) return cookieSecureForced;
  return Boolean((TRUST_PROXY && req.headers['x-forwarded-proto'] === 'https') || req.secure);
}

if (TRUST_PROXY) app.set('trust proxy', 1);
app.disable('x-powered-by');

app.use(compression());

// --- Security headers ---
app.use((req, res, next) => {
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; " +
      "form-action 'self'; frame-ancestors 'none'; base-uri 'self'"
  );
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  if (cookieSecureForReq(req)) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
});

// --- Body parsing ---
app.use(express.json({ limit: '100kb' }));

// --- Simple in-process rate limiter ---
const WINDOW_MS = 15 * 60 * 1000;
const attempts = new Map();

function rateLimit(max) {
  return (req, res, next) => {
    const now = Date.now();
    if (attempts.size > 10_000) {
      for (const [key, value] of attempts) {
        if (now - value.start > WINDOW_MS) attempts.delete(key);
      }
    }
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    let entry = attempts.get(ip);
    if (!entry || now - entry.start > WINDOW_MS) {
      entry = { start: now, count: 0 };
      attempts.set(ip, entry);
    }
    entry.count += 1;
    if (entry.count > max) {
      return res.status(429).json({ error: 'Too many requests. Please try again later.' });
    }
    next();
  };
}

// --- Static frontend ---
app.use(
  express.static(path.join(__dirname, '..', 'public'), {
    etag: true,
    lastModified: true,
    maxAge: '1h',
  })
);

// --- Health check ---
app.get('/api/health', (req, res) => {
  res.json({ ok: true });
});

// --- Auth routes ---
app.post('/api/auth/signup', rateLimit(10), (req, res, next) => {
  auth
    .signup(req.body || {})
    .then(({ user, token, expiresAt }) => {
      auth.setSessionCookie(res, token, expiresAt, cookieSecureForReq(req));
      res.status(201).json({ user });
    })
    .catch(next);
});

app.post('/api/auth/login', rateLimit(10), (req, res, next) => {
  auth
    .login(req.body || {})
    .then(({ user, token, expiresAt }) => {
      auth.setSessionCookie(res, token, expiresAt, cookieSecureForReq(req));
      res.json({ user });
    })
    .catch(next);
});

app.post('/api/auth/logout', (req, res, next) => {
  const raw = auth.readToken(req);
  if (raw) auth.logout(raw);
  auth.clearSessionCookie(res, cookieSecureForReq(req));
  res.json({ ok: true });
});

app.get('/api/auth/me', (req, res, next) => {
  auth
    .requireUser(req)
    .then((user) => res.json({ user }))
    .catch(next);
});

// --- Notes routes (all require login) ---
function requireAuth(req, res, next) {
  auth
    .requireUser(req)
    .then((user) => {
      req.user = user;
      next();
    })
    .catch(next);
}

app.use('/api/notes', requireAuth);
app.use('/api/notes', notes);

// --- Errors ---
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  if (err && err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Invalid JSON' });
  }
  if (err && err.type === 'entity.too.large') {
    return res.status(413).json({ error: 'Payload too large' });
  }
  const status = Number(err && err.status) || 500;
  const message = status < 500 ? err.message : 'Internal server error';
  if (status >= 500) console.error(err);
  res.status(status).json({ error: message });
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`Private Notes listening on port ${PORT}`);
});
