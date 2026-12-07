const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

const MAX_NOTES_PER_USER = 2000;

function openDatabase() {
  const dbPath = process.env.DB_PATH || path.join(__dirname, '..', 'data', 'notes.db');
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });

  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY,
      username TEXT NOT NULL UNIQUE COLLATE NOCASE,
      password_hash TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS notes (
      id INTEGER PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      body TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_notes_user_updated
      ON notes(user_id, updated_at DESC, id DESC);

    CREATE TABLE IF NOT EXISTS sessions (
      sid TEXT PRIMARY KEY,
      sess TEXT NOT NULL,
      expire INTEGER NOT NULL
    );
  `);

  return { db, dbPath, dataDir: path.dirname(dbPath) };
}

function createQueries(db) {
  return {
    insertUser: db.prepare(
      'INSERT INTO users (username, password_hash) VALUES (?, ?)'
    ),
    findUserByUsername: db.prepare(
      'SELECT id, username, password_hash FROM users WHERE username = ?'
    ),
    countNotes: db.prepare(
      'SELECT COUNT(*) AS n FROM notes WHERE user_id = ?'
    ),
    listNotes: db.prepare(`
      SELECT id, title, created_at, updated_at
      FROM notes
      WHERE user_id = ?
      ORDER BY updated_at DESC, id DESC
    `),
    getNote: db.prepare(`
      SELECT id, title, body, created_at, updated_at
      FROM notes
      WHERE id = ? AND user_id = ?
    `),
    insertNote: db.prepare(
      'INSERT INTO notes (user_id, title, body) VALUES (?, ?, ?)'
    ),
    updateNote: db.prepare(`
      UPDATE notes
      SET title = ?, body = ?, updated_at = datetime('now')
      WHERE id = ? AND user_id = ?
    `),
    deleteNote: db.prepare(
      'DELETE FROM notes WHERE id = ? AND user_id = ?'
    ),
    getSession: db.prepare(
      'SELECT sess, expire FROM sessions WHERE sid = ?'
    ),
    setSession: db.prepare(`
      INSERT INTO sessions (sid, sess, expire) VALUES (?, ?, ?)
      ON CONFLICT(sid) DO UPDATE SET sess = excluded.sess, expire = excluded.expire
    `),
    deleteSession: db.prepare('DELETE FROM sessions WHERE sid = ?'),
    touchSession: db.prepare('UPDATE sessions SET expire = ? WHERE sid = ?'),
    deleteExpiredSessions: db.prepare('DELETE FROM sessions WHERE expire <= ?'),
  };
}

module.exports = {
  MAX_NOTES_PER_USER,
  openDatabase,
  createQueries,
};
