'use strict';

const config = require('./config');
const { openDatabase } = require('./db');
const { createApp } = require('./app');
const { hashPassword } = require('./security');
const { normalizeEmail } = require('./validation');

const PLACEHOLDER_PASSWORDS = new Set(['change-me-to-a-long-random-password', 'admin', 'password']);

async function ensureAdmin(db) {
  if (!config.adminEmail) {
    const count = db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin'").get().n;
    if (count === 0) {
      console.warn('[setup] No admin account exists. Set ADMIN_EMAIL and ADMIN_PASSWORD to create one.');
    }
    return;
  }

  const email = normalizeEmail(config.adminEmail);
  const existing = db.prepare('SELECT id, role FROM users WHERE email = ?').get(email);

  const pw = config.adminPassword;
  const pwOk = pw && pw.length >= 12 && pw.length <= 128 && !PLACEHOLDER_PASSWORDS.has(pw);

  if (existing) {
    if (existing.role === 'admin') return;
    // Someone already signed up with ADMIN_EMAIL (sign-up has no email verification).
    // Promoting that account as-is would hand admin rights to whoever registered it,
    // so we only promote while also resetting its password and logging out its sessions.
    if (!pwOk) {
      throw new Error(
        `A regular account already exists for ${email}. Set ADMIN_PASSWORD (12-128 chars) so it can be ` +
          'taken over safely: its password will be replaced and its sessions revoked.'
      );
    }
    const hash = await hashPassword(pw);
    db.transaction(() => {
      db.prepare("UPDATE users SET role = 'admin', password_hash = ? WHERE id = ?").run(hash, existing.id);
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(existing.id);
    })();
    console.log(`[setup] Promoted ${email} to admin, reset its password and revoked its sessions.`);
    return;
  }

  if (!pwOk) {
    throw new Error(
      'ADMIN_PASSWORD must be set to a non-placeholder value of 12-128 characters to create the admin account.'
    );
  }
  db.prepare("INSERT INTO users (email, password_hash, role) VALUES (?, ?, 'admin')").run(
    email,
    await hashPassword(pw)
  );
  console.log(`[setup] Created admin account ${email}.`);
}

async function main() {
  const db = openDatabase(config.databasePath);
  await ensureAdmin(db);

  const app = createApp({ db, config });
  const server = app.listen(config.port, '0.0.0.0', () => {
    console.log(`Booking app listening on port ${config.port}`);
  });
  server.headersTimeout = 20_000;
  server.requestTimeout = 30_000;

  const purge = db.prepare('DELETE FROM sessions WHERE expires_at <= ?');
  const cleanup = setInterval(() => purge.run(Date.now()), 60 * 60 * 1000);
  cleanup.unref();

  let shuttingDown = false;
  const shutdown = (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`${signal} received, shutting down...`);
    clearInterval(cleanup);
    server.close(() => {
      db.close();
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((err) => {
  console.error('[fatal]', err.message);
  process.exit(1);
});
