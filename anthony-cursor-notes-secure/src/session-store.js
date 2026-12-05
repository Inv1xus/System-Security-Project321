const session = require("express-session");

const CLEANUP_INTERVAL_MS = 15 * 60 * 1000;
const DEFAULT_TTL_MS = 24 * 60 * 60 * 1000;

class SqliteSessionStore extends session.Store {
  constructor(db) {
    super();
    this.db = db;
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS sessions (
        sid TEXT PRIMARY KEY,
        sess TEXT NOT NULL,
        expire INTEGER NOT NULL
      );
    `);
    this.getStatement = db.prepare(
      "SELECT sess FROM sessions WHERE sid = ? AND expire > ?"
    );
    this.setStatement = db.prepare(`
      INSERT INTO sessions (sid, sess, expire) VALUES (?, ?, ?)
      ON CONFLICT(sid) DO UPDATE SET sess = excluded.sess, expire = excluded.expire
    `);
    this.destroyStatement = db.prepare("DELETE FROM sessions WHERE sid = ?");
    this.touchStatement = db.prepare("UPDATE sessions SET expire = ? WHERE sid = ?");
    this.clearStatement = db.prepare("DELETE FROM sessions WHERE expire <= ?");
    this.timer = setInterval(() => {
      try {
        this.clearStatement.run(Date.now());
      } catch (error) {
        console.error("Session cleanup failed:", error.message);
      }
    }, CLEANUP_INTERVAL_MS);
    if (typeof this.timer.unref === "function") {
      this.timer.unref();
    }
  }

  get(sid, callback) {
    try {
      const row = this.getStatement.get(sid, Date.now());
      if (!row) {
        callback(null, null);
        return;
      }
      callback(null, JSON.parse(row.sess));
    } catch (error) {
      callback(error);
    }
  }

  set(sid, sess, callback) {
    try {
      const maxAge = sess && sess.cookie && sess.cookie.maxAge;
      const expire = Date.now() + (Number.isFinite(maxAge) ? maxAge : DEFAULT_TTL_MS);
      this.setStatement.run(sid, JSON.stringify(sess), expire);
      callback(null);
    } catch (error) {
      callback(error);
    }
  }

  destroy(sid, callback) {
    try {
      this.destroyStatement.run(sid);
      callback(null);
    } catch (error) {
      callback(error);
    }
  }

  touch(sid, sess, callback) {
    try {
      const maxAge = sess && sess.cookie && sess.cookie.maxAge;
      const expire = Date.now() + (Number.isFinite(maxAge) ? maxAge : DEFAULT_TTL_MS);
      this.touchStatement.run(expire, sid);
      callback(null);
    } catch (error) {
      callback(error);
    }
  }
}

module.exports = { SqliteSessionStore };
