-- Rename user_skill -> user_skill_setting (preferences, not entity)
ALTER TABLE "user_skill" RENAME TO "user_skill_setting";--> statement-breakpoint
ALTER INDEX "user_skill_user_id_idx" RENAME TO "user_skill_setting_user_id_idx";--> statement-breakpoint
ALTER INDEX "user_skill_source_idx" RENAME TO "user_skill_setting_source_idx";--> statement-breakpoint
ALTER INDEX "user_skill_unique_idx" RENAME TO "user_skill_setting_unique_idx";--> statement-breakpoint

-- system_skill_setting: change PK from name to surrogate uuid id
ALTER TABLE "system_skill_setting" DROP CONSTRAINT "system_skill_setting_pkey";--> statement-breakpoint
ALTER TABLE "system_skill_setting" ADD COLUMN "id" uuid DEFAULT gen_random_uuid() NOT NULL;--> statement-breakpoint
ALTER TABLE "system_skill_setting" ADD CONSTRAINT "system_skill_setting_pkey" PRIMARY KEY ("id");--> statement-breakpoint
CREATE UNIQUE INDEX "system_skill_setting_name_idx" ON "system_skill_setting" USING btree ("name");
