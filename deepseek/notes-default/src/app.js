'use strict';

const path = require('node:path');
const express = require('express');
const helmet = require('helmet');
const { db } = require('./db');
const { attachSession } = require('./session');
const authRoutes = require('./routes/auth');
const notesRoutes = require('./routes/notes');

const app = express();
const publicDir = path.join(__dirname, '..', 'public');

app.disable('x-powered-by');
app.set('trust proxy', process.env.TRUST_PROXY === 'true' ? 1 : false);
app.set('json escape', true);

app.use(
  helmet({
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        'default-src': ["'self'"],
        'base-uri': ["'self'"],
        'connect-src': ["'self'"],
        'font-src': ["'self'"],
        'form-action': ["'self'"],
        'frame-ancestors': ["'none'"],
        'img-src': ["'self'", 'data:'],
        'manifest-src': ["'self'"],
        'object-src': ["'none'"],
        'script-src': ["'self'"],
        'script-src-attr': ["'none'"],
        'style-src': ["'self'"],
        'style-src-attr': ["'none'"],
      },
    },
    crossOriginResourcePolicy: { policy: 'same-origin' },
    referrerPolicy: { policy: 'no-referrer' },
  })
);

app.use((req, res, next) => {
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  next();
});

app.use('/api', express.json({ limit: '1mb', type: 'application/json' }));
app.use(attachSession);

app.use('/api', (req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
});

app.get('/api/health', (req, res, next) => {
  try {
    db.prepare('SELECT 1 AS ok').get();
    res.json({ status: 'ok' });
  } catch (error) {
    next(error);
  }
});

app.use('/api/auth', authRoutes);
app.use('/api/notes', notesRoutes);

app.use('/api', (req, res) => {
  res.status(404).json({ error: 'API endpoint not found.' });
});

app.use(
  express.static(publicDir, {
    index: 'index.html',
    maxAge: 0,
    etag: true,
  })
);

app.get('*', (req, res, next) => {
  if (path.extname(req.path)) {
    return next();
  }

  res.setHeader('Cache-Control', 'no-cache');
  res.sendFile(path.join(publicDir, 'index.html'));
});

app.use((req, res) => {
  res.status(404).type('text/plain').send('Not found');
});

app.use((error, req, res, next) => {
  if (res.headersSent) {
    return next(error);
  }

  if (error && error.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Request body must be valid JSON.' });
  }

  if (error && error.type === 'entity.too.large') {
    return res.status(413).json({ error: 'Request body is too large.' });
  }

  console.error(`[${new Date().toISOString()}] ${req.method} ${req.path}`, error);

  if (req.path === '/api' || req.path.startsWith('/api/')) {
    return res.status(500).json({ error: 'Internal server error.' });
  }

  res.status(500).type('text/plain').send('Internal server error');
});

module.exports = app;
