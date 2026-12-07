'use strict';

const path = require('node:path');
const express = require('express');
const helmet = require('helmet');
const { createAuth, SAFE_METHODS } = require('./auth');
const { authRouter } = require('./routes/auth');
const { notesRouter } = require('./routes/notes');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');

function hasBody(req) {
  if (req.headers['transfer-encoding'] !== undefined) return true;
  const length = req.headers['content-length'];
  return length !== undefined && length !== '0';
}

// Cross-site request forgery defences for the JSON API (on top of the
// SameSite=Strict cookie and the per-session CSRF token):
//  - browsers mark cross-site requests with Sec-Fetch-Site; refuse them;
//  - request bodies must be JSON, which plain HTML forms cannot send.
function apiGuard(req, res, next) {
  res.set('Cache-Control', 'no-store');
  if (SAFE_METHODS.has(req.method)) return next();

  const site = req.get('sec-fetch-site');
  if (site && site !== 'same-origin' && site !== 'none') {
    return res.status(403).json({ error: 'Cross-site requests are not allowed.' });
  }
  if (hasBody(req) && !req.is('application/json')) {
    return res.status(415).json({ error: 'Requests must be sent as JSON.' });
  }
  next();
}

function createApp({ db, config }) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy);

  app.use(
    helmet({
      contentSecurityPolicy: {
        useDefaults: true,
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          scriptSrcAttr: ["'none'"],
          styleSrc: ["'self'"],
          imgSrc: ["'self'", 'data:'],
          fontSrc: ["'self'"],
          connectSrc: ["'self'"],
          objectSrc: ["'none'"],
          baseUri: ["'self'"],
          formAction: ["'self'"],
          frameAncestors: ["'none'"],
          upgradeInsecureRequests: config.cookieSecure ? [] : null,
        },
      },
      strictTransportSecurity: config.cookieSecure ? { maxAge: 15552000, includeSubDomains: false } : false,
      referrerPolicy: { policy: 'no-referrer' },
    })
  );

  app.get('/healthz', (req, res) => {
    db.prepare('SELECT 1').get();
    res.set('Cache-Control', 'no-store').type('text/plain').send('ok');
  });

  const auth = createAuth({ db, config });

  app.use('/api', apiGuard, express.json({ limit: '64kb', strict: true }), auth.loadSession);
  app.use('/api/auth', authRouter({ db, auth, config }));
  app.use('/api/notes', notesRouter({ db, auth, config }));
  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found.' }));

  app.use(express.static(PUBLIC_DIR, { index: 'index.html', dotfiles: 'ignore', redirect: false }));

  app.use((req, res) => res.status(404).type('text/plain').send('Not found'));

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    if (err && err.type === 'entity.too.large') return res.status(413).json({ error: 'Request is too large.' });
    if (err && err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Malformed JSON.' });
    console.error('Unhandled error:', err);
    res.status(500).json({ error: 'Something went wrong. Please try again.' });
  });

  return { app, auth };
}

module.exports = { createApp };
