CREATE TABLE "knowledge_document" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"scope" varchar(16) DEFAULT 'personal' NOT NULL,
	"owner_id" text,
	"title" text NOT NULL,
	"source" text,
	"summary" text,
	"markdown" text DEFAULT '' NOT NULL,
	"outline" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"status" varchar(16) DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "task" ADD COLUMN "knowledge_ids" jsonb;--> statement-breakpoint
CREATE INDEX "knowledge_document_scope_idx" ON "knowledge_document" USING btree ("scope","status","created_at");--> statement-breakpoint
CREATE INDEX "knowledge_document_owner_idx" ON "knowledge_document" USING btree ("owner_id","created_at");