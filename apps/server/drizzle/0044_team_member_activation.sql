ALTER TABLE "team_member_message"
  ADD COLUMN "activation_mode" varchar(16),
  ADD COLUMN "task_id" uuid REFERENCES "team_task"("id") ON DELETE SET NULL;

CREATE INDEX "team_member_message_task_started_idx"
  ON "team_member_message" USING btree ("task_id", "started_at");
