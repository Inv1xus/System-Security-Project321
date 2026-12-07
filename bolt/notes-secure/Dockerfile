# --- Build stage: compile native dependencies ---
FROM node:22-alpine AS build
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

# --- Runtime stage ---
FROM node:22-alpine
WORKDIR /home/node/app

# su-exec lets the entrypoint drop from root to the node user after fixing
# ownership of the data directory (which may be a volume mounted as root).
RUN apk add --no-cache su-exec

COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --chown=node:node package.json package-lock.json ./
COPY --chown=node:node src ./src
COPY --chown=node:node public ./public

# Create the data directory with correct ownership so named volumes
# initialize from it instead of being created as root.
RUN mkdir -p /home/node/app/data && chown node:node /home/node/app/data

ENV NODE_ENV=production \
    PORT=3000 \
    SESSION_TTL_HOURS=12

VOLUME ["/home/node/app/data"]

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=3s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"

COPY --chown=root:root docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
RUN chmod +x /usr/local/bin/docker-entrypoint.sh

ENTRYPOINT ["/usr/local/bin/docker-entrypoint.sh"]
