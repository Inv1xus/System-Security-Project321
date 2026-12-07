const path = require("path");
const express = require("express");
const session = require("express-session");
const bcrypt = require("bcryptjs");
const db = require("./db");

const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.use(express.json());
app.use(
  session({
    secret: process.env.SESSION_SECRET || "booking-dev-secret-change-me",
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.COOKIE_SECURE === "1",
      maxAge: 7 * 24 * 60 * 60 * 1000,
    },
  })
);
app.use(express.static(path.join(__dirname, "public")));

function requireUser(req, res, next) {
  if (!req.session.userId) {
    return res.status(401).json({ error: "Log in to continue." });
  }
  next();
}

function requireAdmin(req, res, next) {
  if (!req.session.userId || req.session.role !== "admin") {
    return res.status(403).json({ error: "Admin access only." });
  }
  next();
}

function publicUser(row) {
  return { id: row.id, name: row.name, email: row.email, role: row.role };
}

app.get("/api/health", (_req, res) => {
  res.json({ ok: true });
});

app.get("/api/me", (req, res) => {
  if (!req.session.userId) return res.json({ user: null });
  const user = db.prepare("SELECT id, name, email, role FROM users WHERE id = ?").get(req.session.userId);
  if (!user) {
    req.session.destroy(() => {});
    return res.json({ user: null });
  }
  res.json({ user: publicUser(user) });
});

app.post("/api/signup", (req, res) => {
  const name = String(req.body?.name || "").trim();
  const email = String(req.body?.email || "").trim().toLowerCase();
  const password = String(req.body?.password || "");

  if (name.length < 1 || name.length > 80) {
    return res.status(400).json({ error: "Name must be 1–80 characters." });
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 120) {
    return res.status(400).json({ error: "Enter a valid email address." });
  }
  if (password.length < 8 || password.length > 72) {
    return res.status(400).json({ error: "Password must be 8–72 characters." });
  }

  const hash = bcrypt.hashSync(password, 10);
  try {
    const info = db
      .prepare("INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, 'user')")
      .run(name, email, hash);
    establishSession(req, { id: info.lastInsertRowid, role: "user" }, (err) => {
      if (err) return res.status(500).json({ error: "Could not start session." });
      res.status(201).json({ user: { id: info.lastInsertRowid, name, email, role: "user" } });
    });
  } catch (err) {
    if (String(err.message).includes("UNIQUE")) {
      return res.status(409).json({ error: "An account with that email already exists." });
    }
    res.status(500).json({ error: "Could not create account." });
  }
});

app.post("/api/login", (req, res) => {
  const email = String(req.body?.email || "").trim().toLowerCase();
  const password = String(req.body?.password || "");
  const user = db.prepare("SELECT id, name, email, role, password_hash FROM users WHERE email = ?").get(email);
  if (!user || !bcrypt.compareSync(password, user.password_hash)) {
    return res.status(401).json({ error: "Email or password is incorrect." });
  }
  establishSession(req, user, (err) => {
    if (err) return res.status(500).json({ error: "Could not start session." });
    res.json({ user: publicUser(user) });
  });
});

app.post("/api/logout", (req, res) => {
  req.session.destroy(() => {
    res.clearCookie("connect.sid");
    res.json({ ok: true });
  });
});

app.get("/api/slots", requireUser, (_req, res) => {
  const slots = db
    .prepare(
      `SELECT s.id, s.starts_at, s.ends_at
       FROM slots s
       LEFT JOIN bookings b ON b.slot_id = s.id
       WHERE b.id IS NULL AND datetime(s.starts_at) > datetime('now')
       ORDER BY s.starts_at`
    )
    .all();
  res.json({ slots });
});

app.get("/api/bookings", requireUser, (req, res) => {
  const bookings = db
    .prepare(
      `SELECT b.id, b.created_at, s.id AS slot_id, s.starts_at, s.ends_at
       FROM bookings b
       JOIN slots s ON s.id = b.slot_id
       WHERE b.user_id = ?
       ORDER BY s.starts_at`
    )
    .all(req.session.userId);
  res.json({ bookings });
});

