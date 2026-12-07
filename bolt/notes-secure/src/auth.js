'use strict';

const crypto = require('crypto');
const bcrypt = require('bcrypt');
const db = require('./db');

const SESSION_TTL_HOURS = Math.max(1, Number(process.env.SESSION_TTL_HOURS || 12));
const COOKIE_NAME = 'session';
const MIN_PASSWORD_LENGTH = 10;

// ---------- helpers ----------

function nowIso() {
  return new Date().toISOString();
}

function isoPlusHours(hours) {
  return new Date(Date.now() + hours * 3600 * 1000).toISOString();
}

function isValidEmail(email) {
  return typeof email === 'string' && email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function hashToken(rawToken) {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

function publicUser(row) {
  return { id: row.id, email: row.email, createdAt: row.created_at };
}

// ---------- cookie handling ----------

function setSessionCookie(res, rawToken, expiresAt, secure) {
  res.setHeader(
    'Set-Cookie',
    `${COOKIE_NAME}=${rawToken}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_TTL_HOURS * 3600}` +
      (secure ? '; Secure' : '')
  );
}

function clearSessionCookie(res, secure) {
  res.setHeader(
    'Set-Cookie',
    `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0` + (secure ? '; Secure' : '')
  );
}

function readToken(req) {
  const header = req.headers.cookie;
  if (!header) return null;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const name = part.slice(0, idx).trim();
    if (name !== COOKIE_NAME) continue;
    const value = part.slice(idx + 1).trim();
    // Token is hex-only; reject anything unexpected early.
    if (!/^[a-f0-9]{64}$/.test(value)) return null;
    return value;
  }
  return null;
}

// ---------- session lifecycle ----------

const insertSession = db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)');
const findSession = db.prepare(`
  SELECT s.token_hash, s.expires_at, u.id, u.email, u.created_at
  FROM sessions s JOIN users u ON u.id = s.user_id
  WHERE s.token_hash = ?
`);
const deleteSession = db.prepare('DELETE FROM sessions WHERE token_hash = ?');
const deleteExpiredForUser = db.prepare(
  "DELETE FROM sessions WHERE user_id = ? AND expires_at <= strftime('%Y-%m-%dT%H:%M:%fZ', 'now')"
);

function createSession(userId) {
  const rawToken = crypto.randomBytes(32).toString('hex');
  const expiresAt = isoPlusHours(SESSION_TTL_HOURS);
  insertSession.run(hashToken(rawToken), userId, expiresAt);
  deleteExpiredForUser.run(userId);
  return { rawToken, expiresAt };
}

function requireUser(req) {
  return new Promise((resolve, reject) => {
    const raw = readToken(req);
    if (!raw) return reject(httpError(401, 'Not logged in'));
    const row = findSession.get(hashToken(raw));
    if (!row || row.expires_at <= nowIso()) {
      if (row) deleteSession.run(row.token_hash);
      return reject(httpError(401, 'Session expired or invalid'));
    }
    resolve(publicUser(row));
  });
}

function logout(rawToken) {
  deleteSession.run(hashToken(rawToken));
}

// ---------- signup / login ----------

const findUserByEmail = db.prepare('SELECT * FROM users WHERE email = ? COLLATE NOCASE');
const insertUser = db.prepare('INSERT INTO users (email, password_hash) VALUES (?, ?)');

async function signup(body) {
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const password = typeof body.password === 'string' ? body.password : '';

  if (!isValidEmail(email)) throw httpError(400, 'Please enter a valid email address');
  if (password.length < MIN_PASSWORD_LENGTH || password.length > 200) {
    throw httpError(400, `Password must be ${MIN_PASSWORD_LENGTH}-200 characters`);
  }

  const existing = findUserByEmail.get(email);
  if (existing) throw httpError(409, 'An account with this email already exists');

  const passwordHash = await bcrypt.hash(password, 12);
  try {
    insertUser.run(email, passwordHash);
  } catch (err) {
    // Unique-constraint race: another signup for the same email won between our check and insert.
    if (err && err.code === 'SQLITE_CONSTRAINT_UNIQUE') {
      throw httpError(409, 'An account with this email already exists');
    }
    throw err;
  }
  const row = findUserByEmail.get(email);
  const { rawToken, expiresAt } = createSession(row.id);
  return { user: publicUser(row), token: rawToken, expiresAt };
}

async function login(body) {
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const password = typeof body.password === 'string' ? body.password : '';

  if (!email || !password) throw httpError(400, 'Email and password are required');

  const user = findUserByEmail.get(email);
  // Always run a hash comparison so timing does not reveal whether the email exists.
  const storedHash = user ? user.password_hash : DUMMY_HASH;
  const ok = await bcrypt.compare(password, storedHash);
  if (!user || !ok) throw httpError(401, 'Invalid email or password');

  const { rawToken, expiresAt } = createSession(user.id);
  return { user: publicUser(user), token: rawToken, expiresAt };
}

// Precomputed hash used when the email does not exist, to equalize timing.
const DUMMY_HASH = bcrypt.hashSync('timing-equalizer-placeholder', 12);

function httpError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

module.exports = {
  signup,
  login,
  logout,
  requireUser,
  readToken,
  setSessionCookie,
  clearSessionCookie,
};
