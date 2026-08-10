-- Bind each task to one compaction engine (`rolling` / `isolated`). Captured at
-- create time and immutable after — the read path (buildTurnInput) and write path
-- (fold) must agree on one engine, so it can't change across a task's turns.
-- Nullable: tasks created before this column stay null and fall back to `rolling`.

ALTER TABLE "task" ADD COLUMN "compaction_engine" varchar(16);
