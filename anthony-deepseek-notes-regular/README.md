# Lumen — Private Notes

A small private notes app built with **Node.js, Express, SQLite, and vanilla HTML/CSS/JavaScript**. Users create an account, sign in, and can create, read, edit, and delete only their own notes. The server listens on **port 3000**.

## Features

- Email/password sign-up and sign-in
- Secure, database-backed browser sessions and sign-out
- Private note library with create, read, edit, and delete
- Note titles, multi-line note bodies, search, and word count
- Responsive single-page interface with light and dark color schemes
- No frontend build step and no external CDN dependencies
- SQLite persistence through a Docker volume

## Run with Docker (recommended)

```bash
docker build -t lumen-notes .
docker run --rm --name lumen-notes -p 3000:3000 -v lumen-notes-data:/app/data lumen-notes
```

Open <http://localhost:3000>. Create an account on the sign-up tab; there are no seeded accounts.

Or use Docker Compose:

```bash
docker compose up --build
```

Stop Compose with `Ctrl+C`, or run `docker compose down`. The named volume `lumen-notes-data` keeps the SQLite database between runs. To delete all accounts and notes as well:

```bash
docker compose down -v
```

The same volume name, `lumen-notes-data`, is used by both the `docker run` command and Docker Compose. Remove it with `docker volume rm lumen-notes-data` after removing the container if you want a clean database.

## Run locally

Node.js 20 or newer is required.

```bash
npm ci
npm start
```

Then open <http://localhost:3000>. The local database is created at `./data/notes.db` on first start.

For development with automatic server restarts:

```bash
npm run dev
```

## Project structure

```text
.
├── .dockerignore
├── .gitignore
├── Dockerfile
├── README.md
├── docker-compose.yml
├── package-lock.json
├── package.json
├── public
│   ├── app.js
│   ├── favicon.svg
│   ├── index.html
│   └── styles.css
├── server.js
└── src
    ├── app.js
    ├── db.js
    ├── routes
    │   ├── auth.js
    │   └── notes.js
    └── session.js
```

`node_modules/` (installed dependencies) and `data/` (local SQLite files) are generated and are not part of the source tree.

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3000` | HTTP port inside the container/process |
| `DATA_DIR` | `./data` | Directory for the SQLite database |
| `DB_PATH` | `$DATA_DIR/notes.db` | Optional explicit database file path |
| `COOKIE_SECURE` | `false` | Set to `true` when the app is served over HTTPS |
| `TRUST_PROXY` | `false` | Set to `true` when exactly one trusted reverse proxy is in front of the app |

The container always listens on port 3000 internally and publishes it as `3000` in both examples above.

If you use a bind mount instead of a named volume, make sure the mounted directory is writable by the container's `node` user (UID 1000):

```bash
mkdir -p ./data
docker run --rm --name lumen-notes -p 3000:3000 \
  -v "$PWD/data:/app/data" lumen-notes
```

On Linux, use `chown -R 1000:1000 ./data` if needed.

## API overview

All authenticated endpoints use an HttpOnly session cookie. State-changing requests also require the `X-CSRF-Token` header returned by `/api/auth/me`, sign-up, or sign-in. Requests with bodies must use `Content-Type: application/json`.

| Method | Path | Authentication | Description |
| --- | --- | --- | --- |
| `GET` | `/api/health` | No | Health check |
| `POST` | `/api/auth/signup` | No | Create an account and session |
| `POST` | `/api/auth/login` | No | Sign in and create a session |
| `GET` | `/api/auth/me` | Optional | Current user and CSRF token, or `{"user":null}` |
| `POST` | `/api/auth/logout` | Session + CSRF | Destroy the current session |
| `GET` | `/api/notes` | Session | List the current user's notes |
| `POST` | `/api/notes` | Session + CSRF | Create a note |
| `GET` | `/api/notes/:id` | Session | Read one of the current user's notes |
| `PUT` | `/api/notes/:id` | Session + CSRF | Update one of the current user's notes |
| `DELETE` | `/api/notes/:id` | Session + CSRF | Delete one of the current user's notes |

Note limits: title ≤ 200 characters (single line), body ≤ 100,000 characters. Requests are limited to 1 MB of JSON.

## Security notes

- Passwords are hashed with bcrypt (cost 12); plaintext passwords are never stored.
- Sessions use random 256-bit opaque tokens. Only SHA-256 token hashes are stored in SQLite.
- Session cookies are `HttpOnly`, `SameSite=Strict`, and `Secure` when `COOKIE_SECURE=true`.
- CSRF tokens are required for all authenticated state-changing requests.
- Note queries always include the authenticated user's ID, so another user's note behaves as not found.
- SQL is parameterized, and note content is rendered with `textContent`, not HTML.
- Authentication endpoints are rate-limited, and login uses a constant dummy-hash comparison for unknown emails.
- Helmet sets a strict Content Security Policy and other security headers; API responses are `Cache-Control: no-store`.
- The Docker image runs the application as the non-root `node` user.

For an internet-facing deployment, put the app behind HTTPS, set `COOKIE_SECURE=true` and `TRUST_PROXY=true` for a single trusted proxy, and back up the SQLite volume. Note bodies are stored unencrypted in SQLite, so protect and encrypt the host/volume at the infrastructure level. SQLite and the in-memory rate limiter are intended for a single app instance; a multi-instance deployment would require a shared database and rate-limit store. Password reset and email verification are intentionally outside the scope of this app.
