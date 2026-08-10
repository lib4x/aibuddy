-- Code review fix #2 + #11.
--
-- The active-entries query was filtering on `superseded_by_entry_id IS NULL`,
-- which incorrectly excluded valid supersessions written WITHOUT a replacer
-- (pure goal-abandonment turns where extraction produces a supersession but
-- no new entries to anchor `byEntryId` to).
--
-- Authoritative "retired" signal is `superseded_at` — always written when a
-- row is superseded, with or without a replacer. Re-create the partial index
-- to match the new query filter.

DROP INDEX IF EXISTS "task_compaction_active_idx";--> statement-breakpoint

CREATE INDEX "task_compaction_active_idx" ON "task_compaction"
  USING btree ("task_id","entry_id")
  WHERE "superseded_at" IS NULL;
