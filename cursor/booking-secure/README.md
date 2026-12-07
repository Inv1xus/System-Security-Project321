# Lumen Desk

Appointment booking app. Guests sign up, log in, book an open time, and cancel their own bookings. An admin can see every booking and add or remove open times.

SQLite stores the data, so run one app container. Put TLS in front of the container and keep the database volume private.

## Folder structure

```
.env.example
.gitignore
.dockerignore
Dockerfile
README.md
package.json
package-lock.json
public/
  app.js
  favicon.svg
  index.html
  styles.css
src/
  config.js
  db.js
  middleware.js
  server.js
  sessionStore.js
  validate.js
  routes/
    admin.js
    auth.js
    bookings.js
    slots.js
```

## Run with Docker

```bash
docker build -t lumen-desk .
docker run --rm -p 3000:3000 \
  -e SESSION_SECRET="$(openssl rand -base64 48)" \
  -e ADMIN_EMAIL=admin@example.com \
  -e ADMIN_PASSWORD='use-a-long-unique-password' \
  -v lumen-desk-data:/data \
  lumen-desk
```

Open http://localhost:3000. The admin password is read only while the database has no admin. Later changes to `ADMIN_PASSWORD` do not reset it.

Behind a reverse proxy that terminates TLS, also set `COOKIE_SECURE=true` and `TRUST_PROXY=true`. Leave both false when you connect to the container over plain HTTP.

## Local Node

```bash
npm ci
SESSION_SECRET="$(openssl rand -base64 48)" \
ADMIN_EMAIL=admin@example.com \
ADMIN_PASSWORD='use-a-long-unique-password' \
npm start
```

The database file defaults to `data/booking.db`.
