-- Per-LLM-step process telemetry for agent observability. One row per step
-- within a turn, pairing prepareStep's plan (predicted tokens, active tools,
-- compaction savings, reminder) with onStepFinish's reality (actual usage,
-- cache read/write split, tool calls, finish reason). Metrics only — never
-- message/prompt content. Populated fire-and-forget at turn end; failures are
-- swallowed so collection can never block or break the agent loop.

CREATE TABLE "task_step_info" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"task_id" uuid NOT NULL,
	"message_id" text,
	"step_index" integer NOT NULL,
	"started_at" timestamp,
	"duration_ms" integer,
	"model" varchar(100),
	"finish_reason" varchar(32),
	"input_tokens" integer,
	"output_tokens" integer,
	"total_tokens" integer,
	"reasoning_tokens" integer,
	"cache_read_tokens" integer,
	"cache_creation_tokens" integer,
	"predicted_input_tokens" integer,
	"estimate_err_pct" real,
	"compaction_saved_tokens" integer,
	"reminder_fired" boolean DEFAULT false NOT NULL,
	"active_tool_count" integer,
	"tool_call_count" integer,
	"tool_names" jsonb,
	"warnings" jsonb,
	"response_id" text,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "task_step_info" ADD CONSTRAINT "task_step_info_task_id_task_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."task"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "task_step_info_task_id_idx" ON "task_step_info" USING btree ("task_id","step_index");
