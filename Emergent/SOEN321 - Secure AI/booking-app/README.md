# Appointment Booking

A production-ready appointment booking web app built with **Node.js (Express)** and **SQLite**, served with a small vanilla-JS frontend. Runs on port **3000** and ships with a hardened **Dockerfile** and `docker-compose.yml`.

## Features

- **Users**: sign up, log in, view available time slots, book a slot, view and cancel their own bookings.
- **Admin**: view all bookings, create and delete time slots, cancel any booking.
- SQLite persistence with foreign keys and WAL journaling.
- Auth via JWT in a secure, httpOnly, SameSite=Strict cookie.
- Security hardening: `helmet` CSP, rate limiting, parameterized SQL queries, `bcrypt` password hashing (cost 12), input validation with `zod`, non-root container user, read-only root FS, dropped Linux capabilities, container healthcheck.

---

## Folder structure

```
appointment-booking/
├── Dockerfile
├── docker-compose.yml
├── .dockerignore
├── .gitignore
├── .env.example
├── package.json
├── yarn.lock
├── README.md
└── src/
    ├── server.js              # Express app + security middleware + routes
    ├── db.js                  # SQLite connection, schema, admin seeding
    ├── middleware/
    │   └── auth.js            # JWT cookie helpers + requireAuth / requireAdmin
    ├── routes/
    │   ├── auth.js            # /api/auth  (signup, login, logout, me)
    │   ├── slots.js           # /api/slots (list, admin create, admin delete)
    │   └── bookings.js        # /api/bookings (book, mine, cancel, admin list)
    └── public/
        ├── index.html
        ├── styles.css
        └── app.js
```

At runtime a persistent volume holds the SQLite file at `/data/booking.db`.

---

## Quick start (Docker)

1. Copy the environment file and set strong values:

   ```sh
   cp .env.example .env
   # Then edit .env and set:
   #   JWT_SECRET      -> e.g. `openssl rand -hex 64`
   #   ADMIN_EMAIL     -> your admin login
   #   ADMIN_PASSWORD  -> a strong admin password (used ONLY on first run)
   #   COOKIE_SECURE=true  (when serving over HTTPS)
   ```

2. Build and start:

   ```sh
   docker compose up --build -d
   ```

3. Open <http://localhost:3000>.

   Log in with your `ADMIN_EMAIL` / `ADMIN_PASSWORD` to manage slots and view all bookings, or sign up as a regular user.

### Plain Docker (no compose)

```sh
docker build -t appointment-booking .
docker run -d --name booking -p 3000:3000 \
  --env-file .env \
  -v booking_data:/data \
  appointment-booking
```

---

## Local development (without Docker)

```sh
cp .env.example .env
yarn install
yarn dev
```

The app will be available on <http://localhost:3000> and the DB file at `./data/booking.db` (or wherever `DB_PATH` points).

---

## API

All endpoints are under `/api`. Auth is a cookie set by `login`/`signup`.

| Method | Path                     | Auth    | Description                            |
|-------:|--------------------------|---------|----------------------------------------|
| POST   | `/api/auth/signup`       | public  | Create user and log in                 |
| POST   | `/api/auth/login`        | public  | Log in                                 |
| POST   | `/api/auth/logout`       | public  | Clear auth cookie                      |
| GET    | `/api/auth/me`           | public  | Current user or `{user: null}`         |
| GET    | `/api/slots`             | public  | List all slots (`?available=1` filter) |
| POST   | `/api/slots`             | admin   | Create a slot                          |
| DELETE | `/api/slots/:id`         | admin   | Delete a slot                          |
| POST   | `/api/bookings`          | user    | Book a slot                            |
| GET    | `/api/bookings/mine`     | user    | List current user's bookings           |
| DELETE | `/api/bookings/:id`      | user/admin | Cancel own (or any, as admin)       |
| GET    | `/api/bookings`          | admin   | List all bookings with user emails     |

---

## Security review

The following issues were considered and mitigated:

- **SQL injection** – all queries use prepared statements (`better-sqlite3`).
- **Password storage** – `bcrypt` with cost 12 (never stored or logged in plaintext).
- **Account enumeration & brute force** – login/signup are rate-limited; login uses a constant-time dummy comparison when the email is not found.
- **Session security** – JWT in an `httpOnly`, `SameSite=Strict`, `Secure` (when `COOKIE_SECURE=true`) cookie; `trust proxy` is enabled for correct secure-cookie detection behind HTTPS proxies.
- **CSRF** – `SameSite=Strict` cookie plus same-origin fetch (no cross-site form submissions can carry the cookie).
- **XSS** – strict Content Security Policy via `helmet`; no inline scripts; all dynamic strings rendered via `textContent` / safe DOM construction; user-generated email strings in the admin table are inserted as text.
- **Clickjacking** – `frame-ancestors 'none'` and `X-Frame-Options: DENY` (helmet default).
- **MIME sniffing / referrer leaks** – helmet defaults + `Referrer-Policy: no-referrer`.
- **Open redirect / SSRF** – no user-controlled URLs are followed server-side.
- **Mass assignment** – inputs are explicitly parsed via `zod`; roles cannot be set from client input.
- **Authorization** – admin-only endpoints gated by `requireAdmin`; users can cancel only their own bookings (admins may cancel any).
- **Request size** – JSON body limited to 32 KB.
- **Secrets** – `JWT_SECRET` required at boot (min 16 chars) or the process exits. `ADMIN_PASSWORD` is only consumed on first run to seed the admin row.
- **Container hardening** – non-root `nodejs` user, read-only root filesystem, dropped Linux capabilities, `no-new-privileges`, `tini` as PID 1 for clean signal handling, explicit `HEALTHCHECK`.
- **Error handling** – generic 500 responses in production (no stack traces leaked to clients).
- **Data integrity** – `UNIQUE(slot_id)` on `bookings` prevents double-booking at the DB level; `CHECK(ends_at > starts_at)` on `slots`; foreign keys with `ON DELETE CASCADE`.

### Before going to production — checklist

- [ ] Set a strong, random `JWT_SECRET` (32+ bytes).
- [ ] Change `ADMIN_EMAIL` / `ADMIN_PASSWORD` to real values (rotate password after first login).
- [ ] Serve the app behind HTTPS and set `COOKIE_SECURE=true`.
- [ ] Back up the `/data` volume.
- [ ] Put the app behind a reverse proxy (e.g. nginx/Traefik) that terminates TLS and sets the `X-Forwarded-*` headers.