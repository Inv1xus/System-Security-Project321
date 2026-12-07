# Stillroom — private notes

A self-contained, self-hosted notes web app. Users can create an account, log in, log out, and create, view, edit, or delete only their own notes. The desktop-first interface also adapts to smaller screens.

The stack is Node.js, Express, and SQLite through `better-sqlite3`, with plain HTML, CSS, and JavaScript. No frontend build step, cloud database, external authentication provider, analytics, or CDN is required. The server always listens on **0.0.0.0:3000**.

## Exact folder structure

```text
private-notes/
├── .dockerignore
├── .env.example
├── .gitignore
├── ASSETS.md
├── Dockerfile
├── README.md
├── compose.yaml
├── package-lock.json
├── package.json
├── data/
│   └── .gitkeep
├── public/
│   ├── app.js
│   ├── index.html
│   ├── styles.css
│   └── assets/
│       ├── OFL.txt
│       ├── dm-sans.ttf
│       ├── favicon.svg
│       └── icons.svg
├── src/
│   ├── app.js
│   ├── database.js
│   ├── passwords.js
│   ├── server.js
│   └── validation.js
└── tests/
    ├── backend.test.js
    └── browser_test.py
```

All application source files, the dependency lockfile, and locally bundled assets are included. `node_modules/`, `.env`, Python caches, and any user database are intentionally not distributed. SQLite creates `notes.sqlite` and its temporary WAL sidecar files automatically at runtime.

## Run with Docker Compose

Install Docker Engine or Docker Desktop with the Compose plugin. Extract the project, open a terminal in the folder containing `Dockerfile`, and run:

```bash
cd private-notes
docker compose up --build -d
```

Open **http://localhost:3000**. Choose **Create account**, enter a name, email, and a password of 10–128 characters, then start writing. There are no default credentials or preloaded accounts.

Useful commands:

```bash
# View startup logs and health status
docker compose logs -f notes
docker compose ps

# Stop containers while KEEPING accounts, notes, and sessions
docker compose down

# Start again; the same named volume is reused
docker compose up -d

# Check the health endpoint
curl http://localhost:3000/health
```

The `notes_data` named volume is mounted at `/app/data`. It preserves the SQLite database across container restarts and rebuilds. **Do not run `docker compose down -v` unless you intentionally want to permanently remove all app data.** Keep the same Compose project name/folder when restarting, or specify a consistent project name with `docker compose -p stillroom ...` on every command.

Compose publishes port 3000 on all host interfaces. For a local-only installation, change its port mapping to `127.0.0.1:3000:3000`. Do not expose plain HTTP to the public internet; see HTTPS configuration below.

## Run with Docker without Compose

```bash
cd private-notes
docker build -t private-notes:1.0 .
docker volume create private-notes-data
docker run -d --name private-notes \
  --restart unless-stopped \
  --init \
  -p 3000:3000 \
  --mount source=private-notes-data,target=/app/data \
  private-notes:1.0
```

The image uses Node.js 24 on Debian Bookworm. Native SQLite dependencies are installed in a separate build stage for the target architecture. The runtime runs as the non-root `node` user, includes a health check, and shuts down gracefully. Compose additionally uses a read-only container filesystem, drops Linux capabilities, and prevents privilege escalation; the database volume remains writable.

## Optional configuration

For Compose, copy `.env.example` to `.env`; Compose interpolates its values. For `npm start`, the server loads the project’s `.env` using Node’s native environment loader. Explicit environment variables take precedence.

```bash
cp .env.example .env
```

`DATABASE_PATH` controls the file path for local Node execution. Compose fixes it to `/app/data/notes.sqlite` inside the persistent volume.

`COOKIE_SECURE=false` supports local HTTP. For public deployment, terminate TLS at a trusted reverse proxy, set `COOKIE_SECURE=true`, and configure `APP_ORIGIN` to the exact HTTPS browser-facing origin, such as `https://notes.example.com`. Set `TRUST_PROXY` only to the known proxy IP/subnet or the correct hop count, for example `1` when exactly one trusted proxy separates clients from the app. Restrict direct access to the app port in that setup. Do not set broad proxy trust on an unprotected public port.

The app does not serve TLS itself. Incorrect origin/proxy settings can reject API requests, and secure cookies will not work over plain HTTP.

## Using the app

Choose **New note**, enter a title and text, and select **Save note**. A blank title becomes “Untitled note.” Notes are saved explicitly, not automatically. Click a note to view or edit it. Deletion requires confirmation. Closing an edited note also asks before discarding unsaved changes.

Search matches titles and contents. Sort by last edited, newest created, or title. Grid and list layouts are available. Only the layout preference is stored in browser local storage; note contents are not.

Keyboard shortcuts: `Ctrl/Cmd + S` saves the open editor, `Ctrl/Cmd + N` opens a new note when the browser allows the shortcut, and `/` focuses search outside form fields. Browsers may reserve some shortcuts.

Account names must contain 2–60 characters, email addresses at most 254 characters, note titles 1–120 characters, and note contents at most 50,000 characters. Limits are enforced on the server as well as in the interface.

## API

All endpoints are same-origin. JSON errors have the shape `{"error":"Human-readable message"}`. Notes have `id`, `title`, `content`, `createdAt`, and `updatedAt`; timestamps are ISO 8601 strings.

