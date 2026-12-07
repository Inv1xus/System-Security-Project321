'use strict';

const crypto = require('node:crypto');
const { promisify } = require('node:util');

const scrypt = promisify(crypto.scrypt);

// scrypt parameters (N=2^15, r=8, p=1) ~ 32 MiB memory per hash.
const SCRYPT_PARAMS = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const KEY_LEN = 64;

// Cap concurrent hashes so a burst of login/sign-up requests cannot exhaust memory/CPU.
const MAX_CONCURRENT_HASHES = 4;
let activeHashes = 0;
const waiting = [];
async function withHashSlot(fn) {
  if (activeHashes >= MAX_CONCURRENT_HASHES) {
    if (waiting.length >= 100) {
      const err = new Error('Server is busy. Please try again.');
      err.status = 503;
      err.expose = true;
      throw err;
    }
    await new Promise((resolve) => waiting.push(resolve));
  }
  activeHashes += 1;
  try {
    return await fn();
  } finally {
    activeHashes -= 1;
    const next = waiting.shift();
    if (next) next();
  }
}

async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = await withHashSlot(() => scrypt(password, salt, KEY_LEN, SCRYPT_PARAMS));
  return [
    'scrypt',
    SCRYPT_PARAMS.N,
    SCRYPT_PARAMS.r,
    SCRYPT_PARAMS.p,
    salt.toString('base64'),
    key.toString('base64'),
  ].join('$');
}

async function verifyPassword(password, stored) {
  const parts = String(stored).split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, N, r, p, saltB64, keyB64] = parts;
  const expected = Buffer.from(keyB64, 'base64');
  const key = await withHashSlot(() =>
    scrypt(password, Buffer.from(saltB64, 'base64'), expected.length, {
      N: Number(N),
      r: Number(r),
      p: Number(p),
      maxmem: SCRYPT_PARAMS.maxmem,
    })
  );
  return key.length === expected.length && crypto.timingSafeEqual(key, expected);
}

// Pre-computed hash used to keep login timing similar when the email does not exist.
let dummyHashPromise;
function dummyHash() {
  if (!dummyHashPromise) dummyHashPromise = hashPassword(crypto.randomBytes(16).toString('hex'));
  return dummyHashPromise;
}

function randomToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString('base64url');
}

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function safeEqual(a, b) {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

module.exports = { hashPassword, verifyPassword, dummyHash, randomToken, sha256, safeEqual };
