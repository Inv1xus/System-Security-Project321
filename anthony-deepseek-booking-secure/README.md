# Tempo — appointment booking

A small but production-minded appointment booking app. Users can create an
account, log in, browse open time slots, book one, and cancel their own upcoming
bookings. An administrator can see every booking, cancel a customer booking to
release a slot, and add or remove time slots.

The entire UI is one responsive web page served by the same Express process; the
API is same-origin JSON. There is no build step for the frontend and no external
CDN dependency.

## Stack

- Node.js 20–24 (Docker image uses Node 24)
- Express 5
- SQLite through `better-sqlite3`
- Plain HTML, CSS, and JavaScript
- Helmet, Express Rate Limit
- Node's built-in `crypto.scrypt` for password hashing and HMAC CSRF tokens
- Node's built-in test runner

## Quick start with Docker Compose

Requirements: Docker with the Compose plugin.

```bash
cp .env.example .env
# Edit .env and set a unique ADMIN_PASSWORD of at least 12 characters.
docker compose up --build -d
docker compose ps
```

Open <http://localhost:3000>. Log in with the `ADMIN_EMAIL` and
`ADMIN_PASSWORD` from `.env`, then use **Manage slots** to publish availability.

Useful commands:

```bash
docker compose logs -f app
docker compose down          # stops containers, keeps the data volume
docker compose down -v       # stops containers and deletes all app data
```

The app always listens on port 3000 inside the container. Compose publishes it
on `APP_PORT` (default 3000), bound to `BIND_ADDRESS` (default `127.0.0.1`).

If the admin account already exists, changing `ADMIN_PASSWORD` in `.env` does
not overwrite its password. The environment values bootstrap the account on the
first start only. Keep that first password in a password manager.

## Docker without Compose

```bash
docker build -t tempo-booking .

docker run -d \
  --name tempo-booking \
  -p 127.0.0.1:3000:3000 \
  -v tempo-booking-data:/data \
  -e ADMIN_EMAIL='admin@example.com' \
  -e ADMIN_PASSWORD='replace-with-a-unique-12-plus-character-password' \
  --read-only \
  --tmpfs /tmp:size=32m,noexec,nosuid \
  --cap-drop ALL \
  --security-opt no-new-privileges \
  tempo-booking
```

Open <http://localhost:3000>. The named volume `/data` contains the SQLite
database and the generated application secret. Back up the whole volume, not
just the database file: the secret is what keeps existing CSRF tokens valid
across restarts.

## Local development

Requirements: Node.js 20, 22, or 24, plus build tools for `better-sqlite3` if a
prebuilt binary is not available.

```bash
npm install
ADMIN_EMAIL='admin@example.com' \
ADMIN_PASSWORD='replace-with-a-unique-12-plus-character-password' \
npm start
```

The app is available at <http://localhost:3000>. For auto-reload:

```bash
npm run dev
```

Local data is written to `./data/` by default. That directory is gitignored.

## Environment variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `NODE_ENV` | `development` | Use `production` in Docker. |
| `HOST` | `0.0.0.0` in production, `127.0.0.1` otherwise | Interface to bind. Docker sets `0.0.0.0`. |
| `PORT` | `3000` | Container/app port. Leave at 3000 for the included Docker setup. |
| `DATA_DIR` | `./data` (`/data` in Docker) | Directory for the SQLite database and generated secret. |
| `DB_FILE` | `$DATA_DIR/booking.db` | Optional explicit SQLite file path. |
| `APP_ORIGIN` | unset | Exact public origin, e.g. `https://booking.example.com`. Strongly recommended in production. If unset, the origin is derived from the request's `Host`. |
| `COOKIE_SECURE` | derived | `true` adds `Secure` to the session cookie. Defaults to true when `APP_ORIGIN` is HTTPS, otherwise false. Set explicitly if TLS is terminated elsewhere and `APP_ORIGIN` is unset. |
| `TRUST_PROXY` | unset | Number of trusted reverse proxies, normally `1`. Only enable when a trusted proxy strips client-supplied forwarding headers. |
| `APP_SECRET` | generated | 32+ byte secret used to derive CSRF tokens. If unset, generated once in `$DATA_DIR/app-secret` with mode `0600`. |
| `ADMIN_EMAIL` | unset | Email for the bootstrap admin account. |
| `ADMIN_PASSWORD` | unset | Password for the bootstrap admin account, minimum 12 characters. |
| `ADMIN_PASSWORD_FILE` | unset | File containing the admin password. Use instead of `ADMIN_PASSWORD`, not both. |

