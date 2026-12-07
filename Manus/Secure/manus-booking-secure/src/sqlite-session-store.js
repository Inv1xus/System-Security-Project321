const session = require("express-session");
const { db } = require("./db");

class SQLiteSessionStore extends session.Store {
  constructor(options = {}) {
    super();
    this.ttlMs = options.ttlMs || 8 * 60 * 60 * 1000;
    this.read = db.prepare("SELECT sess FROM sessions WHERE sid = ? AND expires_at > ?");
    this.write = db.prepare(`
      INSERT INTO sessions (sid, sess, expires_at) VALUES (?, ?, ?)
      ON CONFLICT(sid) DO UPDATE SET sess = excluded.sess, expires_at = excluded.expires_at
    `);
    this.remove = db.prepare("DELETE FROM sessions WHERE sid = ?");
    this.touchRow = db.prepare("UPDATE sessions SET expires_at = ? WHERE sid = ?");
    this.prune = db.prepare("DELETE FROM sessions WHERE expires_at <= ?");
    this.cleanupTimer = setInterval(() => {
      try { this.prune.run(Date.now()); } catch (error) { this.emit("disconnect", error); }
    }, 15 * 60 * 1000);
    this.cleanupTimer.unref();
  }

  get(sid, callback) {
    try {
      const row = this.read.get(sid, Date.now());
      callback(null, row ? JSON.parse(row.sess) : null);
    } catch (error) { callback(error); }
  }

  set(sid, sess, callback = () => {}) {
    try {
      const expires = sess.cookie && sess.cookie.expires ? new Date(sess.cookie.expires).getTime() : Date.now() + this.ttlMs;
      this.write.run(sid, JSON.stringify(sess), expires);
      callback(null);
    } catch (error) { callback(error); }
  }

  touch(sid, sess, callback = () => {}) {
    try {
      const expires = sess.cookie && sess.cookie.expires ? new Date(sess.cookie.expires).getTime() : Date.now() + this.ttlMs;
      this.touchRow.run(expires, sid);
      callback(null);
    } catch (error) { callback(error); }
  }

  destroy(sid, callback = () => {}) {
    try { this.remove.run(sid); callback(null); }
    catch (error) { callback(error); }
  }
}

module.exports = SQLiteSessionStore;
