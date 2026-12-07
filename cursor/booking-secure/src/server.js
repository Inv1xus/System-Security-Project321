'use strict';

const crypto = require('crypto');
const path = require('path');
const express = require('express');
const helmet = require('helmet');
const session = require('express-session');
const rateLimit = require('express-rate-limit');
const config = require('./config');
const { db } = require('./db');
const SqliteSessionStore = require('./sessionStore');
const authRoutes = require('./routes/auth');
const slotRoutes = require('./routes/slots');
const bookingRoutes = require('./routes/bookings');
const adminRoutes = require('./routes/admin');
const { loadUser, requireAuth, requireAdmin, requireCsrf, rejectCrossOrigin } = require('./middleware');

const app = express();
const sessionStore = new SqliteSessionStore(db);
const publicDir = path.join(__dirname, '..', 'public');

if (config.trustProxy) app.set('trust proxy', 1);
app.set('query parser', 'simple');
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  next();
});

app.use(helmet({
  contentSecurityPolicy: {
    useDefaults: true,
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'"],
      fontSrc: ["'self'"],
      imgSrc: ["'self'"],
      connectSrc: ["'self'"],
      objectSrc: ["'none'"],
      baseUri: ["'none'"],
      frameAncestors: ["'none'"],
      formAction: ["'self'"],
      upgradeInsecureRequests: null,
    },
  },
  frameguard: { action: 'deny' },
  hsts: config.cookieSecure
    ? { maxAge: 15_552_000, includeSubDomains: false, preload: false }
    : false,
  referrerPolicy: { policy: 'no-referrer' },
  crossOriginEmbedderPolicy: false,
  crossOriginResourcePolicy: { policy: 'same-origin' },
}));

app.use(rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 600,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler(req, res) {
    res.status(429).json({ error: 'Too many requests. Try again later.' });
  },
}));

app.get('/health', (req, res) => {
  try {
    db.prepare('SELECT 1 AS ok').get();
    res.json({ ok: true });
  } catch (error) {
    console.error('health check failed');
    res.status(503).json({ ok: false });
  }
});

app.use('/api', rejectCrossOrigin);
app.use('/api', (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});
app.use(express.json({ limit: '16kb', type: 'application/json' }));

app.use(session({
  name: config.cookieName,
  secret: config.sessionSecret,
  store: sessionStore,
  resave: false,
  saveUninitialized: false,
  rolling: true,
  proxy: config.trustProxy,
  genid: () => crypto.randomBytes(32).toString('hex'),
  cookie: {
    ...config.cookieBase,
    maxAge: config.sessionTtlMs,
  },
}));

app.use(loadUser);
app.use('/api', requireCsrf);
app.use('/api/auth', authRoutes);
app.use('/api/slots', requireAuth, slotRoutes);
app.use('/api/bookings', requireAuth, bookingRoutes);
app.use('/api/admin', requireAuth, requireAdmin, adminRoutes);

app.use(express.static(publicDir, {
  dotfiles: 'deny',
  index: 'index.html',
  redirect: false,
  setHeaders(res, filePath) {
    if (filePath.endsWith('.html')) res.set('Cache-Control', 'no-cache');
  },
}));

app.use('/api', (req, res) => {
  res.status(404).json({ error: 'Not found.' });
});

app.use((req, res) => {
  res.status(404).type('text/plain').send('Not found.');
});

app.use((err, req, res, next) => {
  console.error(err && (err.code || err.type) ? (err.code || err.type) : 'request failed');
  if (res.headersSent) return next(err);
  const status = err.status || err.statusCode;
  if (status === 400) return res.status(400).json({ error: 'Invalid JSON.' });
  if (status === 413) return res.status(413).json({ error: 'Request is too large.' });
  return res.status(500).json({ error: 'Something went wrong.' });
});

sessionStore.prune();
const pruneTimer = setInterval(() => {
  try {
    sessionStore.prune();
  } catch (error) {
    console.error('session prune failed');
  }
}, 15 * 60 * 1000);
pruneTimer.unref();

const server = app.listen(config.port, '0.0.0.0', () => {
  console.log(`Booking app listening on port ${config.port}`);
});

function shutdown() {
  server.close(() => {
    try {
      db.close();
    } catch (error) {
      console.error('database close failed');
    }
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

module.exports = app;
