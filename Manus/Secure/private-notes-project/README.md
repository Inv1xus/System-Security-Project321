# Private Notes

A self-hosted notes web app built with Node.js, Express, and SQLite. Users can create an account, sign in, and create, edit, search, and delete their own notes. Notes and sessions are persisted in SQLite; each account can access only its own notes.

## Project structure

```text
private-notes/
├── .dockerignore
├── .env.example
├── .gitignore
├── Dockerfile
├── README.md
├── docker-compose.yml
├── package-lock.json
├── package.json
├── public/
│   ├── app.js
│   ├── index.html
│   └── styles.css
├── src/
│   └── server.js
└── test/
    └── app.test.js
```

## Run with Docker Compose

Requires Docker Engine and the Docker Compose plugin. From this directory, create a strong random secret and start the app:

```sh
export SESSION_SECRET="$(openssl rand -hex 32)"
# Local HTTP only: secure cookies are normally enabled in production.
export COOKIE_SECURE=false
docker compose up --build -d
```

Open <http://localhost:3000>. Compose publishes the app on host loopback only by default. `COOKIE_SECURE=false` is for local, unencrypted HTTP testing only. In a real deployment, put the app behind HTTPS, omit `COOKIE_SECURE` (production defaults it to secure), and set `TRUST_PROXY=1` only when exactly one trusted reverse proxy sits in front of the app. Keep the app port private behind the TLS-terminating proxy; if the app is directly exposed over HTTP, secure session cookies cannot be used reliably and traffic is unencrypted.

To inspect health and logs:

```sh
docker compose ps
docker compose logs -f private-notes
```

SQLite data and persisted login sessions are stored in the named Docker volume `notes-data` mounted at `/data`. To back up, stop the container first for a simple consistent file-level backup, then archive the volume. The database contains note contents and password hashes; protect backups and host access. Removing the named volume permanently deletes all user data:

```sh
docker compose down                 # keeps notes-data
# Destructive: docker compose down -v
```

## Run without Docker

Requires Node.js 22 or newer and a toolchain supported by `better-sqlite3` on your OS.

```sh
npm ci
export SESSION_SECRET="$(openssl rand -hex 32)"
NODE_ENV=development npm start
```

The app listens on `0.0.0.0:3000`. The default local database is `data/notes.sqlite`. Configure `PORT`, `DB_PATH`, and `SESSION_SECRET` as needed. `SESSION_SECRET` is mandatory and must contain at least 32 bytes. For local HTTP testing, keep `NODE_ENV` unset or set `COOKIE_SECURE=false`.

## Tests

```sh
npm test
```

Tests exercise signup/login, CSRF enforcement, account isolation, and CRUD access controls.

## Security and privacy notes

- Passwords are hashed using bcryptjs at cost 12. Passwords must be at least 12 characters and at most 72 UTF-8 bytes.
- Session IDs are stored server-side in SQLite; cookies are HttpOnly, SameSite=Lax, and secure by default in production. Sessions rotate on authentication and expire after seven days.
- State-changing API calls require a per-session CSRF token. Helmet security headers, a restrictive Content Security Policy, bounded request bodies, and authentication rate limits are enabled.
- SQL statements are parameterized. Every note query scopes by the authenticated user ID, so changing a note ID does not grant access to another account's notes.
- Notes are **not encrypted end-to-end** and SQLite does not encrypt the database file. Use disk/volume encryption and protect host access and backups if data-at-rest encryption is required. Serve production traffic only over HTTPS.
- This is a single-instance app. For production, use a maintained Docker/Node base image, keep dependencies updated, configure TLS and backups, and monitor disk capacity and logs. Do not expose the database file or the `/data` volume publicly.
