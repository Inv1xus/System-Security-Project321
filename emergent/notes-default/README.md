# Private Notes

A small, self-contained private-notes web app.

- **Stack:** Node.js 20 · Express 4 · SQLite (via `better-sqlite3`) · EJS views
- **Auth:** local sign-up / sign-in with bcrypt + persistent SQLite sessions
- **Features:** per-user notes CRUD, title + body full-text search/filter
- **Port:** `3000`
- **Persistence:** everything lives in `/app/data/notes.db` inside the container

---

## Folder structure

```
notes-app/
├── Dockerfile
├── .dockerignore
├── .gitignore
├── README.md
├── package.json
├── server.js
├── db.js
├── middleware/
│   └── requireAuth.js
├── routes/
│   ├── auth.js
│   └── notes.js
├── public/
│   └── styles.css
└── views/
    ├── error.ejs
    ├── login.ejs
    ├── signup.ejs
    ├── partials/
    │   ├── header.ejs
    │   ├── footer.ejs
    │   └── nav.ejs
    └── notes/
        ├── index.ejs
        ├── show.ejs
        ├── edit.ejs
        └── not-found.ejs
```

---

## Run with Docker

```bash
# 1. Build
docker build -t private-notes .

# 2. Run (data persists in a named volume)
docker run -d \
  --name private-notes \
  -p 3000:3000 \
  -v notes_data:/app/data \
  -e SESSION_SECRET="change-me-to-a-long-random-string" \
  private-notes
```

Then open <http://localhost:3000>.

### Environment variables

| Name              | Default                | Notes                                                                 |
| ----------------- | ---------------------- | --------------------------------------------------------------------- |
| `PORT`            | `3000`                 | Port the server listens on.                                           |
| `DB_PATH`         | `/app/data/notes.db`   | SQLite file path. Session DB is kept next to it (`sessions.sqlite`).  |
| `SESSION_SECRET`  | random each boot       | **Set this in production** so sessions survive restarts.              |
| `COOKIE_SECURE`   | `false`                | Set to `true` when serving over HTTPS.                                |

---

## Run locally without Docker

```bash
npm install
npm start
# or:  node server.js
```

The SQLite file will be created at `./data/notes.db` on first boot.
