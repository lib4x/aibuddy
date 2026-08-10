-- Drop the per-fold entry counters from task_compaction_log. They are a
-- decision-log-era vestige: the rolling model commits ONE cumulative summary
-- per fold, not a set of added/superseded "entries", so both columns were only
-- ever written NULL and nothing reads them. The CompactionJobRow type + mappers
-- dropped them; this drops the orphan columns.

ALTER TABLE "task_compaction_log" DROP COLUMN IF EXISTS "added_entry_count";--> statement-breakpoint
ALTER TABLE "task_compaction_log" DROP COLUMN IF EXISTS "superseded_entry_count";
