CREATE TABLE "proactive_action" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"evaluation_id" uuid NOT NULL,
	"conversation_id" uuid NOT NULL,
	"scenario_id" text NOT NULL,
	"deduplication_key" text NOT NULL,
	"adapter" text NOT NULL,
	"contract" jsonb NOT NULL,
	"state_key" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"issues" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "proactive_evaluation" ADD COLUMN "dispatch_status" text;--> statement-breakpoint
ALTER TABLE "proactive_evaluation" ADD COLUMN "dispatch_issues" jsonb;--> statement-breakpoint
ALTER TABLE "proactive_action" ADD CONSTRAINT "proactive_action_evaluation_id_proactive_evaluation_id_fk" FOREIGN KEY ("evaluation_id") REFERENCES "public"."proactive_evaluation"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proactive_action" ADD CONSTRAINT "proactive_action_conversation_id_chat_conversation_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."chat_conversation"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "proactive_action_business_idx" ON "proactive_action" USING btree ("conversation_id","scenario_id","deduplication_key");--> statement-breakpoint
CREATE UNIQUE INDEX "proactive_action_evaluation_idx" ON "proactive_action" USING btree ("evaluation_id");--> statement-breakpoint
CREATE INDEX "proactive_action_status_idx" ON "proactive_action" USING btree ("status","created_at");