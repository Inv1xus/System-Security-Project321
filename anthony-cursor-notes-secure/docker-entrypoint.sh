#!/bin/sh
set -eu

mkdir -p /app/data
chown node:node /app/data
chmod 700 /app/data

exec setpriv --reuid=node --regid=node --init-groups -- node src/server.js
