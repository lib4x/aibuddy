CREATE TABLE "schedule_run" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"schedule_id" uuid NOT NULL,
	"ran_at" timestamp DEFAULT now() NOT NULL,
	"status" varchar(32) NOT NULL,
	"task_id" uuid,
	"error_message" text
);
--> statement-breakpoint
ALTER TABLE "chat_conversation" ALTER COLUMN "type" SET DATA TYPE varchar(20);--> statement-breakpoint
ALTER TABLE "chat_conversation" ALTER COLUMN "type" SET DEFAULT 'direct';--> statement-breakpoint
ALTER TABLE "chat_conversation" ALTER COLUMN "last_message_sender_type" SET DATA TYPE varchar(20);--> statement-breakpoint
ALTER TABLE "chat_member" ALTER COLUMN "member_type" SET DATA TYPE varchar(20);--> statement-breakpoint
ALTER TABLE "chat_member" ALTER COLUMN "member_type" SET DEFAULT 'user';--> statement-breakpoint
ALTER TABLE "chat_message" ALTER COLUMN "sender_type" SET DATA TYPE varchar(20);--> statement-breakpoint
ALTER TABLE "chat_message" ALTER COLUMN "status" SET DATA TYPE varchar(20);--> statement-breakpoint
ALTER TABLE "chat_message" ALTER COLUMN "status" SET DEFAULT 'completed';--> statement-breakpoint
ALTER TABLE "task" ADD COLUMN "schedule_id" uuid;--> statement-breakpoint
ALTER TABLE "schedule" ADD COLUMN "parent_task_id" uuid;--> statement-breakpoint
ALTER TABLE "schedule" ADD COLUMN "runs_remaining" integer;--> statement-breakpoint
ALTER TABLE "schedule" ADD COLUMN "last_error" text;--> statement-breakpoint
ALTER TABLE "schedule" ADD COLUMN "failure_threshold" integer;--> statement-breakpoint
ALTER TABLE "schedule_run" ADD CONSTRAINT "schedule_run_schedule_id_schedule_id_fk" FOREIGN KEY ("schedule_id") REFERENCES "public"."schedule"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedule_run" ADD CONSTRAINT "schedule_run_task_id_task_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."task"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "schedule_run_schedule_id_ran_at_idx" ON "schedule_run" USING btree ("schedule_id","ran_at");--> statement-breakpoint
CREATE INDEX "task_schedule_id_idx" ON "task" USING btree ("schedule_id");--> statement-breakpoint
DROP TYPE "public"."chat_type";--> statement-breakpoint
DROP TYPE "public"."member_type";--> statement-breakpoint
DROP TYPE "public"."message_status";