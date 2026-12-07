#!/bin/sh
set -e

DATA_DIR="${DATA_DIR:-/home/node/app/data}"

# The directory may be mounted from the host or created by Docker as root.
# Take ownership of it (and its contents) before dropping privileges.
mkdir -p "$DATA_DIR"
chown -R node:node "$DATA_DIR"

exec su-exec node:node node src/server.js
