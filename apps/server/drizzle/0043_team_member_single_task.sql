-- A team member is the persistent agent identity for one logical task.
-- Revisions will reopen/version that task; unrelated work creates a new member.
CREATE UNIQUE INDEX "team_task_assigned_member_unique_idx"
  ON "team_task" USING btree ("assigned_to")
  WHERE "assigned_to" IS NOT NULL;
