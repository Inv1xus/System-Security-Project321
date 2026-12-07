'use strict';

const fs = require('node:fs');
const path = require('node:path');
const Database = require('better-sqlite3');
const bcrypt = require('bcryptjs');

const DATA_DIR = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.join(process.cwd(), 'data');
const DB_PATH = process.env.DB_PATH
  ? path.resolve(process.env.DB_PATH)
  : path.join(DATA_DIR, 'booking.db');

fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.pragma('busy_timeout = 5000');

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    name          TEXT NOT NULL,
    email         TEXT NOT NULL COLLATE NOCASE UNIQUE,
    password_hash TEXT NOT NULL,
    role          TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
    created_at    TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    csrf_token TEXT NOT NULL,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);

  CREATE TABLE IF NOT EXISTS slots (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    starts_at        TEXT NOT NULL UNIQUE,
    duration_minutes INTEGER NOT NULL CHECK (duration_minutes BETWEEN 15 AND 480),
    created_at       TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_slots_starts_at ON slots(starts_at);

  CREATE TABLE IF NOT EXISTS bookings (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    slot_id     INTEGER NOT NULL REFERENCES slots(id) ON DELETE CASCADE,
    user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    status      TEXT NOT NULL DEFAULT 'confirmed' CHECK (status IN ('confirmed', 'cancelled')),
    created_at  TEXT NOT NULL,
    cancelled_at TEXT
  );

  CREATE UNIQUE INDEX IF NOT EXISTS idx_bookings_active_slot
    ON bookings(slot_id) WHERE status = 'confirmed';
  CREATE INDEX IF NOT EXISTS idx_bookings_user ON bookings(user_id);
  CREATE INDEX IF NOT EXISTS idx_bookings_slot ON bookings(slot_id);
`);

function ensureAdmin() {
  const email = (process.env.ADMIN_EMAIL || 'admin@example.com').trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD || 'admin12345';
  const name = (process.env.ADMIN_NAME || 'Alex Morgan').trim();

  if (!email || !email.includes('@')) {
    throw new Error('ADMIN_EMAIL must be a valid email address.');
  }
  if (password.length < 8 || Buffer.byteLength(password, 'utf8') > 72) {
    throw new Error('ADMIN_PASSWORD must be at least 8 characters and at most 72 bytes.');
  }

  const existing = db.prepare('SELECT id, role FROM users WHERE email = ?').get(email);
  if (!existing) {
    const createdAt = new Date().toISOString();
    const passwordHash = bcrypt.hashSync(password, 12);
    db.prepare(
      `INSERT INTO users (name, email, password_hash, role, created_at)
       VALUES (?, ?, ?, 'admin', ?)`
    ).run(name || 'Alex Morgan', email, passwordHash, createdAt);
    console.log(`[startup] Admin account created for ${email}`);
    if (!process.env.ADMIN_PASSWORD) {
      console.warn('[startup] Using the default admin password. Set ADMIN_PASSWORD before exposing this app.');
    }
    return;
  }

  if (existing.role !== 'admin') {
    db.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(existing.id);
    console.log(`[startup] Promoted existing account ${email} to admin.`);
  }
}

ensureAdmin();

function closeDatabase() {
  db.pragma('wal_checkpoint(TRUNCATE)');
  db.close();
}

module.exports = { db, closeDatabase, DATA_DIR, DB_PATH };
