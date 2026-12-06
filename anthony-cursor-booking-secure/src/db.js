'use strict';

const fs = require('fs');
const path = require('path');
const bcrypt = require('bcrypt');
const Database = require('better-sqlite3');
const config = require('./config');

const BCRYPT_COST = 12;

fs.mkdirSync(path.dirname(config.dbPath), { recursive: true });

const db = new Database(config.dbPath);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.pragma('busy_timeout = 5000');

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY,
    email TEXT NOT NULL COLLATE NOCASE UNIQUE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('user', 'admin')),
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS slots (
    id INTEGER PRIMARY KEY,
    starts_at TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS bookings (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id),
    slot_id INTEGER NOT NULL UNIQUE REFERENCES slots(id),
    created_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_bookings_user ON bookings(user_id);
  CREATE INDEX IF NOT EXISTS idx_slots_starts ON slots(starts_at);
`);

const statements = {
  countAdmins: db.prepare(`SELECT COUNT(*) AS count FROM users WHERE role = 'admin'`),
  insertUser: db.prepare(
    `INSERT INTO users (email, password_hash, role, created_at) VALUES (?, ?, 'user', ?)`
  ),
  insertAdmin: db.prepare(
    `INSERT INTO users (email, password_hash, role, created_at) VALUES (?, ?, 'admin', ?)`
  ),
  findUserByEmail: db.prepare(
    `SELECT id, email, password_hash, role FROM users WHERE email = ?`
  ),
  findUserById: db.prepare(`SELECT id, email, role FROM users WHERE id = ?`),
  availableSlots: db.prepare(`
    SELECT s.id, s.starts_at AS startsAt
    FROM slots s
    LEFT JOIN bookings b ON b.slot_id = s.id
    WHERE b.id IS NULL AND s.starts_at > ?
    ORDER BY s.starts_at ASC
    LIMIT 500
  `),
  getSlot: db.prepare(`SELECT id, starts_at AS startsAt FROM slots WHERE id = ?`),
  insertSlot: db.prepare(`INSERT INTO slots (starts_at, created_at) VALUES (?, ?)`),
  deleteSlot: db.prepare(`DELETE FROM slots WHERE id = ?`),
  bookingForSlot: db.prepare(`SELECT id FROM bookings WHERE slot_id = ?`),
  insertBooking: db.prepare(
    `INSERT INTO bookings (user_id, slot_id, created_at) VALUES (?, ?, ?)`
  ),
  myBookings: db.prepare(`
    SELECT b.id, b.created_at AS createdAt, s.starts_at AS startsAt
    FROM bookings b
    JOIN slots s ON s.id = b.slot_id
    WHERE b.user_id = ?
    ORDER BY s.starts_at ASC
    LIMIT 500
  `),
  deleteOwnBooking: db.prepare(`DELETE FROM bookings WHERE id = ? AND user_id = ?`),
  allBookings: db.prepare(`
    SELECT b.id, b.created_at AS createdAt, u.email AS email, s.starts_at AS startsAt
    FROM bookings b
    JOIN users u ON u.id = b.user_id
    JOIN slots s ON s.id = b.slot_id
    ORDER BY s.starts_at ASC
    LIMIT 500
  `),
};

function rowId(info) {
  const id = info.lastInsertRowid;
  return typeof id === 'bigint' ? Number(id) : id;
}

function seedAdmin() {
  const existing = statements.countAdmins.get().count;
  if (existing > 0) return;

  const email = config.normalizeEmail(process.env.ADMIN_EMAIL || '');
  const password = process.env.ADMIN_PASSWORD || '';
  const issue = config.passwordIssue(password);
  if (!email || issue) {
    console.error(
      'No admin account exists. Set ADMIN_EMAIL and ADMIN_PASSWORD (12 to 72 bytes, not a placeholder) and start again.'
    );
    process.exit(1);
  }

  const passwordHash = bcrypt.hashSync(password, BCRYPT_COST);
  try {
    statements.insertAdmin.run(email, passwordHash, new Date().toISOString());
  } catch (error) {
    if (error.code !== 'SQLITE_CONSTRAINT_UNIQUE') throw error;
    return;
  }
  console.log('Created the initial admin account.');
}

async function createUser(email, password) {
  const passwordHash = await bcrypt.hash(password, BCRYPT_COST);
  try {
    const info = statements.insertUser.run(email, passwordHash, new Date().toISOString());
    return { id: rowId(info), email, role: 'user' };
  } catch (error) {
    if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') {
      return { conflict: true };
    }
    throw error;
  }
}

function createSlot(startsAt) {
  try {
    const info = statements.insertSlot.run(startsAt, new Date().toISOString());
    return { ok: true, slot: { id: rowId(info), startsAt } };
  } catch (error) {
    if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') {
      return { ok: false, status: 409, error: 'That time slot already exists.' };
    }
    throw error;
  }
}

const bookSlot = db.transaction((userId, slotId) => {
  const slot = statements.getSlot.get(slotId);
  if (!slot) return { ok: false, status: 404, error: 'That time slot is not available.' };
  if (slot.startsAt <= new Date().toISOString()) {
    return { ok: false, status: 409, error: 'That time slot has already passed.' };
  }
  const createdAt = new Date().toISOString();
  const info = statements.insertBooking.run(userId, slotId, createdAt);
  return {
    ok: true,
    booking: { id: rowId(info), startsAt: slot.startsAt, createdAt },
  };
});

function bookSlotSafe(userId, slotId) {
  try {
    return bookSlot(userId, slotId);
  } catch (error) {
    if (typeof error.code === 'string' && error.code.startsWith('SQLITE_CONSTRAINT')) {
      return { ok: false, status: 409, error: 'That time slot is no longer available.' };
    }
    throw error;
  }
}

function cancelOwnBooking(userId, bookingId) {
  const info = statements.deleteOwnBooking.run(bookingId, userId);
  return info.changes === 1;
}

const removeSlot = db.transaction((slotId) => {
  const slot = statements.getSlot.get(slotId);
  if (!slot) return { ok: false, status: 404, error: 'Time slot not found.' };
  if (statements.bookingForSlot.get(slotId)) {
    return { ok: false, status: 409, error: 'That slot is booked and cannot be removed.' };
  }
  statements.deleteSlot.run(slotId);
  return { ok: true };
});

seedAdmin();

module.exports = {
  db,
  statements,
  BCRYPT_COST,
  createUser,
  createSlot,
  bookSlotSafe,
  cancelOwnBooking,
  removeSlot,
};
