# Quiet Notes

A small, private notes application built with Node.js, Express, SQLite, and
server-rendered EJS pages. Each account can create, read, update, and delete
only its own notes. The app runs on port `3000` and is packaged for Docker.

## Features

- Email/password signup, login, and logout
- Per-user note CRUD with server-enforced ownership checks
- Server-rendered pages that work without JavaScript
- SQLite persistence with WAL mode and automatic schema setup
- Server-side sessions with hashed tokens and login-time session rotation
- CSRF protection for every state-changing request
- Scrypt password hashing with per-password salts
- Helmet security headers, strict CSP, and rate limiting
- Non-root, read-only Docker container with a persistent data volume
- Automated integration tests using Node's built-in test runner

## Quick start with Docker Compose

```bash
docker compose up --build -d
```

Open <http://localhost:3000>.

The Compose file binds the host port to `127.0.0.1` only and persists SQLite
data in the named volume `quiet-notes_notes-data`. It assumes one trusted
reverse-proxy hop (`TRUST_PROXY=1`) so that HTTPS proxy headers work out of the
box; direct local HTTP access also works because the cookie is only marked
`Secure` when the request is HTTPS. If you intentionally expose the container
directly with no proxy, set `TRUST_PROXY=false`.

Stop the app:

```bash
docker compose down
```

Stop the app **and delete all notes**:

```bash
docker compose down -v
```

## Run with plain Docker

```bash
docker build -t quiet-notes:1.0.0 .

docker run -d \
  --name quiet-notes \
  --restart unless-stopped \
  -p 127.0.0.1:3000:3000 \
  -v quiet-notes-data:/app/data \
  --read-only \
  --tmpfs /tmp:size=16m,mode=1777 \
  --cap-drop ALL \
  --security-opt no-new-privileges:true \
  --memory 512m \
  quiet-notes:1.0.0
```

Open <http://localhost:3000>. Check health and logs:

```bash
docker inspect --format '{{.State.Health.Status}}' quiet-notes
docker logs -f quiet-notes
```

The `--read-only` flag is intentional. The only writable location is the
`/app/data` volume (plus a small `/tmp` tmpfs).

## Local development without Docker

Requires Node.js 22 or 24. The Docker image uses Node.js 22.

```bash
npm ci
npm test
NODE_ENV=development PORT=3000 DATABASE_PATH=./data/notes.db npm start
```

Then open <http://localhost:3000>.

## Tests and audits

```bash
npm test
npm run security:audit
```

The test suite covers signup, login, session rotation, logout, CSRF rejection,
cross-origin POST rejection, proxy-friendly same-origin handling, XSS escaping,
CRUD, cross-account authorization, security headers, duplicate signup handling,
lazy anonymous sessions, note quotas, URL-encoded Unicode note bodies, and
health checks (`npm test` runs 17 integration tests).

## Configuration

All configuration is read from environment variables. The app does not load a
`.env` file automatically; use your platform or `docker run --env-file`.

| Variable | Default | Notes |
| --- | --- | --- |
| `NODE_ENV` | `development` | Set to `production` in Docker. Enables template caching and HSTS. |
| `PORT` | `3000` | Integer from 1–65535. |
| `HOST` | `0.0.0.0` | Interface to bind. |
| `DATABASE_PATH` | `./data/notes.db` | Use `/app/data/notes.db` in Docker. |
| `SESSION_TTL_HOURS` | `168` | 1–720 hours (7 days by default) for logged-in sessions. |
| `ANONYMOUS_SESSION_TTL_HOURS` | `24` | 1–168 hours. Anonymous sessions are created only for login/signup pages. |
| `MAX_NOTES_PER_USER` | `1000` | 1–100,000 notes. Prevents unbounded per-account growth. |
| `COOKIE_SECURE` | `auto` | `auto`, `true`, or `false`. Use `true` behind HTTPS. |
| `TRUST_PROXY` | `false` (app), `1` (Compose) | `false`, a hop count, or `loopback`/`linklocal`/`uniquelocal`. Only enable behind a trusted proxy. Permissive `true` is rejected. |
| `PUBLIC_ORIGIN` | unset | Optional canonical origin such as `https://notes.example.com`. Set it if the proxy rewrites `Host` or if older browsers do not send Fetch Metadata. |
| `RATE_LIMIT_WINDOW_MS` | `900000` | 1 second–24 hours. |
| `RATE_LIMIT_GENERAL_MAX` | `600` | Requests per window per IP. |
| `RATE_LIMIT_LOGIN_MAX` | `20` | Failed login attempts per window per IP. |
| `RATE_LIMIT_SIGNUP_MAX` | `10` | Signup attempts per window per IP. |

