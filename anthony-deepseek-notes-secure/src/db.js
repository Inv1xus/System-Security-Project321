'use strict';

const fs = require('node:fs');
const path = require('node:path');
const Database = require('better-sqlite3');

const SCHEMA_VERSION = 1;

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS users (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    email         TEXT NOT NULL UNIQUE
                    CHECK (length(email) BETWEEN 3 AND 254 AND email = lower(email)),
    password_hash TEXT NOT NULL
                    CHECK (length(password_hash) BETWEEN 20 AND 512),
    created_at    INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token_hash  TEXT PRIMARY KEY,
    user_id     INTEGER REFERENCES users(id) ON DELETE CASCADE,
    csrf_token  TEXT NOT NULL,
    created_at  INTEGER NOT NULL,
    expires_at  INTEGER NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_sessions_expires_at
    ON sessions(expires_at);
  CREATE INDEX IF NOT EXISTS idx_sessions_user_id
    ON sessions(user_id);

  CREATE TABLE IF NOT EXISTS notes (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title      TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
    body       TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 20000),
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_notes_user_updated
    ON notes(user_id, updated_at DESC, id DESC);
`;

function openDatabase(databasePath) {
  // Keep database, WAL, and SHM files private to the application user.
  process.umask(0o077);

  if (databasePath !== ':memory:') {
    const directory = path.dirname(databasePath);
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });

    try {
      fs.chmodSync(directory, 0o700);
    } catch (error) {
      // Some bind-mounted filesystems do not permit chmod. The database file
      // itself is still forced to 0600 below.
      if (error.code !== 'EPERM' && error.code !== 'EACCES') {
        throw error;
      }
    }
  }

  const db = new Database(databasePath);

  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = FULL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  db.pragma('secure_delete = ON');
  db.pragma('temp_store = MEMORY');

  const currentVersion = db.pragma('user_version', { simple: true });

  if (!Number.isInteger(currentVersion) || currentVersion > SCHEMA_VERSION) {
    db.close();
    throw new Error('The database schema is newer than this application supports.');
  }

  if (currentVersion < SCHEMA_VERSION) {
    db.exec(SCHEMA);
    db.pragma(`user_version = ${SCHEMA_VERSION}`);
  }

  if (databasePath !== ':memory:') {
    fs.chmodSync(databasePath, 0o600);
  }

  return db;
}

function checkDatabase(db) {
  db.prepare('SELECT 1 AS ok').get();
}

function startSessionCleanup(db, intervalMs = 60 * 60 * 1000) {
  const deleteExpired = db.prepare('DELETE FROM sessions WHERE expires_at <= ?');

  deleteExpired.run(Date.now());

  const timer = setInterval(() => {
    try {
      deleteExpired.run(Date.now());
    } catch (error) {
      console.error('Session cleanup failed:', error.message);
    }
  }, intervalMs);

  timer.unref();
  return timer;
}

module.exports = {
  SCHEMA_VERSION,
  openDatabase,
  checkDatabase,
  startSessionCleanup
};
