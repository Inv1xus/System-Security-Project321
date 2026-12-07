const fs = require("node:fs");
const path = require("node:path");
const Database = require("better-sqlite3");
const bcrypt = require("bcryptjs");

const databasePath = path.resolve(process.env.DATABASE_PATH || path.join(process.cwd(), "data", "booking.sqlite"));
fs.mkdirSync(path.dirname(databasePath), { recursive: true });

const db = new Database(databasePath);
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");
db.pragma("busy_timeout = 5000");
db.pragma("synchronous = NORMAL");

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );

  CREATE TABLE IF NOT EXISTS slots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    starts_at TEXT NOT NULL,
    ends_at TEXT NOT NULL,
    active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    CHECK (ends_at > starts_at)
  );
  CREATE INDEX IF NOT EXISTS slots_active_start_idx ON slots(active, starts_at);

  CREATE TABLE IF NOT EXISTS bookings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id),
    slot_id INTEGER NOT NULL REFERENCES slots(id),
    booked_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    canceled_at TEXT
  );
  CREATE UNIQUE INDEX IF NOT EXISTS bookings_one_active_per_slot
    ON bookings(slot_id) WHERE canceled_at IS NULL;
  CREATE INDEX IF NOT EXISTS bookings_user_idx ON bookings(user_id, booked_at DESC);
  CREATE INDEX IF NOT EXISTS bookings_slot_idx ON bookings(slot_id);

  CREATE TABLE IF NOT EXISTS sessions (
    sid TEXT PRIMARY KEY,
    sess TEXT NOT NULL,
    expires_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS sessions_expires_idx ON sessions(expires_at);
`);

function bootstrapAdmin() {
  const email = String(process.env.ADMIN_EMAIL || "").trim().toLowerCase();
  const password = String(process.env.ADMIN_PASSWORD || "");
  if (!email || !password) {
    throw new Error("ADMIN_EMAIL and ADMIN_PASSWORD are required to bootstrap the administrator account.");
  }
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error("ADMIN_EMAIL must be a valid email address (maximum 254 characters).");
  }
  if (/^(?:replace|change|set_|your_|example|placeholder|generate)/i.test(email)) {
    throw new Error("ADMIN_EMAIL must be set to a real administrator email address, not a placeholder.");
  }
  if (password.length < 12 || password.length > 128) {
    throw new Error("ADMIN_PASSWORD must be between 12 and 128 characters.");
  }
  if (/^(?:replace|change|set_|your_|example|placeholder|generate)/i.test(password)) {
    throw new Error("ADMIN_PASSWORD must be a unique secret, not a placeholder value.");
  }

  const existing = db.prepare("SELECT id, role FROM users WHERE email = ?").get(email);
  if (!existing) {
    const hash = bcrypt.hashSync(password, 12);
    db.prepare("INSERT INTO users (email, password_hash, role) VALUES (?, ?, 'admin')").run(email, hash);
  } else if (existing.role !== "admin") {
    throw new Error("ADMIN_EMAIL belongs to an existing regular user. Choose a dedicated administrator email or perform an explicit manual role migration.");
  }
}

module.exports = { db, bootstrapAdmin };
