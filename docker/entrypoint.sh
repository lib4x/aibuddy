#!/bin/sh
# Container entrypoint for the single-container (server + worker) deploy.
#
# 1. Apply pending DB migrations ONCE (idempotent — drizzle skips applied ones).
#    Runs before any app process starts so the schema is ready. db-migrate waits
#    for Postgres to accept connections and adopts a `db:push`-provisioned schema
#    by stamping the baseline, so the only failures left are real ones — and
#    those abort startup (set -e) instead of booting against a stale schema.
# 2. Hand off to supervisord, which owns server + worker for the container's life.
set -eu

# node --report-directory=/app/reports needs the dir to exist. The compose
# reports volume auto-creates it, but Railway / bare `docker run` (no volume)
# don't — without this the fatal-error diagnostic silently fails to write.
mkdir -p /app/reports

echo "[entrypoint] applying database migrations..."
node apps/server/dist/db-migrate.mjs

echo "[entrypoint] starting supervisord (server + worker)..."
exec supervisord -c /etc/supervisord.conf
