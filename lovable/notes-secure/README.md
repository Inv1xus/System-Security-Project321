# Private Notes

A small private notes web app. People can sign up, log in and log out, and each
logged-in person can create, view, edit and delete **only their own** notes.

- Node.js 22 + Express 5
- SQLite (better-sqlite3), stored in `/app/data/notes.db` inside the container
- Plain HTML/CSS/JS page, no build step
- Runs on port **3000**

## Folder structure

```
private-notes/
├── .dockerignore
├── .gitignore
├── Dockerfile
├── docker-compose.yml
├── README.md
├── package.json
├── package-lock.json
├── public/
│   ├── app.js
│   ├── favicon.svg
│   ├── index.html
│   └── styles.css
├── src/
│   ├── app.js
│   ├── auth.js
│   ├── config.js
│   ├── db.js
│   ├── passwords.js
│   ├── server.js
│   ├── validation.js
│   └── routes/
│       ├── auth.js
│       └── notes.js
└── test/
    └── app.test.js
```

## Run with Docker

```sh
docker build -t private-notes .
docker run -d --name private-notes \
  -p 3000:3000 \
  -v private-notes-data:/app/data \
  --read-only --tmpfs /tmp \
  --cap-drop ALL --security-opt no-new-privileges:true \
  --restart unless-stopped \
  private-notes
```

Or with Compose:

```sh
docker compose up -d --build
```

Then open <http://localhost:3000>.

Notes are kept in the `private-notes-data` volume, so they survive container
restarts and upgrades. If you use a bind mount instead of a named volume, make
the host folder writable by UID 1000 (`sudo chown 1000:1000 ./data`).

## Production checklist

1. **Serve it over HTTPS.** Put a reverse proxy (Caddy, nginx, Traefik, a cloud
   load balancer) in front of port 3000. Session cookies are `Secure` in
   production, so browsers only send them over HTTPS (or `http://localhost`).
2. **Set `TRUST_PROXY`** when behind a proxy (usually `TRUST_PROXY=1`) so login
   rate limiting sees real visitor IPs instead of the proxy's IP.
3. **Back up the volume.** Example:
   `docker run --rm -v private-notes-data:/data -v "$PWD":/backup alpine tar czf /backup/notes-backup.tgz -C /data .`
4. **Do not publish port 3000 to the internet directly** if a proxy is used;
   bind it to localhost instead: `-p 127.0.0.1:3000:3000`.

## Settings (environment variables)

| Variable        | Default (in Docker)      | Purpose |
|-----------------|--------------------------|---------|
| `PORT`          | `3000`                   | Port the app listens on. |
| `HOST`          | `0.0.0.0`                | Address the app listens on. |
| `DB_PATH`       | `/app/data/notes.db`     | SQLite database file. |
| `NODE_ENV`      | `production`             | Turns on production defaults. |
| `COOKIE_SECURE` | `true` in production     | Set `false` **only** if you must serve over plain HTTP on a hostname other than localhost. |
| `TRUST_PROXY`   | off                      | Express "trust proxy" value, e.g. `1` or `loopback, 10.0.0.0/8`. |

## Run without Docker (development)

```sh
npm install
npm start      # http://localhost:3000
npm test       # automated checks
```

## Security review

What protects the app, and what was checked:

| Area | Protection |
|------|------------|
| Passwords | Hashed with scrypt (N=2^15, r=8, p=3, 16-byte random salt), compared in constant time. Plain passwords are never stored or logged. 8-128 characters. |
| Login enumeration | Unknown usernames are checked against a dummy hash, so a wrong username and a wrong password take the same time and return the same message. |
| Brute force | Max 10 failed logins per IP per 15 minutes, max 10 sign-ups per IP per hour. |
| Sessions | 256-bit random token in an `HttpOnly`, `Secure`, `SameSite=Strict`, `__Host-` cookie. Only a SHA-256 hash of the token is stored, so a leaked database does not expose live sessions. New session on every login (no fixation). Logout deletes the session server-side. Sessions expire after 7 days and are purged hourly. |
| Access control | Every notes query includes `WHERE user_id = ?` for the logged-in user. Other people's notes return 404, the same as missing notes. |
| CSRF | SameSite=Strict cookie, plus a per-session CSRF token required on every change, plus refusal of cross-site requests (`Sec-Fetch-Site`), plus JSON-only request bodies (HTML forms cannot send them). |
| SQL injection | Only prepared statements with bound parameters. |
| XSS | The page writes user content with `textContent` only (never `innerHTML`). Strict Content-Security-Policy: scripts and styles from the same origin only, no inline script, no framing. |
| Headers | Helmet: CSP, HSTS (when cookies are Secure), `X-Content-Type-Options`, `Referrer-Policy: no-referrer`, frame blocking, no `X-Powered-By`. API responses are `Cache-Control: no-store`. |
| Abuse limits | 64 KB request bodies, titles up to 200 characters, notes up to 20,000 characters, 1,000 notes per user, request timeouts. |
| Errors | Generic error messages to the browser; details only in server logs. |
| Container | Runs as the unprivileged `node` user, app files are read-only, only `/app/data` is writable, no build tools in the final image, health check at `/healthz`, graceful shutdown on `SIGTERM`. Compose file adds a read-only filesystem, drops all Linux capabilities and blocks privilege escalation. |
| Dependencies | `npm audit` reported 0 known vulnerabilities at the time of writing. Re-run it regularly. |

Known limits (by design for a small app): no password reset or email (there is
no email address), no account deletion, rate limits are kept in memory per
container (run one container, or add a shared store if you scale out), and notes
are not encrypted at rest beyond what your disk/volume provides.
