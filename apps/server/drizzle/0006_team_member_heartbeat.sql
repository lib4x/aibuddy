-- Add stream liveness columns to team_member so the heartbeat reaper can
-- detect zombie streams (server died mid-run; stream_run_id still set but
-- heartbeat_at is stale).
--
-- Both columns are NULL by default. They are written exclusively by
-- runMemberStream and the reaper — never by application code.
ALTER TABLE "team_member" ADD COLUMN "stream_run_id" uuid;--> statement-breakpoint
ALTER TABLE "team_member" ADD COLUMN "heartbeat_at" timestamp;--> statement-breakpoint

-- Partial index — reaper only ever scans rows that hold an active claim.
-- Without WHERE, the index would balloon to cover every historical member.
CREATE INDEX "team_member_heartbeat_idx" ON "team_member" USING btree ("heartbeat_at")
  WHERE "stream_run_id" IS NOT NULL;
