CREATE TABLE "task_run_eval" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"task_id" uuid NOT NULL,
	"status" varchar(16) DEFAULT 'pending' NOT NULL,
	"score_instruction" double precision,
	"score_factuality" double precision,
	"score_completeness" double precision,
	"score_efficiency" double precision,
	"score_safety" double precision,
	"judge_score" double precision,
	"milestones" jsonb,
	"health" jsonb,
	"cost_by_phase" jsonb,
	"findings" jsonb,
	"error_message" text,
	"judged_at" timestamp with time zone DEFAULT now() NOT NULL,
	"model_id" varchar(128) DEFAULT '' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "task_turn_eval" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"task_id" uuid NOT NULL,
	"message_id" text NOT NULL,
	"turn_index" double precision NOT NULL,
	"kind" varchar(32) NOT NULL,
	"verdict" varchar(16) NOT NULL,
	"cost_usd" double precision,
	"note" text,
	"milestone_label" varchar(64),
	"intervention" jsonb,
	"user_prompt" text,
	"turn_at" double precision,
	"judged_at" timestamp with time zone DEFAULT now() NOT NULL,
	"model_id" varchar(128) NOT NULL
);
--> statement-breakpoint
DROP INDEX "task_eval_task_id_idx";--> statement-breakpoint
DROP INDEX "task_eval_judged_at_idx";--> statement-breakpoint
ALTER TABLE "task_run_eval" ADD CONSTRAINT "task_run_eval_task_id_task_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."task"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_turn_eval" ADD CONSTRAINT "task_turn_eval_task_id_task_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."task"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "task_run_eval_task_id_uniq" ON "task_run_eval" USING btree ("task_id");--> statement-breakpoint
CREATE INDEX "task_turn_eval_task_id_idx" ON "task_turn_eval" USING btree ("task_id");--> statement-breakpoint
CREATE UNIQUE INDEX "task_turn_eval_task_message_uniq" ON "task_turn_eval" USING btree ("task_id","message_id");--> statement-breakpoint
CREATE INDEX "task_eval_task_id_judged_at_idx" ON "task_eval" USING btree ("task_id","judged_at");