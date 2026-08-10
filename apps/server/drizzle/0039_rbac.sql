-- RBAC — permission catalog (groups → permissions) + role↔permission grants.
--
-- schema.ts is authoritative; apply with `pnpm --filter @aibuddy/server db:push`.
-- This file documents the delta for the record. No FK — the service layer
-- enforces cascades (see packages/backend/src/services/rbac-service.ts).

ALTER TABLE "role" ADD COLUMN IF NOT EXISTS "is_builtin" boolean DEFAULT false NOT NULL;--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "rbac_permission_group" (
  "id" varchar(64) PRIMARY KEY NOT NULL,
  "name" varchar(120) NOT NULL,
  "route" varchar(200) NOT NULL,
  "category" varchar(16) NOT NULL,
  "description" text,
  "warn" text,
  "sort" integer DEFAULT 0 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "rbac_permission" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "group_id" varchar(64) NOT NULL,
  "key" varchar(128) NOT NULL,
  "name" varchar(120) NOT NULL,
  "description" text,
  "sort" integer DEFAULT 0 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "rbac_permission_key_unique" UNIQUE("key")
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "rbac_role_permission" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "role_id" uuid NOT NULL,
  "permission_key" varchar(128) NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "rbac_permission_group_idx" ON "rbac_permission" USING btree ("group_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "rbac_role_permission_unique_idx" ON "rbac_role_permission" USING btree ("role_id","permission_key");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "rbac_role_permission_role_idx" ON "rbac_role_permission" USING btree ("role_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "rbac_role_permission_key_idx" ON "rbac_role_permission" USING btree ("permission_key");
