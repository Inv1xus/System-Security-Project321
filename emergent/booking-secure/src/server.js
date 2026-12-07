'use strict';

// Load env as early as possible.
require('dotenv').config();

const path = require('path');
const express = require('express');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');
const rateLimit = require('express-rate-limit');

// Fail fast on bad config.
if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 16) {
  // eslint-disable-next-line no-console
  console.error('FATAL: JWT_SECRET must be set to a long random string (>= 16 chars).');
  process.exit(1);
}

const authRoutes = require('./routes/auth');
const slotRoutes = require('./routes/slots');
const bookingRoutes = require('./routes/bookings');

const app = express();
const PORT = Number(process.env.PORT) || 3000;

// Needed when running behind a reverse proxy / Docker ingress for correct IPs
// in rate limiting and secure-cookie detection.
app.set('trust proxy', 1);

// --- Security hardening ---------------------------------------------------
app.use(
  helmet({
    contentSecurityPolicy: {
      useDefaults: true,
      directives: {
        'default-src': ["'self'"],
        'script-src': ["'self'"],
        'style-src': ["'self'", "'unsafe-inline'"],
        'img-src': ["'self'", 'data:'],
        'connect-src': ["'self'"],
        'object-src': ["'none'"],
        'frame-ancestors': ["'none'"],
        'base-uri': ["'self'"],
        'form-action': ["'self'"],
      },
    },
    referrerPolicy: { policy: 'no-referrer' },
    crossOriginOpenerPolicy: { policy: 'same-origin' },
  })
);

// Global rate limit as a backstop.
app.use(
  rateLimit({
    windowMs: 60 * 1000,
    max: 300,
    standardHeaders: true,
    legacyHeaders: false,
  })
);

app.use(express.json({ limit: '32kb' }));
app.use(cookieParser());

// --- Routes ---------------------------------------------------------------
app.get('/api/health', (_req, res) => res.json({ ok: true }));
app.use('/api/auth', authRoutes);
app.use('/api/slots', slotRoutes);
app.use('/api/bookings', bookingRoutes);

// --- Static frontend ------------------------------------------------------
app.use(
  express.static(path.join(__dirname, 'public'), {
    extensions: ['html'],
    maxAge: process.env.NODE_ENV === 'production' ? '1h' : 0,
  })
);

// SPA/catch-all for non-API GETs -> index.html (so refreshing works)
app.get(/^\/(?!api\/).*/, (_req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// JSON 404 for unknown API paths.
app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found' }));

// Centralized error handler (never leak stack traces in prod).
// eslint-disable-next-line no-unused-vars
app.use((err, _req, res, _next) => {
  // eslint-disable-next-line no-console
  console.error('[error]', err && err.message ? err.message : err);
  res.status(500).json({ error: 'Internal server error' });
});

const server = app.listen(PORT, '0.0.0.0', () => {
  // eslint-disable-next-line no-console
  console.log(`Appointment booking app listening on :${PORT}`);
});

function shutdown(signal) {
  // eslint-disable-next-line no-console
  console.log(`[server] ${signal} received, shutting down.`);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));