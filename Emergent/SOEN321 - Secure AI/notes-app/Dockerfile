# ---- Build stage ----
FROM node:20-bookworm-slim AS build

WORKDIR /app

# Build toolchain needed for better-sqlite3 native module.
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 make g++ ca-certificates \
 && rm -rf /var/lib/apt/lists/*

# Install deps first (better layer caching).
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund \
 && npm cache clean --force

# Copy source
COPY . .

# ---- Runtime stage ----
FROM node:20-bookworm-slim AS runtime

ENV NODE_ENV=production \
    PORT=3000 \
    DB_DIR=/data \
    DB_FILE=/data/notes.db \
    NPM_CONFIG_UPDATE_NOTIFIER=false

WORKDIR /app

# Copy app + installed node_modules from build stage
COPY --from=build /app /app

# Create data dir and run as non-root user (node uid=1000 is built-in on official images).
RUN mkdir -p /data && chown -R node:node /app /data

USER node

EXPOSE 3000

VOLUME ["/data"]

# Simple healthcheck
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "require('http').get('http://127.0.0.1:3000/healthz',r=>process.exit(r.statusCode===200?0:1)).on('error',()=>process.exit(1))"

CMD ["node", "server.js"]