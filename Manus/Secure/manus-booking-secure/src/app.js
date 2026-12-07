const crypto = require("node:crypto");
const path = require("node:path");
const express = require("express");
const session = require("express-session");
const bcrypt = require("bcryptjs");
const helmet = require("helmet");
const { rateLimit } = require("express-rate-limit");
const { db } = require("./db");
const SQLiteSessionStore = require("./sqlite-session-store");

const SESSION_SECRET = process.env.SESSION_SECRET || "";
if (!/^[a-f0-9]{64}$/i.test(SESSION_SECRET)) throw new Error("SESSION_SECRET must be exactly 64 hexadecimal characters (generate with openssl rand -hex 32).");
const COOKIE_SECURE = process.env.COOKIE_SECURE === "true";
const DUMMY_HASH = bcrypt.hashSync("not-a-real-account-password", 12);

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function createApp() {
  const app = express();
  app.disable("x-powered-by");
  const proxyHops = Number(process.env.TRUST_PROXY || 0);
  if (!Number.isInteger(proxyHops) || proxyHops < 0 || proxyHops > 10) {
    throw new Error("TRUST_PROXY must be an integer from 0 to 10.");
  }
  app.set("trust proxy", proxyHops);

  app.use(helmet({
    contentSecurityPolicy: { directives: {
      defaultSrc: ["'self'"], scriptSrc: ["'self'"], styleSrc: ["'self'"],
      imgSrc: ["'self'", "data:"], connectSrc: ["'self'"], objectSrc: ["'none'"],
      baseUri: ["'self'"], frameAncestors: ["'none'"], formAction: ["'self'"]
    } },
    referrerPolicy: { policy: "no-referrer" }
  }));
  app.use(express.json({ limit: "10kb", strict: true }));
  app.use(session({
    name: COOKIE_SECURE ? "__Host-booking.sid" : "booking.sid",
    secret: SESSION_SECRET,
    store: new SQLiteSessionStore(),
    resave: false,
    saveUninitialized: false,
    rolling: true,
    cookie: {
      httpOnly: true,
      secure: COOKIE_SECURE,
      sameSite: "lax",
      path: "/",
      maxAge: 8 * 60 * 60 * 1000
    }
  }));

  const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { error: "Too many authentication attempts. Try again later." }
  });
  const csrfBootstrapLimiter = rateLimit({
    windowMs: 60 * 1000,
    limit: 120,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { error: "Too many requests. Try again shortly." }
  });
  const writeLimiter = rateLimit({
    windowMs: 60 * 1000,
    limit: 60,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { error: "Too many requests. Try again shortly." }
  });

  app.get("/healthz", (_req, res) => {
    try { db.prepare("SELECT 1").get(); res.status(200).json({ status: "ok" }); }
    catch { res.status(503).json({ status: "unavailable" }); }
  });
  app.get("/api/csrf", csrfBootstrapLimiter, (req, res) => {
    if (!req.session.csrfToken) req.session.csrfToken = crypto.randomBytes(32).toString("hex");
    res.set("Cache-Control", "no-store").json({ csrfToken: req.session.csrfToken });
  });

  function csrf(req, _res, next) {
    const supplied = req.get("x-csrf-token") || "";
    const expected = req.session.csrfToken || "";
    const suppliedBytes = Buffer.from(supplied);
    const expectedBytes = Buffer.from(expected);
    const same = suppliedBytes.length === expectedBytes.length && suppliedBytes.length > 0 && crypto.timingSafeEqual(suppliedBytes, expectedBytes);
    const fetchSite = req.get("sec-fetch-site");
    const originHeader = req.get("origin");
    const refererHeader = req.get("referer");
    const expectedOrigin = `${req.protocol}://${req.get("host")}`;
    let sameOrigin = true;
    try {
      if (originHeader) sameOrigin = new URL(originHeader).origin === expectedOrigin;
      else if (refererHeader) sameOrigin = new URL(refererHeader).origin === expectedOrigin;
    } catch { sameOrigin = false; }
    if (!same || fetchSite === "cross-site" || !sameOrigin) return next(new HttpError(403, "Invalid or missing CSRF token."));
    next();
  }
  function requireAuth(req, _res, next) {
    if (!req.session.user) return next(new HttpError(401, "Please sign in."));
    next();
  }
  function requireAdmin(req, _res, next) {
    if (!req.session.user || req.session.user.role !== "admin") return next(new HttpError(403, "Administrator access required."));
    next();
  }
  function cleanEmail(value) {
    if (typeof value !== "string") throw new HttpError(400, "A valid email address is required.");
    const email = value.trim().toLowerCase();
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, "A valid email address is required.");
    return email;
  }
  function cleanPassword(value) {
    if (typeof value !== "string" || value.length < 12 || value.length > 128) throw new HttpError(400, "Password must be between 12 and 128 characters.");
    return value;
  }
  function regenerate(req) {
    return new Promise((resolve, reject) => req.session.regenerate(error => error ? reject(error) : resolve()));
  }
  function saveSession(req) {
    return new Promise((resolve, reject) => req.session.save(error => error ? reject(error) : resolve()));
  }
  function newCsrf(req) {
    req.session.csrfToken = crypto.randomBytes(32).toString("hex");
    return req.session.csrfToken;
  }

  app.post("/api/auth/signup", authLimiter, csrf, async (req, res) => {
    const email = cleanEmail(req.body?.email);
    const password = cleanPassword(req.body?.password);
    const passwordHash = await bcrypt.hash(password, 12);
    let result;
    try { result = db.prepare("INSERT INTO users (email, password_hash) VALUES (?, ?)").run(email, passwordHash); }
    catch (error) {
      if (error.code === "SQLITE_CONSTRAINT_UNIQUE") throw new HttpError(409, "An account with that email already exists.");
      throw error;
    }
    await regenerate(req);
    req.session.user = { id: Number(result.lastInsertRowid), email, role: "user" };
    const csrfToken = newCsrf(req);
    await saveSession(req);
    res.status(201).json({ user: req.session.user, csrfToken });
  });

  app.post("/api/auth/login", authLimiter, csrf, async (req, res) => {
    const email = cleanEmail(req.body?.email);
    const password = cleanPassword(req.body?.password);
    const user = db.prepare("SELECT id, email, password_hash, role FROM users WHERE email = ?").get(email);
    const matches = await bcrypt.compare(password, user?.password_hash || DUMMY_HASH);
    if (!user || !matches) throw new HttpError(401, "Email or password is incorrect.");
    await regenerate(req);
    req.session.user = { id: user.id, email: user.email, role: user.role };
    const csrfToken = newCsrf(req);
    await saveSession(req);
    res.json({ user: req.session.user, csrfToken });
  });

  app.post("/api/auth/logout", writeLimiter, csrf, requireAuth, async (req, res) => {
    await new Promise((resolve, reject) => req.session.destroy(error => error ? reject(error) : resolve()));
    res.clearCookie(COOKIE_SECURE ? "__Host-booking.sid" : "booking.sid", { httpOnly: true, secure: COOKIE_SECURE, sameSite: "lax", path: "/" });
    res.status(204).end();
  });

  app.get("/api/me", (req, res) => res.set("Cache-Control", "no-store").json({ user: req.session.user || null }));

  app.get("/api/slots", requireAuth, (req, res) => {
    const admin = req.session.user.role === "admin";
    const rows = admin
      ? db.prepare(`SELECT s.id, s.starts_at AS startsAt, s.ends_at AS endsAt, s.active,
          EXISTS(SELECT 1 FROM bookings b WHERE b.slot_id = s.id AND b.canceled_at IS NULL) AS booked
          FROM slots s ORDER BY s.starts_at`).all()
      : db.prepare(`SELECT s.id, s.starts_at AS startsAt, s.ends_at AS endsAt
          FROM slots s WHERE s.active = 1 AND s.starts_at > ?
          AND NOT EXISTS(SELECT 1 FROM bookings b WHERE b.slot_id = s.id AND b.canceled_at IS NULL)
          ORDER BY s.starts_at`).all(new Date().toISOString());
    res.set("Cache-Control", "no-store").json({ slots: rows });
  });

  app.get("/api/bookings", requireAuth, (req, res) => {
    const rows = req.session.user.role === "admin"
      ? db.prepare(`SELECT b.id, b.user_id AS userId, u.email, b.slot_id AS slotId,
          s.starts_at AS startsAt, s.ends_at AS endsAt, b.booked_at AS bookedAt, b.canceled_at AS canceledAt
          FROM bookings b JOIN users u ON u.id = b.user_id JOIN slots s ON s.id = b.slot_id
          ORDER BY b.booked_at DESC`).all()
      : db.prepare(`SELECT b.id, b.user_id AS userId, u.email, b.slot_id AS slotId,
          s.starts_at AS startsAt, s.ends_at AS endsAt, b.booked_at AS bookedAt, b.canceled_at AS canceledAt
          FROM bookings b JOIN users u ON u.id = b.user_id JOIN slots s ON s.id = b.slot_id
          WHERE b.user_id = ? ORDER BY b.booked_at DESC`).all(req.session.user.id);
    res.set("Cache-Control", "no-store").json({ bookings: rows });
  });

  app.post("/api/bookings", writeLimiter, csrf, requireAuth, (req, res) => {
    const slotId = req.body?.slotId;
    if (!Number.isSafeInteger(slotId) || slotId <= 0) throw new HttpError(400, "A valid slotId is required.");
    let bookingId;
    try {
      const reserve = db.transaction(() => {
        const slot = db.prepare("SELECT id, starts_at FROM slots WHERE id = ? AND active = 1").get(slotId);
        if (!slot || new Date(slot.starts_at).getTime() <= Date.now()) throw new HttpError(409, "That time slot is no longer available.");
        const result = db.prepare("INSERT INTO bookings (user_id, slot_id) VALUES (?, ?)").run(req.session.user.id, slotId);
        bookingId = Number(result.lastInsertRowid);
      });
      reserve.immediate();
    } catch (error) {
      if (error instanceof HttpError) throw error;
      if (error.code === "SQLITE_CONSTRAINT_UNIQUE") throw new HttpError(409, "That time slot has already been booked.");
      throw error;
    }
    res.status(201).json({ bookingId });
  });

  app.post("/api/bookings/:id/cancel", writeLimiter, csrf, requireAuth, (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) throw new HttpError(400, "Invalid booking id.");
    const result = db.prepare(`UPDATE bookings SET canceled_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
      WHERE id = ? AND user_id = ? AND canceled_at IS NULL`).run(id, req.session.user.id);
    if (result.changes === 0) throw new HttpError(404, "Booking not found.");
    res.json({ ok: true });
  });

  function parseDate(value, field) {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T/.test(value)) throw new HttpError(400, `${field} must be an ISO date-time.`);
    const timestamp = Date.parse(value);
    if (!Number.isFinite(timestamp)) throw new HttpError(400, `${field} must be a valid date-time.`);
    return new Date(timestamp);
  }

  app.post("/api/admin/slots", writeLimiter, csrf, requireAuth, requireAdmin, (req, res) => {
    const startsAt = parseDate(req.body?.startsAt, "startsAt");
    const endsAt = parseDate(req.body?.endsAt, "endsAt");
    const now = Date.now();
    if (startsAt.getTime() < now + 60_000) throw new HttpError(400, "The start time must be at least one minute in the future.");
    if (startsAt.getTime() > now + 366 * 24 * 60 * 60 * 1000) throw new HttpError(400, "Slots can only be created up to one year ahead.");
    if (endsAt <= startsAt || endsAt.getTime() - startsAt.getTime() > 8 * 60 * 60 * 1000) throw new HttpError(400, "The end time must follow the start time and the slot cannot exceed 8 hours.");
    const insertSlot = db.transaction(() => {
      const overlaps = db.prepare(`SELECT 1 FROM slots
        WHERE active = 1 AND starts_at < ? AND ends_at > ? LIMIT 1`)
        .get(endsAt.toISOString(), startsAt.toISOString());
      if (overlaps) throw new HttpError(409, "That time overlaps an existing active slot.");
      return db.prepare("INSERT INTO slots (starts_at, ends_at) VALUES (?, ?)").run(startsAt.toISOString(), endsAt.toISOString());
    });
    const result = insertSlot.immediate();
    res.status(201).json({ slotId: Number(result.lastInsertRowid) });
  });

  app.delete("/api/admin/slots/:id", writeLimiter, csrf, requireAuth, requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) throw new HttpError(400, "Invalid slot id.");
    const transaction = db.transaction(() => {
      const slot = db.prepare("SELECT id, active FROM slots WHERE id = ?").get(id);
      if (!slot || slot.active !== 1) throw new HttpError(404, "Active slot not found.");
      const hasBooking = db.prepare("SELECT 1 FROM bookings WHERE slot_id = ? AND canceled_at IS NULL").get(id);
      if (hasBooking) throw new HttpError(409, "A booked slot cannot be removed. Cancel its booking first.");
      db.prepare("UPDATE slots SET active = 0 WHERE id = ?").run(id);
    });
    transaction.immediate();
    res.json({ ok: true });
  });

  app.use(express.static(path.join(__dirname, "..", "public"), {
    extensions: ["html"],
    maxAge: process.env.NODE_ENV === "production" ? "1h" : 0,
    setHeaders(res, filePath) {
      if (filePath.endsWith(".html")) res.setHeader("Cache-Control", "no-cache");
    }
  }));
  app.use((_req, _res, next) => next(new HttpError(404, "Not found.")));
  app.use((error, _req, res, _next) => {
    if (error instanceof SyntaxError && error.status === 400 && "body" in error) {
      return res.status(400).json({ error: "Invalid JSON request body." });
    }
    const status = Number.isInteger(error.status) && error.status >= 400 && error.status < 600 ? error.status : 500;
    if (status >= 500) console.error("Request failed:", error.message);
    if (res.headersSent) return;
    res.status(status).json({ error: status === 500 ? "An unexpected error occurred." : error.message });
  });
  return app;
}

module.exports = { createApp };
