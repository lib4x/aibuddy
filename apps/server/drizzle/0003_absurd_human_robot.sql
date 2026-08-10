CREATE TABLE "system_skill_setting" (
	"name" varchar(64) PRIMARY KEY NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "team_member" ALTER COLUMN "status" SET DEFAULT 'spawning';--> statement-breakpoint
ALTER TABLE "team" ADD COLUMN "lead_agent_id" uuid;--> statement-breakpoint
ALTER TABLE "team_task" ADD COLUMN "failure_cause" varchar(20);--> statement-breakpoint
ALTER TABLE "team_task" ADD COLUMN "failure_reason" text;--> statement-breakpoint
ALTER TABLE "team_task" ADD COLUMN "failed_at" timestamp;