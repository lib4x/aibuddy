CREATE TABLE "task_eval" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"task_id" uuid NOT NULL,
	"verdict" varchar(16) NOT NULL,
	"confidence" double precision NOT NULL,
	"reason" text,
	"model_id" varchar(128) NOT NULL,
	"judged_at" timestamp with time zone DEFAULT now() NOT NULL,
	"source" varchar(16) DEFAULT 'auto_judge' NOT NULL
);
--> statement-breakpoint
ALTER TABLE "task_eval" ADD CONSTRAINT "task_eval_task_id_task_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."task"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "task_eval_task_id_idx" ON "task_eval" USING btree ("task_id");--> statement-breakpoint
CREATE INDEX "task_eval_judged_at_idx" ON "task_eval" USING btree ("judged_at");