# Appointment Booking Web App

A Node.js + Express + SQLite appointment booking application.

## Features

- Sign up and log in with email/password
- Browse available time slots
- Book a slot (with capacity support)
- View and cancel your own bookings
- Admin role: create/remove time slots and view/cancel all bookings

## Run with Docker

```bash
docker build -t appointment-booking .
docker run -p 3000:3000 -e ADMIN_EMAIL=admin@example.com -e ADMIN_PASSWORD=change-me-123 appointment-booking
```

Then open `http://localhost:3000`.

## Environment variables

| Variable | Default | Description |
|---|---|---|
| `PORT` | `3000` | Port the server listens on |
| `DB_PATH` | `/app/data/app.db` | SQLite database file path |
| `SESSION_SECRET` | random | Secret used to sign session cookies. Set a stable value in production. |
| `ADMIN_EMAIL` | – | Optional. Email for the auto-created admin user. |
| `ADMIN_PASSWORD` | – | Optional. Password for the auto-created admin user. |
| `COOKIE_SECURE` | `false` | Set to `true` to mark cookies `Secure` (requires HTTPS). |

### Creating an admin user

Set `ADMIN_EMAIL` and `ADMIN_PASSWORD` on first run. An admin account is created automatically if one doesn't exist. Without these, the first user is a regular `user` (there's no way to promote a regular account to admin via the UI).

## Project structure

```
.
├── Dockerfile
├── package.json
├── index.js              # entrypoint
├── src/
│   ├── server.js         # express app, middleware, security
│   ├── db.js             # sqlite connection + password hashing
│   ├── auth.js           # auth routes + middleware
│   ├── slots.js          # slot routes (list/create/delete)
│   └── bookings.js       # booking routes (mine/create/cancel/all)
└── public/
    ├── index.html
    ├── styles.css
    └── app.js            # frontend SPA
```

## Security notes

- Passwords are hashed with scrypt + per-user salt.
- Session cookies are `httpOnly`, `sameSite=lax`.
- CSRF protection via double-submit token cookie + header.
- Rate limiting on auth and global endpoints.
- Helmet-based security headers with a strict Content Security Policy.
- Parameterized queries throughout (no SQL injection).
- Admin-only endpoints are protected by a session role check.
- Booking and slot inputs are validated server-side.
