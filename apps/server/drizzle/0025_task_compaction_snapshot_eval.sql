-- task_compaction_snapshot: add the admin compaction-quality verdict as its OWN column, separate from
-- `entry`. `entry` is the engine's content cache (re-read on every runtime store.load()); the eval is
-- post-hoc admin metadata (the "Context compaction" tab's LLM-as-judge action), so it lives in its own
-- column to stay off the hot read path and out of the content JSONB. Null until evaluated; the snapshot
-- repo clears it on any entry upsert (re-compaction changes the content → the old verdict is stale).

ALTER TABLE "task_compaction_snapshot" ADD COLUMN "eval" jsonb;
