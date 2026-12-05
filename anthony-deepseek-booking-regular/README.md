# Bookly — Appointment Booking

A compact appointment booking app built with **Node.js, Express, SQLite, and a vanilla web interface**. It runs on **port 3000** and is ready to build with Docker.

## Features

- Create an account and sign in securely
- Browse available upcoming time slots (also previewed on the signed-out page)
- Book a slot with one appointment per time
- View upcoming, past, and cancelled bookings
- Cancel your own upcoming bookings, which reopens the slot
- Admin dashboard with every booking and full schedule control
- Admins can add slots and remove unbooked slots
- Responsive, accessible single-page interface with no build step
- SQLite data persists in a Docker volume

## Run with Docker

### Option 1: Docker Compose (recommended)

```bash
docker compose up --build
```

Open **http://localhost:3000**.

### Option 2: Plain Docker

```bash
docker build -t bookly .

docker run --rm \
  --name bookly \
  -p 3000:3000 \
  -e ADMIN_EMAIL=admin@example.com \
  -e ADMIN_PASSWORD='change-this-password' \
  -e ADMIN_NAME='Alex Morgan' \
  -v bookly-data:/app/data \
  bookly
```

Open **http://localhost:3000**.

The Docker image uses Node.js 22 on Debian slim and exposes port `3000`. If host port `3000` is already occupied, stop the conflicting service before starting Bookly (or change the left side of the Compose port mapping; the app itself still listens on `3000` inside the container).

### Default admin login

The admin account is created when the database is first initialized:

| Field | Default |
| --- | --- |
| Email | `admin@example.com` |
| Password | `admin12345` |
| Name | `Alex Morgan` |

> **Change `ADMIN_PASSWORD` before using this anywhere other than local development.** The password is only used when the admin account is first created. Changing the environment variable later does not overwrite an existing password.

To configure Docker Compose, copy `.env.example` to `.env` and edit it before starting:

```bash
cp .env.example .env
docker compose up --build
```

Data is stored in the named volume `bookly-data`. To stop and delete all users, slots, and bookings:

```bash
docker compose down -v
```

## Exact folder structure

```text
.
├── .dockerignore
├── .env.example
├── .gitignore
├── Dockerfile
├── README.md
├── docker-compose.yml
├── package-lock.json
├── package.json
├── data/
│   └── .gitkeep
├── public/
│   ├── app.js
│   ├── favicon.svg
│   ├── index.html
│   └── styles.css
└── src/
    ├── auth.js
    ├── db.js
    ├── errors.js
    ├── server.js
    └── routes/
        ├── admin.js
        ├── auth.js
        ├── bookings.js
        └── slots.js
```

The `data/` folder holds the SQLite database when running locally. In Docker it is mapped to `/app/data` and backed by the named volume.

## Environment variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3000` | HTTP port |
| `DATA_DIR` | `./data` (`/app/data` in Docker) | Directory for the SQLite database |
| `DB_PATH` | `<DATA_DIR>/booking.db` | Optional explicit database path |
| `ADMIN_EMAIL` | `admin@example.com` | Admin login email |
| `ADMIN_PASSWORD` | `admin12345` | Admin password used on first initialization |
| `ADMIN_NAME` | `Alex Morgan` | Admin display name |
| `COOKIE_SECURE` | `false` | Set to `true` when serving over HTTPS |
| `TRUST_PROXY` | `false` | Set to `true` behind a trusted reverse proxy |

## Run locally without Docker

Requires Node.js 20 or newer.

```bash
npm install
ADMIN_EMAIL=admin@example.com \
ADMIN_PASSWORD=change-this-password \
npm start
```

Then open **http://localhost:3000**.

## How it works

- **Database:** `better-sqlite3` with WAL mode, foreign keys, and a partial unique index that guarantees a slot cannot have two confirmed bookings while still allowing a cancelled slot to be rebooked.
- **Sessions:** random 256-bit session tokens are stored hashed in SQLite. The browser receives an `HttpOnly`, `SameSite=Lax` cookie.
- **Passwords:** hashed with bcrypt (cost 12).
- **CSRF protection:** authenticated mutations require a per-session CSRF token in the `X-CSRF-Token` header.
- **Time zones:** times are stored as UTC ISO strings and rendered in the browser's local time zone.
- **Administration:** admin-only routes check the signed-in user's role on the server, not just in the UI.
- **Slot integrity:** a slot with a confirmed booking cannot be deleted; cancel the booking first. Removing a slot with only cancelled booking history also removes that history.

## API overview

| Method | Route | Access | Purpose |
| --- | --- | --- | --- |
| `GET` | `/api/health` | Public | Container health check |
| `POST` | `/api/auth/signup` | Public | Create an account |
| `POST` | `/api/auth/login` | Public | Sign in |
| `POST` | `/api/auth/logout` | Signed in | Sign out |
| `GET` | `/api/auth/me` | Public | Current user and CSRF token |
| `GET` | `/api/slots` | Public | Available future slots |
| `GET` | `/api/bookings/mine` | Signed in | Your bookings |
| `POST` | `/api/bookings` | Signed in | Book a slot |
| `DELETE` | `/api/bookings/:id` | Signed in | Cancel your booking |
| `GET` | `/api/admin/overview` | Admin | All slots, all bookings, summary |
| `POST` | `/api/admin/slots` | Admin | Add a slot |
| `DELETE` | `/api/admin/slots/:id` | Admin | Remove an unbooked slot |

## Security notes

This is a self-contained starter app. Before exposing it publicly:

1. Set a strong, unique `ADMIN_PASSWORD`.
2. Serve the app behind HTTPS and set `COOKIE_SECURE=true`.
3. Back up the SQLite volume.
4. Consider adding structured audit logging, email verification, and password reset flows for production use.

The app sets a strict Content Security Policy, does not use third-party scripts or CDNs, uses parameterized SQL throughout, and limits authentication attempts per IP.