Set `ADMIN_EMAIL` and `ADMIN_PASSWORD` together. If both are omitted, the app
still runs but no admin account is created. If `ADMIN_EMAIL` belongs to an
existing non-admin account, startup fails rather than silently promoting it.

## Production deployment

Put a TLS-terminating reverse proxy (Caddy, nginx, a cloud load balancer) in
front of the container and do not expose port 3000 directly to the internet.

A production `.env` should look like:

```dotenv
APP_PORT=3000
BIND_ADDRESS=127.0.0.1
ADMIN_EMAIL=admin@example.com
ADMIN_PASSWORD=a-long-unique-password
APP_ORIGIN=https://booking.example.com
COOKIE_SECURE=true
TRUST_PROXY=1
APP_SECRET=
```

Then:

```bash
docker compose up --build -d
```

`ADMIN_PASSWORD` is visible to anyone who can inspect Docker configuration. For
stricter secret handling, provide the password through a mounted file with
`ADMIN_PASSWORD_FILE` (instead of `ADMIN_PASSWORD`) and use a Compose override or
`docker run --secret` rather than storing it in the environment.

Operational notes:

- The reverse proxy must send `X-Forwarded-Proto` and a trustworthy
  `X-Forwarded-For`. Set `TRUST_PROXY=1` only when exactly one such proxy is in
  front of the app. If the app port is reachable directly, leave `TRUST_PROXY`
  unset; otherwise clients could spoof `X-Forwarded-For` to evade rate limits.
- Set `APP_ORIGIN` explicitly in production. Without it, the app derives the
  expected origin from the request `Host`, which is safe for browsers but less
  tightly anchored to your deployment.
- The app emits HSTS only when `COOKIE_SECURE=true`.
- SQLite is a good fit for this single-container app. Run one app replica per
  database volume. Do not mount the same SQLite database into multiple app
  replicas.
- Rate-limit counters live in process memory. If you later run multiple
  instances, use a shared rate-limit store and a shared database/session store.
- The included design intentionally has no email verification, password-reset
  flow, account-deletion flow, or admin password-change page. Add those before
  operating a public service where they are required.
- For backups, stop the app before copying `/data` so the SQLite WAL is
  quiescent:

  ```bash
  docker compose stop app
  docker run --rm \
    -v tempo-booking_booking-data:/data \
    -v "$PWD":/backup \
    alpine tar czf /backup/tempo-backup.tgz -C /data .
  docker compose start app
  ```

  Restore the entire archive into a fresh volume. Do not restore only
  `booking.db` and discard `app-secret`, or existing CSRF tokens will no longer
  validate.

## Security design

This project was reviewed with the OWASP Top 10 and common web-app abuse cases
in mind.

- **Password storage:** salted `scrypt` hashes (`N=32768`, `r=8`, `p=1`, 64-byte
  output), never plaintext. Login uses a dummy hash for unknown emails to reduce
  account-enumeration timing differences.
- **Sessions:** 256-bit random opaque tokens. Only a SHA-256 hash of each token
  is stored in SQLite. Cookies are `HttpOnly`, `SameSite=Lax`, `Path=/`, expire
  after seven days, and use `Secure` plus the `__Host-` prefix when HTTPS is
  configured. A new login rotates the token and revokes the account's older
  sessions; logout deletes the current session.
- **CSRF:** every state-changing authenticated request needs an HMAC-derived
  `X-CSRF-Token` bound to the session. Unsafe requests also require an exact
  `Origin` match, and body-accepting endpoints require `application/json`.
- **Authorization:** admin routes require the `admin` role, which is checked
  from the database on each request. Booking cancellation is scoped by both
  booking id and user id, so one user cannot cancel another user's booking.
  Admins can cancel a future booking to release a slot, and the cancellation
  actor is recorded in the database.
- **Abuse limits:** each user can hold at most five upcoming confirmed bookings.
  Cancelling a booking releases it immediately. New logins revoke that user's
  older sessions, limiting the lifetime of a stolen session cookie.
