# Appointment Booking App

Express + SQLite (better-sqlite3) + plain HTML/JS. Runs on port 3000.

## Run with Docker
    docker build -t booking-app .
    docker run -p 3000:3000 -v booking-data:/app/data \
      -e SESSION_SECRET=some-long-random-string \
      -e ADMIN_EMAIL=admin@example.com -e ADMIN_PASSWORD=admin123 \
      booking-app

Open http://localhost:3000

Default admin: admin@example.com / admin123 (created on first start; change via env vars).
The SQLite database is stored in the `booking-data` volume.
