const fs = require("fs");
const path = require("path");
const Database = require("better-sqlite3");

function openDatabase() {
  const dbPath = process.env.DATABASE_PATH || path.join(__dirname, "..", "data", "notes.db");
  const directory = path.dirname(dbPath);
  fs.mkdirSync(directory, { recursive: true });
  try {
    fs.chmodSync(directory, 0o700);
  } catch (error) {
    console.error("Could not restrict database directory permissions:", error.message);
  }

  const db = new Database(dbPath);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.pragma("busy_timeout = 5000");

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY,
      username TEXT NOT NULL UNIQUE COLLATE NOCASE,
      password_hash TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );

    CREATE TABLE IF NOT EXISTS notes (
      id INTEGER PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );

    CREATE INDEX IF NOT EXISTS idx_notes_user_updated
      ON notes (user_id, updated_at DESC);
  `);

  try {
    fs.chmodSync(dbPath, 0o600);
  } catch (error) {
    console.error("Could not restrict database file permissions:", error.message);
  }

  return db;
}

module.exports = { openDatabase };
