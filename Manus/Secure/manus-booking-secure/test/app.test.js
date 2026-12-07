const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "booking-test-"));
process.env.DATABASE_PATH = path.join(tempDir, "test.sqlite");
process.env.SESSION_SECRET = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
process.env.ADMIN_EMAIL = "admin@example.com";
process.env.ADMIN_PASSWORD = "a-very-long-admin-password-123";
process.env.COOKIE_SECURE = "false";
process.env.TRUST_PROXY = "0";

const { createApp } = require("../src/app");
const { bootstrapAdmin, db } = require("../src/db");

class Client {
  constructor(base) { this.base = base; this.cookie = ""; this.csrf = ""; }
  async request(url, options = {}) {
    const headers = new Headers(options.headers || {});
    if (this.cookie) headers.set("Cookie", this.cookie);
    const response = await fetch(`${this.base}${url}`, { ...options, headers });
    const setCookie = response.headers.get("set-cookie");
    if (setCookie) this.cookie = setCookie.split(";")[0];
    const body = response.status === 204 ? null : await response.json();
    return { response, body };
  }
  async getCsrf() {
    const { body } = await this.request("/api/csrf");
    this.csrf = body.csrfToken;
  }
  async json(method, url, data) {
    return this.request(url, {
      method,
      headers: { "Content-Type": "application/json", "X-CSRF-Token": this.csrf },
      body: JSON.stringify(data)
    });
  }
  async signup(email, password = "an-example-password-123") {
    await this.getCsrf();
    const result = await this.json("POST", "/api/auth/signup", { email, password });
    if (result.body?.csrfToken) this.csrf = result.body.csrfToken;
    return result;
  }
  async login(email, password) {
    await this.getCsrf();
    const result = await this.json("POST", "/api/auth/login", { email, password });
    if (result.body?.csrfToken) this.csrf = result.body.csrfToken;
    return result;
  }
}

test("secure booking flows enforce authentication, authorization, ownership and atomic availability", async t => {
  bootstrapAdmin();
  const server = createApp().listen(0, "127.0.0.1");
  await new Promise(resolve => server.once("listening", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    db.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  const admin = new Client(base);
  const adminLogin = await admin.login("admin@example.com", "a-very-long-admin-password-123");
  assert.equal(adminLogin.response.status, 200);
  assert.equal(adminLogin.body.user.role, "admin");

  const start = new Date(Date.now() + 24 * 60 * 60 * 1000);
  const end = new Date(start.getTime() + 30 * 60 * 1000);
  const slotResult = await admin.json("POST", "/api/admin/slots", { startsAt: start.toISOString(), endsAt: end.toISOString() });
  assert.equal(slotResult.response.status, 201);
  const slotId = slotResult.body.slotId;
  const overlap = await admin.json("POST", "/api/admin/slots", {
    startsAt: new Date(start.getTime() + 15 * 60 * 1000).toISOString(),
    endsAt: new Date(end.getTime() + 45 * 60 * 1000).toISOString()
  });
  assert.equal(overlap.response.status, 409);

  const alice = new Client(base);
  const signup = await alice.signup("alice@example.com");
  assert.equal(signup.response.status, 201);
  assert.equal(signup.body.user.role, "user");
  const open = await alice.request("/api/slots");
  assert.equal(open.body.slots.some(slot => slot.id === slotId), true);
  const booked = await alice.json("POST", "/api/bookings", { slotId });
  assert.equal(booked.response.status, 201);
  const removedFromAvailability = await alice.request("/api/slots");
  assert.equal(removedFromAvailability.body.slots.some(slot => slot.id === slotId), false);

  const bob = new Client(base);
  await bob.signup("bob@example.com");
  const adminEmail = process.env.ADMIN_EMAIL;
  process.env.ADMIN_EMAIL = "bob@example.com";
  assert.throws(() => bootstrapAdmin(), /existing regular user/);
  assert.equal(db.prepare("SELECT role FROM users WHERE email = ?").get("bob@example.com").role, "user");
  process.env.ADMIN_EMAIL = adminEmail;
  const conflict = await bob.json("POST", "/api/bookings", { slotId });
  assert.equal(conflict.response.status, 409);
  const stolenCancel = await bob.json("POST", `/api/bookings/${booked.body.bookingId}/cancel`, {});
  assert.equal(stolenCancel.response.status, 404);
  const deniedAdmin = await bob.json("POST", "/api/admin/slots", { startsAt: start.toISOString(), endsAt: end.toISOString() });
  assert.equal(deniedAdmin.response.status, 403);

  const blockedRemoval = await admin.json("DELETE", `/api/admin/slots/${slotId}`, {});
  assert.equal(blockedRemoval.response.status, 409);
  const canceled = await alice.json("POST", `/api/bookings/${booked.body.bookingId}/cancel`, {});
  assert.equal(canceled.response.status, 200);
  const canceledAgain = await alice.json("POST", `/api/bookings/${booked.body.bookingId}/cancel`, {});
  assert.equal(canceledAgain.response.status, 404);
  const removed = await admin.json("DELETE", `/api/admin/slots/${slotId}`, {});
  assert.equal(removed.response.status, 200);

  const all = await admin.request("/api/bookings");
  assert.equal(all.body.bookings.length, 1);
  assert.equal(all.body.bookings[0].email, "alice@example.com");
  assert.ok(all.body.bookings[0].canceledAt);

  const missingCsrf = await bob.request("/api/bookings", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ slotId })
  });
  assert.equal(missingCsrf.response.status, 403);
  const crossOrigin = await bob.request("/api/bookings", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-CSRF-Token": bob.csrf, Origin: "https://attacker.invalid" },
    body: JSON.stringify({ slotId })
  });
  assert.equal(crossOrigin.response.status, 403);
  const health = await fetch(`${base}/healthz`);
  assert.equal(health.status, 200);
});
