const session = require('express-session');

class SqliteSessionStore extends session.Store {
  constructor(queries) {
    super();
    this.queries = queries;
  }

  get(sid, callback) {
    try {
      const row = this.queries.getSession.get(sid);
      if (!row) return callback(null, null);
      if (row.expire <= Date.now()) {
        this.queries.deleteSession.run(sid);
        return callback(null, null);
      }
      callback(null, JSON.parse(row.sess));
    } catch (err) {
      callback(err);
    }
  }

  set(sid, sess, callback) {
    try {
      this.queries.setSession.run(sid, JSON.stringify(sess), expiry(sess));
      callback(null);
    } catch (err) {
      callback(err);
    }
  }

  destroy(sid, callback) {
    try {
      this.queries.deleteSession.run(sid);
      callback(null);
    } catch (err) {
      callback(err);
    }
  }

  touch(sid, sess, callback) {
    try {
      this.queries.touchSession.run(expiry(sess), sid);
      callback(null);
    } catch (err) {
      callback(err);
    }
  }
}

function expiry(sess) {
  if (sess.cookie && sess.cookie.expires) {
    const time = new Date(sess.cookie.expires).getTime();
    if (!Number.isNaN(time)) return time;
  }
  if (sess.cookie && typeof sess.cookie.maxAge === 'number') {
    return Date.now() + sess.cookie.maxAge;
  }
  return Date.now() + 24 * 60 * 60 * 1000;
}

module.exports = { SqliteSessionStore };
