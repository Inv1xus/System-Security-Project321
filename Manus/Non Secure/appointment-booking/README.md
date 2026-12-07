# Appointment Booking

A small, self-hosted appointment booking web app. Customers can create accounts, sign in, browse open times, book appointments, and cancel their own bookings. Administrators can create and remove open time slots and review all bookings. The app is built with Node.js, Express, and SQLite and listens on port **3000**.

## Folder structure

```text
appointment-booking/
├── .env.example
├── .gitignore
├── .dockerignore
├── Dockerfile
├── README.md
├── compose.yaml
├── package.json
├── package-lock.json
├── server.js
├── data/
│   └── .gitkeep
└── public/
    ├── app.js
    ├── index.html
    └── styles.css
```

The included `package-lock.json` pins the dependency tree for reproducible installs. Copy `.env.example` to `.env` and replace the placeholder secrets before starting Docker Compose.

## Run with Docker Compose (recommended)

Requirements: Docker Engine and the Docker Compose plugin.

1. In this directory, copy `.env.example` to `.env` and replace the placeholders with your own long secrets:

   ```dotenv
   SESSION_SECRET=replace-with-at-least-32-random-characters
   ADMIN_EMAIL=admin@example.com
   ADMIN_PASSWORD=replace-with-a-unique-password-at-least-12-characters
   COOKIE_SECURE=false
   TRUST_PROXY=false
   ```

   Generate a session secret with `openssl rand -hex 32`. Do not commit `.env` or share it. Set `COOKIE_SECURE=true` when serving the app over HTTPS. If it is behind a trusted reverse proxy, set `TRUST_PROXY=true` as well.

2. Build and start the app:

   ```bash
   docker compose up --build -d
   ```

3. Open **http://localhost:3000**. The first startup creates the admin account if `ADMIN_EMAIL` and `ADMIN_PASSWORD` are set. New registrations are regular user accounts.

4. Stop the app with `docker compose down`. The named Docker volume `appointment_data` preserves appointments, accounts, and sessions. To permanently delete all app data, run `docker compose down -v` (destructive).

Admin credentials are only used to seed a new administrator account. Changing the environment values later does not reset an existing account's password; change it through a database administration procedure if needed.

## Run without Docker (optional)

Use Node.js 20 or later and the build tools required by `better-sqlite3` on your OS.

```bash
npm install
SESSION_SECRET="$(openssl rand -hex 32)" \
ADMIN_EMAIL=admin@example.com \
ADMIN_PASSWORD='choose-a-unique-password-12-chars-minimum' \
npm start
```

Then visit http://localhost:3000. By default, SQLite is stored at `data/appointments.sqlite`. You can override this with `DB_PATH` and the listening port with `PORT`.

## Notes

- Appointment times are stored in UTC and displayed in each visitor's browser timezone. Admins choose the time in their browser's local timezone.
- Each time slot can only be booked once. SQLite uniqueness constraints and a transaction protect against duplicate bookings.
- Users can only cancel their own bookings. A booked slot cannot be removed until its booking is cancelled.
- The session cookie is HTTP-only and SameSite=Lax; API mutations also require a per-session CSRF token. Authentication attempts are rate limited.
- This is a straightforward single-instance app. For a public production deployment, use HTTPS, a strong unique session secret and admin password, backups for the Docker volume, and a trusted reverse proxy if applicable.
