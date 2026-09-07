-- Model usage metering —— 模型交互统一计量(产品 lane)。schema.ts 权威;dev DB 用
-- `pnpm --filter @aibuddy/server db:push` 同步。见 docs/model-interaction-observability-design.md。
--   · 每次模型调用在 @aibuddy/ai 边界(及后续 agent-loop step 钩子)产出一行;
--   · user_id 可空 = 未归属(响铃);无外键 —— 计量不能因缺归属或引用行被清理而失败。

CREATE TABLE "model_usage" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "request_id" varchar(128),
  "user_id" text,
  "source" varchar(32) NOT NULL,
  "task_id" text,
  "conversation_id" text,
  "provider" varchar(64) NOT NULL,
  "model_id" varchar(128) NOT NULL,
  "byok" boolean DEFAULT false NOT NULL,
  "input_tokens" integer DEFAULT 0 NOT NULL,
  "output_tokens" integer DEFAULT 0 NOT NULL,
  "total_tokens" integer DEFAULT 0 NOT NULL,
  "cache_read_tokens" integer,
  "cache_write_tokens" integer,
  "reasoning_tokens" integer,
  "outcome" varchar(16) NOT NULL,
  "error_kind" varchar(64),
  "duration_ms" integer,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint

CREATE INDEX "model_usage_user_created_idx" ON "model_usage" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "model_usage_source_created_idx" ON "model_usage" USING btree ("source","created_at");--> statement-breakpoint
CREATE INDEX "model_usage_task_idx" ON "model_usage" USING btree ("task_id");
