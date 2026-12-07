'use strict';

const path = require('node:path');

function parseBool(value, fallback) {
  if (value === undefined || value === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(String(value).trim().toLowerCase());
}

// TRUST_PROXY follows Express "trust proxy" syntax: a hop count ("1"),
// "true"/"false", or a list of addresses/subnets ("loopback, 10.0.0.0/8").
function parseTrustProxy(value) {
  if (value === undefined || value === '') return false;
  const v = String(value).trim();
  if (/^\d+$/.test(v)) return Number.parseInt(v, 10);
  if (v.toLowerCase() === 'true') return true;
  if (v.toLowerCase() === 'false') return false;
  return v;
}

const isProduction = process.env.NODE_ENV === 'production';

module.exports = {
  isProduction,
  port: Number.parseInt(process.env.PORT || '3000', 10),
  host: process.env.HOST || '0.0.0.0',
  dbPath: process.env.DB_PATH || path.join(__dirname, '..', 'data', 'notes.db'),
  // Secure cookies are on by default in production. Browsers accept them on
  // https:// and on http://localhost. Set COOKIE_SECURE=false only if you must
  // serve the app over plain HTTP on another hostname (not recommended).
  cookieSecure: parseBool(process.env.COOKIE_SECURE, isProduction),
  trustProxy: parseTrustProxy(process.env.TRUST_PROXY),
  sessionTtlMs: 7 * 24 * 60 * 60 * 1000,
  loginRateLimit: 10, // failed attempts per IP per 15 minutes
  signupRateLimit: 10, // sign-ups per IP per hour
  maxNotesPerUser: 1000,
};
