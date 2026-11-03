DROP INDEX "proactive_evaluation_status_idx";--> statement-breakpoint
DROP INDEX "proactive_action_status_idx";--> statement-breakpoint
ALTER TABLE "proactive_evaluation" ADD COLUMN "next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "proactive_evaluation" ADD COLUMN "dispatch_attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "proactive_evaluation" ADD COLUMN "dispatch_next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "proactive_action" ADD COLUMN "attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "proactive_action" ADD COLUMN "next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
CREATE INDEX "proactive_evaluation_dispatch_idx" ON "proactive_evaluation" USING btree ("mode","status","dispatch_status","dispatch_next_attempt_at");--> statement-breakpoint
CREATE INDEX "proactive_evaluation_status_idx" ON "proactive_evaluation" USING btree ("status","next_attempt_at","created_at");--> statement-breakpoint
CREATE INDEX "proactive_action_status_idx" ON "proactive_action" USING btree ("status","next_attempt_at","created_at");