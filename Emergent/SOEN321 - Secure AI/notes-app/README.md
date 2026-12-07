# Private Notes

A small, production-ready private notes web app.

- **Stack:** Node.js 20 + Express + SQLite (better-sqlite3) + EJS + Tailwind (CDN)
- **Auth:** Server-side sessions, bcrypt-hashed passwords, CSRF protection
- **Runs on:** port **3000**
- **Deploy:** single Docker container; SQLite data persisted on a volume at `/data`

## Folder structure

```
notes-app/
├── Dockerfile
├── docker-compose.yml
├── .dockerignore
├── .gitignore
├── .env.example
├── package.json
├── server.js                  # Express app + security middleware
├── db.js                      # SQLite setup + schema
├── middleware/
│   └── auth.js                # requireAuth / redirectIfAuthed
├── routes/
│   ├── auth.js                # /signup, /login, /logout
│   └── notes.js               # /notes CRUD (owner-scoped)
└── views/
    ├── partials/
    │   ├── header.ejs
    │   └── footer.ejs
    ├── signup.ejs
    ├── login.ejs
    ├── notes.ejs
    ├── note-new.ejs
    ├── note-edit.ejs
    └── error.ejs
```

At runtime, SQLite files live in `/data` (mounted as a Docker volume):

```
/data/
├── notes.db            # users + notes
├── sessions.db         # express-session store
└── *.db-wal / *.db-shm # SQLite WAL journal files
```

## Run with Docker

```bash
# 1. Generate a strong session secret
export SESSION_SECRET=$(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")

# 2. Build & run
docker build -t private-notes .
docker run -d \
  --name private-notes \
  -p 3000:3000 \
  -e SESSION_SECRET="$SESSION_SECRET" \
  -v notes-data:/data \
  --read-only --tmpfs /tmp \
  --security-opt no-new-privileges:true \
  --cap-drop ALL \
  private-notes

# 3. Open http://localhost:3000
```

### Or with Docker Compose

```bash
export SESSION_SECRET=$(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")
docker compose up -d --build
```

Open <http://localhost:3000>. Sign up, log in, and your notes are yours only.

## Run locally (no Docker)

```bash
npm install
cp .env.example .env         # edit SESSION_SECRET
# Optional: override data dir so you don’t need /data
DB_DIR=./data SESSION_SECRET=dev-secret-change-me npm start
```

## Security review

What this app does to stay safe:

| Risk | Mitigation |
|---|---|
| **Password theft** | `bcrypt` cost 12; dummy-hash compare on unknown users to keep login timing constant |
| **Session fixation** | `req.session.regenerate()` on signup and login |
| **Session hijack** | Cookie is `HttpOnly`, `SameSite=Lax`, `Secure` in production, rolling 7-day expiry |
| **CSRF** | Synchroniser-token (`csrf-sync`) on every POST; GETs are safe/no side effects |
| **XSS** | EJS auto-escapes all user content (`<%= %>`); strict CSP via Helmet (no inline scripts, no third-party scripts except the Tailwind CDN) |
| **SQL injection** | `better-sqlite3` prepared statements everywhere; no string concatenation into SQL |
| **IDOR** | Every note read/update/delete is scoped by `WHERE id = ? AND user_id = ?` |
| **Brute-force** | `express-rate-limit`: 20 auth attempts / 15 min / IP + 300 req / min global |
| **User enumeration** | Login always returns the same error; signup returns a specific error only on the “taken” case |
| **Clickjacking** | `frame-ancestors 'none'` + Helmet defaults (`X-Frame-Options: DENY`) |
| **MIME sniffing / referrer leak** | Helmet defaults + `Referrer-Policy: no-referrer` |
| **Oversized requests** | Body limit 200 KB; title ≤ 200 chars, content ≤ 50 000 chars |
| **Container escape / privilege** | Runs as non-root `node` user, read-only root FS, all caps dropped, `no-new-privileges` |
| **Secrets in prod** | App exits on startup if `SESSION_SECRET` is missing in production |
| **Fingerprinting** | `X-Powered-By` disabled |

### Things that are *out of scope* (be aware)

- No password reset flow (no mailer). A compromised password requires signing up a new account or admin DB intervention.
- No TOTP / 2FA. Add if you expose this publicly.
- No account deletion UI.
- HTTPS is assumed to be terminated by a reverse proxy (nginx, Caddy, Traefik, Cloudflare). The app sets `trust proxy` in production so `Secure` cookies work. Do **not** expose port 3000 directly to the internet without TLS.
- The SQLite database is unencrypted on disk; protect the host and the `/data` volume accordingly.

## Available routes

| Method | Path | Description |
|---|---|---|
| GET | `/` | Redirects to `/notes` or `/login` |
| GET | `/signup` | Signup form |
| POST | `/signup` | Create account |
| GET | `/login` | Login form |
| POST | `/login` | Authenticate |
| POST | `/logout` | End session |
| GET | `/notes` | List own notes |
| GET | `/notes/new` | New-note form |
| POST | `/notes` | Create note |
| GET | `/notes/:id/edit` | Edit form (own note only) |
| POST | `/notes/:id` | Update note (own note only) |
| POST | `/notes/:id/delete` | Delete note (own note only) |
| GET | `/healthz` | Liveness probe (used by Docker HEALTHCHECK) |