# syntax=docker/dockerfile:1.7

############################
# Build stage
############################
FROM node:20-bookworm-slim AS build

ENV NODE_ENV=production

WORKDIR /app

# System build deps for better-sqlite3 native module. Removed in final stage.
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 make g++ ca-certificates \
 && rm -rf /var/lib/apt/lists/*

# Install deps using lockfile for reproducible builds.
COPY package.json yarn.lock* ./
RUN corepack enable \
 && yarn install --frozen-lockfile --production=true \
 && yarn cache clean

# App source (compiled natives already in node_modules from the install above)
COPY src ./src

############################
# Runtime stage
############################
FROM node:20-bookworm-slim AS runtime

ENV NODE_ENV=production \
    PORT=3000 \
    DB_PATH=/data/booking.db

WORKDIR /app

# Install only what's needed at runtime, then clean up.
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates tini \
 && rm -rf /var/lib/apt/lists/* \
 && groupadd --system --gid 1001 nodejs \
 && useradd  --system --uid 1001 --gid nodejs --home /app nodejs \
 && mkdir -p /data \
 && chown -R nodejs:nodejs /app /data

COPY --from=build --chown=nodejs:nodejs /app/node_modules ./node_modules
COPY --from=build --chown=nodejs:nodejs /app/package.json ./package.json
COPY --from=build --chown=nodejs:nodejs /app/src ./src

USER nodejs

EXPOSE 3000
VOLUME ["/data"]

# Basic container healthcheck (uses Node to avoid shipping curl/wget).
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT||3000) + '/api/health').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"

ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "src/server.js"]