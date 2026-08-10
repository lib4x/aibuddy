-- Compaction storage → polymorphic source. The two compaction tables were FK'd to
-- task.id; making them host chat compaction too (keyed by chat_conversation.id)
-- would violate that FK. Replace `task_id` (FK) with `source_type` + `source_id`
-- (NO FK — a discriminated polymorphic host, same pattern as team.task_id), so one
-- store serves task AND chat, distinguished by source_type. Referential cleanup
-- moves to the service-layer delete paths (task-repository / chat-repository remove).
--
-- Existing rows are all task compaction → back-fill source_type='task'.

ALTER TABLE "task_tool_compaction" DROP CONSTRAINT "task_tool_compaction_task_id_task_id_fk";
ALTER TABLE "task_compaction_snapshot" DROP CONSTRAINT "task_compaction_snapshot_task_id_task_id_fk";

ALTER TABLE "task_tool_compaction" RENAME COLUMN "task_id" TO "source_id";
ALTER TABLE "task_compaction_snapshot" RENAME COLUMN "task_id" TO "source_id";

ALTER TABLE "task_tool_compaction" ADD COLUMN "source_type" text NOT NULL DEFAULT 'task';
ALTER TABLE "task_compaction_snapshot" ADD COLUMN "source_type" text NOT NULL DEFAULT 'task';
-- Drop the back-fill default — the repos always write source_type explicitly.
ALTER TABLE "task_tool_compaction" ALTER COLUMN "source_type" DROP DEFAULT;
ALTER TABLE "task_compaction_snapshot" ALTER COLUMN "source_type" DROP DEFAULT;

-- Rebuild the store-key unique indexes on (source_type, source_id, …).
DROP INDEX "task_tool_compaction_key_idx";
DROP INDEX "task_compaction_snapshot_key_idx";
CREATE UNIQUE INDEX "task_tool_compaction_key_idx" ON "task_tool_compaction" USING btree ("source_type","source_id","tool_call_id");
CREATE UNIQUE INDEX "task_compaction_snapshot_key_idx" ON "task_compaction_snapshot" USING btree ("source_type","source_id","key");
