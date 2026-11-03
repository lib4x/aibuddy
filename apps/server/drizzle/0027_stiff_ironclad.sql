CREATE TABLE "proactive_evaluation" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"occurrence_id" uuid NOT NULL,
	"scenario_id" text NOT NULL,
	"scenario_version" text NOT NULL,
	"prompt_version" text NOT NULL,
	"model_id" text NOT NULL,
	"mode" text DEFAULT 'observe' NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"disposition" text DEFAULT 'recorded_only' NOT NULL,
	"input" jsonb NOT NULL,
	"result" jsonb,
	"attempts" integer DEFAULT 0 NOT NULL,
	"lease_token" uuid,
	"lease_until" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE UNIQUE INDEX "proactive_evaluation_identity_idx" ON "proactive_evaluation" USING btree ("occurrence_id","scenario_id","scenario_version","prompt_version");--> statement-breakpoint
CREATE INDEX "proactive_evaluation_status_idx" ON "proactive_evaluation" USING btree ("status","created_at");