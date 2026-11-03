ALTER TABLE "task_rating" ALTER COLUMN "execution_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "task_rating" ADD COLUMN "message_id" text;--> statement-breakpoint
ALTER TABLE "task_rating" ADD COLUMN "result_at" timestamp with time zone;