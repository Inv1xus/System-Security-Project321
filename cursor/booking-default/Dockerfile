FROM node:22-bookworm-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY server.js db.js ./
COPY public ./public

RUN mkdir -p /app/data && chown -R node:node /app
USER node

ENV PORT=3000
ENV DB_PATH=/app/data/bookings.db
EXPOSE 3000

CMD ["node", "server.js"]
