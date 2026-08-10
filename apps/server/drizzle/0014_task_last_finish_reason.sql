-- Terminal verdict for a task once it lands inactive (`completed` / `failed` /
-- `aborted`). Written by finalizeTurn at turn end and by the abort path. Null
-- while the task is still active and for legacy rows that terminated before
-- this column existed (the admin dashboard renders null as `completed`).
-- Lets admin oversight distinguish succeeded-vs-failed instead of collapsing
-- every `is_active = false` task into one indistinguishable bucket.

ALTER TABLE "task" ADD COLUMN "last_finish_reason" varchar(16);
--> statement-breakpoint
CREATE INDEX "task_last_finish_reason_idx" ON "task" USING btree ("last_finish_reason");
