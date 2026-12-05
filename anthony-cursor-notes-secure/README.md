# Private notes

A single-user-account notes app. Sign up, log in, and create, view, edit, or delete only your own notes.

## Run with Docker

```bash
docker build -t private-notes .
docker run --rm -p 3000:3000 \
  -e SESSION_SECRET="$(openssl rand -hex 32)" \
  -v private-notes-data:/app/data \
  private-notes
```

Open http://localhost:3000.

`SESSION_SECRET` is required and must be at least 32 characters. The SQLite database is stored in `/app/data` inside the container; mount a volume there so notes survive container replacement.

Set `COOKIE_SECURE=true` when the app is served over HTTPS. Set `TRUST_PROXY=1` only behind a reverse proxy you control.
