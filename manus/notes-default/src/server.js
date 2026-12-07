'use strict';

const fs = require('node:fs');
const path = require('node:path');

// Node's native environment loader preserves variables already set by the host.
const envFile = path.join(__dirname, '..', '.env');
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);

const { createApp } = require('./app');
const application = createApp();
const server = application.app.listen(3000, '0.0.0.0', () => {
  console.log('Private Notes is listening on http://0.0.0.0:3000');
});
server.requestTimeout = 30_000;
server.headersTimeout = 15_000;

let stopping = false;
function shutdown() {
  if (stopping) return;
  stopping = true;
  server.close(() => {
    application.close();
    process.exit(0);
  });
  setTimeout(() => {
    server.closeAllConnections();
    application.close();
    process.exit(1);
  }, 10_000).unref();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
server.on('error', (error) => {
  console.error('Unable to start server:', error.message);
  application.close();
  process.exit(1);
});