Copy `.env.example` as a starting point, but do not commit real environment
files.

## Troubleshooting form submissions

If a form responds with `403 Request blocked`:

- Use the same hostname for the whole session (`localhost` and `127.0.0.1` are
  different cookie hosts).
- If you are behind HTTPS or a port-forwarding preview proxy, set
  `PUBLIC_ORIGIN=https://your-public-url` and ensure the proxy forwards
  `X-Forwarded-Proto: https` and `X-Forwarded-Host` or preserves `Host`.
- If the page says your session expired, refresh it and submit again; anonymous
  sessions expire after 24 hours.
- Make sure cookies are enabled for the site.

The app trusts browser Fetch Metadata (`Sec-Fetch-Site: same-origin`) when
available, so recent browsers work through proxies that rewrite headers. The
optional `PUBLIC_ORIGIN` setting covers older clients and unusual proxy setups.

## Production deployment

### 1. Put the app behind HTTPS

The container serves plain HTTP on port 3000 and is meant to sit behind a TLS
terminating reverse proxy (Caddy, nginx, Traefik, or a cloud load balancer).
Keep the published port bound to `127.0.0.1` or a private network.

Compose already uses `TRUST_PROXY=1`. Keep it set to the correct number of
trusted proxy hops and force secure cookies:

```yaml
environment:
  TRUST_PROXY: "1"          # one trusted proxy hop
  COOKIE_SECURE: "true"     # force Secure, HttpOnly, SameSite=Lax cookies
```

The proxy must overwrite/forward the original `Host` header and
`X-Forwarded-Proto: https`. Same-origin form checks support modern browser
Fetch Metadata (`Sec-Fetch-Site: same-origin`), accept the same host over either
HTTP or HTTPS, and use `X-Forwarded-Host` when `TRUST_PROXY` is enabled. If your
proxy rewrites the `Host` header and those signals are not available, set
`PUBLIC_ORIGIN=https://your-public-host`. Do not use permissive
`TRUST_PROXY=true`; it is rejected because it lets clients choose their own
rate-limit identity.

### 2. Persist and back up the database

SQLite data lives at `/app/data/notes.db` inside the `notes-data` volume.
Back up from a stopped container so the on-disk database is clean. The examples
below use the plain-Docker container and volume names; with Compose, use
`docker compose stop app` and the volume `quiet-notes_notes-data`.

```bash
docker stop quiet-notes
docker run --rm \
  -v quiet-notes-data:/data \
  -v "$PWD":/backup \
  alpine sh -c 'cp /data/notes.db /backup/notes-backup.db && chown 1000:1000 /backup/notes-backup.db'
docker start quiet-notes
```

Restore into a stopped container, remove stale WAL/SHM files, then set
ownership back to UID/GID `1000`:

```bash
docker stop quiet-notes
docker run --rm \
  -v quiet-notes-data:/data \
  -v "$PWD":/restore \
  alpine sh -c 'rm -f /data/notes.db-wal /data/notes.db-shm && cp /restore/notes-backup.db /data/notes.db && chown 1000:1000 /data/notes.db'
docker start quiet-notes
```

