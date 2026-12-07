'use strict';

const path = require('node:path');

function bool(value, fallback) {
  if (value === undefined || value === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(String(value).toLowerCase());
}

function int(value, fallback) {
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

const isProduction = process.env.NODE_ENV === 'production';

const config = Object.freeze({
  isProduction,
  port: int(process.env.PORT, 3000),
  databasePath:
    process.env.DATABASE_PATH || path.join(__dirname, '..', 'data', 'booking.db'),
  cookieSecure: bool(process.env.COOKIE_SECURE, isProduction),
  trustProxy: int(process.env.TRUST_PROXY, 0),
  sessionTtlMs: int(process.env.SESSION_TTL_HOURS, 168) * 60 * 60 * 1000,
  adminEmail: process.env.ADMIN_EMAIL || '',
  adminPassword: process.env.ADMIN_PASSWORD || '',
});

module.exports = config;
