'use strict';

const path = require('node:path');
const express = require('express');
const helmet = require('helmet');
const { rateLimit } = require('express-rate-limit');

const {
  createSessionToken,
  csrfTokenFor,
  csrfTokenMatches,
  DUMMY_PASSWORD_HASH,
  hashPassword,
  hashSessionToken,
  parseCookies,
  verifyPassword,
} = require('./security');
const {
  normalizeEmail,
  parseDurationMinutes,
  parseIsoInstant,
  parsePositiveId,
  validatePassword,
} = require('./validation');

const MAX_ACTIVE_BOOKINGS_PER_USER = 5;

class HttpError extends Error {
  constructor(status, code, message) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.code = code;
  }
}

function sendError(res, status, code, message) {
  return res.status(status).json({ error: { code, message } });
}

function isSafeMethod(method) {
  return method === 'GET' || method === 'HEAD' || method === 'OPTIONS';
}

function passThrough(req, res, next) {
  return next();
}

function createApp({ db, config, secret }) {
  if (!db || !config || !secret) {
    throw new Error('createApp requires a database, config, and secret.');
  }

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy);

  app.use(
    helmet({
      contentSecurityPolicy: {
        useDefaults: true,
        directives: {
          'default-src': ["'self'"],
          'base-uri': ["'none'"],
          'script-src': ["'self'"],
          'style-src': ["'self'"],
          'img-src': ["'self'", 'data:'],
          'font-src': ["'self'"],
          'connect-src': ["'self'"],
          'form-action': ["'self'"],
          'frame-ancestors': ["'none'"],
          'object-src': ["'none'"],
          'upgrade-insecure-requests': config.cookieSecure ? [] : null,
        },
      },
      crossOriginEmbedderPolicy: false,
      hsts: config.cookieSecure ? { maxAge: 15552000, includeSubDomains: false } : false,
      referrerPolicy: { policy: 'no-referrer' },
    }),
  );
  app.use((req, res, next) => {
    res.setHeader(
      'Permissions-Policy',
      'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()',
    );
    next();
  });

  app.use('/api', (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Pragma', 'no-cache');
    next();
  });

  function rateLimitHandler(req, res) {
    sendError(res, 429, 'rate_limited', 'Too many requests. Please try again later.');
  }

  const globalLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 300,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: rateLimitHandler,
  });
  const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    skipSuccessfulRequests: true,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: rateLimitHandler,
  });
  const registerLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    limit: 10,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: rateLimitHandler,
  });
  const bookingLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 60,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: rateLimitHandler,
  });
  const adminLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 120,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: rateLimitHandler,
  });

  if (config.rateLimitEnabled) {
    app.use('/api', globalLimiter);
  }

  app.get('/api/health', (req, res) => {
    db.prepare('SELECT 1').get();
    res.json({ status: 'ok' });
  });

  // Browser requests with side effects must come from this exact origin. The
  // JSON content-type requirement on body-accepting routes is a second line of
  // defense against cross-site form submissions.
  app.use('/api', (req, res, next) => {
    if (isSafeMethod(req.method)) return next();

    const fetchSite = req.get('sec-fetch-site');
    if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none') {
      return sendError(res, 403, 'origin_rejected', 'Cross-origin request rejected.');
    }

    const origin = req.get('origin');
    if (!origin) {
      return sendError(res, 403, 'origin_required', 'An Origin header is required.');
    }

    let suppliedOrigin;
    try {
      suppliedOrigin = new URL(origin).origin;
    } catch {
      return sendError(res, 403, 'origin_rejected', 'Invalid Origin header.');
    }

    let expectedOrigin = config.appOrigin;
    if (!expectedOrigin) {
      try {
        expectedOrigin = new URL(`${req.protocol}://${req.get('host')}`).origin;
      } catch {
        return sendError(res, 403, 'origin_rejected', 'Invalid Host header.');
      }
    }

    if (suppliedOrigin !== expectedOrigin) {
      return sendError(res, 403, 'origin_rejected', 'Cross-origin request rejected.');
    }
    return next();
  });

  app.use(express.json({ limit: '16kb', strict: true }));

  function requireJson(req, res, next) {
    if (!req.is('application/json')) {
      return sendError(res, 415, 'json_required', 'Content-Type must be application/json.');
    }
    return next();
  }

  function cookieOptions() {
    return {
      httpOnly: true,
      secure: config.cookieSecure,
      sameSite: 'lax',
      path: '/',
    };
  }

  function setSessionCookie(res, token) {
    res.cookie(config.cookieName, token, {
      ...cookieOptions(),
      maxAge: config.sessionTtlMs,
    });
  }

  function clearSessionCookie(res) {
    res.clearCookie(config.cookieName, cookieOptions());
  }

  function createSession(userId) {
    const token = createSessionToken();
    const tokenHash = hashSessionToken(token);
    db.prepare(
      'INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)',
    ).run(tokenHash, userId, Date.now() + config.sessionTtlMs, new Date().toISOString());
    return token;
  }

  function getSession(req) {
    const token = parseCookies(req.headers.cookie)[config.cookieName];
    if (!token || token.length > 200) return null;

    const row = db
      .prepare(
        `SELECT u.id, u.email, u.role
         FROM sessions s
         JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = ? AND s.expires_at > ?`,
      )
      .get(hashSessionToken(token), Date.now());

    if (!row) return null;
    return {
      token,
      user: {
        id: Number(row.id),
        email: row.email,
        role: row.role,
      },
    };
  }

  function requireAuth(req, res, next) {
    const session = getSession(req);
    if (!session) {
      clearSessionCookie(res);
      return sendError(res, 401, 'authentication_required', 'Please log in to continue.');
    }
    req.session = session;
    req.user = session.user;
    return next();
  }

  function requireAdmin(req, res, next) {
    if (req.user.role !== 'admin') {
      return sendError(res, 403, 'admin_required', 'Administrator access is required.');
    }
    return next();
  }

  function requireCsrf(req, res, next) {
    const provided = req.get('x-csrf-token');
    if (!csrfTokenMatches(secret, req.session.token, provided)) {
      return sendError(res, 403, 'csrf_failed', 'Invalid or missing CSRF token.');
    }
    return next();
  }

  function publicUser(user) {
    return { id: user.id, email: user.email, role: user.role };
  }

  function authenticateWithSession(res, user, { revokeExisting = false } = {}) {
    if (revokeExisting) {
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(user.id);
    }
    const token = createSession(user.id);
    setSessionCookie(res, token);
    return csrfTokenFor(secret, token);
  }

  app.post('/api/auth/register', config.rateLimitEnabled ? registerLimiter : passThrough, requireJson, async (req, res) => {
    const email = normalizeEmail(req.body?.email);
    if (!email) {
      return sendError(res, 400, 'invalid_email', 'Enter a valid email address.');
    }

    const passwordCheck = validatePassword(req.body?.password);
    if (!passwordCheck.ok) {
      return sendError(res, 400, 'invalid_password', passwordCheck.message);
    }

    const passwordHash = await hashPassword(passwordCheck.value);
    let result;
    try {
      result = db
        .prepare(
          `INSERT INTO users (email, password_hash, role, created_at)
           VALUES (?, ?, 'user', ?)`,
        )
        .run(email, passwordHash, new Date().toISOString());
    } catch (error) {
      if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') {
        return sendError(res, 409, 'email_taken', 'An account with this email already exists.');
      }
      throw error;
    }

    const user = { id: Number(result.lastInsertRowid), email, role: 'user' };
    const csrfToken = authenticateWithSession(res, user);
    return res.status(201).json({ user: publicUser(user), csrfToken });
  });

  app.post('/api/auth/login', config.rateLimitEnabled ? loginLimiter : passThrough, requireJson, async (req, res) => {
    const email = normalizeEmail(req.body?.email);
    const password = req.body?.password;

    if (
      !email ||
      typeof password !== 'string' ||
      password.length === 0 ||
      password.length > 128
    ) {
      return sendError(res, 401, 'invalid_credentials', 'Invalid email or password.');
    }

    const user = db
      .prepare('SELECT id, email, role, password_hash FROM users WHERE email = ? COLLATE NOCASE')
      .get(email);

    const valid = await verifyPassword(password, user ? user.password_hash : DUMMY_PASSWORD_HASH);
    if (!user || !valid) {
      return sendError(res, 401, 'invalid_credentials', 'Invalid email or password.');
    }

    const csrfToken = authenticateWithSession(res, user, { revokeExisting: true });
    return res.json({ user: publicUser(user), csrfToken });
  });

  app.get('/api/auth/me', (req, res) => {
    const session = getSession(req);
    if (!session) {
      if (parseCookies(req.headers.cookie)[config.cookieName]) clearSessionCookie(res);
      return res.json({ user: null, csrfToken: null, serverTime: new Date().toISOString() });
    }

    return res.json({
      user: publicUser(session.user),
      csrfToken: csrfTokenFor(secret, session.token),
      serverTime: new Date().toISOString(),
    });
  });

  app.post('/api/auth/logout', requireAuth, requireCsrf, (req, res) => {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashSessionToken(req.session.token));
    clearSessionCookie(res);
    return res.status(204).end();
  });

  app.get('/api/slots', requireAuth, (req, res) => {
    const slots = db
      .prepare(
        `SELECT s.id, s.starts_at, s.duration_minutes
         FROM slots s
         LEFT JOIN bookings b ON b.slot_id = s.id AND b.status = 'confirmed'
         WHERE s.removed_at IS NULL AND b.id IS NULL AND s.starts_at > ?
         ORDER BY s.starts_at ASC
         LIMIT 200`,
      )
      .all(new Date().toISOString())
      .map((slot) => ({
        id: Number(slot.id),
        startsAt: slot.starts_at,
        durationMinutes: slot.duration_minutes,
      }));

    return res.json({ slots, serverTime: new Date().toISOString() });
  });

  const bookSlot = db.transaction((slotId, userId) => {
    const now = new Date().toISOString();
    const slot = db
      .prepare(
        `SELECT id, starts_at, duration_minutes
         FROM slots
         WHERE id = ? AND removed_at IS NULL`,
      )
      .get(slotId);

    if (!slot) throw new HttpError(404, 'slot_not_found', 'That time slot is no longer available.');
    if (slot.starts_at <= now) {
      throw new HttpError(409, 'slot_in_past', 'That time slot has already started.');
    }

    const active = db
      .prepare("SELECT id FROM bookings WHERE slot_id = ? AND status = 'confirmed'")
      .get(slotId);
    if (active) throw new HttpError(409, 'slot_taken', 'That time slot is already booked.');

    const activeBookingCount = db
      .prepare(
        `SELECT COUNT(*) AS count
         FROM bookings b
         JOIN slots s ON s.id = b.slot_id
         WHERE b.user_id = ? AND b.status = 'confirmed' AND s.starts_at > ?`,
      )
      .get(userId, now).count;
    if (activeBookingCount >= MAX_ACTIVE_BOOKINGS_PER_USER) {
      throw new HttpError(
        409,
        'booking_limit',
        `You can have at most ${MAX_ACTIVE_BOOKINGS_PER_USER} upcoming bookings. Cancel one before booking another.`,
      );
    }

    const result = db
      .prepare(
        `INSERT INTO bookings (slot_id, user_id, status, created_at)
         VALUES (?, ?, 'confirmed', ?)`,
      )
      .run(slotId, userId, now);

    return {
      id: Number(result.lastInsertRowid),
      slotId: Number(slot.id),
      status: 'confirmed',
      startsAt: slot.starts_at,
      durationMinutes: slot.duration_minutes,
      createdAt: now,
      cancelledAt: null,
    };
  });

  app.post(
    '/api/bookings',
    config.rateLimitEnabled ? bookingLimiter : passThrough,
    requireAuth,
    requireCsrf,
    requireJson,
    (req, res, next) => {
      const slotId = parsePositiveId(req.body?.slotId);
      if (!slotId) {
        return sendError(res, 400, 'invalid_slot', 'Choose a valid time slot.');
      }

      try {
        const booking = bookSlot.immediate(slotId, req.user.id);
        return res.status(201).json({ booking });
      } catch (error) {
        if (error instanceof HttpError) {
          return sendError(res, error.status, error.code, error.message);
        }
        if (String(error.code || '').startsWith('SQLITE_CONSTRAINT')) {
          return sendError(res, 409, 'slot_taken', 'That time slot is already booked.');
        }
        return next(error);
      }
    },
  );

  app.get('/api/bookings', requireAuth, (req, res) => {
    const bookings = db
      .prepare(
        `SELECT b.id, b.slot_id, b.status, b.created_at, b.cancelled_at,
                s.starts_at, s.duration_minutes, cb.role AS cancelled_by_role
         FROM bookings b
         JOIN slots s ON s.id = b.slot_id
         LEFT JOIN users cb ON cb.id = b.cancelled_by
         WHERE b.user_id = ?
         ORDER BY s.starts_at DESC
         LIMIT 500`,
      )
      .all(req.user.id)
      .map((booking) => ({
        id: Number(booking.id),
        slotId: Number(booking.slot_id),
        status: booking.status,
        startsAt: booking.starts_at,
        durationMinutes: booking.duration_minutes,
        createdAt: booking.created_at,
        cancelledAt: booking.cancelled_at,
        cancelledByAdmin: booking.cancelled_by_role === 'admin',
      }));

    return res.json({ bookings });
  });

  const cancelBooking = db.transaction((bookingId, userId) => {
    const booking = db
      .prepare(
        `SELECT b.id, b.status, s.starts_at
         FROM bookings b
         JOIN slots s ON s.id = b.slot_id
         WHERE b.id = ? AND b.user_id = ?`,
      )
      .get(bookingId, userId);

    if (!booking) throw new HttpError(404, 'booking_not_found', 'Booking not found.');
    if (booking.status === 'cancelled') {
      throw new HttpError(409, 'already_cancelled', 'This booking is already cancelled.');
    }
    if (booking.starts_at <= new Date().toISOString()) {
      throw new HttpError(409, 'booking_in_past', 'Past bookings cannot be cancelled.');
    }

    const cancelledAt = new Date().toISOString();
    db.prepare(
      `UPDATE bookings
       SET status = 'cancelled', cancelled_at = ?, cancelled_by = ?
       WHERE id = ? AND user_id = ? AND status = 'confirmed'`,
    ).run(cancelledAt, userId, bookingId, userId);

    return { id: Number(booking.id), status: 'cancelled', cancelledAt };
  });

  app.post(
    '/api/bookings/:id/cancel',
    config.rateLimitEnabled ? bookingLimiter : passThrough,
    requireAuth,
    requireCsrf,
    (req, res, next) => {
      const bookingId = parsePositiveId(Number(req.params.id));
      if (!bookingId) {
        return sendError(res, 400, 'invalid_booking', 'Invalid booking id.');
      }

      try {
        return res.json({ booking: cancelBooking.immediate(bookingId, req.user.id) });
      } catch (error) {
        if (error instanceof HttpError) {
          return sendError(res, error.status, error.code, error.message);
        }
        return next(error);
      }
    },
  );

  app.get('/api/admin/bookings', config.rateLimitEnabled ? adminLimiter : passThrough, requireAuth, requireAdmin, (req, res) => {
    const bookings = db
      .prepare(
        `SELECT b.id, b.status, b.created_at, b.cancelled_at,
                s.id AS slot_id, s.starts_at, s.duration_minutes,
                u.id AS user_id, u.email,
                cb.email AS cancelled_by_email
         FROM bookings b
         JOIN slots s ON s.id = b.slot_id
         JOIN users u ON u.id = b.user_id
         LEFT JOIN users cb ON cb.id = b.cancelled_by
         ORDER BY s.starts_at DESC
         LIMIT 1000`,
      )
      .all()
      .map((booking) => ({
        id: Number(booking.id),
        slotId: Number(booking.slot_id),
        status: booking.status,
        startsAt: booking.starts_at,
        durationMinutes: booking.duration_minutes,
        createdAt: booking.created_at,
        cancelledAt: booking.cancelled_at,
        cancelledByEmail: booking.cancelled_by_email || null,
        user: { id: Number(booking.user_id), email: booking.email },
      }));

    return res.json({ bookings });
  });

  const adminCancelBooking = db.transaction((bookingId, adminId) => {
    const booking = db
      .prepare(
        `SELECT b.id, b.status, s.starts_at
         FROM bookings b
         JOIN slots s ON s.id = b.slot_id
         WHERE b.id = ?`,
      )
      .get(bookingId);

    if (!booking) throw new HttpError(404, 'booking_not_found', 'Booking not found.');
    if (booking.status === 'cancelled') {
      throw new HttpError(409, 'already_cancelled', 'This booking is already cancelled.');
    }
    if (booking.starts_at <= new Date().toISOString()) {
      throw new HttpError(409, 'booking_in_past', 'Past bookings cannot be cancelled.');
    }

    const cancelledAt = new Date().toISOString();
    db.prepare(
      `UPDATE bookings
       SET status = 'cancelled', cancelled_at = ?, cancelled_by = ?
       WHERE id = ? AND status = 'confirmed'`,
    ).run(cancelledAt, adminId, bookingId);

    return { id: Number(booking.id), status: 'cancelled', cancelledAt };
  });

  app.post(
    '/api/admin/bookings/:id/cancel',
    config.rateLimitEnabled ? adminLimiter : passThrough,
    requireAuth,
    requireAdmin,
    requireCsrf,
    (req, res, next) => {
      const bookingId = parsePositiveId(Number(req.params.id));
      if (!bookingId) {
        return sendError(res, 400, 'invalid_booking', 'Invalid booking id.');
      }

      try {
        return res.json({
          booking: adminCancelBooking.immediate(bookingId, req.user.id),
        });
      } catch (error) {
        if (error instanceof HttpError) {
          return sendError(res, error.status, error.code, error.message);
        }
        return next(error);
      }
    },
  );

  app.get('/api/admin/slots', config.rateLimitEnabled ? adminLimiter : passThrough, requireAuth, requireAdmin, (req, res) => {
    const slots = db
      .prepare(
        `SELECT s.id, s.starts_at, s.duration_minutes, s.created_at,
                b.id AS booking_id, u.email AS booked_by
         FROM slots s
         LEFT JOIN bookings b ON b.slot_id = s.id AND b.status = 'confirmed'
         LEFT JOIN users u ON u.id = b.user_id
         WHERE s.removed_at IS NULL
         ORDER BY s.starts_at ASC
         LIMIT 1000`,
      )
      .all()
      .map((slot) => ({
        id: Number(slot.id),
        startsAt: slot.starts_at,
        durationMinutes: slot.duration_minutes,
        createdAt: slot.created_at,
        activeBooking: slot.booking_id
          ? { id: Number(slot.booking_id), userEmail: slot.booked_by }
          : null,
      }));

    return res.json({ slots });
  });

  const createSlot = db.transaction((startsAt, durationMinutes, createdBy) => {
    const newStart = Date.parse(startsAt);
    const newEnd = newStart + durationMinutes * 60_000;
    const existingSlots = db
      .prepare('SELECT starts_at, duration_minutes FROM slots WHERE removed_at IS NULL')
      .all();

    for (const existing of existingSlots) {
      const existingStart = Date.parse(existing.starts_at);
      const existingEnd = existingStart + existing.duration_minutes * 60_000;
      if (newStart < existingEnd && existingStart < newEnd) {
        throw new HttpError(
          409,
          'slot_overlap',
          'A time slot already exists during that time range.',
        );
      }
    }

    const result = db
      .prepare(
        `INSERT INTO slots (starts_at, duration_minutes, created_by, created_at)
         VALUES (?, ?, ?, ?)`,
      )
      .run(startsAt, durationMinutes, createdBy, new Date().toISOString());

    return {
      id: Number(result.lastInsertRowid),
      startsAt,
      durationMinutes,
      activeBooking: null,
    };
  });

  app.post(
    '/api/admin/slots',
    config.rateLimitEnabled ? adminLimiter : passThrough,
    requireAuth,
    requireAdmin,
    requireCsrf,
    requireJson,
    (req, res, next) => {
      const startsAt = parseIsoInstant(req.body?.startsAt);
      const durationMinutes = parseDurationMinutes(req.body?.durationMinutes);

      if (!startsAt) {
        return sendError(
          res,
          400,
          'invalid_start',
          'startsAt must be a valid ISO 8601 UTC instant.',
        );
      }
      if (!durationMinutes) {
        return sendError(
          res,
          400,
          'invalid_duration',
          'durationMinutes must be a multiple of 15 between 15 and 480.',
        );
      }
      if (startsAt <= new Date().toISOString()) {
        return sendError(res, 400, 'start_in_past', 'The slot must start in the future.');
      }

      try {
        const slot = createSlot.immediate(startsAt, durationMinutes, req.user.id);
        return res.status(201).json({ slot });
      } catch (error) {
        if (error instanceof HttpError) {
          return sendError(res, error.status, error.code, error.message);
        }
        if (String(error.code || '').startsWith('SQLITE_CONSTRAINT')) {
          return sendError(res, 409, 'slot_exists', 'An active slot already exists at that time.');
        }
        return next(error);
      }
    },
  );

  const removeSlot = db.transaction((slotId) => {
    const slot = db
      .prepare('SELECT id FROM slots WHERE id = ? AND removed_at IS NULL')
      .get(slotId);
    if (!slot) throw new HttpError(404, 'slot_not_found', 'Time slot not found.');

    const active = db
      .prepare("SELECT id FROM bookings WHERE slot_id = ? AND status = 'confirmed'")
      .get(slotId);
    if (active) {
      throw new HttpError(
        409,
        'slot_has_booking',
        'This slot has an active booking. It cannot be removed.',
      );
    }

    db.prepare('UPDATE slots SET removed_at = ? WHERE id = ? AND removed_at IS NULL').run(
      new Date().toISOString(),
      slotId,
    );
  });

  app.delete(
    '/api/admin/slots/:id',
    config.rateLimitEnabled ? adminLimiter : passThrough,
    requireAuth,
    requireAdmin,
    requireCsrf,
    (req, res, next) => {
      const slotId = parsePositiveId(Number(req.params.id));
      if (!slotId) {
        return sendError(res, 400, 'invalid_slot', 'Invalid slot id.');
      }

      try {
        removeSlot.immediate(slotId);
        return res.status(204).end();
      } catch (error) {
        if (error instanceof HttpError) {
          return sendError(res, error.status, error.code, error.message);
        }
        return next(error);
      }
    },
  );

  app.use(
    express.static(path.join(__dirname, '..', 'public'), {
      etag: true,
      fallthrough: true,
      maxAge: 0,
      setHeaders(res) {
        res.setHeader('Cache-Control', 'no-cache');
      },
    }),
  );

  app.use('/api', (req, res) =>
    sendError(res, 404, 'not_found', 'The requested API endpoint does not exist.'),
  );

  app.use((req, res) => {
    res.status(404).type('text/plain').send('Not found');
  });

  // Express identifies JSON parse failures and oversized payloads this way.
  // Never log the request body here because it can contain credentials.
  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);

    if (error instanceof HttpError) {
      return sendError(res, error.status, error.code, error.message);
    }
    if (error.type === 'entity.parse.failed') {
      return sendError(res, 400, 'invalid_json', 'Request body must be valid JSON.');
    }
    if (error.type === 'entity.too.large') {
      return sendError(res, 413, 'payload_too_large', 'Request body is too large.');
    }
    if (Number.isInteger(error.status) && error.status >= 400 && error.status < 500) {
      return sendError(res, error.status, 'bad_request', 'Invalid request.');
    }

    console.error(`[error] ${req.method} ${req.path}: ${error.stack || error.message}`);
    return sendError(res, 500, 'internal_error', 'An unexpected error occurred.');
  });

  return app;
}

module.exports = {
  createApp,
  HttpError,
};
