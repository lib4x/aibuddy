-- RBAC v2 — enterprise person-centric access control (SPEC.md §3–§4).
--
-- Drops the old flat role/user_role + rbac_permission* tables and replaces
-- them with 12 SPEC-aligned tables (rbac_ prefix). Also extends the user
-- table with org_id (org membership) and rbac_status (active/disabled).
--
-- Data migration notes:
--   • Existing user_role rows (admin grants) are NOT automatically migrated.
--     Run `pnpm --filter=@aibuddy/server db:bootstrap:prod` after applying
--     this migration — it re-seeds rbac_role + rbac_permission from the static
--     catalog. Manual grants should be re-created via the RBAC admin UI.
--   • No FK constraints in RBAC tables — integrity enforced at service layer
--     (project convention, matching the old rbac.ts comment).

--> statement-breakpoint
-- 1. Extend user table (safe — adds nullable / default columns)
ALTER TABLE "user" ADD COLUMN "org_id" varchar(64);
--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "rbac_status" varchar(20) DEFAULT 'active' NOT NULL;
--> statement-breakpoint
CREATE INDEX "user_org_idx" ON "user" ("org_id");

--> statement-breakpoint
-- 2. Drop old RBAC tables (order: dependents first)
--    user_role has FK → role, so drop it before role.
DROP TABLE "user_role";
--> statement-breakpoint
DROP TABLE "role";
--> statement-breakpoint
DROP TABLE "rbac_role_permission";
--> statement-breakpoint
DROP TABLE "rbac_permission";
--> statement-breakpoint
DROP TABLE "rbac_permission_group";

--> statement-breakpoint
-- 3. Create new RBAC tables

