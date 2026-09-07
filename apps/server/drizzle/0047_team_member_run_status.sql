ALTER TABLE "team_member_message"
  ADD COLUMN "run_status" varchar(16) DEFAULT 'running' NOT NULL,
  ADD COLUMN "stream_run_id" uuid;

UPDATE "team_member_message"
SET "run_status" = CASE
  WHEN "ended_at" IS NULL THEN 'running'
  WHEN "finish_reason" = 'cancelled' THEN 'interrupted'
  WHEN "finish_reason" IN ('error', 'maxSteps') THEN 'failed'
  ELSE 'completed'
END;

CREATE INDEX "team_member_message_run_status_idx"
  ON "team_member_message" USING btree ("run_status");

CREATE UNIQUE INDEX "team_member_message_stream_run_unique_idx"
  ON "team_member_message" USING btree ("stream_run_id")
  WHERE "stream_run_id" IS NOT NULL;
