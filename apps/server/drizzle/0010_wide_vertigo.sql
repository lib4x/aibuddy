ALTER TABLE "agent_prompt" ADD COLUMN "model_id" varchar(100);--> statement-breakpoint
ALTER TABLE "agent_prompt" ADD COLUMN "tools" jsonb;