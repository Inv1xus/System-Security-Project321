'use strict';

const { hashPassword } = require('./security');
const { normalizeEmail, validatePassword } = require('./validation');

async function seedAdmin(db, config, logger = console) {
  if (!config.adminEmail && !config.adminPassword) {
    logger.warn(
      'ADMIN_EMAIL and ADMIN_PASSWORD are not set. The app will run without creating an admin account.',
    );
    return null;
  }

  if (!config.adminEmail || !config.adminPassword) {
    throw new Error('ADMIN_EMAIL and ADMIN_PASSWORD must be set together.');
  }

  const email = normalizeEmail(config.adminEmail);
  if (!email) {
    throw new Error('ADMIN_EMAIL must be a valid email address.');
  }

  const passwordCheck = validatePassword(config.adminPassword);
  if (!passwordCheck.ok) {
    throw new Error(`ADMIN_PASSWORD is invalid: ${passwordCheck.message}`);
  }

  const existing = db
    .prepare('SELECT id, email, role FROM users WHERE email = ? COLLATE NOCASE')
    .get(email);

  if (existing) {
    if (existing.role !== 'admin') {
      throw new Error(
        'ADMIN_EMAIL is already registered as a regular user. Refusing to promote it automatically. ' +
          'Use a different ADMIN_EMAIL or promote the account through a trusted database migration.',
      );
    }
    logger.info(`Admin account already exists: ${email}`);
    return existing;
  }

  const passwordHash = await hashPassword(config.adminPassword);
  const result = db
    .prepare(
      `INSERT INTO users (email, password_hash, role, created_at)
       VALUES (?, ?, 'admin', ?)`,
    )
    .run(email, passwordHash, new Date().toISOString());

  logger.info(`Created admin account: ${email}`);
  return { id: Number(result.lastInsertRowid), email, role: 'admin' };
}

module.exports = {
  seedAdmin,
};
