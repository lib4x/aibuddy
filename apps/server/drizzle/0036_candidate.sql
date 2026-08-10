-- Candidate —— 候选人 / 人才库(M2)。无 FK;履历/评估/市场以 jsonb 存。
-- schema.ts 权威;dev DB 用 `pnpm --filter @aibuddy/server db:push` 同步。

CREATE TABLE "candidate" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id" text NOT NULL,
  "name" varchar(160) NOT NULL,
  "current_title" varchar(160),
  "current_company" varchar(160),
  "location" varchar(120),
  "experience_years" varchar(40),
  "archetype_key" varchar(64),
  "source" varchar(80),
  "career" jsonb NOT NULL,
  "education" jsonb NOT NULL,
  "skills" jsonb NOT NULL,
  "evaluation" jsonb NOT NULL,
  "market" jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint

CREATE INDEX "candidate_user_id_idx" ON "candidate" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "candidate_user_archetype_idx" ON "candidate" USING btree ("user_id","archetype_key");
