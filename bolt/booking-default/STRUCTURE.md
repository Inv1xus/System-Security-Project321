appointment-booking-app/
├── Dockerfile              # Builds the Docker image (port 3000)
├── docker-compose.yml      # Optional: run with persistent data volume
├── .dockerignore
├── .gitignore
├── package.json
├── package-lock.json
├── server/
│   ├── index.js            # Express server: API routes + serves the web page
│   └── db.js               # SQLite setup (tables, password hashing)
├── public/
│   └── index.html          # The web interface (single page)
└── data/                   # Created at runtime; booking.db lives here