The database contains notes in plaintext. Use full-disk/volume encryption if
at-rest confidentiality is required, and protect backups accordingly.

### 3. Keep it single-instance

This app uses SQLite and the in-memory rate-limit store. It is designed for a
single application container, not horizontal scaling across multiple replicas.
Scale the host, not the replica count, unless you first replace those stores.

### 4. Apply resource limits

Scrypt hashing deliberately uses memory: the app uses `N=2^17`, `r=8`, `p=1`
using about 128 MB per derivation. The Docker image sets
`UV_THREADPOOL_SIZE=2`, so at most two password hashes run concurrently. The
Compose service limits the container to 512 MB and 128 processes. Keep enough
headroom for concurrent logins and adjust limits for your workload.

Per-user growth is capped with `MAX_NOTES_PER_USER` (1000 by default, with each
note limited to 20,000 characters). The volume itself still needs host-level
disk monitoring and alerting, especially because signup is open.

### 5. Monitor and maintain

- Monitor container health at `/healthz`.
- Collect stdout/stderr logs from Docker.
- Run `npm audit` after dependency updates and rebuild the image regularly.
- Keep the base image patched.
- Configure your reverse proxy to add request/access logging if needed.

## Routes

| Method | Path | Access | Purpose |
| --- | --- | --- | --- |
| GET | `/` | Public | Redirect to notes or login |
| GET | `/healthz` | Public | Database-backed health check |
| GET | `/signup` | Public | Signup form |
| POST | `/signup` | Public + CSRF | Create account |
| GET | `/login` | Public | Login form |
| POST | `/login` | Public + CSRF | Authenticate |
| POST | `/logout` | Authenticated + CSRF | Delete current session |
| GET | `/notes` | Authenticated | Paginated note list |
| GET | `/notes/new` | Authenticated | New note form |
| POST | `/notes` | Authenticated + CSRF | Create note |
| GET | `/notes/:id` | Owner | View note |
| GET | `/notes/:id/edit` | Owner | Edit form |
| POST | `/notes/:id` | Owner + CSRF | Update note |
| GET | `/notes/:id/delete` | Owner | Delete confirmation |
| POST | `/notes/:id/delete` | Owner + CSRF | Delete note |

## Project structure

This is the complete source tree (runtime data, `node_modules`, and local caches
are excluded):

```text
.
├── .dockerignore
├── .env.example
├── .gitignore
├── Dockerfile
├── README.md
├── SECURITY.md
├── compose.yaml
├── package.json
├── package-lock.json
├── data/
│   └── .gitkeep
├── public/
│   ├── favicon.svg
│   ├── robots.txt
│   └── styles.css
├── src/
│   ├── app.js
│   ├── config.js
│   ├── db.js
│   ├── server.js
│   ├── middleware/
│   │   ├── auth.js
│   │   ├── csrf.js
│   │   ├── error-handler.js
│   │   ├── rate-limit.js
│   │   └── session.js
│   ├── routes/
│   │   ├── auth.js
│   │   └── notes.js
│   └── utils/
│       ├── error-page.js
│       ├── passwords.js
│       └── validation.js
├── tests/
│   └── app.test.js
└── views/
    ├── auth/
    │   ├── login.ejs
    │   └── signup.ejs
    ├── errors/
    │   └── error.ejs
    ├── notes/
    │   ├── delete.ejs
    │   ├── form.ejs
    │   ├── index.ejs
    │   └── show.ejs
    └── partials/
        ├── footer.ejs
        └── header.ejs
```

## Security

The threat model, implemented controls, verification performed, and residual
risks are documented in [SECURITY.md](SECURITY.md).

## Scope and limitations

This is a compact production-minded implementation, not a complete identity
platform. It intentionally does not include email verification, password reset,
multi-factor authentication, account deletion, note sharing, audit logs, or
end-to-end encryption. If you expose it publicly, add the operational controls
above and consider those features for your risk profile.
