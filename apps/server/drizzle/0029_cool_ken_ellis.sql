CREATE TABLE "proactive_coverage_review" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"conversation_id" uuid NOT NULL,
	"state_key" varchar(64) NOT NULL,
	"reviewed_by" text NOT NULL,
	"note" text NOT NULL,
	"reviewed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "proactive_coverage_review" ADD CONSTRAINT "proactive_coverage_review_conversation_id_chat_conversation_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."chat_conversation"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "proactive_coverage_review_lookup_idx" ON "proactive_coverage_review" USING btree ("conversation_id","state_key","expires_at");