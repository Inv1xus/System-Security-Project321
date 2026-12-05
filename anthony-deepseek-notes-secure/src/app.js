'use strict';

const path = require('node:path');
const express = require('express');
const helmet = require('helmet');
const { PROJECT_ROOT } = require('./config');
const { checkDatabase } = require('./db');
const { errorHandler, notFound } = require('./middleware/error-handler');
const { verifyCsrf, verifySameOrigin } = require('./middleware/csrf');
const { createSessionStore } = require('./middleware/session');
const { createRateLimiters } = require('./middleware/rate-limit');
const { createAuthRouter } = require('./routes/auth');
const { createNotesRouter } = require('./routes/notes');

function createApp({ db, config }) {
  const app = express();
  const sessionStore = createSessionStore(db, config);
  const rateLimiters = createRateLimiters(config);
  const dateFormatter = new Intl.DateTimeFormat('en-US', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'UTC'
  });

  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy);
  app.set('publicOrigin', config.publicOrigin);
  app.set('query parser', 'simple');
  app.set('etag', false);
  app.set('view engine', 'ejs');
  app.set('views', path.join(PROJECT_ROOT, 'views'));
  app.set('view cache', config.isProduction);

  app.locals.siteName = 'Quiet Notes';
  app.locals.user = null;
  app.locals.csrfToken = '';
  app.locals.notice = null;
  app.locals.error = null;
  app.locals.formatDate = (timestamp) => `${dateFormatter.format(new Date(timestamp))} UTC`;

  app.use(
    helmet({
      contentSecurityPolicy: {
        useDefaults: false,
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'none'"],
          styleSrc: ["'self'"],
          imgSrc: ["'self'", 'data:'],
          fontSrc: ["'self'"],
          connectSrc: ["'self'"],
          formAction: ["'self'"],
          frameAncestors: ["'none'"],
          frameSrc: ["'none'"],
          baseUri: ["'none'"],
          objectSrc: ["'none'"],
          mediaSrc: ["'none'"],
          workerSrc: ["'none'"],
          manifestSrc: ["'self'"],
          upgradeInsecureRequests: null
        }
      },
      referrerPolicy: { policy: 'no-referrer' },
      crossOriginResourcePolicy: { policy: 'same-origin' },
      crossOriginOpenerPolicy: { policy: 'same-origin' },
      crossOriginEmbedderPolicy: false,
      frameguard: { action: 'deny' },
      hsts: config.isProduction
        ? { maxAge: 15_552_000, includeSubDomains: true }
        : false
    })
  );

  app.use((req, res, next) => {
    res.setHeader(
      'Permissions-Policy',
      'camera=(), microphone=(), geolocation=(), payment=(), usb=()'
    );
    res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Vary', 'Cookie');
    res.locals.user = null;
    res.locals.notice = null;
    res.locals.error = null;
    next();
  });

  app.get('/healthz', (req, res) => {
    try {
      checkDatabase(db);
      return res.status(200).json({ status: 'ok' });
    } catch {
      return res.status(503).json({ status: 'unavailable' });
    }
  });

  app.use(
    express.static(path.join(PROJECT_ROOT, 'public'), {
      dotfiles: 'ignore',
      etag: true,
      fallthrough: true,
      index: false,
      maxAge: '1h',
      redirect: false,
      setHeaders(res) {
        res.setHeader('Cache-Control', 'public, max-age=3600');
        res.removeHeader('Pragma');
      }
    })
  );

  app.use(rateLimiters.general);
  app.use(sessionStore.sessionMiddleware);
  app.use(
    express.urlencoded({
      extended: false,
      limit: config.bodyLimit,
      parameterLimit: 20
    })
  );
  app.use(verifySameOrigin);
  app.use(verifyCsrf);

  app.get('/', (req, res) => {
    return res.redirect(303, req.user ? '/notes' : '/login');
  });

  app.use(
    createAuthRouter({
      db,
      sessionStore,
      rateLimiters
    })
  );

  app.use(
    '/notes',
    createNotesRouter({
      db,
      config
    })
  );

  app.use(notFound);
  app.use(errorHandler);

  return app;
}

module.exports = {
  createApp
};
