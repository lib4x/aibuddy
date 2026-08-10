-- Bind each task to one model. `model_slug` + `model_provider` are captured
-- from the first message at create time and never change after — they drive the
-- locked composer selector AND authoritative model resolution at run time (the
-- orchestrator ignores per-message modelId). Nullable: tasks created before
-- these columns stay null and fall back to per-message metadata.

ALTER TABLE "task" ADD COLUMN "model_slug" varchar(255);--> statement-breakpoint
ALTER TABLE "task" ADD COLUMN "model_provider" varchar(64);
