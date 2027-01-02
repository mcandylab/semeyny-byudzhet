#!/bin/sh
# Entry point of the nodbox container: PocketBase on $PORT with its database on the disk,
# and the MCP server on a local port, which PocketBase publishes at /mcp (pb_hooks/mcp.pb.js).
set -eu

DATA=/pb/data

# The disk is mounted as root: hand it over once and go on without root rights.
if [ "$(id -u)" = 0 ]; then
  mkdir -p "$DATA"
  [ "$(stat -c %U "$DATA")" = node ] || chown -R node:node "$DATA"
  exec su-exec node sh "$0"
fi

# First start on an empty disk: wait for the database of the family (import.mjs).
if [ ! -e "$DATA/data.db" ] && [ -n "${IMPORT_TOKEN:-}" ]; then
  node /app/import.mjs "$DATA/data.db"
fi
unset IMPORT_TOKEN

MCP=""
if [ -n "${MCP_TOKEN:-}" ]; then
  export FAMILY_MCP_URL=http://127.0.0.1:8091
  api="http://127.0.0.1:$PORT"
  # Restarted on its own: a fault in the agents' server must not take the app down.
  (
    child=""
    trap 'kill "$child" 2>/dev/null; exit 0' TERM INT
    while :; do
      HOST=127.0.0.1 PORT=8091 POCKETBASE_URL="$api" \
        node --max-old-space-size=64 /app/mcp/server.mjs &
      child=$!
      wait "$child" || true
      echo "MCP server stopped, starting it again" >&2
      sleep 2
    done
  ) &
  MCP=$!
fi

# PocketBase needs neither the token nor the password of the agent.
env -u MCP_TOKEN -u FAMILY_PASSWORD pocketbase serve \
  --http="0.0.0.0:$PORT" \
  --dir="$DATA" \
  --publicDir=/app/public \
  --hooksDir=/app/pb_hooks \
  --migrationsDir=/app/pb_migrations \
  --automigrate=false &
PB=$!
trap 'kill -TERM "$PB" $MCP 2>/dev/null' TERM INT

code=0
wait "$PB" || code=$?
# A signal interrupts wait: let PocketBase close the database.
wait "$PB" 2>/dev/null || true
[ -z "$MCP" ] || kill "$MCP" 2>/dev/null || true
exit "$code"