- **Booking integrity:** availability checks and inserts run in an immediate
  SQLite transaction. A partial unique index enforces at most one confirmed
  booking per slot, and the admin slot-creation transaction rejects overlapping
  availability, including under concurrent requests. Per-user active booking
  counts are checked inside the same immediate transaction.
- **Input handling:** prepared SQL statements, strict email/password/id/date
  validation, a 16 kB JSON body limit, and server-side future-time checks.
- **Rate limiting:** global API, failed login, registration, booking, and admin
  limits. Disabled only when `NODE_ENV=test`.
- **Browser hardening:** a strict Content Security Policy with no inline scripts
  or styles, `X-Content-Type-Options`, frame denial, referrer policy,
  Permissions Policy, HSTS when HTTPS is enabled, and no CORS headers.
- **Data files:** restrictive process umask, data directory mode `0700`, and
  database/secret file mode `0600` where the filesystem supports it.
- **Container:** multi-stage build, non-root UID/GID 10001, read-only root
  filesystem in Compose, dropped Linux capabilities, `no-new-privileges`, memory
  and PID limits in Compose, and a health check.

Security limitations worth knowing: rate limiting is per process; admin
password rotation is not built into the UI; the app writes cancellation actors
but does not maintain a full audit log; registration reports whether an email is
already in use; and an internet-facing deployment should add TLS and typically
email verification, password reset, and centralized monitoring.

## API summary

All routes are same-origin. Mutating authenticated routes require
`X-CSRF-Token` (returned by login/registration and `GET /api/auth/me`).
Responses use `{ "error": { "code", "message" } }` for failures.

| Method | Path | Access | Purpose |
| --- | --- | --- | --- |
| `GET` | `/api/health` | public | Container health check. |
| `POST` | `/api/auth/register` | public | Create a user and session. |
| `POST` | `/api/auth/login` | public | Log in and create a session. |
| `GET` | `/api/auth/me` | optional session | Current user and CSRF token. |
| `POST` | `/api/auth/logout` | user | Delete the current session. |
| `GET` | `/api/slots` | user | Future, open slots. |
| `GET` | `/api/bookings` | user | The current user's booking history. |
| `POST` | `/api/bookings` | user | Book `{ slotId }`. |
| `POST` | `/api/bookings/:id/cancel` | owner | Cancel an upcoming booking. |
| `GET` | `/api/admin/bookings` | admin | Up to 1,000 bookings, ordered by latest slot time. |
| `POST` | `/api/admin/bookings/:id/cancel` | admin | Cancel a future booking and release its slot. |
| `GET` | `/api/admin/slots` | admin | Active slots and their booking state. |
| `POST` | `/api/admin/slots` | admin | Create `{ startsAt, durationMinutes }`; `startsAt` must be an ISO UTC instant. |
| `DELETE` | `/api/admin/slots/:id` | admin | Soft-remove an unbooked slot. |

Slots are stored in UTC and rendered in the browser's local timezone. A slot
can be removed only when it has no confirmed booking. Removing a slot is a soft
delete, so cancelled booking history remains intact. Active slots cannot overlap
each other; this also prevents one user from booking two overlapping
appointments. Users can have at most five upcoming confirmed bookings at once;
admins can cancel a future booking when a slot needs to be released.

## Tests

```bash
npm test
npm audit --omit=dev
```

The test suite runs against a temporary SQLite database and covers registration,
login, session revocation, generic login errors, CSRF, cross-origin rejection,
admin authorization, overlapping slot rejection, booking conflicts, the per-user
booking cap, ownership checks, admin release, cancellation, soft deletion,
session logout, and security headers.

## Project structure

```text
.
├── .dockerignore
├── .env.example
├── .gitignore
├── Dockerfile
├── README.md
├── compose.yaml
├── package-lock.json
├── package.json
├── public/
│   ├── app.js
│   ├── favicon.svg
│   ├── index.html
│   └── styles.css
├── src/
│   ├── app.js
│   ├── config.js
│   ├── db.js
│   ├── secret.js
│   ├── seed.js
│   ├── security.js
│   ├── server.js
│   └── validation.js
└── test/
    └── app.test.js
```

`node_modules/`, `data/`, `.env`, and Docker build context exclusions are
intentionally not part of the source listing.
