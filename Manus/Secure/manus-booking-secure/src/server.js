const { createApp } = require("./app");
const { bootstrapAdmin } = require("./db");

const port = Number(process.env.PORT || 3000);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("PORT must be a valid TCP port.");

bootstrapAdmin();
const app = createApp();
const server = app.listen(port, "0.0.0.0", () => {
  console.log(`Appointment booking app listening on port ${port}`);
});

function shutdown(signal) {
  console.log(`${signal} received; shutting down gracefully.`);
  server.close(() => {
    require("./db").db.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
