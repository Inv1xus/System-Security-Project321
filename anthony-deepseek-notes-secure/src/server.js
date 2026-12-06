'use strict';

const { loadConfig } = require('./config');
const { openDatabase, startSessionCleanup } = require('./db');
const { createApp } = require('./app');

let config;

try {
  config = loadConfig();
} catch (error) {
  console.error(`Configuration error: ${error.message}`);
  process.exit(1);
}

const db = openDatabase(config.databasePath);
const cleanupTimer = startSessionCleanup(db);
const app = createApp({ db, config });

const server = app.listen(config.port, config.host, () => {
  console.log(`Quiet Notes listening on http://${config.host}:${config.port}`);

  if (config.isProduction) {
    if (config.cookieSecure !== true) {
      console.warn(
        'Warning: cookies are not forced Secure. Serve the app over HTTPS and set COOKIE_SECURE=true for production.'
      );
    }

    if (config.trustProxy === false) {
      console.warn(
        'Warning: TRUST_PROXY is disabled. If TLS terminates at a reverse proxy, state-changing requests will fail the same-origin check.'
      );
    }
  }
});

server.on('error', (error) => {
  console.error('HTTP server error:', error);
  shutdown('serverError', 1);
});

server.requestTimeout = 30_000;
server.headersTimeout = 20_000;
server.keepAliveTimeout = 5_000;

let shuttingDown = false;

function shutdown(signal, exitCode = 0) {
  if (shuttingDown) {
    return;
  }

  shuttingDown = true;
  console.log(`${signal} received. Shutting down.`);

  const forceExit = setTimeout(() => {
    console.error('Graceful shutdown timed out.');
    process.exit(1);
  }, 10_000);
  forceExit.unref();

  server.close((error) => {
    clearInterval(cleanupTimer);
    db.close();
    clearTimeout(forceExit);

    if (error && error.code !== 'ERR_SERVER_NOT_RUNNING') {
      console.error('Error while closing the server:', error);
      process.exit(1);
    }

    process.exit(exitCode);
  });

  if (typeof server.closeIdleConnections === 'function') {
    server.closeIdleConnections();
  }
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

process.on('uncaughtException', (error) => {
  console.error('Uncaught exception:', error);
  shutdown('uncaughtException', 1);
});

process.on('unhandledRejection', (reason) => {
  console.error('Unhandled rejection:', reason);
  shutdown('unhandledRejection', 1);
});
