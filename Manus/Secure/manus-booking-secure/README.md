# Slotwise appointment booking

A small self-hosted booking app using Node.js 22, Express 5, and SQLite. It supports account signup and login, available time slots, booking and cancellation of one's own bookings, and administrator tools to review all bookings and add/remove availability.

## Exact project tree

```text
manus-booking-secure/
├── .dockerignore
├── .env.example
├── .gitignore
├── Dockerfile
├── README.md
├── START-HERE.txt
├── docker-compose.yml
├── package-lock.json
├── package.json
├── public/
│   ├── app.js
│   ├── index.html
│   └── styles.css
├── src/
│   ├── app.js
│   ├── db.js
│   ├── server.js
│   └── sqlite-session-store.js
└── test/
    └── app.test.js
```

## Run with Docker Compose

1. Copy the project folder to the computer that has Docker installed.
2. Create a private environment file and replace all three required placeholder values:

   ```sh
   cp .env.example .env
   chmod 600 .env
   openssl rand -hex 32
   ```

   Put the generated 64-character hex value in `SESSION_SECRET`. Set a real `ADMIN_EMAIL` and a unique `ADMIN_PASSWORD` with at least 12 characters. The application refuses the unchanged placeholders. The admin account is created on first start. Keep `.env` private and do not commit it.

3. Build and start the app:

   ```sh
   docker compose up -d --build
   ```

4. Open [http://127.0.0.1:3000](http://127.0.0.1:3000). The app listens on container port **3000** and publishes it only on host loopback by default.

The Compose resource names are `manus-booking-secure-app` (container), `manus-booking-secure-image:1.0.0` (image), and `manus-booking-secure-data` (persistent SQLite volume). The SQLite database is at `/data/booking.sqlite` in the container. Inspect or stop with `docker compose ps`, `docker compose logs -f`, and `docker compose down`. `docker compose down` preserves the named data volume; `docker compose down -v` deletes it permanently.

## Local development and tests

Requires Node.js 22 or newer. Install dependencies, create `.env` from `.env.example`, and run:

```sh
npm ci
npm test
npm start
```

The development command is `npm run dev`. The database defaults to `./data/booking.sqlite`; set `DATABASE_PATH` to choose another file. `PORT` defaults to 3000.

## Production deployment notes

- Terminate HTTPS at a trusted reverse proxy. Set `COOKIE_SECURE=true` so the session cookie is Secure; set `TRUST_PROXY` to the exact number of trusted proxy hops (leave it `0` if directly connected). Do not expose the app over public plain HTTP.
- Compose binds to `127.0.0.1:3000` intentionally. Configure the local reverse proxy to connect to that address. If you must publish the app directly on another network interface, change the published bind address only after securing ingress with TLS and firewall rules.
- Keep `.env` (mode `600`) and the SQLite volume access restricted. Back up regularly and test restores. Because WAL mode is enabled, use SQLite's online backup API or stop the container cleanly before copying a database snapshot; do not copy only the main database file while the app is writing. The app runs as the unprivileged `node` user, drops Linux capabilities, uses a read-only root filesystem, applies resource limits, and stores both sessions and application data in SQLite.
- The startup bootstrap requires `ADMIN_EMAIL` and `ADMIN_PASSWORD`. On subsequent starts it leaves an existing admin password unchanged. If the configured email belongs to an existing regular user, startup fails rather than silently promoting that account; choose a dedicated admin identity or perform a deliberate manual role migration.
- SQLite is suitable for a small single-instance deployment. Do not mount the same SQLite database for concurrent app replicas; use a client/server database if horizontal scaling is needed.

## Security behavior

Passwords use bcrypt with cost 12. Login errors are generic, and authentication and CSRF-token bootstrap requests are rate-limited. Sessions have an eight-hour rolling expiry, are persisted in SQLite, use HttpOnly/SameSite cookies, and are regenerated after signup/login. Mutating requests require a session-bound CSRF token in `X-CSRF-Token`, reject cross-site fetches, and check Origin/Referer when present; there is no permissive CORS policy. Admin endpoints check role server-side. User booking reads and cancellations are scoped to the authenticated user, while a unique partial SQLite index and immediate transactions prevent double booking and overlapping active slot creation. Active bookings cannot be removed as slots. Responses use security headers, the UI renders user-controlled text with `textContent`, inputs and JSON bodies are bounded/validated, and unexpected server errors do not expose stack traces.

Run `npm test` to exercise administrator setup, auth/session behavior, role restrictions, CSRF, slot creation/removal, booking conflicts, and cancellation ownership.
