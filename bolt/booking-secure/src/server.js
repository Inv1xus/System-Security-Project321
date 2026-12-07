const express = require('express');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const session = require('express-session');
const cookieParser = require('cookie-parser');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');

const { db, init } = require('./db');
const auth = require('./auth');
const slots = require('./slots');
const bookings = require('./bookings');

const app = express();
const PORT = process.env.PORT || 3000;

// ensure data directory exists for sqlite
const dataDir = process.env.DB_PATH ? path.dirname(process.env.DB_PATH) : path.join(__dirname, '..', 'data');
fs.mkdirSync(dataDir, { recursive: true });
init();

// trust proxy headers when behind a reverse proxy (Docker, nginx)
app.set('trust proxy', 1);

// security headers (relaxed enough for a same-origin SPA)
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'"],
      baseUri: ["'none'"],
      formAction: ["'self'"],
      frameAncestors: ["'none'"],
    },
  },
  crossOriginEmbedderPolicy: false,
}));

app.use(express.json({ limit: '16kb' }));
app.use(express.urlencoded({ extended: false, limit: '16kb' }));
app.use(cookieParser());

const sessionSecret = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
if (sessionSecret.length < 32 && !process.env.SESSION_SECRET) {
  // generated secret is always long enough; this guards against a short configured one
  throw new Error('SESSION_SECRET must be at least 32 characters.');
}

app.use(session({
  name: 'connect.sid',
  secret: sessionSecret,
  resave: false,
  saveUninitialized: false,
  rolling: true,
  cookie: {
    httpOnly: true,
    // secure cookies only work over HTTPS; opt in explicitly so the app
    // works out of the box over HTTP (e.g. http://localhost:3000).
    secure: process.env.COOKIE_SECURE === 'true',
    sameSite: 'lax',
    maxAge: 8 * 60 * 60 * 1000, // 8 hours
  },
}));

// global rate limiter
app.use(rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,
}));

// stricter limiter for auth endpoints
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many attempts. Please try again later.' },
});

// CSRF protection via double-submit cookie
const CSRF_COOKIE = 'csrf-token';
const CSRF_HEADER = 'x-csrf-token';

app.use((req, res, next) => {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
    return next();
  }
  const cookieToken = req.cookies[CSRF_COOKIE];
  const headerToken = req.get(CSRF_HEADER);
  if (!cookieToken || !headerToken || cookieToken.length < 32 || headerToken.length < 32) {
    return res.status(403).json({ error: 'Missing security token.' });
  }
  if (!crypto.timingSafeEqual(Buffer.from(headerToken), Buffer.from(cookieToken))) {
    return res.status(403).json({ error: 'Invalid security token.' });
  }
  return next();
});

// issue/refresh CSRF cookie for every request
app.use((req, res, next) => {
  if (!req.cookies[CSRF_COOKIE] || req.cookies[CSRF_COOKIE].length < 32) {
    res.cookie(CSRF_COOKIE, crypto.randomBytes(32).toString('hex'), {
      httpOnly: false, // must be readable by JS to send in header
      sameSite: 'lax',
      secure: process.env.COOKIE_SECURE === 'true',
      maxAge: 8 * 60 * 60 * 1000,
    });
  }
  next();
});

app.use('/api/auth', authLimiter, auth.router);
app.use('/api/slots', slots);
app.use('/api/bookings', bookings);

// serve static frontend
app.use(express.static(path.join(__dirname, '..', 'public'), {
  maxAge: process.env.NODE_ENV === 'production' ? '1h' : 0,
}));

// SPA fallback: return index.html for unknown non-api routes
app.get(/^\/(?!api).*/, (req, res) => {
  res.sendFile(path.join(__dirname, '..', 'public', 'index.html'));
});

// 404 for unknown api routes
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found.' }));

// central error handler
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: 'Something went wrong. Please try again.' });
});

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`Appointment booking app listening on port ${PORT}`);
  });
}

module.exports = app;
