# syntax=docker/dockerfile:1

FROM node:20-bookworm-slim AS base
WORKDIR /app

# Install build tools for better-sqlite3 native module
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 make g++ \
 && rm -rf /var/lib/apt/lists/*

# Install deps first (better layer caching)
COPY package.json yarn.lock* package-lock.json* ./
RUN npm install --omit=dev

# Copy source
COPY src ./src
COPY public ./public

# Persist SQLite data to a volume
RUN mkdir -p /app/data
VOLUME ["/app/data"]
ENV DATA_DIR=/app/data

ENV NODE_ENV=production
ENV PORT=3000
EXPOSE 3000

CMD ["node", "src/server.js"]