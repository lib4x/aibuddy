CREATE TABLE "chat_wake_action" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"conversation_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"agent_id" uuid NOT NULL,
	"reminder" text NOT NULL,
	"source_message_id" uuid NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"failure_count" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	"lease_token" uuid,
	"lease_until" timestamp with time zone,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	CONSTRAINT "chat_wake_action_source_message_id_unique" UNIQUE("source_message_id")
);
--> statement-breakpoint
CREATE INDEX "chat_wake_action_due_idx" ON "chat_wake_action" USING btree ("status","next_attempt_at");--> statement-breakpoint
CREATE INDEX "chat_wake_action_conversation_idx" ON "chat_wake_action" USING btree ("conversation_id","status");