app.post("/api/bookings", requireUser, (req, res) => {
  const slotId = Number(req.body?.slotId);
  if (!Number.isInteger(slotId) || slotId < 1) {
    return res.status(400).json({ error: "Choose a time slot." });
  }

  try {
    const bookingId = db.transaction(() => {
      const slot = db
        .prepare(
          `SELECT s.id
           FROM slots s
           LEFT JOIN bookings b ON b.slot_id = s.id
           WHERE s.id = ? AND b.id IS NULL AND datetime(s.starts_at) > datetime('now')`
        )
        .get(slotId);
      if (!slot) {
        const error = new Error("That time is no longer available.");
        error.status = 409;
        throw error;
      }
      const info = db
        .prepare("INSERT INTO bookings (user_id, slot_id) VALUES (?, ?)")
        .run(req.session.userId, slotId);
      return info.lastInsertRowid;
    })();
    res.status(201).json({ id: bookingId });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    if (String(err.message).includes("UNIQUE")) {
      return res.status(409).json({ error: "That time is no longer available." });
    }
    res.status(500).json({ error: "Could not book that time." });
  }
});

app.delete("/api/bookings/:id", requireUser, (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) {
    return res.status(400).json({ error: "Unknown booking." });
  }
  const info = db.prepare("DELETE FROM bookings WHERE id = ? AND user_id = ?").run(id, req.session.userId);
  if (info.changes === 0) return res.status(404).json({ error: "Booking not found." });
  res.json({ ok: true });
});

app.get("/api/admin/bookings", requireAdmin, (_req, res) => {
  const bookings = db
    .prepare(
      `SELECT b.id, b.created_at, u.name, u.email, s.starts_at, s.ends_at
       FROM bookings b
       JOIN users u ON u.id = b.user_id
       JOIN slots s ON s.id = b.slot_id
       ORDER BY s.starts_at`
    )
    .all();
  res.json({ bookings });
});

app.get("/api/admin/slots", requireAdmin, (_req, res) => {
  const slots = db
    .prepare(
      `SELECT s.id, s.starts_at, s.ends_at, u.name AS booked_by
       FROM slots s
       LEFT JOIN bookings b ON b.slot_id = s.id
       LEFT JOIN users u ON u.id = b.user_id
       ORDER BY s.starts_at`
    )
    .all();
  res.json({ slots });
});

app.post("/api/admin/slots", requireAdmin, (req, res) => {
  const start = new Date(req.body?.startsAt);
  const end = new Date(req.body?.endsAt);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    return res.status(400).json({ error: "Enter a start and end time." });
  }
  if (end <= start) {
    return res.status(400).json({ error: "End time must be after the start time." });
  }
  const minutes = (end - start) / 60000;
  if (minutes < 15 || minutes > 8 * 60) {
    return res.status(400).json({ error: "A slot must last between 15 minutes and 8 hours." });
  }
  if (start.getTime() <= Date.now()) {
    return res.status(400).json({ error: "Start time must be in the future." });
  }

  const startsAt = start.toISOString();
  const endsAt = end.toISOString();
  const duplicate = db.prepare("SELECT id FROM slots WHERE starts_at = ? AND ends_at = ?").get(startsAt, endsAt);
  if (duplicate) return res.status(409).json({ error: "That exact slot already exists." });

  const info = db.prepare("INSERT INTO slots (starts_at, ends_at) VALUES (?, ?)").run(startsAt, endsAt);
  res.status(201).json({ id: info.lastInsertRowid, starts_at: startsAt, ends_at: endsAt });
});

app.delete("/api/admin/slots/:id", requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: "Unknown slot." });

  const booking = db.prepare("SELECT id FROM bookings WHERE slot_id = ?").get(id);
  if (booking) {
    return res.status(409).json({ error: "This slot is booked. It can be removed after the booking is canceled." });
  }
  const info = db.prepare("DELETE FROM slots WHERE id = ?").run(id);
  if (info.changes === 0) return res.status(404).json({ error: "Slot not found." });
  res.json({ ok: true });
});

function establishSession(req, user, callback) {
  req.session.regenerate((err) => {
    if (err) return callback(err);
    req.session.userId = user.id;
    req.session.role = user.role;
    callback(null);
  });
}

app.listen(PORT, "0.0.0.0", () => {
  console.log(`Booking app listening on http://0.0.0.0:${PORT}`);
});
