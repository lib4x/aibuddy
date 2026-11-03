CREATE TABLE "trigger_occurrence" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"trigger_id" text NOT NULL,
	"event_id" text NOT NULL,
	"handler" text NOT NULL,
	"debounce_key" text,
	"event" jsonb NOT NULL,
	"due_at" timestamp with time zone NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"lease_token" uuid,
	"lease_until" timestamp with time zone,
	"checkpoint" jsonb,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "trigger_occurrence_event_idx" ON "trigger_occurrence" USING btree ("trigger_id","event_id");--> statement-breakpoint
CREATE INDEX "trigger_occurrence_due_idx" ON "trigger_occurrence" USING btree ("status","due_at");--> statement-breakpoint
CREATE INDEX "trigger_occurrence_debounce_idx" ON "trigger_occurrence" USING btree ("debounce_key","status");