'use strict';

const crypto = require('node:crypto');
const { promisify } = require('node:util');

const scryptAsync = promisify(crypto.scrypt);
const SCRYPT_PARAMS = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const KEY_LENGTH = 64;

// A valid hash of an unrelated value. Verifying it for unknown accounts makes
// failed-login timing closer to a wrong-password attempt for a real account.
const DUMMY_PASSWORD_HASH =
  'scrypt$32768$8$1$tbEAvSNE313veUwBybYY4A$-Q9Z9YNyFp819R5ZTu6bmN_bzEUq_9aeEtZusbYW5oQ-xC7j6yb4d9o-MVzj2-qTCausbMV0OeJc3mbbvcOKFQ';

async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const derived = await scryptAsync(password, salt, KEY_LENGTH, SCRYPT_PARAMS);
  return [
    'scrypt',
    SCRYPT_PARAMS.N,
    SCRYPT_PARAMS.r,
    SCRYPT_PARAMS.p,
    salt.toString('base64url'),
    Buffer.from(derived).toString('base64url'),
  ].join('$');
}

async function verifyPassword(password, storedHash) {
  if (typeof storedHash !== 'string') return false;

  try {
    const parts = storedHash.split('$');
    if (parts.length !== 6 || parts[0] !== 'scrypt') return false;

    const N = Number(parts[1]);
    const r = Number(parts[2]);
    const p = Number(parts[3]);
    if (N !== SCRYPT_PARAMS.N || r !== SCRYPT_PARAMS.r || p !== SCRYPT_PARAMS.p) return false;

    const salt = Buffer.from(parts[4], 'base64url');
    const expected = Buffer.from(parts[5], 'base64url');
    if (salt.length !== 16 || expected.length !== KEY_LENGTH) return false;

    const derived = Buffer.from(await scryptAsync(password, salt, KEY_LENGTH, SCRYPT_PARAMS));
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

function createSessionToken() {
  return crypto.randomBytes(32).toString('base64url');
}

function hashSessionToken(token) {
  return crypto.createHash('sha256').update(token, 'utf8').digest('hex');
}

function csrfTokenFor(secret, sessionToken) {
  return crypto
    .createHmac('sha256', secret)
    .update(`csrf:${sessionToken}`, 'utf8')
    .digest('base64url');
}

function csrfTokenMatches(secret, sessionToken, providedToken) {
  if (typeof providedToken !== 'string' || providedToken.length > 200) return false;
  const expected = Buffer.from(csrfTokenFor(secret, sessionToken), 'utf8');
  const provided = Buffer.from(providedToken, 'utf8');
  return expected.length === provided.length && crypto.timingSafeEqual(expected, provided);
}

function parseCookies(header) {
  const cookies = Object.create(null);
  if (typeof header !== 'string' || header.length > 8192) return cookies;

  for (const item of header.split(';')) {
    const separator = item.indexOf('=');
    if (separator < 0) continue;
    const name = item.slice(0, separator).trim();
    if (!name || Object.prototype.hasOwnProperty.call(cookies, name)) continue;
    const rawValue = item.slice(separator + 1).trim();
    try {
      cookies[name] = decodeURIComponent(rawValue);
    } catch {
      // Ignore malformed cookie values.
    }
  }
  return cookies;
}

module.exports = {
  DUMMY_PASSWORD_HASH,
  createSessionToken,
  csrfTokenFor,
  csrfTokenMatches,
  hashPassword,
  hashSessionToken,
  parseCookies,
  verifyPassword,
};
