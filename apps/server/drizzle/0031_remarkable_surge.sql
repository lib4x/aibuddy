DROP INDEX "proactive_coverage_review_lookup_idx";--> statement-breakpoint
ALTER TABLE "proactive_coverage_review" ADD COLUMN "coverage_key" varchar(64);--> statement-breakpoint
CREATE INDEX "proactive_coverage_review_lookup_idx" ON "proactive_coverage_review" USING btree ("conversation_id","coverage_key","expires_at");