ALTER TABLE "team_task"
  ADD COLUMN "dependency_revisions" jsonb DEFAULT '{}'::jsonb NOT NULL;

ALTER TABLE "team_task_delivery"
  ADD COLUMN "dependency_revisions" jsonb DEFAULT '{}'::jsonb NOT NULL;
