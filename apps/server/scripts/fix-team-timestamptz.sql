-- One-off fix for the team timestamp skew ("6 hours later" bug).
--
-- Root cause: `team_member_message.started_at` / `ended_at` and `team.completed_at`
-- are written app-side via JS `new Date()`. postgres-js stores a JS Date into a
-- naive `timestamp` column as its UTC wall-clock, but reads a naive column back in
-- the PG SESSION timezone (here Asia/Shanghai) — so the instant comes back shifted
-- by the session offset (~-8h), and a signed relative formatter renders it as a
-- future time. (DB-written columns via `defaultNow()` are fine — they're written
-- and read in the same session tz.)
--
-- Fix: make these columns `timestamptz` (store the real instant, tz-aware, so
-- postgres-js round-trips them correctly regardless of session tz). Existing values
-- are naive UTC wall-clocks (that's what the app wrote), so reinterpret them AS UTC
-- while converting — that recovers the correct instant. Matches the drizzle schema
-- change in src/db/schemas/team.ts (withTimezone: true).
--
-- Apply once, manually (psql / WebStorm), against the server's Postgres. Idempotent-
-- safe to re-run only if the columns are still `timestamp` — re-running after they're
-- already `timestamptz` will re-shift, so run exactly once. Server-only (desktop uses
-- SQLite, which has no timestamptz and no postgres-js session-tz parse, so it's
-- unaffected).

BEGIN;

ALTER TABLE team_member_message
  ALTER COLUMN started_at TYPE timestamptz USING started_at AT TIME ZONE 'UTC',
  ALTER COLUMN ended_at   TYPE timestamptz USING ended_at   AT TIME ZONE 'UTC';

ALTER TABLE team
  ALTER COLUMN completed_at TYPE timestamptz USING completed_at AT TIME ZONE 'UTC';

COMMIT;
