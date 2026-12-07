'use strict';

const fs = require('node:fs');
const path = require('node:path');
const Database = require('better-sqlite3');

const SCHEMA_VERSION = 2;

const SCHEMA_V1 = `
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY,
    email TEXT NOT NULL COLLATE NOCASE UNIQUE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);
  CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at);

  CREATE TABLE IF NOT EXISTS slots (
    id INTEGER PRIMARY KEY,
    starts_at TEXT NOT NULL,
    duration_minutes INTEGER NOT NULL CHECK (duration_minutes BETWEEN 15 AND 480),
    created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL,
    removed_at TEXT
  );

  CREATE UNIQUE INDEX IF NOT EXISTS idx_slots_active_starts_at
    ON slots(starts_at) WHERE removed_at IS NULL;
  CREATE INDEX IF NOT EXISTS idx_slots_starts_at ON slots(starts_at);

  CREATE TABLE IF NOT EXISTS bookings (
    id INTEGER PRIMARY KEY,
    slot_id INTEGER NOT NULL REFERENCES slots(id) ON DELETE RESTRICT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    status TEXT NOT NULL CHECK (status IN ('confirmed', 'cancelled')),
    created_at TEXT NOT NULL,
    cancelled_at TEXT,
    CHECK ((status = 'cancelled' AND cancelled_at IS NOT NULL)
        OR (status = 'confirmed' AND cancelled_at IS NULL))
  );

  CREATE INDEX IF NOT EXISTS idx_bookings_user_id ON bookings(user_id);
  CREATE INDEX IF NOT EXISTS idx_bookings_slot_id ON bookings(slot_id);
  CREATE UNIQUE INDEX IF NOT EXISTS idx_bookings_one_confirmed_per_slot
    ON bookings(slot_id) WHERE status = 'confirmed';
`;

const MIGRATIONS = [
  { version: 1, sql: SCHEMA_V1 },
  {
    version: 2,
    sql: `ALTER TABLE bookings
          ADD COLUMN cancelled_by INTEGER REFERENCES users(id) ON DELETE SET NULL;`,
  },
];

function migrate(db) {
  const version = db.pragma('user_version', { simple: true });
  if (version > SCHEMA_VERSION) {
    throw new Error(
      `Database schema version ${version} is newer than this app supports (${SCHEMA_VERSION}).`,
    );
  }

  for (const migration of MIGRATIONS) {
    if (migration.version <= version) continue;

    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(migration.sql);
      db.pragma(`user_version = ${migration.version}`);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
}

function createDatabase(config) {
  const directory = path.dirname(config.databaseFile);
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  try {
    fs.chmodSync(directory, 0o700);
  } catch (error) {
    if (error.code !== 'EPERM' && error.code !== 'EACCES') throw error;
  }

  try {
    fs.chmodSync(config.databaseFile, 0o600);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }

  const db = new Database(config.databaseFile, { timeout: 5000 });
  try {
    db.pragma('journal_mode = WAL');
    db.pragma('synchronous = FULL');
    db.pragma('foreign_keys = ON');
    db.pragma('busy_timeout = 5000');
    db.pragma('secure_delete = ON');
    db.pragma('trusted_schema = OFF');
    migrate(db);
  } catch (error) {
    db.close();
    throw error;
  }

  for (const suffix of ['', '-wal', '-shm']) {
    try {
      fs.chmodSync(`${config.databaseFile}${suffix}`, 0o600);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }

  return db;
}

function cleanupExpiredSessions(db, now = Date.now()) {
  return db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now).changes;
}

module.exports = {
  cleanupExpiredSessions,
  createDatabase,
};
