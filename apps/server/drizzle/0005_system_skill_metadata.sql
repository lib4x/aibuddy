-- system_skill_setting: promote from "sparse disabled-flag table" to full
-- mirror of the system skill library. Adds cached metadata columns and
-- provenance (who uploaded, when). Existing rows keep their `enabled` flag;
-- the new metadata columns are nullable and get backfilled by the first
-- admin "refresh cache" or by the server boot reconcile.
ALTER TABLE "system_skill_setting" ADD COLUMN "description" text;--> statement-breakpoint
ALTER TABLE "system_skill_setting" ADD COLUMN "description_zh" text;--> statement-breakpoint
ALTER TABLE "system_skill_setting" ADD COLUMN "min_tier" varchar(16);--> statement-breakpoint
ALTER TABLE "system_skill_setting" ADD COLUMN "uploaded_by" text;--> statement-breakpoint
ALTER TABLE "system_skill_setting" ADD COLUMN "uploaded_at" timestamp DEFAULT now() NOT NULL;
