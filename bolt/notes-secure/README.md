# Private Notes

A self-contained private notes web app: users sign up, log in, log out, and
manage their own notes. Built with Node.js, Express, and SQLite.

## Run with Docker

    docker build -t private-notes .
    docker run -d -p 3000:3000 -v notes-data:/home/node/app/data private-notes

Then open http://localhost:3000.

The SQLite database is stored in the `notes-data` volume, so notes survive
container restarts.

## Environment variables (all optional)

| Variable           | Default | Meaning                                                              |
| ------------------ | ------- | -------------------------------------------------------------------- |
| `PORT`             | `3000`  | Port the server listens on                                           |
| `DATA_DIR`         | `./data`| Where the SQLite file is stored (container default `/home/node/app/data`) |
| `SESSION_TTL_HOURS`| `12`    | How long a login session lasts                                       |
| `TRUST_PROXY`      | `false` | Set `true` when behind a reverse proxy so HTTPS is detected          |
| `COOKIE_SECURE`    | auto    | `true` forces `Secure` cookies, `false` disables it (for plain HTTP) |

The container starts as root only long enough to fix ownership of the data
directory, then immediately drops to the unprivileged `node` user (via
`su-exec` in `docker-entrypoint.sh`) to run the server.

When running behind HTTPS (e.g. a reverse proxy with TLS), set
`TRUST_PROXY=true` and keep `COOKIE_SECURE` unset so session cookies are only
sent over secure connections.

## Project structure

    .
    ├── Dockerfile
    ├── package.json
    ├── package-lock.json
    ├── .dockerignore
    ├── .gitignore
    ├── src/
    │   ├── server.js     # Express app, security headers, rate limiting
    │   ├── auth.js       # Signup/login/logout, session cookies
    │   ├── notes.js      # Notes CRUD API
    │   └── db.js         # SQLite setup
    └── public/
        ├── index.html    # Single-page UI
        ├── app.js
        └── style.css

## Security notes

- Passwords hashed with bcrypt; session tokens stored hashed, never in plaintext.
- HttpOnly, SameSite cookies; CSP, HSTS and other security headers set.
- Every notes query is scoped to the logged-in user (no ID-based access to other users' notes).
- Rate limiting on auth endpoints; request body size caps.
- Container runs as a non-root user.
