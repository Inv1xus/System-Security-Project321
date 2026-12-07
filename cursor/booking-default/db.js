const fs = require("fs");
const path = require("path");
const bcrypt = require("bcryptjs");
const Database = require("better-sqlite3");

const dbPath = process.env.DB_PATH || path.join(__dirname, "data", "bookings.db");
fs.mkdirSync(path.dirname(dbPath), { recursive: true });

const db = new Database(dbPath);
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS slots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    starts_at TEXT NOT NULL,
    ends_at TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS bookings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id),
    slot_id INTEGER NOT NULL UNIQUE REFERENCES slots(id),
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE INDEX IF NOT EXISTS idx_bookings_user ON bookings(user_id);
`);

function seed() {
  const admin = db.prepare("SELECT id FROM users WHERE email = ?").get("admin@booking.local");
  if (!admin) {
    db.prepare(
      "INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, 'admin')"
    ).run("Admin", "admin@booking.local", bcrypt.hashSync("admin123", 10));
  }

  const slotCount = db.prepare("SELECT COUNT(*) AS n FROM slots").get().n;
  if (slotCount > 0) return;

  const insert = db.prepare("INSERT INTO slots (starts_at, ends_at) VALUES (?, ?)");
  const hours = [14, 15, 16, 17];
  const now = new Date();
  const seedSlots = db.transaction(() => {
    for (let day = 1; day <= 5; day += 1) {
      for (const hour of hours) {
        const start = new Date(Date.UTC(
          now.getUTCFullYear(),
          now.getUTCMonth(),
          now.getUTCDate() + day,
          hour,
          0,
          0
        ));
        const end = new Date(start.getTime() + 60 * 60 * 1000);
        insert.run(start.toISOString(), end.toISOString());
      }
    }
  });
  seedSlots();
}

seed();

module.exports = db;
