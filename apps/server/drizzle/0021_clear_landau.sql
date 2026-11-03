CREATE TABLE "task_execution" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"task_id" uuid NOT NULL,
	"message_id" text NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"heartbeat_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone,
	"end_reason" varchar(20)
);
--> statement-breakpoint
CREATE TABLE "task_rating" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"task_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"execution_id" uuid NOT NULL,
	"score" integer NOT NULL,
	"reasons" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"comment" text DEFAULT '' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "task_rating_task_id_unique" UNIQUE("task_id"),
	CONSTRAINT "task_rating_score_check" CHECK ("task_rating"."score" between 1 and 5)
);
--> statement-breakpoint
ALTER TABLE "task_execution" ADD CONSTRAINT "task_execution_task_id_task_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."task"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_rating" ADD CONSTRAINT "task_rating_task_id_task_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."task"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_rating" ADD CONSTRAINT "task_rating_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_rating" ADD CONSTRAINT "task_rating_execution_id_task_execution_id_fk" FOREIGN KEY ("execution_id") REFERENCES "public"."task_execution"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "task_execution_task_idx" ON "task_execution" USING btree ("task_id");--> statement-breakpoint
CREATE UNIQUE INDEX "task_execution_open_uniq" ON "task_execution" USING btree ("task_id") WHERE "task_execution"."ended_at" is null;