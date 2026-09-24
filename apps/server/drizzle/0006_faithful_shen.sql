ALTER TABLE "knowledge_document" ADD COLUMN "doc_number" varchar(64);--> statement-breakpoint
ALTER TABLE "knowledge_document" ADD COLUMN "revision" varchar(32);--> statement-breakpoint
ALTER TABLE "knowledge_document" ADD COLUMN "effective_date" date;--> statement-breakpoint
ALTER TABLE "knowledge_document" ADD COLUMN "category" varchar(64);--> statement-breakpoint
ALTER TABLE "knowledge_document" ADD COLUMN "original_file" jsonb;--> statement-breakpoint
ALTER TABLE "knowledge_document" ADD COLUMN "conversion" jsonb;--> statement-breakpoint
CREATE INDEX "knowledge_document_doc_number_idx" ON "knowledge_document" USING btree ("doc_number");--> statement-breakpoint
CREATE UNIQUE INDEX "knowledge_document_current_revision_idx" ON "knowledge_document" USING btree ("scope",coalesce("owner_id", ''),"doc_number") WHERE "knowledge_document"."status" = 'ready' and "knowledge_document"."doc_number" is not null;