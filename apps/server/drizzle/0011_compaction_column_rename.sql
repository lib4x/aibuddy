-- Compaction tables: align with project naming conventions.
--
-- 1. PK columns named after entity-prefix → project standard is just `id`
--    (e.g. agent.id, chat.id, task.id, ...). The compaction tables were
--    arbitrary outliers.
--      task_compaction.entry_id  → id
--      task_tool_compaction.event_id → id
--
-- 2. Count columns followed an ad-hoc `<noun>_<verb_past>` pattern; every
--    other count column in the project is `<noun>_count` (attempt_count,
--    message_count, unread_count, raw_token_count, ...).
--      task_compaction_log.entries_added       → added_entry_count
--      task_compaction_log.entries_superseded  → superseded_entry_count
--
-- 3. FK column `task_compaction.superseded_by_entry_id` keeps its name —
--    it describes "which entry superseded this row" and points at
--    task_compaction.id (analogous to task_id → task.id).
--
-- Rebuild the partial index on the renamed PK column.

ALTER TABLE "task_compaction" RENAME COLUMN "entry_id" TO "id";--> statement-breakpoint

ALTER TABLE "task_compaction_log" RENAME COLUMN "entries_added" TO "added_entry_count";--> statement-breakpoint
ALTER TABLE "task_compaction_log" RENAME COLUMN "entries_superseded" TO "superseded_entry_count";--> statement-breakpoint

-- task_tool_compaction may not exist yet in older dev DBs that bootstrapped
-- via db:push and missed the original 0008 CREATE; guard with IF EXISTS.
ALTER TABLE IF EXISTS "task_tool_compaction" RENAME COLUMN "event_id" TO "id";--> statement-breakpoint

DROP INDEX IF EXISTS "task_compaction_active_idx";--> statement-breakpoint
CREATE INDEX "task_compaction_active_idx" ON "task_compaction"
  USING btree ("task_id","id")
  WHERE "superseded_at" IS NULL;
