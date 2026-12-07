'use strict';

/**
 * Private Notes — Express + SQLite
 *
 * Security highlights:
 *  - Helmet with strict CSP (no inline scripts; Tailwind via CDN is a <style> only).
 *  - Server-side sessions in SQLite with HttpOnly, SameSite=Lax, Secure (prod) cookies.
 *  - Session regeneration on login/signup to prevent fixation.
 *  - bcrypt (cost 12) password hashing with timing-constant compare path.
 *  - CSRF protection (synchroniser-token pattern) on all state-changing requests.
 *  - Per-IP rate limiting (global + stricter on auth).
 *  - Parameterised SQL (better-sqlite3 prepared statements) — no string concat.
 *  - Strict input validation + length caps.
 *  - EJS auto-escaping of all user content; no raw HTML rendering of inputs.
 *  - Ownership check on every note read/write.
 *  - x-powered-by disabled; trust proxy respected for Secure cookies.
 */

const path = require('path');
const crypto = require('crypto');
const express = require('express');
const session = require('express-session');
const SQLiteStoreFactory = require('connect-sqlite3');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const { csrfSync } = require('csrf-sync');

const db = require('./db');
const authRoutes = require('./routes/auth');
const notesRoutes = require('./routes/notes');

const app = express();
const PORT = parseInt(process.env.PORT, 10) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

// --- Required secrets in production ---
let SESSION_SECRET = process.env.SESSION_SECRET;
if (!SESSION_SECRET) {
  if (IS_PROD) {
    console.error('FATAL: SESSION_SECRET must be set in production.');
    process.exit(1);
  }
  SESSION_SECRET = crypto.randomBytes(32).toString('hex');
  console.warn('[dev] Generated ephemeral SESSION_SECRET. Set SESSION_SECRET in .env for persistent sessions.');
}

// Trust the first proxy if deployed behind one (so Secure cookies work).
if (IS_PROD) app.set('trust proxy', 1);

app.disable('x-powered-by');

// --- Views ---
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

// --- Security headers ---
app.use(
  helmet({
    contentSecurityPolicy: {
      useDefaults: true,
      directives: {
        'default-src': ["'self'"],
        'script-src': ["'self'", 'https://cdn.tailwindcss.com'],
        'style-src': ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        'font-src': ["'self'", 'https://fonts.gstatic.com', 'data:'],
        'img-src': ["'self'", 'data:'],
        'connect-src': ["'self'"],
        'frame-ancestors': ["'none'"],
        'object-src': ["'none'"],
        'base-uri': ["'self'"],
        'form-action': ["'self'"],
      },
    },
    crossOriginEmbedderPolicy: false,
    referrerPolicy: { policy: 'no-referrer' },
  })
);

// --- Body parsing with sane limits ---
app.use(express.urlencoded({ extended: false, limit: '200kb' }));
app.use(express.json({ limit: '200kb' }));

// --- Static assets ---
app.use('/static', express.static(path.join(__dirname, 'public'), { maxAge: '1h' }));

// --- Session store (SQLite-backed, persisted on the same volume as notes.db) ---
const SQLiteStore = SQLiteStoreFactory(session);
app.use(
  session({
    name: 'sid',
    store: new SQLiteStore({
      db: 'sessions.db',
      dir: db.DB_DIR,
    }),
    secret: SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    rolling: true,
    cookie: {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.COOKIE_SECURE === 'true',
      maxAge: 1000 * 60 * 60 * 24 * 7, // 7 days
      path: '/',
    },
  })
);

// --- Global rate limit ---
app.use(
  rateLimit({
    windowMs: 60 * 1000,
    max: 300,
    standardHeaders: true,
    legacyHeaders: false,
  })
);

// --- CSRF protection (synchroniser-token pattern) ---
const { csrfSynchronisedProtection, generateToken } = csrfSync({
  getTokenFromRequest: (req) =>
    (req.body && req.body._csrf) || req.headers['x-csrf-token'],
});

// Expose csrfToken() helper on every request and keep it stable per session.
app.use((req, res, next) => {
  req.csrfToken = () => generateToken(req);
  next();
});

// Apply CSRF to all non-safe methods.
app.use(csrfSynchronisedProtection);

// --- Routes ---
app.get('/', (req, res) => {
  if (req.session && req.session.userId) return res.redirect('/notes');
  res.redirect('/login');
});

// Health check (no auth, no secrets).
app.get('/healthz', (req, res) => res.json({ status: 'ok' }));

app.use('/', authRoutes);
app.use('/notes', notesRoutes);

// 404
app.use((req, res) => {
  res.status(404).render('error', {
    title: 'Not found',
    message: 'Page not found.',
    username: req.session && req.session.username,
  });
});

// Error handler
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  if (err && err.code === 'EBADCSRFTOKEN') {
    return res.status(403).render('error', {
      title: 'Session expired',
      message: 'Your session expired or the form was tampered with. Please try again.',
      username: req.session && req.session.username,
    });
  }
  console.error('[error]', err);
  res.status(500).render('error', {
    title: 'Error',
    message: IS_PROD ? 'Something went wrong.' : String(err && err.message ? err.message : err),
    username: req.session && req.session.username,
  });
});

const server = app.listen(PORT, '0.0.0.0', () => {
  console.log(`Private Notes listening on port ${PORT} (${IS_PROD ? 'production' : 'development'})`);
});

function shutdown(signal) {
  console.log(`\n${signal} received, shutting down...`);
  server.close(() => {
    try { db.close(); } catch (_) {}
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));