'use strict';

const { openDatabase } = require('./src/db');
const { createApp } = require('./src/app');

const PORT = Number(process.env.PORT) || 3000;
const DB_PATH = process.env.DB_PATH || './data/notes.db';

const db = openDatabase(DB_PATH);
const app = createApp(db);

const server = app.listen(PORT, '0.0.0.0', () => {
  console.log(`Private Notes is running on http://localhost:${PORT}`);
});

function shutdown() {
  server.close(() => {
    db.close();
    process.exit(0);
  });
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
