ALTER TABLE "rbac_org_admin" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP TABLE "rbac_org_admin";--> statement-breakpoint
DROP INDEX "user_org_idx";--> statement-breakpoint
DROP INDEX "rbac_org_member_org_idx";--> statement-breakpoint
DROP INDEX "rbac_role_permission_role_idx";--> statement-breakpoint
ALTER TABLE "rbac_change_request" ADD COLUMN "reviewed_by" text;--> statement-breakpoint
ALTER TABLE "rbac_change_request" ADD COLUMN "reviewed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "rbac_change_request" ADD COLUMN "review_reason" text;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "rbac_audit_request_idx" ON "rbac_audit_log" USING btree ("request_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "rbac_audit_at_idx" ON "rbac_audit_log" USING btree ("at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "rbac_cr_status_idx" ON "rbac_change_request" USING btree ("status");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "rbac_cr_author_idx" ON "rbac_change_request" USING btree ("author_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "rbac_org_parent_idx" ON "rbac_org" USING btree ("parent_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "rbac_org_path_idx" ON "rbac_org" USING btree ("path");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "rbac_permission_module_idx" ON "rbac_permission" USING btree ("module");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "rbac_role_permission_permission_idx" ON "rbac_role_permission" USING btree ("permission_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "rbac_rule_org_idx" ON "rbac_rule" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "rbac_rule_role_idx" ON "rbac_rule" USING btree ("role_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "rbac_user_role_rule_idx" ON "rbac_user_role" USING btree ("rule_id") WHERE "rbac_user_role"."source" = 'rule';--> statement-breakpoint
ALTER TABLE "user" DROP COLUMN "org_id";--> statement-breakpoint
ALTER TABLE "user" ADD CONSTRAINT "user_rbac_status_check" CHECK ("user"."rbac_status" in ('active', 'disabled'));--> statement-breakpoint
ALTER TABLE "rbac_change_item" ADD CONSTRAINT "rbac_change_item_status_check" CHECK ("rbac_change_item"."status" in ('pending', 'applied', 'rejected', 'withdrawn'));--> statement-breakpoint
ALTER TABLE "rbac_change_request" ADD CONSTRAINT "rbac_cr_status_check" CHECK ("rbac_change_request"."status" in ('submitted', 'pending', 'conflict', 'applied', 'rejected', 'withdrawn'));--> statement-breakpoint
ALTER TABLE "rbac_change_request" ADD CONSTRAINT "rbac_cr_version_check" CHECK ("rbac_change_request"."base_version" >= 0);--> statement-breakpoint
ALTER TABLE "rbac_draft" ADD CONSTRAINT "rbac_draft_version_check" CHECK ("rbac_draft"."base_version" >= 0);--> statement-breakpoint
ALTER TABLE "rbac_org" ADD CONSTRAINT "rbac_org_sort_check" CHECK ("rbac_org"."sort" >= 0);--> statement-breakpoint
ALTER TABLE "rbac_permission" ADD CONSTRAINT "rbac_permission_risk_check" CHECK ("rbac_permission"."risk_level" in ('low', 'medium', 'high'));--> statement-breakpoint
ALTER TABLE "rbac_role" ADD CONSTRAINT "rbac_role_status_check" CHECK ("rbac_role"."status" in ('active', 'disabled'));--> statement-breakpoint
ALTER TABLE "rbac_rule" ADD CONSTRAINT "rbac_rule_exclusions_check" CHECK (jsonb_typeof("rbac_rule"."excluded_user_ids") = 'array');--> statement-breakpoint
ALTER TABLE "rbac_user_role" ADD CONSTRAINT "rbac_user_role_source_check" CHECK (("rbac_user_role"."source" = 'manual' and "rbac_user_role"."rule_id" is null) or ("rbac_user_role"."source" = 'rule' and "rbac_user_role"."rule_id" is not null));--> statement-breakpoint
ALTER TABLE "rbac_user_role" ADD CONSTRAINT "rbac_user_role_review_check" CHECK ("rbac_user_role"."review_status" in ('ok', 'needs_review'));--> statement-breakpoint
ALTER TABLE "rbac_version" ADD CONSTRAINT "rbac_version_singleton_check" CHECK ("rbac_version"."id" = 1 and "rbac_version"."version" >= 0);
--> statement-breakpoint
ALTER TABLE "rbac_change_request" DROP COLUMN "notify_users";--> statement-breakpoint
ALTER TABLE "rbac_change_request" DROP COLUMN "approver_group";