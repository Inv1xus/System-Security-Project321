'use strict';

const path = require('path');

const WEAK_SECRET_MARKERS = ['replace-with', 'change-me', 'changeme', 'your-secret'];
const WEAK_PASSWORDS = new Set([
  'password',
  'password123',
  'admin123',
  'letmein',
  'qwerty12345',
  'changeme',
  'change-me',
]);

function fail(message) {
  console.error(message);
  process.exit(1);
}

function readBoolean(name) {
  const value = (process.env[name] || 'false').trim().toLowerCase();
  if (value === 'true' || value === '1') return true;
  if (value === 'false' || value === '0' || value === '') return false;
  fail(`${name} must be true or false.`);
}

function readPort() {
  const raw = process.env.PORT || '3000';
  if (!/^\d+$/.test(raw)) fail('PORT must be an integer.');
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1 || port > 65535) fail('PORT must be between 1 and 65535.');
  return port;
}

function readSessionSecret() {
  const secret = process.env.SESSION_SECRET || '';
  if (secret.length < 32) {
    fail('SESSION_SECRET must be set to a random string of at least 32 characters.');
  }
  const lowered = secret.toLowerCase();
  if (WEAK_SECRET_MARKERS.some((marker) => lowered.includes(marker))) {
    fail('SESSION_SECRET still looks like a placeholder. Generate one with: openssl rand -base64 48');
  }
  return secret;
}

function normalizeEmail(value) {
  if (typeof value !== 'string') return null;
  const email = value.trim().toLowerCase();
  if (email.length < 6 || email.length > 254) return null;
  if (!/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(email)) return null;
  if (email.includes('..')) return null;
  return email;
}

function passwordIssue(password) {
  if (typeof password !== 'string') return 'Password must be a string.';
  const bytes = Buffer.byteLength(password);
  if (bytes < 12 || bytes > 72) return 'Password must be 12 to 72 bytes.';
  const lowered = password.toLowerCase();
  if (WEAK_PASSWORDS.has(lowered) || lowered.includes('replace-with') || lowered.includes('change-me')) {
    return 'Choose a longer password that is not a common placeholder.';
  }
  return null;
}

const cookieSecure = readBoolean('COOKIE_SECURE');
const trustProxy = readBoolean('TRUST_PROXY');

const isProduction = process.env.NODE_ENV === 'production';

if (isProduction && !cookieSecure) {
  console.error('COOKIE_SECURE is false. Session cookies will be sent over plain HTTP.');
}
if (cookieSecure && !trustProxy) {
  console.error('COOKIE_SECURE is true. Set TRUST_PROXY=true when TLS ends at a reverse proxy.');
}

const config = {
  port: readPort(),
  dbPath: process.env.DB_PATH || path.join(__dirname, '..', 'data', 'booking.db'),
  sessionSecret: readSessionSecret(),
  cookieSecure,
  trustProxy,
  cookieName: cookieSecure ? '__Host-sid' : 'sid',
  csrfCookieName: cookieSecure ? '__Host-csrf' : 'csrf',
  isProduction,
  sessionTtlMs: 1000 * 60 * 60 * 8,
  normalizeEmail,
  passwordIssue,
};

config.cookieBase = {
  httpOnly: true,
  secure: config.cookieSecure,
  sameSite: 'strict',
  path: '/',
};

module.exports = config;
