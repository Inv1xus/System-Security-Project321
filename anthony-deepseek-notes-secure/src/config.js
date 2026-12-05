'use strict';

const path = require('node:path');

const PROJECT_ROOT = path.resolve(__dirname, '..');

function readInteger(env, name, fallback, min, max) {
  const raw = env[name];

  if (raw === undefined || raw === '') {
    return fallback;
  }

  if (!/^\d+$/.test(String(raw).trim())) {
    throw new Error(`${name} must be an integer.`);
  }

  const value = Number.parseInt(String(raw).trim(), 10);

  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new Error(`${name} must be between ${min} and ${max}.`);
  }

  return value;
}

function readCookieSecure(env) {
  const value = String(env.COOKIE_SECURE || 'auto').trim().toLowerCase();

  if (value === 'auto') {
    return 'auto';
  }

  if (value === 'true') {
    return true;
  }

  if (value === 'false') {
    return false;
  }

  throw new Error('COOKIE_SECURE must be one of: auto, true, false.');
}

function readPublicOrigin(env) {
  const value = String(env.PUBLIC_ORIGIN || '').trim();

  if (!value) {
    return null;
  }

  let parsed;

  try {
    parsed = new URL(value);
  } catch {
    throw new Error('PUBLIC_ORIGIN must be a valid absolute URL.');
  }

  if (
    !['http:', 'https:'].includes(parsed.protocol) ||
    parsed.username ||
    parsed.password ||
    parsed.pathname !== '/' ||
    parsed.search ||
    parsed.hash
  ) {
    throw new Error('PUBLIC_ORIGIN must be an http(s) origin without a path, query, or credentials.');
  }

  return parsed.origin;
}

function readTrustProxy(env) {
  const value = String(env.TRUST_PROXY || '').trim();

  if (value === '') {
    return false;
  }

  if (value === 'false') {
    return false;
  }

  if (/^\d+$/.test(value)) {
    const hops = Number.parseInt(value, 10);

    if (!Number.isSafeInteger(hops) || hops < 1 || hops > 10) {
      throw new Error('TRUST_PROXY must be a hop count between 1 and 10.');
    }

    return hops;
  }

  if (['loopback', 'linklocal', 'uniquelocal'].includes(value)) {
    return value;
  }

  throw new Error(
    'TRUST_PROXY must be false, a hop count (1-10), or loopback/linklocal/uniquelocal.'
  );
}

function loadConfig(env = process.env) {
  const nodeEnv = String(env.NODE_ENV || 'development').trim().toLowerCase();
  const isProduction = nodeEnv === 'production';
  const databasePathInput = String(
    env.DATABASE_PATH || path.join(PROJECT_ROOT, 'data', 'notes.db')
  ).trim();

  const config = {
    nodeEnv,
    isProduction,
    host: String(env.HOST || '0.0.0.0').trim(),
    port: readInteger(env, 'PORT', 3000, 1, 65535),
    databasePath:
      databasePathInput === ':memory:'
        ? databasePathInput
        : path.resolve(databasePathInput),
    sessionTtlMs:
      readInteger(env, 'SESSION_TTL_HOURS', 168, 1, 720) * 60 * 60 * 1000,
    anonymousSessionTtlMs:
      readInteger(env, 'ANONYMOUS_SESSION_TTL_HOURS', 24, 1, 168) * 60 * 60 * 1000,
    cookieSecure: readCookieSecure(env),
    publicOrigin: readPublicOrigin(env),
    trustProxy: readTrustProxy(env),
    rateLimit: {
      windowMs:
        readInteger(env, 'RATE_LIMIT_WINDOW_MS', 15 * 60 * 1000, 1_000, 24 * 60 * 60 * 1000),
      generalMax: readInteger(env, 'RATE_LIMIT_GENERAL_MAX', 600, 20, 100_000),
      loginMax: readInteger(env, 'RATE_LIMIT_LOGIN_MAX', 20, 3, 10_000),
      signupMax: readInteger(env, 'RATE_LIMIT_SIGNUP_MAX', 10, 2, 10_000)
    },
    sessionCookieName: 'notes.sid',
    bodyLimit: '512kb',
    maxSessionsPerUser: 10,
    maxNotesPerUser: readInteger(env, 'MAX_NOTES_PER_USER', 1000, 1, 100_000)
  };

  return Object.freeze(config);
}

module.exports = {
  loadConfig,
  PROJECT_ROOT
};
