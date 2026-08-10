-- v1 compaction engine (rolling / turn) retired — `part` (unified-checkpoint) is now the only
-- engine. Drop its two stores and the vestigial per-task engine-selector column. The surviving
-- compaction state lives in task_tool_compaction + task_compaction_snapshot.
--
-- task_compaction        — rolling-summary rows (v1 read path). No longer read or written.
-- task_compaction_log    — v1 summarize-job state machine. The job + BullMQ worker are removed.
-- task.compaction_engine — single-valued now (every task is `part`); the selector is dead.
--
-- Existing v1 tasks keep working: the part engine rebuilds its checkpoint from task_message on
-- the next turn (one larger-input turn, then normal). Their old task_compaction rows go unread,
-- so dropping the table is a clean reset, not data loss for a live path.

DROP TABLE IF EXISTS "task_compaction_log";
--> statement-breakpoint
DROP TABLE IF EXISTS "task_compaction";
--> statement-breakpoint
ALTER TABLE "task" DROP COLUMN IF EXISTS "compaction_engine";
