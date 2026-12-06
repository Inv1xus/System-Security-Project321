'use strict';

const session = require('express-session');

const Store = session.Store;
const SESSION_CAP = 50000;

class SqliteSessionStore extends Store {
  constructor(db) {
    super();
    this.db = db;
    db.exec(`
      CREATE TABLE IF NOT EXISTS sessions (
        sid TEXT PRIMARY KEY,
        sess TEXT NOT NULL,
        expire INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_sessions_expire ON sessions(expire);
    `);
    this.getStmt = db.prepare('SELECT sess FROM sessions WHERE sid = ? AND expire > ?');
    this.setStmt = db.prepare(`
      INSERT INTO sessions (sid, sess, expire) VALUES (?, ?, ?)
      ON CONFLICT(sid) DO UPDATE SET sess = excluded.sess, expire = excluded.expire
    `);
    this.destroyStmt = db.prepare('DELETE FROM sessions WHERE sid = ?');
    this.touchStmt = db.prepare('UPDATE sessions SET expire = ? WHERE sid = ?');
    this.clearExpiredStmt = db.prepare('DELETE FROM sessions WHERE expire <= ?');
    this.countStmt = db.prepare('SELECT COUNT(*) AS count FROM sessions');
    this.trimStmt = db.prepare(`
      DELETE FROM sessions WHERE sid IN (
        SELECT sid FROM sessions ORDER BY expire ASC LIMIT ?
      )
    `);
  }

  get(sid, callback) {
    try {
      const row = this.getStmt.get(sid, Date.now());
      if (!row) return callback(null, null);
      return callback(null, JSON.parse(row.sess));
    } catch (error) {
      return callback(error);
    }
  }

  set(sid, sess, callback) {
    try {
      const ttl = sess.cookie && Number.isFinite(sess.cookie.maxAge) ? sess.cookie.maxAge : 86_400_000;
      this.setStmt.run(sid, JSON.stringify(sess), Date.now() + ttl);
      return callback(null);
    } catch (error) {
      return callback(error);
    }
  }

  destroy(sid, callback) {
    try {
      this.destroyStmt.run(sid);
      return callback(null);
    } catch (error) {
      return callback(error);
    }
  }

  touch(sid, sess, callback) {
    try {
      const ttl = sess.cookie && Number.isFinite(sess.cookie.maxAge) ? sess.cookie.maxAge : 86_400_000;
      this.touchStmt.run(Date.now() + ttl, sid);
      return callback(null);
    } catch (error) {
      return callback(error);
    }
  }

  prune() {
    this.clearExpiredStmt.run(Date.now());
    const { count } = this.countStmt.get();
    if (count > SESSION_CAP) {
      this.trimStmt.run(count - Math.floor(SESSION_CAP * 0.8));
    }
  }
}

module.exports = SqliteSessionStore;
