-- Candidate résumé showcase —— 简历展示块。schema.ts 权威;dev DB 用
-- `pnpm --filter @aibuddy/server db:push` 同步。承接 aibuddy-web /resume 的
-- 个人概览 / 核心项目 / 研发实践 / 能力定位 四块结构化内容。
--   · 小的只整读 showcase(links/positioning/practices/interests)→ 主表 jsonb 列;
--   · 重、可重复、可分段维护的核心项目 → 独立子表 candidate_project(详情才装配)。

ALTER TABLE "candidate" ADD COLUMN "links" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "candidate" ADD COLUMN "positioning" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "candidate" ADD COLUMN "practices" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "candidate" ADD COLUMN "interests" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint

CREATE TABLE "candidate_project" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "candidate_id" uuid NOT NULL,
  "ordinal" integer DEFAULT 0 NOT NULL,
  "name" varchar(255) DEFAULT '' NOT NULL,
  "url" varchar(1000),
  "role" varchar(255),
  "period" varchar(120) DEFAULT '' NOT NULL,
  "intro" text DEFAULT '' NOT NULL,
  "facts" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "highlights" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "stack" jsonb DEFAULT '[]'::jsonb NOT NULL
);--> statement-breakpoint

ALTER TABLE "candidate_project" ADD CONSTRAINT "candidate_project_candidate_id_candidate_id_fk"
  FOREIGN KEY ("candidate_id") REFERENCES "public"."candidate"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint

CREATE INDEX "candidate_project_candidate_id_idx" ON "candidate_project" USING btree ("candidate_id");
