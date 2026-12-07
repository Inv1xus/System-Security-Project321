'use strict';

const config = require('./config');
const { openDatabase } = require('./db');
const { createApp } = require('./app');

const db = openDatabase(config.dbPath);
const { app, auth } = createApp({ db, config });

if (!config.cookieSecure) {
  console.warn('WARNING: COOKIE_SECURE is off. Session cookies can be sent over plain HTTP.');
}

const server = app.listen(config.port, config.host, () => {
  console.log(`Private Notes listening on http://${config.host}:${config.port}`);
});
server.requestTimeout = 30_000;
server.headersTimeout = 20_000;

auth.purgeExpired();
const purgeTimer = setInterval(() => auth.purgeExpired(), 60 * 60 * 1000);
purgeTimer.unref();

let shuttingDown = false;
function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`${signal} received, shutting down...`);
  clearInterval(purgeTimer);
  server.close(() => {
    db.close();
    process.exit(0);
  });
  server.closeIdleConnections();
  setTimeout(() => {
    db.close();
    process.exit(1);
  }, 10_000).unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
