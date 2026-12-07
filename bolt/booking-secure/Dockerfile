# Build stage: compile native modules (better-sqlite3 needs build tools)
FROM node:20-alpine AS builder
WORKDIR /app
RUN apk add --no-cache python3 make g++
COPY package.json package-lock.json* ./
RUN npm install --omit=dev
COPY . .

# Runtime stage: slim image with only what's needed to run
FROM node:20-alpine
WORKDIR /app

RUN addgroup -S app && adduser -S app -G app

COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/index.js ./index.js
COPY --from=builder /app/src ./src
COPY --from=builder /app/public ./public

RUN mkdir -p /app/data && chown -R app:app /app
VOLUME ["/app/data"]

ENV NODE_ENV=production
ENV DB_PATH=/app/data/app.db
ENV PORT=3000
EXPOSE 3000

USER app

CMD ["node", "index.js"]
