# Appointment Booking App

Node.js + Express + SQLite. Users sign up, log in, see open time slots, book one,
and view or cancel their own bookings. An admin sees every booking, adds and
removes time slots, and can cancel any booking. The app listens on **port 3000**.

## Folder structure

```
booking-app/
├── .dockerignore
├── .env.example          # copy to .env and fill in
├── .gitignore
├── Dockerfile
├── docker-compose.yml
├── README.md
├── package.json
├── package-lock.json
├── public/               # the web page (served by Express)
│   ├── index.html
│   ├── app.js
│   └── styles.css
├── src/
│   ├── server.js         # entry point: opens DB, creates admin, starts server
│   ├── app.js            # Express app, security headers, routing, error handling
│   ├── config.js         # environment variables
│   ├── db.js             # SQLite schema and connection
│   ├── security.js       # password hashing (scrypt), tokens
│   ├── validation.js     # input validation
│   ├── asyncHandler.js
│   ├── middleware/
│   │   └── auth.js       # sessions, login/admin guards, CSRF protection
│   └── routes/
│       ├── auth.js       # /api/auth/signup, login, logout, me
│       ├── bookings.js   # /api/slots, /api/bookings
│       └── admin.js      # /api/admin/slots, /api/admin/bookings
└── test/
    └── app.test.js
```

## Run with Docker

1. Create your settings file and set a real admin email and a long password (12+ characters):

   ```bash
   cp .env.example .env
   # edit .env: ADMIN_EMAIL=you@yourdomain.com  ADMIN_PASSWORD=<long random password>
   ```

2. Start it:

   **Docker Compose (recommended)**

   ```bash
   docker compose up -d --build
   ```

   **Plain Docker**

   ```bash
   docker build -t booking-app .
   docker volume create booking-data
   docker run -d --name booking-app --init --restart unless-stopped \
     -p 3000:3000 --env-file .env -v booking-data:/app/data \
     --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges \
     booking-app
   ```

3. Open http://localhost:3000 and log in with the admin email and password.
   Add some time slots, then sign up as a normal user in another browser to book one.

The database lives in the `booking-data` volume, so it survives rebuilds and restarts.
Back it up with:

```bash
docker run --rm -v booking-data:/data -v "$PWD":/backup alpine \
  sh -c 'cp /data/booking.db /backup/booking-backup.db'
```

(For a fully consistent copy while the app runs, stop the container first or use `sqlite3 .backup`.)

## Settings (`.env`)

| Variable | Default | Purpose |
|---|---|---|
| `ADMIN_EMAIL` | – | Admin account created on startup. |
| `ADMIN_PASSWORD` | – | Password for that account (12–128 chars). Only used when the account is created or taken over (see below). |
| `PORT` | `3000` | Port inside the container. |
| `DATABASE_PATH` | `/app/data/booking.db` | SQLite file location. |
| `COOKIE_SECURE` | `true` in production | Send login cookie over HTTPS only. Works on `http://localhost` in Chrome/Firefox/Edge. Set `false` only for plain HTTP on another hostname (not recommended). |
| `TRUST_PROXY` | `0` | Number of reverse proxies in front (e.g. `1` for nginx/Traefik). Needed for correct per-IP rate limits and origin checks. |
| `SESSION_TTL_HOURS` | `168` | How long a login lasts. |

Changing the admin password later: the startup script does not overwrite an existing
admin's password. To reset it, delete the admin row from the database or change it with
the `sqlite3` CLI, then restart with the new `ADMIN_PASSWORD`.

## Going to production

- Put the app behind HTTPS (nginx, Caddy, Traefik or a cloud load balancer) and set `TRUST_PROXY=1`.
  The proxy must pass the original `Host` (or `X-Forwarded-Host`) header.
- Run **one** container. SQLite and the in-memory rate limiter are single-instance by design.
- Keep `.env` out of version control (it is in `.gitignore` and `.dockerignore`).

## Run tests (without Docker)

```bash
npm ci
npm test
```

## Security design

- **Passwords** hashed with scrypt (random salt per user); constant-time comparison; similar timing whether or not an email exists.
- **Sessions**: 256-bit random token in an `HttpOnly`, `SameSite=Strict`, `Secure` cookie. Only a SHA-256 hash of the token is stored, so a leaked database cannot be used to log in. Logout deletes the session server-side. Max 10 sessions per user; expired ones are purged hourly.
- **CSRF**: SameSite=Strict cookie + Origin header check + per-session CSRF token required on every state-changing request.
- **Authorization** enforced on the server for every endpoint: users can only see/cancel their own bookings (checked inside the SQL query); admin endpoints require the admin role, read fresh from the database on each request. Sign-up always creates a normal user; the `role` field in requests is ignored.
- **Admin bootstrap**: if someone registered `ADMIN_EMAIL` as a normal user before the admin was configured, startup will only promote that account while replacing its password with `ADMIN_PASSWORD` and logging out all its sessions, so whoever registered it cannot keep access.
- **Double booking** prevented by a unique database index on active bookings per slot, plus transactions.
- **Input validation** on every field; JSON bodies limited to 10 KB; all SQL uses bound parameters.
- **XSS**: the page never inserts HTML from data (only `textContent`), and a strict Content-Security-Policy allows scripts/styles from the same origin only.
- **Headers** via Helmet: CSP, HSTS, `X-Content-Type-Options`, frame blocking, no referrer, no `X-Powered-By`.
- **Abuse limits**: 30 login/sign-up attempts per IP and 10 per account per 15 minutes; 300 API requests per IP per minute; at most 4 password hashes computed at once.
- **Container**: runs as the non-root `node` user, read-only filesystem, all Linux capabilities dropped, health check on `/healthz`.

Known trade-offs: there is no email verification or password-reset email, and sign-up
reveals whether an email is already registered (rate limited). Add an email provider if
you need those.
