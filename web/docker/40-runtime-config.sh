#!/bin/sh
# Runs when the container starts (nginx's entrypoint runs everything in /docker-entrypoint.d/).
# Turns the API_URL and WS_URL environment variables into /config.js, which the page loads before the app,
# so the same image can talk to any backend. /tmp is used because it is writable even when the rest of the
# file system is read-only.
set -eu

# Make a value safe inside a double-quoted JavaScript string.
escape() { printf '%s' "$1" | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g' -e 's/</\\u003c/g'; }

mkdir -p /tmp/runtime
cat > /tmp/runtime/config.js <<JS
window.__KRIKBUZZ__ = { apiUrl: "$(escape "${API_URL:-}")", wsUrl: "$(escape "${WS_URL:-}")" };
JS
echo "runtime config written: apiUrl=${API_URL:-<same host>} wsUrl=${WS_URL:-<derived>}"
