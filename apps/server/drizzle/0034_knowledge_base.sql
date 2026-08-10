-- Knowledge base — clean-Markdown document store (agentic search, no vectors).
--
-- One document = one Markdown body + a derived heading `outline` (jsonb) + a
-- `summary`. No chunk table, no pgvector. Two scopes share this table: `system`
-- (owner_id NULL, workspace-shared) + `personal` (owner_id = user id). No FK —
-- ownership + visibility enforced in the service.
--
-- Fresh-shape create. A dev DB that ran an earlier vector-based revision of this
-- migration should re-sync via `pnpm --filter @aibuddy/server db:push` (drops the
-- old knowledge_chunk table + pgvector column, aligns knowledge_document).

DROP TABLE IF EXISTS "knowledge_chunk";--> statement-breakpoint
DROP TABLE IF EXISTS "knowledge_document";--> statement-breakpoint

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
);--> statement-breakpoint

CREATE INDEX "knowledge_document_scope_idx" ON "knowledge_document" USING btree ("scope","status","created_at");--> statement-breakpoint
CREATE INDEX "knowledge_document_owner_idx" ON "knowledge_document" USING btree ("owner_id","created_at");
