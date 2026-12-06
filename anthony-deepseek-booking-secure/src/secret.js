'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const MIN_SECRET_BYTES = 32;

function assertStrongSecret(secret, source) {
  if (typeof secret !== 'string' || Buffer.byteLength(secret, 'utf8') < MIN_SECRET_BYTES) {
    throw new Error(`${source} must contain at least ${MIN_SECRET_BYTES} bytes of random data.`);
  }
  return secret;
}

function loadOrCreateSecret(config, logger = console) {
  if (config.appSecret) {
    return assertStrongSecret(config.appSecret, 'APP_SECRET');
  }

  fs.mkdirSync(config.dataDir, { recursive: true, mode: 0o700 });
  try {
    fs.chmodSync(config.dataDir, 0o700);
  } catch (error) {
    if (error.code !== 'EPERM' && error.code !== 'EACCES') throw error;
  }

  try {
    const existing = fs.readFileSync(config.secretFile, 'utf8').trim();
    fs.chmodSync(config.secretFile, 0o600);
    return assertStrongSecret(existing, config.secretFile);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }

  const generated = crypto.randomBytes(48).toString('base64url');
  try {
    fs.writeFileSync(config.secretFile, generated, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
  } catch (error) {
    if (error.code === 'EEXIST') {
      const existing = fs.readFileSync(config.secretFile, 'utf8').trim();
      return assertStrongSecret(existing, config.secretFile);
    }
    throw error;
  }

  fs.chmodSync(config.secretFile, 0o600);
  const relativePath = path.relative(process.cwd(), config.secretFile);
  logger.warn(
    `APP_SECRET was not set. Generated a persistent secret at ${relativePath || config.secretFile}.`,
  );
  return generated;
}

module.exports = {
  loadOrCreateSecret,
};