-- 3a. Org tree (used only for rule matching and admin scope)
CREATE TABLE "rbac_org" (
  "id" varchar(64) PRIMARY KEY NOT NULL,
  "name" varchar(120) NOT NULL,
  "parent_id" varchar(64),
  "path" varchar(500) NOT NULL DEFAULT '/',
  "sort" smallint DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE INDEX "rbac_org_parent_idx" ON "rbac_org" ("parent_id");
--> statement-breakpoint
CREATE INDEX "rbac_org_path_idx" ON "rbac_org" ("path");

--> statement-breakpoint
-- 3b. Roles (code-string PK, e.g. "admin")
CREATE TABLE "rbac_role" (
  "id" varchar(64) PRIMARY KEY NOT NULL,
  "name" varchar(120) NOT NULL,
  "description" text NOT NULL DEFAULT '',
  "status" varchar(20) NOT NULL DEFAULT 'active',
  "is_system" boolean NOT NULL DEFAULT false,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "rbac_role_name_unique" ON "rbac_role" ("name");

--> statement-breakpoint
-- 3c. Permissions (code-string PK, e.g. "users:read")
CREATE TABLE "rbac_permission" (
  "id" varchar(128) PRIMARY KEY NOT NULL,
  "name" varchar(120) NOT NULL,
  "module" varchar(64) NOT NULL,
  "risk_level" varchar(16) NOT NULL DEFAULT 'low'
);
--> statement-breakpoint
CREATE INDEX "rbac_permission_module_idx" ON "rbac_permission" ("module");

--> statement-breakpoint
-- 3d. Role ↔ permission (composite PK)
CREATE TABLE "rbac_role_permission" (
  "role_id" varchar(64) NOT NULL,
  "permission_id" varchar(128) NOT NULL,
  CONSTRAINT "rbac_role_permission_pk" PRIMARY KEY ("role_id", "permission_id")
);
--> statement-breakpoint
CREATE INDEX "rbac_role_permission_role_idx" ON "rbac_role_permission" ("role_id");

--> statement-breakpoint
-- 3e. User ↔ role (main auth relationship, with full provenance)
CREATE TABLE "rbac_user_role" (
  "id" bigserial PRIMARY KEY NOT NULL,
  "user_id" text NOT NULL,
  "role_id" varchar(64) NOT NULL,
  "source" varchar(16) NOT NULL,
  "rule_id" varchar(64),
  "expires_at" timestamp with time zone,
  "reason" text,
  "granted_by" text,
  "granted_at" timestamp with time zone DEFAULT now() NOT NULL,
  "review_status" varchar(20) NOT NULL DEFAULT 'ok'
);
--> statement-breakpoint
CREATE INDEX "rbac_user_role_user_idx" ON "rbac_user_role" ("user_id");
--> statement-breakpoint
CREATE INDEX "rbac_user_role_role_idx" ON "rbac_user_role" ("role_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "rbac_user_role_manual_uniq" ON "rbac_user_role" ("user_id","role_id") WHERE source = 'manual';
--> statement-breakpoint
CREATE UNIQUE INDEX "rbac_user_role_rule_uniq" ON "rbac_user_role" ("user_id","role_id","rule_id") WHERE source = 'rule';

--> statement-breakpoint
-- 3f. Onboarding rules (org membership → auto-grant role)
CREATE TABLE "rbac_rule" (
  "id" varchar(64) PRIMARY KEY NOT NULL,
  "name" varchar(120) NOT NULL,
  "org_id" varchar(64) NOT NULL,
  "include_children" boolean NOT NULL DEFAULT true,
  "role_id" varchar(64) NOT NULL,
  "enabled" boolean NOT NULL DEFAULT true,
  "excluded_user_ids" jsonb NOT NULL DEFAULT '[]'
);

--> statement-breakpoint
-- 3g. Admin scope (user_id can manage org + all children)
CREATE TABLE "rbac_org_admin" (
  "user_id" text NOT NULL,
  "org_id" varchar(64) NOT NULL,
  CONSTRAINT "rbac_org_admin_pk" PRIMARY KEY ("user_id", "org_id")
);

--> statement-breakpoint
-- 3h. Monotonic version for optimistic concurrency (single row, id always = 1)
CREATE TABLE "rbac_version" (
  "id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
  "version" bigint NOT NULL DEFAULT 0
);
--> statement-breakpoint
INSERT INTO "rbac_version" ("id", "version") VALUES (1, 0) ON CONFLICT DO NOTHING;

--> statement-breakpoint
-- 3i. Change requests + items (approval workflow)
CREATE TABLE "rbac_change_request" (
  "id" bigserial PRIMARY KEY NOT NULL,
  "author_id" text NOT NULL,
  "status" varchar(20) NOT NULL DEFAULT 'submitted',
  "base_version" bigint NOT NULL,
  "reason" text NOT NULL,
  "notify_users" boolean NOT NULL DEFAULT false,
  "approver_group" varchar(20),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "rbac_cr_status_idx" ON "rbac_change_request" ("status");
--> statement-breakpoint
CREATE INDEX "rbac_cr_author_idx" ON "rbac_change_request" ("author_id");

--> statement-breakpoint
CREATE TABLE "rbac_change_item" (
  "id" bigserial PRIMARY KEY NOT NULL,
  "request_id" bigint NOT NULL,
  "type" varchar(30) NOT NULL,
  "payload" jsonb NOT NULL,
  "status" varchar(20) NOT NULL DEFAULT 'pending'
);
--> statement-breakpoint
CREATE INDEX "rbac_change_item_request_idx" ON "rbac_change_item" ("request_id");

--> statement-breakpoint
-- 3j. Per-user draft change sets
CREATE TABLE "rbac_draft" (
  "user_id" text PRIMARY KEY NOT NULL,
  "draft" jsonb NOT NULL,
  "base_version" bigint NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint
-- 3k. Append-only audit trail
CREATE TABLE "rbac_audit_log" (
  "id" bigserial PRIMARY KEY NOT NULL,
  "actor_id" text NOT NULL,
  "action" varchar(30) NOT NULL,
  "target_type" varchar(30) NOT NULL,
  "target_id" text NOT NULL,
  "before" jsonb,
  "after" jsonb,
  "request_id" bigint,
  "at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "rbac_audit_actor_idx" ON "rbac_audit_log" ("actor_id");
--> statement-breakpoint
CREATE INDEX "rbac_audit_target_idx" ON "rbac_audit_log" ("target_type","target_id");
