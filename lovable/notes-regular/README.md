# Private Notes

A small private notes web app. People sign up with a username and password, log in,
and can create, view, edit and delete their own notes. Nobody can see anyone else's notes.

- Node.js + Express
- SQLite (via `better-sqlite3`), stored in `/app/data/notes.db` inside the container
- Passwords hashed with bcrypt; sessions kept in SQLite with an HTTP-only cookie
- Plain HTML/CSS/JS web page, served by the same Express app
- Runs on port **3000**

## Run with Docker

```bash
docker build -t private-notes .
docker run -d --name private-notes -p 3000:3000 -v private-notes-data:/app/data private-notes
```

Open http://localhost:3000.

The `-v private-notes-data:/app/data` part keeps your notes when the container is
removed or rebuilt. Without it, notes are lost when the container is deleted.

Stop / start / remove:

```bash
docker stop private-notes
docker start private-notes
docker rm -f private-notes
```

## Run without Docker (optional)

Requires Node.js 20 or newer.

```bash
npm install
npm start      # http://localhost:3000
npm test       # runs the automated tests
```

## Settings (environment variables)

| Variable        | Default              | Meaning                                                         |
|-----------------|----------------------|-----------------------------------------------------------------|
| `PORT`          | `3000`               | Port the server listens on                                      |
| `DB_PATH`       | `./data/notes.db`    | SQLite file location (`/app/data/notes.db` in Docker)           |
| `COOKIE_SECURE` | `false`              | Set to `true` when serving over HTTPS                           |
| `TRUST_PROXY`   | `false`              | Set to `true` when running behind a reverse proxy (nginx, etc.) |

## API

All requests and responses are JSON. Every note route only touches the logged-in user's notes.

| Method | Path              | Body                      |
|--------|-------------------|---------------------------|
| POST   | `/api/signup`     | `{ username, password }`  |
| POST   | `/api/login`      | `{ username, password }`  |
| POST   | `/api/logout`     | `{}`                      |
| GET    | `/api/me`         |                           |
| GET    | `/api/notes`      |                           |
| POST   | `/api/notes`      | `{ title, content }`      |
| GET    | `/api/notes/:id`  |                           |
| PUT    | `/api/notes/:id`  | `{ title, content }`      |
| DELETE | `/api/notes/:id`  |                           |
