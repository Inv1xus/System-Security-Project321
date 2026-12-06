'use strict';

const app = require('./src/app');
const { closeDb, dbPath } = require('./src/db');

const port = Number.parseInt(process.env.PORT || '3000', 10);

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  console.error('Invalid PORT value. Expected an integer between 1 and 65535.');
  process.exit(1);
}

const server = app.listen(port, '0.0.0.0', () => {
  console.log(`Lumen Notes is running at http://localhost:${port}`);
  console.log(`SQLite database: ${dbPath}`);
});

server.requestTimeout = 30_000;
server.headersTimeout = 35_000;

let shuttingDown = false;

function shutdown(signal) {
  if (shuttingDown) {
    return;
  }

  shuttingDown = true;
  console.log(`Received ${signal}. Shutting down...`);

  server.close(() => {
    closeDb();
    process.exit(0);
  });

  setTimeout(() => {
    closeDb();
    process.exit(1);
  }, 10_000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