- `GET /health` returns `{"status":"ok"}` without account or database details.
- `GET /api/auth/session` returns `{user, csrfToken}`; `user` is `null` when logged out. It creates an anonymous security session if needed.
- `POST /api/auth/signup` accepts `{name,email,password}` and returns `{user,csrfToken}` with HTTP 201.
- `POST /api/auth/login` accepts `{email,password}` and returns `{user,csrfToken}`.
- `POST /api/auth/logout` invalidates the authenticated session and returns a fresh anonymous `{user:null,csrfToken}`.
- `GET /api/notes` returns `{notes:[...]}` for the current user, newest edited first.
- `GET /api/notes/:id` returns `{note}` for an owned note.
- `POST /api/notes` accepts `{title,content}` and returns `{note}` with HTTP 201.
- `PUT /api/notes/:id` accepts `{title,content}` and returns `{note}`.
- `DELETE /api/notes/:id` deletes an owned note and returns HTTP 204.

For every POST, PUT, or DELETE, send the latest `csrfToken` as `X-CSRF-Token` together with the session cookie. Signup, login, and logout rotate both values. API clients should use a cookie jar and read the new token after each authentication action. Unauthorized note access returns 401; notes owned by another user return 404 for reads, updates, and deletion. Validation failures return 400, CSRF failures 403, excessive payloads 413, and rate limiting 429.

## Privacy and security

Passwords use salted scrypt hashing with timing-safe comparison. Random session cookies are HttpOnly and SameSite=Strict; only their SHA-256 hashes are stored in SQLite. Authenticated sessions expire after seven days, anonymous sessions after two hours, and sessions persist across server restarts. Logout revokes the current authenticated session.

All note queries scope access to the authenticated owner and use bound SQL parameters. State-changing routes require a session-bound CSRF token. Cross-origin API requests are rejected, security headers are applied with Helmet, and the browser renders note text with `textContent`, never as user-supplied HTML. Authentication is limited to 15 attempts per IP per 15 minutes, and API access to 300 requests per IP per 15 minutes. Rate-limit counters are in memory and reset when the server restarts.

“Private” means other app users cannot access your notes. **Notes are not end-to-end encrypted or encrypted at rest by this app.** A server administrator or someone with the database/backups can read them. Protect the host, use disk encryption where appropriate, secure backups, and enable HTTPS for remote use. Email addresses are account identifiers; no email verification, password recovery, public sharing, or account deletion flow is implemented.

This is intended for a single app instance with a local SQLite volume. Do not share the SQLite volume across multiple replicas or a network filesystem. For larger deployments, add operational monitoring, appropriate durable rate limiting, and a database designed for that deployment model.

## Back up and restore

For a simple consistent backup, stop the application first and copy the entire `/app/data` directory, including any SQLite WAL files. The following uses a stopped Compose container and preserves file ownership metadata in a tar archive:

```bash
docker compose stop notes
docker compose run --rm --no-deps -T notes \
  tar -C /app/data -cf - . > stillroom-backup.tar
docker compose start notes
```

To restore a trusted backup into this project’s named volume, stop the app first. The restore replaces the current app database contents. Save an independent backup of the current volume before proceeding.

```bash
docker compose stop notes
cat stillroom-backup.tar | docker compose run --rm --no-deps -T notes \
  sh -c 'rm -f /app/data/notes.sqlite /app/data/notes.sqlite-wal /app/data/notes.sqlite-shm && tar --no-same-owner -C /app/data -xf -'
docker compose start notes
```

Backups include account hashes and sessions as well as notes. Store them securely and do not commit them to version control. The `docker compose run` service inherits the writable database volume even though its root filesystem is read-only.

## Local development and tests

Use Node.js **22.16 or newer**; Node.js 24 is used by the Docker image. On Linux, building `better-sqlite3` from source may require Python 3, `make`, and `g++` if a matching prebuilt binary is unavailable.

```bash
npm ci
npm test
npm start
```

The Node test suite uses temporary databases and checks signup/login/logout, persistence, owner isolation, CSRF, validation, SQL injection boundaries, sessions, rate limiting, and headers.

The optional browser smoke test uses a running server on port 3000 and creates a test account. Run it against a separate database, not real personal data:

```bash
# Terminal 1
DATABASE_PATH=./data/ui-test.sqlite npm start

# Terminal 2
python3 -m pip install playwright
python3 -m playwright install chromium
python3 tests/browser_test.py --chromium bundled
```

If a system Chromium is installed at `/usr/bin/chromium`, omit `--chromium bundled`. Optional screenshots can be written with `--screenshot-dir ./screenshots`. The test deletes its notes when successful; its generated test account remains in the test database.

The app was developed in a Linux ARM64 environment with Node.js 22.23.4. Docker is not installed in that environment, so Docker build/run commands could not be executed there; the application and its backend/UI tests are validated through local Node and Chromium execution.

Validation results: **16/16 backend tests passed**, **7/7 browser workflow checks passed**, no uncaught browser errors, and `npm audit` reported **zero vulnerabilities**. A clean production-only `npm ci --omit=dev` installation loaded the native SQLite binding successfully on the development architecture. Docker image execution is not included in these results.

Font attribution and the bundled redistribution license are in `ASSETS.md` and `public/assets/OFL.txt`.
