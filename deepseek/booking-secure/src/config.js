'use strict';

const fs = require('node:fs');
const path = require('node:path');

const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function parsePort(value) {
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('PORT must be an integer between 1 and 65535.');
  }
  return port;
}

function parseBoolean(name, value, fallback) {
  if (value === undefined || value === '') return fallback;
  if (value === 'true') return true;
  if (value === 'false') return false;
  throw new Error(`${name} must be either "true" or "false".`);
}

function parseTrustProxy(value) {
  if (value === undefined || value === '') return false;
  if (!/^\d+$/.test(value)) {
    throw new Error('TRUST_PROXY must be a non-negative integer (for example, 1).');
  }
  return Number(value);
}

function parseAppOrigin(value) {
  if (value === undefined || value === '') return null;
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error('APP_ORIGIN must be a valid absolute URL.');
  }
  if (!['http:', 'https:'].includes(url.protocol)) {
    throw new Error('APP_ORIGIN must use http or https.');
  }
  if (url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('APP_ORIGIN must be a bare origin such as https://booking.example.com.');
  }
  return url.origin;
}

function readOptionalFile(filePath, label) {
  try {
    return fs.readFileSync(filePath, 'utf8').replace(/\r?\n$/, '');
  } catch (error) {
    throw new Error(`Unable to read ${label} at ${filePath}: ${error.message}`);
  }
}

function loadConfig(env = process.env) {
  const nodeEnv = env.NODE_ENV || 'development';
  const isProduction = nodeEnv === 'production';
  const dataDir = path.resolve(env.DATA_DIR || path.join(process.cwd(), 'data'));
  const appOrigin = parseAppOrigin(env.APP_ORIGIN);
  const cookieSecure = parseBoolean(
    'COOKIE_SECURE',
    env.COOKIE_SECURE,
    Boolean(appOrigin && appOrigin.startsWith('https://')),
  );

  const databaseFile = path.resolve(env.DB_FILE || path.join(dataDir, 'booking.db'));
  const secretFile = path.join(dataDir, 'app-secret');
  const publicDir = path.resolve(__dirname, '..', 'public');
  for (const [label, filePath] of [
    ['DATA_DIR/DB_FILE', databaseFile],
    ['secret file', secretFile],
  ]) {
    const relative = path.relative(publicDir, filePath);
    if (relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative))) {
      throw new Error(`${label} must not be inside the public web directory.`);
    }
  }

  let adminPassword = env.ADMIN_PASSWORD;
  if (env.ADMIN_PASSWORD_FILE) {
    if (adminPassword) {
      throw new Error('Set only one of ADMIN_PASSWORD and ADMIN_PASSWORD_FILE.');
    }
    adminPassword = readOptionalFile(env.ADMIN_PASSWORD_FILE, 'ADMIN_PASSWORD_FILE');
  }

  return Object.freeze({
    nodeEnv,
    isProduction,
    isTest: nodeEnv === 'test',
    host: env.HOST || (isProduction ? '0.0.0.0' : '127.0.0.1'),
    port: parsePort(env.PORT || '3000'),
    dataDir,
    databaseFile,
    secretFile,
    appSecret: env.APP_SECRET || null,
    appOrigin,
    trustProxy: parseTrustProxy(env.TRUST_PROXY),
    cookieSecure,
    cookieName: cookieSecure ? '__Host-booking_session' : 'booking_session',
    sessionTtlMs: SESSION_TTL_MS,
    rateLimitEnabled: !env.NODE_ENV || env.NODE_ENV !== 'test',
    adminEmail: (env.ADMIN_EMAIL || '').trim().toLowerCase(),
    adminPassword: adminPassword || '',
  });
}

module.exports = {
  SESSION_TTL_MS,
  loadConfig,
};
