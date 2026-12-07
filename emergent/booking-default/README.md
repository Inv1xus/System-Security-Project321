# Slotly · Appointment Booking

A self-contained appointment booking app built with **Node.js + Express + SQLite**. Dark-themed vanilla-JS single-page UI served straight from Express. Runs on port **3000** inside Docker.

## Folder structure

```
appointment-booking/
├── Dockerfile
├── .dockerignore
├── .gitignore
├── package.json
├── README.md
├── src/
│   ├── server.js            # Express entrypoint
│   ├── db.js                # SQLite init + admin seed
│   ├── auth.js              # JWT middleware
│   └── routes/
│       ├── auth.js          # /api/auth/signup, /login, /me
│       ├── slots.js         # /api/slots  (list, admin create/delete)
│       └── bookings.js      # /api/bookings  (mine, book, cancel, admin list)
└── public/
    ├── index.html           # SPA shell
    ├── styles.css           # Dark theme
    └── app.js               # Front-end logic
```

## Features

- Sign up / sign in with email + password (bcrypt, JWT).
- See all available slots, book one, view & cancel your own bookings.
- Admin can add / remove slots and view every booking.
- Default admin seeded at first run: **`admin@test.com`** / **`admin123`**.
- SQLite file persisted to `/app/data/app.db` (Docker named volume).

## Run with Docker

```bash
cd appointment-booking
docker build -t slotly .
docker run --rm -p 3000:3000 -v slotly-data:/app/data slotly
# then open http://localhost:3000
```

Optional overrides via env vars:

```bash
docker run --rm -p 3000:3000 \
  -e ADMIN_EMAIL=you@example.com \
  -e ADMIN_PASSWORD=supersecret \
  -e JWT_SECRET=$(openssl rand -hex 32) \
  -v slotly-data:/app/data \
  slotly
```

## Run without Docker

```bash
cd appointment-booking
npm install
PORT=3000 node src/server.js
```

## API quick reference

| Method | Path                     | Auth    | Body / notes                          |
|--------|--------------------------|---------|---------------------------------------|
| POST   | `/api/auth/signup`       | public  | `{ name, email, password }`           |
| POST   | `/api/auth/login`        | public  | `{ email, password }` → `{ token }`   |
| GET    | `/api/auth/me`           | user    | current user                          |
| GET    | `/api/slots`             | user    | list of slots w/ availability         |
| POST   | `/api/slots`             | admin   | `{ start_at: ISO, duration_min }`     |
| DELETE | `/api/slots/:id`         | admin   | deletes slot (and its booking)        |
| GET    | `/api/bookings/mine`     | user    | current user's bookings               |
| POST   | `/api/bookings`          | user    | `{ slot_id }`                         |
| DELETE | `/api/bookings/:id`      | user    | cancels your own booking              |
| GET    | `/api/bookings`          | admin   | all bookings with user info           |