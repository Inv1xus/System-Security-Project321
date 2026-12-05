'use strict';

process.umask(0o077);

const { createApp } = require('./app');
const { loadConfig } = require('./config');
const { cleanupExpiredSessions, createDatabase } = require('./db');
const { loadOrCreateSecret } = require('./secret');
const { seedAdmin } = require('./seed');

async function main() {
  const config = loadConfig();
  const secret = loadOrCreateSecret(config);

  if (config.isProduction && !config.cookieSecure) {
    console.warn(
      'COOKIE_SECURE is false. Set COOKIE_SECURE=true and serve the app over HTTPS before exposing it to the internet.',
    );
  }
  if (!config.appOrigin) {
    console.warn(
      'APP_ORIGIN is not set. Origin checks will be derived from the Host header. Set APP_ORIGIN to the public HTTPS origin in production.',
    );
  }

  const db = createDatabase(config);

  try {
    await seedAdmin(db, config);
  } catch (error) {
    db.close();
    throw error;
  }

  cleanupExpiredSessions(db);
  const cleanupTimer = setInterval(() => {
    try {
      cleanupExpiredSessions(db);
    } catch (error) {
      console.error('Failed to clean up expired sessions:', error.message);
    }
  }, 60 * 60 * 1000);
  cleanupTimer.unref();

  const app = createApp({ db, config, secret });
  const server = app.listen(config.port, config.host);

  server.headersTimeout = 20_000;
  server.requestTimeout = 30_000;
  server.keepAliveTimeout = 5_000;

  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });

  console.log(`Tempo booking app listening on http://${config.host}:${config.port}`);
  if (config.isProduction && !config.cookieSecure) {
    console.log(
      `Local URL: http://localhost:${config.port} (HTTP mode; do not expose this directly).`,
    );
  }

  let shuttingDown = false;
  function shutdown(signal) {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`${signal} received. Shutting down...`);
    clearInterval(cleanupTimer);

    const forceExit = setTimeout(() => {
      console.error('Graceful shutdown timed out.');
      process.exit(1);
    }, 10_000);
    forceExit.unref();

    server.close((error) => {
      try {
        db.close();
      } catch (closeError) {
        console.error('Failed to close database:', closeError.message);
      }
      clearTimeout(forceExit);
      if (error) {
        console.error('Failed to close HTTP server:', error.message);
        process.exit(1);
      }
      process.exit(0);
    });
  }

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((error) => {
  console.error('Failed to start the application:', error.message);
  process.exit(1);
});
