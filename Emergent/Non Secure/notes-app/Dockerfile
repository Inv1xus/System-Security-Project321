# Build stage – install only production deps, compile native modules once
FROM node:20-bookworm-slim AS deps
WORKDIR /app

# better-sqlite3 needs a toolchain to build its native binding
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 make g++ \
 && rm -rf /var/lib/apt/lists/*

COPY package.json ./
RUN npm install --omit=dev --build-from-source \
 && npm cache clean --force

# Runtime stage – slim image, no build tools
FROM node:20-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production \
    PORT=3000 \
    DB_PATH=/app/data/notes.db

COPY --from=deps /app/node_modules ./node_modules
COPY . .

# Ensure the persistence directory exists and is writable
RUN mkdir -p /app/data && chown -R node:node /app

USER node
EXPOSE 3000
VOLUME ["/app/data"]

CMD ["node", "server.js"]