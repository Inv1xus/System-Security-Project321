'use strict';

const crypto = require('node:crypto');
const { promisify } = require('node:util');

const scrypt = promisify(crypto.scrypt);

const SCRYPT_N = 131_072;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const KEY_LENGTH = 64;
const MAX_MEMORY = 256 * 1024 * 1024;
const SALT_BYTES = 16;

// A valid hash used for unknown accounts so the login path performs the same
// expensive password derivation whether or not an email exists.
const DUMMY_PASSWORD_HASH =
  'scrypt$131072$8$1$ye7EMhyleuJiC91E3C94lw$gs4NU_57gZ8z8HAuRgWZEbhaio34ZAIoqIOJsr8Nb_QGp97NW03goX82sogajnkts--kNfKjlqw0ZtZVfzgPjg';

function encodeHash(salt, derived) {
  return [
    'scrypt',
    SCRYPT_N,
    SCRYPT_R,
    SCRYPT_P,
    salt.toString('base64url'),
    derived.toString('base64url')
  ].join('$');
}

function parseHash(stored) {
  if (typeof stored !== 'string' || stored.length > 512) {
    return null;
  }

  const parts = stored.split('$');

  if (parts.length !== 6 || parts[0] !== 'scrypt') {
    return null;
  }

  const n = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);

  if (
    !Number.isSafeInteger(n) ||
    !Number.isSafeInteger(r) ||
    !Number.isSafeInteger(p) ||
    n < 16_384 ||
    n > 1_048_576 ||
    n % 2 !== 0 ||
    r < 1 ||
    r > 32 ||
    p < 1 ||
    p > 16 ||
    128 * n * r > MAX_MEMORY
  ) {
    return null;
  }

  const salt = Buffer.from(parts[4], 'base64url');
  const derived = Buffer.from(parts[5], 'base64url');

  if (salt.length < 8 || salt.length > 64 || derived.length < 32 || derived.length > 128) {
    return null;
  }

  return { n, r, p, salt, derived };
}

async function hashPassword(password) {
  const salt = crypto.randomBytes(SALT_BYTES);
  const derived = await scrypt(password, salt, KEY_LENGTH, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
    maxmem: MAX_MEMORY
  });

  return encodeHash(salt, derived);
}

async function verifyPassword(password, stored) {
  const parsed = parseHash(stored);

  if (!parsed) {
    return false;
  }

  const derived = await scrypt(password, parsed.salt, parsed.derived.length, {
    N: parsed.n,
    r: parsed.r,
    p: parsed.p,
    maxmem: MAX_MEMORY
  });

  return crypto.timingSafeEqual(derived, parsed.derived);
}

module.exports = {
  DUMMY_PASSWORD_HASH,
  hashPassword,
  verifyPassword
};
